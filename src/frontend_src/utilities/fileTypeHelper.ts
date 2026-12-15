// src/frontend_src/utilities/fileTypeHelper.ts

export type AcceptedFileCategory =
    | 'image'
    | 'audio'
    | 'video'
    | 'json'
    | 'lorepack'
    | 'zip'
    | 'text'
    | 'code'
    | `.${string}`;

export const IMAGE_EXTENSIONS = [
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.avif',
] as const;

export const AUDIO_EXTENSIONS = [
    '.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac', '.opus',
] as const;

export const VIDEO_EXTENSIONS = [
    '.mp4', '.webm', '.mov', '.mkv', '.avi',
] as const;

export const JSON_EXTENSIONS = [
    '.json', '.jsonl',
] as const;

export const TEXT_EXTENSIONS = [
    '.txt', '.md', '.markdown', '.csv', '.tsv', '.log',
    '.ini', '.cfg', '.conf', '.env', '.yaml', '.yml', '.toml', '.xml',
] as const;

export const CODE_EXTENSIONS = [
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
    '.py', '.pyw', '.pyi',
    '.lua', '.luau',
    '.rs', '.go', '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.cs', '.java', '.kt', '.swift',
    '.html', '.htm', '.css', '.scss', '.sass', '.less',
    '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd',
    '.sql', '.graphql', '.gql', '.vue', '.svelte', '.wgsl', '.glsl', '.hlsl',
] as const;

export const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
    // Images
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
    avif: 'image/avif',

    // Audio
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    opus: 'audio/opus',

    // Video
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',

    // Archives & Documents
    pdf: 'application/pdf',
    zip: 'application/zip',
    lorepack: 'application/zip',

    // Data & Config (Text)
    txt: 'text/plain',
    md: 'text/markdown',
    markdown: 'text/markdown',
    csv: 'text/csv',
    tsv: 'text/tab-separated-values',
    log: 'text/plain',
    ini: 'text/plain',
    cfg: 'text/plain',
    conf: 'text/plain',
    env: 'text/plain',
    yaml: 'application/x-yaml',
    yml: 'application/x-yaml',
    toml: 'application/toml',
    xml: 'application/xml',
    json: 'application/json',
    jsonl: 'application/jsonl',

    // Code
    ts: 'application/typescript',
    tsx: 'text/tsx',
    js: 'application/javascript',
    jsx: 'text/jsx',
    mjs: 'application/javascript',
    cjs: 'application/javascript',
    py: 'text/x-python',
    pyw: 'text/x-python',
    pyi: 'text/x-python',
    lua: 'text/x-lua',
    luau: 'text/x-luau',
    rs: 'text/x-rust',
    go: 'text/x-go',
    c: 'text/x-c',
    cpp: 'text/x-c++src',
    cc: 'text/x-c++src',
    cxx: 'text/x-c++src',
    h: 'text/x-chdr',
    hpp: 'text/x-c++hdr',
    cs: 'text/x-csharp',
    java: 'text/x-java-source',
    kt: 'text/x-kotlin',
    swift: 'text/x-swift',
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    scss: 'text/x-scss',
    sass: 'text/x-sass',
    less: 'text/x-less',
    sh: 'application/x-sh',
    bash: 'application/x-sh',
    zsh: 'application/x-sh',
    ps1: 'text/plain',
    bat: 'text/plain',
    cmd: 'text/plain',
    sql: 'application/sql',
    graphql: 'application/graphql',
    gql: 'application/graphql',
    vue: 'text/plain',
    svelte: 'text/plain',
    wgsl: 'text/wgsl',
    glsl: 'text/plain',
    hlsl: 'text/plain',
};

export const MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
    'image/x-icon': 'ico',
    'image/avif': 'avif',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/flac': 'flac',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/opus': 'opus',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'text/plain': 'txt',
    'text/markdown': 'md',
    'text/csv': 'csv',
    'text/tab-separated-values': 'tsv',
    'text/html': 'html',
    'text/css': 'css',
    'text/tsx': 'tsx',
    'text/jsx': 'jsx',
    'text/x-python': 'py',
    'application/x-python': 'py',
    'text/x-lua': 'lua',
    'text/x-luau': 'luau',
    'text/x-rust': 'rs',
    'text/x-go': 'go',
    'text/x-c': 'c',
    'text/x-c++src': 'cpp',
    'text/x-chdr': 'h',
    'text/x-c++hdr': 'hpp',
    'text/x-csharp': 'cs',
    'text/x-java-source': 'java',
    'text/x-kotlin': 'kt',
    'text/x-swift': 'swift',
    'application/json': 'json',
    'application/jsonl': 'jsonl',
    'application/javascript': 'js',
    'text/javascript': 'js',
    'application/typescript': 'ts',
    'text/typescript': 'ts',
    'application/xml': 'xml',
    'text/xml': 'xml',
    'application/xhtml+xml': 'html',
    'application/x-yaml': 'yaml',
    'application/yaml': 'yaml',
    'application/toml': 'toml',
    'application/sql': 'sql',
    'application/x-sh': 'sh',
    'application/graphql': 'graphql',
    'application/pdf': 'pdf',
    'application/zip': 'zip',
    'application/x-zip-compressed': 'zip',
};

export const TEXT_AND_CODE_MIME_TYPES: ReadonlySet<string> = new Set([
    'application/json',
    'application/jsonl',
    'application/javascript',
    'application/x-javascript',
    'application/typescript',
    'application/x-typescript',
    'application/xml',
    'application/xhtml+xml',
    'application/x-yaml',
    'application/yaml',
    'application/toml',
    'application/csv',
    'application/sql',
    'application/graphql',
    'application/x-sh',
    'application/x-python',
    'application/x-httpd-php',
]);

