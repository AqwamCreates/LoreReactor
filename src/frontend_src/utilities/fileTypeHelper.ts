// src/frontend_src/utilities/fileTypeHelper.ts

export const IMAGE_EXTENSIONS = [
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.avif', '.apng', '.jfif',
] as const;

export const AUDIO_EXTENSIONS = [
    '.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.oga', '.weba',
] as const;

export const VIDEO_EXTENSIONS = [
    '.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v', '.ogv',
] as const;

export const JSON_EXTENSIONS = [
    '.json', '.jsonl',
] as const;

export const TEXT_EXTENSIONS = [
    '.txt', '.md', '.markdown', '.csv', '.tsv', '.log',
    '.ini', '.cfg', '.conf', '.env', '.yaml', '.yml', '.toml', '.xml',
    '.rst', '.tex',
] as const;

export const CODE_EXTENSIONS = [
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
    '.py', '.pyw', '.pyi',
    '.lua', '.luau',
    '.rs', '.go', '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.cs', '.java', '.kt', '.swift',
    '.html', '.htm', '.css', '.scss', '.sass', '.less',
    '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd',
    '.sql', '.graphql', '.gql', '.vue', '.svelte', '.wgsl', '.glsl', '.hlsl',
    '.php', '.rb', '.dart', '.scala', '.pl', '.r', '.zig', '.ex', '.exs', '.astro',
    '.vert', '.frag', '.json5', '.jsonc',
] as const;

export const DOCUMENT_EXTENSIONS = [
    '.pdf', '.doc', '.docx', '.docm', '.dotx', '.odt', '.rtf', '.pages',
] as const;

export const SPREADSHEET_EXTENSIONS = [
    '.xls', '.xlsx', '.xlsm', '.xlsb', '.ods', '.numbers', '.csv', '.tsv',
] as const;

export const PRESENTATION_EXTENSIONS = [
    '.ppt', '.pptx', '.pptm', '.pps', '.ppsx', '.odp', '.key',
] as const;

export const EBOOK_EXTENSIONS = [
    '.epub', '.mobi', '.azw', '.azw3', '.fb2',
] as const;

export const SUBTITLE_EXTENSIONS = [
    '.srt', '.vtt', '.ass', '.ssa', '.sbv', '.lrc',
] as const;

export const FONT_EXTENSIONS = [
    '.ttf', '.otf', '.ttc', '.woff', '.woff2', '.eot',
] as const;

export const MODEL_3D_EXTENSIONS = [
    '.glb', '.gltf', '.vrm', '.obj', '.fbx', '.stl', '.dae', '.ply', '.usdz', '.blend',
] as const;

export const DESIGN_EXTENSIONS = [
    '.psd', '.psb', '.ai', '.xd', '.fig', '.sketch', '.kra', '.clip', '.xcf', '.aseprite',
] as const;

export const ARCHIVE_EXTENSIONS = [
    '.zip', '.rar', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.zst',
] as const;

export const CONFIG_EXTENSIONS = [
    '.ini', '.cfg', '.conf', '.env', '.yaml', '.yml', '.toml', '.xml',
] as const;