const ALL_TEXT_AND_CODE_EXTENSIONS: ReadonlySet<string> = new Set(
    [...JSON_EXTENSIONS, ...TEXT_EXTENSIONS, ...CODE_EXTENSIONS].map(ext => ext.slice(1).toLowerCase())
);

export function getFileExtension(pathOrName: string): string {
    const clean = pathOrName.split('?')[0].split('#')[0];
    const lastDot = clean.lastIndexOf('.');
    if (lastDot === -1 || lastDot === clean.length - 1) return '';
    return clean.slice(lastDot + 1).toLowerCase();
}

export function hasFileExtension(pathOrName: string, extensions: readonly string[]): boolean {
    const lowerName = pathOrName.split('?')[0].split('#')[0].toLowerCase();
    return extensions.some(ext => {
        const normalizedExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
        return lowerName.endsWith(normalizedExt);
    });
}

export function inferMimeTypeFromPath(filePath: string, fallback = 'image/png'): string {
    const ext = getFileExtension(filePath);
    return EXTENSION_TO_MIME[ext] || fallback;
}

export function inferExtensionFromMimeType(mimeType: string, fallback = 'bin'): string {
    const clean = mimeType.toLowerCase().split(';')[0].trim();
    return MIME_TO_EXTENSION[clean] || clean.split('/')[1]?.split('+')[0] || fallback;
}

export function isTextOrCodeMimeOrPath(mimeType?: string, pathOrName?: string): boolean {
    if (mimeType) {
        const cleanMime = mimeType.toLowerCase().split(';')[0].trim();
        if (cleanMime.startsWith('text/') || TEXT_AND_CODE_MIME_TYPES.has(cleanMime)) {
            return true;
        }
    }
    if (pathOrName) {
        const ext = getFileExtension(pathOrName);
        if (ext && ALL_TEXT_AND_CODE_EXTENSIONS.has(ext)) {
            return true;
        }
    }
    return false;
}

export function isImageFile(file: Pick<File, 'name' | 'type'>): boolean {
    return file.type.startsWith('image/') || hasFileExtension(file.name, IMAGE_EXTENSIONS);
}

export function isAudioFile(file: Pick<File, 'name' | 'type'>): boolean {
    return file.type.startsWith('audio/') || hasFileExtension(file.name, AUDIO_EXTENSIONS);
}

export function isVideoFile(file: Pick<File, 'name' | 'type'>): boolean {
    return file.type.startsWith('video/') || hasFileExtension(file.name, VIDEO_EXTENSIONS);
}

export function isJsonFile(file: Pick<File, 'name' | 'type'>): boolean {
    return file.type === 'application/json' || hasFileExtension(file.name, JSON_EXTENSIONS);
}

export function isLorePackFile(file: Pick<File, 'name' | 'type'>): boolean {
    return hasFileExtension(file.name, ['.lorepack']);
}

export function isZipFile(file: Pick<File, 'name' | 'type'>): boolean {
    return (
        file.type === 'application/zip' ||
        file.type === 'application/x-zip-compressed' ||
        hasFileExtension(file.name, ['.zip'])
    );
}

export function isTextFile(file: Pick<File, 'name' | 'type'>): boolean {
    const cleanMime = file.type.toLowerCase().split(';')[0].trim();
    return (
        cleanMime === 'text/plain' ||
        cleanMime === 'text/markdown' ||
        cleanMime === 'text/csv' ||
        cleanMime === 'text/tab-separated-values' ||
        cleanMime === 'application/xml' ||
        cleanMime === 'text/xml' ||
        cleanMime === 'application/x-yaml' ||
        cleanMime === 'application/yaml' ||
        cleanMime === 'application/toml' ||
        hasFileExtension(file.name, TEXT_EXTENSIONS)
    );
}

export function isCodeFile(file: Pick<File, 'name' | 'type'>): boolean {
    const cleanMime = file.type.toLowerCase().split(';')[0].trim();
    return (
        cleanMime === 'application/javascript' ||
        cleanMime === 'text/javascript' ||
        cleanMime === 'application/typescript' ||
        cleanMime === 'text/typescript' ||
        cleanMime === 'text/tsx' ||
        cleanMime === 'text/jsx' ||
        cleanMime === 'application/x-python' ||
        cleanMime === 'text/x-python' ||
        cleanMime === 'application/sql' ||
        cleanMime === 'application/x-sh' ||
        cleanMime === 'text/html' ||
        cleanMime === 'text/css' ||
        hasFileExtension(file.name, CODE_EXTENSIONS)
    );
}

export function filterFilesByAcceptedTypes(
    files: readonly File[],
    acceptedTypes?: readonly AcceptedFileCategory[],
): File[] {
    if (!acceptedTypes || acceptedTypes.length === 0) {
        return [...files];
    }

    const customExtensions = acceptedTypes.filter((t): t is `.${string}` => t.startsWith('.'));

    return files.filter(f => {
        if (acceptedTypes.includes('image') && isImageFile(f)) return true;
        if (acceptedTypes.includes('audio') && isAudioFile(f)) return true;
        if (acceptedTypes.includes('video') && isVideoFile(f)) return true;
        if (acceptedTypes.includes('json') && isJsonFile(f)) return true;
        if (acceptedTypes.includes('lorepack') && isLorePackFile(f)) return true;
        if (acceptedTypes.includes('zip') && isZipFile(f)) return true;
        if (acceptedTypes.includes('text') && isTextFile(f)) return true;
        if (acceptedTypes.includes('code') && isCodeFile(f)) return true;
        if (customExtensions.length > 0 && hasFileExtension(f.name, customExtensions)) return true;
        return false;
    });
}