export const DATABASE_EXTENSIONS = [
    '.db', '.sqlite', '.sqlite3',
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
    apng: 'image/apng',
    jfif: 'image/jpeg',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    heic: 'image/heic',
    heif: 'image/heif',

    // Audio
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    opus: 'audio/opus',
    oga: 'audio/ogg',
    weba: 'audio/webm',

    // Video
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
    m4v: 'video/mp4',
    ogv: 'video/ogg',

    // Documents
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    docm: 'application/vnd.ms-word.document.macroenabled.12',
    dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
    odt: 'application/vnd.oasis.opendocument.text',
    rtf: 'application/rtf',
    pages: 'application/vnd.apple.pages',

    // Spreadsheets
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xlsm: 'application/vnd.ms-excel.sheet.macroenabled.12',
    xlsb: 'application/vnd.ms-excel.sheet.binary.macroenabled.12',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    numbers: 'application/vnd.apple.numbers',

    // Presentations
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    pptm: 'application/vnd.ms-powerpoint.presentation.macroenabled.12',
    pps: 'application/vnd.ms-powerpoint',
    ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
    odp: 'application/vnd.oasis.opendocument.presentation',
    key: 'application/vnd.apple.keynote',

    // E-books
    epub: 'application/epub+zip',
    mobi: 'application/x-mobipocket-ebook',
    azw: 'application/vnd.amazon.ebook',
    azw3: 'application/vnd.amazon.ebook',
    fb2: 'application/x-fictionbook+xml',

    // Subtitles & lyrics
    srt: 'application/x-subrip',
    vtt: 'text/vtt',
    ass: 'text/x-ssa',
    ssa: 'text/x-ssa',
    sbv: 'text/plain',
    lrc: 'text/plain',

    // Fonts
    ttf: 'font/ttf',
    otf: 'font/otf',
    ttc: 'font/collection',
    woff: 'font/woff',
    woff2: 'font/woff2',
    eot: 'application/vnd.ms-fontobject',

    // 3D models
    glb: 'model/gltf-binary',
    gltf: 'model/gltf+json',
    vrm: 'model/gltf-binary',
    obj: 'model/obj',
    fbx: 'application/octet-stream',
    stl: 'model/stl',
    dae: 'model/vnd.collada+xml',
    ply: 'application/octet-stream',
    usdz: 'model/vnd.usdz+zip',
    blend: 'application/x-blender',

    // Design sources (psd deliberately avoids an image/* type)
    psd: 'application/x-photoshop',
    psb: 'application/x-photoshop',
    ai: 'application/postscript',
    xd: 'application/octet-stream',
    fig: 'application/octet-stream',
    sketch: 'application/octet-stream',
    kra: 'application/x-krita',
    clip: 'application/octet-stream',
    xcf: 'application/x-xcf',
    aseprite: 'application/octet-stream',

    // Archives
    zip: 'application/zip',
    lorepack: 'application/zip',
    rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar',
    gz: 'application/gzip',
    tgz: 'application/gzip',
    bz2: 'application/x-bzip2',
    xz: 'application/x-xz',
    zst: 'application/zstd',

    // Databases
    db: 'application/octet-stream',
    sqlite: 'application/vnd.sqlite3',
    sqlite3: 'application/vnd.sqlite3',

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
    rst: 'text/x-rst',
    tex: 'application/x-tex',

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
    php: 'application/x-httpd-php',
    rb: 'text/x-ruby',
    dart: 'text/x-dart',
    scala: 'text/x-scala',
    pl: 'text/x-perl',
    r: 'text/x-r',
    zig: 'text/plain',
    ex: 'text/plain',
    exs: 'text/plain',
    astro: 'text/plain',
    vert: 'text/plain',
    frag: 'text/plain',
    json5: 'application/json5',
    jsonc: 'text/plain',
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
    'image/apng': 'apng',
    'image/tiff': 'tiff',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'audio/webm': 'weba',
    'video/ogg': 'ogv',
    'video/x-matroska': 'mkv',
    'video/x-msvideo': 'avi',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.template': 'dotx',
    'application/vnd.ms-word.document.macroenabled.12': 'docm',
    'application/vnd.oasis.opendocument.text': 'odt',
    'application/rtf': 'rtf',
    'text/rtf': 'rtf',
    'application/vnd.apple.pages': 'pages',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsm',
    'application/vnd.ms-excel.sheet.binary.macroenabled.12': 'xlsb',
    'application/vnd.oasis.opendocument.spreadsheet': 'ods',
    'application/vnd.apple.numbers': 'numbers',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.openxmlformats-officedocument.presentationml.slideshow': 'ppsx',
    'application/vnd.ms-powerpoint.presentation.macroenabled.12': 'pptm',
    'application/vnd.oasis.opendocument.presentation': 'odp',
    'application/vnd.apple.keynote': 'key',
    'application/epub+zip': 'epub',
    'application/x-mobipocket-ebook': 'mobi',
    'application/vnd.amazon.ebook': 'azw',
    'application/x-fictionbook+xml': 'fb2',
    'application/x-subrip': 'srt',
    'text/vtt': 'vtt',
    'text/x-ssa': 'ass',
    'font/ttf': 'ttf',
    'font/otf': 'otf',
    'font/collection': 'ttc',
    'font/woff': 'woff',
    'font/woff2': 'woff2',
    'application/vnd.ms-fontobject': 'eot',
    'model/gltf-binary': 'glb',
    'model/gltf+json': 'gltf',
    'model/obj': 'obj',
    'model/stl': 'stl',
    'model/vnd.collada+xml': 'dae',
    'model/vnd.usdz+zip': 'usdz',
    'application/x-photoshop': 'psd',
    'image/vnd.adobe.photoshop': 'psd',
    'application/postscript': 'ai',
    'application/x-krita': 'kra',
    'application/x-xcf': 'xcf',
    'application/x-blender': 'blend',
    'application/vnd.rar': 'rar',
    'application/x-rar-compressed': 'rar',
    'application/x-7z-compressed': '7z',
    'application/x-tar': 'tar',
    'application/gzip': 'gz',
    'application/x-bzip2': 'bz2',
    'application/x-xz': 'xz',
    'application/zstd': 'zst',
    'application/vnd.sqlite3': 'sqlite',
    'text/x-rst': 'rst',
    'application/x-tex': 'tex',
    'application/x-httpd-php': 'php',
    'text/x-ruby': 'rb',
    'text/x-dart': 'dart',
    'text/x-scala': 'scala',
    'text/x-perl': 'pl',
    'text/x-r': 'r',
    'application/json5': 'json5',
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
    [...JSON_EXTENSIONS, ...TEXT_EXTENSIONS, ...CODE_EXTENSIONS, ...SUBTITLE_EXTENSIONS].map(ext => ext.slice(1).toLowerCase())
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

/**
 * Like getFileExtension, but for real file names, where '#' and '?' are ordinary
 * characters (e.g. "Episode #3.mp4"). Use getFileExtension for URLs.
 */
export function getFileNameExtension(fileName: string): string {
    const base = fileName.split(/[\\/]/).pop() ?? '';
    const lastDot = base.lastIndexOf('.');
    return lastDot === -1 ? '' : base.slice(lastDot + 1).toLowerCase();
}

export function inferMimeTypeFromFileName(fileName: string, fallback = 'application/octet-stream'): string {
    return EXTENSION_TO_MIME[getFileNameExtension(fileName)] || fallback;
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

interface FileCategoryRule {
    /** Matched against the end of the file name, case-insensitively. */
    extensions: readonly string[];
    /** Exact MIME types that also count. */
    mimeTypes?: readonly string[];
    /** MIME type prefixes that also count, e.g. 'image/'. */
    mimePrefixes?: readonly string[];
    /** File names with these extensions never count, whatever their MIME type says. */
    excludeExtensions?: readonly string[];
}

/** To add a category, add one entry here. The types update automatically. */
export const FILE_CATEGORY_RULES = {
    image: {
        extensions: IMAGE_EXTENSIONS,
        mimePrefixes: ['image/'],
        excludeExtensions: DESIGN_EXTENSIONS,
    },
    audio: { extensions: AUDIO_EXTENSIONS, mimePrefixes: ['audio/'] },
    video: { extensions: VIDEO_EXTENSIONS, mimePrefixes: ['video/'] },
    json: { extensions: JSON_EXTENSIONS, mimeTypes: ['application/json'] },
    lorepack: { extensions: ['.lorepack'] },
    zip: {
        extensions: ['.zip'],
        mimeTypes: ['application/zip', 'application/x-zip-compressed'],
    },
    text: {
        extensions: TEXT_EXTENSIONS,
        mimeTypes: [
            'text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values',
            'application/xml', 'text/xml', 'application/x-yaml', 'application/yaml',
            'application/toml',
        ],
    },
    code: {
        extensions: CODE_EXTENSIONS,
        mimeTypes: [
            'application/javascript', 'text/javascript', 'application/typescript',
            'text/typescript', 'text/tsx', 'text/jsx', 'application/x-python',
            'text/x-python', 'application/sql', 'application/x-sh', 'text/html', 'text/css',
        ],
    },
    document: {
        extensions: DOCUMENT_EXTENSIONS,
        mimeTypes: [
            'application/pdf', 'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
            'application/vnd.oasis.opendocument.text', 'application/rtf', 'text/rtf',
        ],
    },
    spreadsheet: {
        extensions: SPREADSHEET_EXTENSIONS,
        mimeTypes: [
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.oasis.opendocument.spreadsheet',
            'text/csv', 'text/tab-separated-values',
        ],
    },
    presentation: {
        extensions: PRESENTATION_EXTENSIONS,
        mimeTypes: [
            'application/vnd.ms-powerpoint',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'application/vnd.oasis.opendocument.presentation',
        ],
    },
    ebook: {
        extensions: EBOOK_EXTENSIONS,
        mimeTypes: ['application/epub+zip', 'application/x-mobipocket-ebook'],
    },
    subtitle: {
        extensions: SUBTITLE_EXTENSIONS,
        mimeTypes: ['text/vtt', 'application/x-subrip'],
    },
    font: { extensions: FONT_EXTENSIONS, mimePrefixes: ['font/'] },
    model3d: { extensions: MODEL_3D_EXTENSIONS, mimePrefixes: ['model/'] },
    design: { extensions: DESIGN_EXTENSIONS },
    archive: {
        extensions: ARCHIVE_EXTENSIONS,
        mimeTypes: [
            'application/zip', 'application/x-zip-compressed', 'application/vnd.rar',
            'application/x-rar-compressed', 'application/x-7z-compressed',
            'application/x-tar', 'application/gzip', 'application/x-bzip2',
            'application/x-xz', 'application/zstd',
        ],
    },
    config: { extensions: CONFIG_EXTENSIONS },
    database: { extensions: DATABASE_EXTENSIONS, mimeTypes: ['application/vnd.sqlite3'] },
} satisfies Record<string, FileCategoryRule>;

export type FileCategory = keyof typeof FILE_CATEGORY_RULES;

/** A named category, or a custom extension such as '.vrm'. */
export type AcceptedFileCategory = FileCategory | `.${string}`;

/** Matches against a real file name, so '#' and '?' are not treated as URL syntax. */
function fileNameHasExtension(fileName: string, extensions: readonly string[]): boolean {
    const lowerName = fileName.toLowerCase();
    return extensions.some(ext => {
        const normalizedExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
        return lowerName.endsWith(normalizedExt);
    });
}

export function isFileInCategory(file: Pick<File, 'name' | 'type'>, category: FileCategory): boolean {
    const rule: FileCategoryRule = FILE_CATEGORY_RULES[category];
    if (rule.excludeExtensions && fileNameHasExtension(file.name, rule.excludeExtensions)) {
        return false;
    }
    if (fileNameHasExtension(file.name, rule.extensions)) return true;

    const mime = file.type.toLowerCase().split(';')[0].trim();
    if (!mime) return false;
    return Boolean(
        rule.mimeTypes?.includes(mime) ||
        rule.mimePrefixes?.some(prefix => mime.startsWith(prefix)),
    );
}

export function isImageFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'image');
}

export function isAudioFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'audio');
}

export function isVideoFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'video');
}

export function isJsonFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'json');
}

export function isLorePackFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'lorepack');
}

export function isZipFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'zip');
}

export function isTextFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'text');
}

export function isCodeFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'code');
}

export function isDocumentFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'document');
}

export function isSpreadsheetFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'spreadsheet');
}

export function isPresentationFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'presentation');
}

export function isEbookFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'ebook');
}

export function isSubtitleFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'subtitle');
}

export function isFontFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'font');
}

export function isModel3dFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'model3d');
}

export function isDesignFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'design');
}

export function isArchiveFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'archive');
}

export function isConfigFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'config');
}

export function isDatabaseFile(file: Pick<File, 'name' | 'type'>): boolean {
    return isFileInCategory(file, 'database');
}

export function filterFilesByAcceptedTypes(
    files: readonly File[],
    acceptedTypes?: readonly AcceptedFileCategory[],
): File[] {
    if (!acceptedTypes || acceptedTypes.length === 0) {
        return [...files];
    }

    return files.filter(file =>
        acceptedTypes.some(type =>
            type.startsWith('.')
                ? fileNameHasExtension(file.name, [type])
                : isFileInCategory(file, type as FileCategory),
        ),
    );
}