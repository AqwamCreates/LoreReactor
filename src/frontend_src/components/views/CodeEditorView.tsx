// src/frontend_src/components/views/CodeEditorView.tsx

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Highlight, themes } from 'prism-react-renderer';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { ViewModeProps } from './types';
import type {
    Character,
    FileMessage,
    HistoryMessage,
    InteractionData,
    NarrationMessage,
    Profile,
    TextMessage,
    ToolPermissions,
} from '../../types';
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

const TERMINAL_TAB_PREFIX = 'term:';
const isTerminalTabId = (id: string | null | undefined): id is string =>
    Boolean(id && id.startsWith(TERMINAL_TAB_PREFIX));

// ─── Shared Character Terminal Bridge & Permission Gate ──────────────────────

export interface TerminalCommandExecutionResult {
    terminalId: string;
    terminalTitle: string;
    output: string;
    exitCode: number;
}

export interface RegisteredTerminalController {
    id: string;
    title: string;
    runExternalCommand: (
        command: string,
        actorName?: string,
    ) => Promise<{ output: string; exitCode: number }>;
}

const terminalControllers = new Map<string, RegisteredTerminalController>();
let activeTerminalControllerId: string | null = null;
let spawnTerminalHandler: (() => Promise<string> | string) | null = null;

export function registerTerminalController(controller: RegisteredTerminalController): () => void {
    terminalControllers.set(controller.id, controller);
    if (!activeTerminalControllerId) {
        activeTerminalControllerId = controller.id;
    }
    return () => {
        terminalControllers.delete(controller.id);
        if (activeTerminalControllerId === controller.id) {
            const firstRemaining = terminalControllers.keys().next().value ?? null;
            activeTerminalControllerId = firstRemaining;
        }
    };
}

export function setActiveTerminalControllerId(id: string | null): void {
    if (id && terminalControllers.has(id)) {
        activeTerminalControllerId = id;
    }
}

export function registerTerminalSpawner(spawner: (() => Promise<string> | string) | null): void {
    spawnTerminalHandler = spawner;
}

export function getOpenTerminalSummaries(): Array<{ id: string; title: string; isActive: boolean }> {
    return Array.from(terminalControllers.values()).map(c => ({
        id: c.id,
        title: c.title,
        isActive: c.id === activeTerminalControllerId,
    }));
}

/**
 * Verifies BOTH:
 * 1) The `shell` tool is enabled for the character (respecting Profile tristate `-1 | 0 | 1` and latest message `currentTools.shell` or `character.tools.shell`).
 * 2) The character is explicitly whitelisted by the user in `ToolPermissions` (and not blacklisted or expired).
 */
export function canCharacterUseShellTerminal(params: {
    character: Character | null | undefined;
    interactionData?: InteractionData | null;
    profile?: Profile | null;
    toolPermissions?: ToolPermissions | null;
    latestCharacterMessage?: HistoryMessage | null;
}): { allowed: boolean; reason?: string } {
    const {
        character,
        interactionData,
        profile,
        toolPermissions,
        latestCharacterMessage,
    } = params;

    if (!character) {
        return { allowed: false, reason: 'No character specified.' };
    }

    // 1. Check Profile-level tristate override (-1 = disabled for all, 0 = per-character, 1 = enabled for all)
    const effectiveProfile = profile ?? interactionData?.profile ?? null;
    const profileShellState = effectiveProfile?.tools?.shell ?? 0;

    if (profileShellState === -1) {
        return {
            allowed: false,
            reason: `The 'shell' tool is globally disabled in the active Profile.`,
        };
    }

    // 2. Check Character's active tool state (message-level `currentTools.shell` overrides `character.tools.shell`)
    const charHasShellEnabled =
        profileShellState === 1 ||
        Boolean(
            latestCharacterMessage?.currentTools?.shell ??
                character.tools?.shell,
        );

    if (!charHasShellEnabled) {
        return {
            allowed: false,
            reason: `${character.name} does not have the 'shell' tool activated.`,
        };
    }

    // 3. Check User Whitelist in ToolPermissions (`toolPermissions[character.id]?.shell` or `toolPermissions['*']?.shell`)
    if (!toolPermissions) {
        return {
            allowed: false,
            reason: `${character.name} is not whitelisted for 'shell' access (no ToolPermissions provided).`,
        };
    }

    const perm =
        toolPermissions[character.id]?.shell ??
        toolPermissions['*']?.shell ??
        toolPermissions['global']?.shell;

    if (!perm) {
        return {
            allowed: false,
            reason: `${character.name} is not whitelisted by the user for the 'shell' tool.`,
        };
    }

    if (perm.isBlacklisted) {
        return {
            allowed: false,
            reason: `${character.name} is blacklisted from using the 'shell' tool.`,
        };
    }

    const now = Date.now();
    if (perm.startTimestamp && now < perm.startTimestamp) {
        return {
            allowed: false,
            reason: `${character.name}'s 'shell' permission is not active yet.`,
        };
    }

    if (perm.expirationTimestamp !== undefined && now > perm.expirationTimestamp) {
        return {
            allowed: false,
            reason: `${character.name}'s 'shell' whitelist permission has expired.`,
        };
    }

    return { allowed: true };
}

/**
 * Executes a shell command on behalf of a character inside the user's currently active (or specified)
 * `@xterm/xterm` terminal tab, streaming the command & output live to the terminal UI and returning the output string.
 */
export async function executeCharacterShellCommand(params: {
    character: Character;
    command: string;
    targetTerminalId?: string;
    interactionData?: InteractionData | null;
    profile?: Profile | null;
    toolPermissions?: ToolPermissions | null;
    latestCharacterMessage?: HistoryMessage | null;
}): Promise<TerminalCommandExecutionResult> {
    const auth = canCharacterUseShellTerminal(params);
    if (!auth.allowed) {
        return {
            terminalId: 'none',
            terminalTitle: 'Permission Denied',
            output: `Permission denied: ${auth.reason}`,
            exitCode: 126,
        };
    }

    let controller: RegisteredTerminalController | undefined;

    if (params.targetTerminalId && terminalControllers.has(params.targetTerminalId)) {
        controller = terminalControllers.get(params.targetTerminalId);
    } else if (activeTerminalControllerId && terminalControllers.has(activeTerminalControllerId)) {
        controller = terminalControllers.get(activeTerminalControllerId);
    } else {
        const first = terminalControllers.values().next().value;
        if (first) {
            controller = first;
        }
    }

    // If no terminal tab is open yet, auto-spawn one if CodeEditorView registered a spawner
    if (!controller && spawnTerminalHandler) {
        const spawnedId = await Promise.resolve(spawnTerminalHandler());
        await new Promise(r => setTimeout(r, 40));
        controller =
            terminalControllers.get(spawnedId) ??
            terminalControllers.values().next().value;
    }

    if (!controller) {
        return {
            terminalId: 'none',
            terminalTitle: 'No Active Terminal',
            output: 'Error: No active terminal tab is open in Code Editor View.',
            exitCode: 1,
        };
    }

    const { output, exitCode } = await controller.runExternalCommand(
        params.command,
        params.character.name,
    );

    return {
        terminalId: controller.id,
        terminalTitle: controller.title,
        output,
        exitCode,
    };
}

/**
 * Resolves `--mono` from the document root into a concrete font-family list
 * because HTML5 Canvas (used internally by @xterm/xterm for cell metrics)
 * cannot parse CSS `var(--mono)` expressions.
 */
function resolveConcreteMonoFontFamily(): string {
    const fallback = "'JetBrains Mono', 'Cascadia Code', 'Cascadia Mono', 'Fira Code', Consolas, 'Courier New', monospace";
    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return fallback;
    }
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim();
    if (!raw || raw.includes('var(')) {
        return fallback;
    }
    return `${raw}, ${fallback}`;
}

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

/**
 * Maps a file path extension to a standard Prism language grammar identifier.
 */
const getPrismLanguage = (path: string | undefined): string => {
    if (!path) return 'tsx';
    const ext = path.split('.').pop()?.toLowerCase();
    const map: Record<string, string> = {
        ts: 'typescript',
        tsx: 'tsx',
        js: 'javascript',
        jsx: 'jsx',
        py: 'python',
        rs: 'rust',
        json: 'json',
        css: 'css',
        scss: 'scss',
        html: 'markup',
        xml: 'markup',
        svg: 'markup',
        md: 'markdown',
        lua: 'lua',
        cpp: 'cpp',
        c: 'c',
        cs: 'csharp',
        go: 'go',
        sh: 'bash',
        bash: 'bash',
        yml: 'yaml',
        yaml: 'yaml',
        sql: 'sql',
    };
    return (ext && map[ext]) || 'tsx';
};

/**
 * Maps standard Prism token types to standard IDE `.ce-tok-*` CSS classes.
 */
function resolvePrismTokenClass(types: string[], content: string): string {
    if (
        types.includes('comment') ||
        types.includes('prolog') ||
        types.includes('doctype') ||
        types.includes('cdata')
    ) {
        const trimmed = content.trim();
        if (
            types.includes('doc-comment') ||
            trimmed.startsWith('/**') ||
            trimmed.startsWith('///')
        ) {
            return 'ce-tok-jsdoc';
        }
        return 'ce-tok-comment';
    }
    if (
        types.includes('string') ||
        types.includes('char') ||
        types.includes('template-string') ||
        types.includes('attr-value') ||
        types.includes('regex')
    ) {
        return 'ce-tok-string';
    }
    if (
        types.includes('keyword') ||
        types.includes('atrule') ||
        types.includes('important') ||
        types.includes('directive')
    ) {
        return 'ce-tok-keyword';
    }
    if (types.includes('boolean') || types.includes('constant') || types.includes('builtin')) {
        return 'ce-tok-constant';
    }
    if (
        types.includes('class-name') ||
        types.includes('maybe-class-name') ||
        types.includes('namespace')
    ) {
        return 'ce-tok-type';
    }
    if (types.includes('function') || types.includes('method')) {
        return 'ce-tok-function';
    }
    if (
        types.includes('property') ||
        types.includes('attr-name') ||
        types.includes('selector') ||
        types.includes('parameter')
    ) {
        return 'ce-tok-property';
    }
    if (types.includes('number') || types.includes('unit')) {
        return 'ce-tok-number';
    }
    if (types.includes('decorator') || types.includes('annotation') || types.includes('symbol')) {
        return 'ce-tok-decorator';
    }
    if (types.includes('tag')) {
        return 'ce-tok-tag';
    }
    if (types.includes('operator') || types.includes('punctuation')) {
        return 'ce-tok-operator';
    }
    return '';
}

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface SearchMatchRange {
    start: number;
    end: number;
    line: number;
}

/**
 * Splits a single token string around any overlapping search matches so search highlights
 * render cleanly inside the Prism syntax-highlighted `<pre>` layer without shifting characters.
 */
function renderTokenWithSearchHighlights(
    tokenText: string,
    tokenStartOffset: number,
    cls: string,
    matches: SearchMatchRange[],
    activeMatchIdx: number,
    keyPrefix: string | number,
): React.ReactNode {
    if (!tokenText) return null;
    const tokenEndOffset = tokenStartOffset + tokenText.length;

    if (
        matches.length === 0 ||
        matches[matches.length - 1].end <= tokenStartOffset ||
        matches[0].start >= tokenEndOffset
    ) {
        return cls ? (
            <span key={keyPrefix} className={cls}>
                {tokenText}
            </span>
        ) : (
            <React.Fragment key={keyPrefix}>{tokenText}</React.Fragment>
        );
    }

    const pieces: React.ReactNode[] = [];
    let cursor = 0;

    for (let mIdx = 0; mIdx < matches.length; mIdx++) {
        const m = matches[mIdx];
        if (m.end <= tokenStartOffset) continue;
        if (m.start >= tokenEndOffset) break;

        const relStart = Math.max(0, m.start - tokenStartOffset);
        const relEnd = Math.min(tokenText.length, m.end - tokenStartOffset);

        if (relStart > cursor) {
            pieces.push(tokenText.slice(cursor, relStart));
        }
        if (relEnd > relStart) {
            const isCurrent = mIdx === activeMatchIdx;
            pieces.push(
                <mark
                    key={`${keyPrefix}-m-${mIdx}`}
                    className={`ce-search-hit ${isCurrent ? 'active' : ''}`}
                >
                    {tokenText.slice(relStart, relEnd)}
                </mark>,
            );
        }
        cursor = relEnd;
    }

    if (cursor < tokenText.length) {
        pieces.push(tokenText.slice(cursor));
    }

    return cls ? (
        <span key={keyPrefix} className={cls}>
            {pieces}
        </span>
    ) : (
        <React.Fragment key={keyPrefix}>{pieces}</React.Fragment>
    );
}

// ─── Persistent Background Browser Terminal Instance (@xterm/xterm) ──────────

interface TerminalSessionDescriptor {
    id: string;
    title: string;
    number: number;
}

interface BrowserTerminalPaneProps {
    session: TerminalSessionDescriptor;
    isActive: boolean;
    getFilesSnapshot: () => ActiveFileEntry[];
    getFileHistoriesSnapshot: () => Record<string, FileMessage[]>;
    onUpsertWorkspaceFile: (path: string, content: string) => void;
    onDeleteWorkspaceFile: (pathOrIndex: string) => boolean;
    onOpenWorkspaceFile: (fileIndex: string) => void;
    onCloseTerminalTab: (tabId: string) => void;
    onRunningChange: (tabId: string, isRunning: boolean) => void;
}

const BrowserTerminalPane = React.memo(function BrowserTerminalPane({
    session,
    isActive,
    getFilesSnapshot,
    getFileHistoriesSnapshot,
    onUpsertWorkspaceFile,
    onDeleteWorkspaceFile,
    onOpenWorkspaceFile,
    onCloseTerminalTab,
    onRunningChange,
}: BrowserTerminalPaneProps) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const termRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);

    const callbacksRef = useRef({
        getFilesSnapshot,
        getFileHistoriesSnapshot,
        onUpsertWorkspaceFile,
        onDeleteWorkspaceFile,
        onOpenWorkspaceFile,
        onCloseTerminalTab,
        onRunningChange,
    });
    useEffect(() => {
        callbacksRef.current = {
            getFilesSnapshot,
            getFileHistoriesSnapshot,
            onUpsertWorkspaceFile,
            onDeleteWorkspaceFile,
            onOpenWorkspaceFile,
            onCloseTerminalTab,
            onRunningChange,
        };
    });

    useEffect(() => {
        const container = hostRef.current;
        if (!container) return;

        const resolvedFontFamily = resolveConcreteMonoFontFamily();

        const term = new Terminal({
            cursorBlink: true,
            cursorStyle: 'block',
            fontFamily: resolvedFontFamily,
            fontSize: 14,
            lineHeight: 1.45,
            letterSpacing: 0,
            fontWeight: '400',
            fontWeightBold: '600',
            minimumContrastRatio: 4.5,
            scrollback: 5000,
            convertEol: true,
            theme: {
                background: '#0d0f17',
                foreground: '#f1f5f9',
                cursor: '#818cf8',
                cursorAccent: '#0d0f17',
                selectionBackground: 'rgba(99, 102, 241, 0.35)',
                black: '#1e293b',
                red: '#f87171',
                green: '#4ade80',
                yellow: '#facc15',
                blue: '#60a5fa',
                magenta: '#c084fc',
                cyan: '#38bdf8',
                white: '#f8fafc',
                brightBlack: '#94a3b8',
                brightRed: '#fca5a5',
                brightGreen: '#86efac',
                brightYellow: '#fde047',
                brightBlue: '#93c5fd',
                brightMagenta: '#d8b4fe',
                brightCyan: '#7dd3fc',
                brightWhite: '#ffffff',
            },
        });

        const fitAddon = new FitAddon();
        term.loadAddon(fitAddon);
        term.open(container);

        try {
            fitAddon.fit();
        } catch {
            // Ignore initial hidden fit
        }

        termRef.current = term;
        fitAddonRef.current = fitAddon;

        let cwd = '/workspace';
        let inputBuffer = '';
        let cursorOffset = 0;
        const history: string[] = [];
        let historyIdx = -1;
        let isRunningJob = false;
        let activeAbortController: AbortController | null = null;
        const envVars: Record<string, string> = {
            USER: 'developer',
            SHELL: '/bin/wsh',
            TERM: 'xterm-256color',
        };

        const stripAnsi = (str: string) =>
            str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');

        const writePrompt = () => {
            term.write(`\r\n\x1b[1;32mdeveloper@workspace\x1b[0m:\x1b[1;34m${cwd}\x1b[0m$ `);
        };

        /**
         * Redraws the current input line while hiding the hardware cursor (\x1b[?25l ... \x1b[?25h)
         * so the indigo block cursor NEVER flashes on the first character of the line!
         */
        const refreshInputLine = (newBuffer: string, newCursor = newBuffer.length) => {
            let seq = '\x1b[?25l';
            if (cursorOffset > 0) {
                seq += `\x1b[${cursorOffset}D`;
            }
            seq += '\x1b[K';
            seq += newBuffer;
            const moveLeft = newBuffer.length - newCursor;
            if (moveLeft > 0) {
                seq += `\x1b[${moveLeft}D`;
            }
            seq += '\x1b[?25h';
            term.write(seq);
            inputBuffer = newBuffer;
            cursorOffset = newCursor;
        };

        term.writeln(
            `\x1b[1;36m✦ Browser Workspace Terminal (${session.title})\x1b[0m — Zero-Backend In-Browser Shell`,
        );
        term.writeln(
            `\x1b[90mType \x1b[1;33mhelp\x1b[90m for commands (including \x1b[1;33mlog\x1b[90m, \x1b[1;33mdiff\x1b[90m, \x1b[1;33mcheckout\x1b[90m for fileHistories).\x1b[0m`,
        );
        writePrompt();

        const resolveWorkspaceFile = (target: string): ActiveFileEntry | undefined => {
            const cleaned = target.replace(/^\.?\//, '').trim();
            const list = callbacksRef.current.getFilesSnapshot();
            return (
                list.find(f => `#${f.fileIndex}` === cleaned || f.fileIndex === cleaned) ??
                list.find(f => f.path === target || f.path === cleaned) ??
                list.find(f => getFileBaseName(f.path) === cleaned)
            );
        };

        const resolveHistoryKey = (target: string): { key: string; entries: FileMessage[] } | undefined => {
            const cleaned = target.replace(/^\.?\//, '').replace(/^#/, '').trim();
            const histories = callbacksRef.current.getFileHistoriesSnapshot();
            if (histories[cleaned] && histories[cleaned].length > 0) {
                return { key: cleaned, entries: histories[cleaned] };
            }
            for (const [k, entries] of Object.entries(histories)) {
                if (!Array.isArray(entries) || entries.length === 0) continue;
                const lastNamed = [...entries].reverse().find(e => e.path && e.path.trim() !== '');
                if (
                    lastNamed &&
                    (lastNamed.path === target ||
                        lastNamed.path === cleaned ||
                        getFileBaseName(lastNamed.path) === cleaned)
                ) {
                    return { key: k, entries };
                }
            }
            return undefined;
        };

        const executeCommandLine = async (
            rawLine: string,
            externalActorName?: string,
        ): Promise<{ output: string; exitCode: number }> => {
            const trimmed = rawLine.trim();
            if (!trimmed) {
                writePrompt();
                return { output: '', exitCode: 0 };
            }

            if (!externalActorName) {
                history.push(trimmed);
                historyIdx = history.length;
            }

            let commandPart = trimmed;
            let redirectFile: string | null = null;
            let appendRedirect = false;
            const redirMatch = trimmed.match(/^(.*?)\s*(>>|>)\s*([^\s>]+)$/);
            if (redirMatch) {
                commandPart = redirMatch[1].trim();
                appendRedirect = redirMatch[2] === '>>';
                redirectFile = redirMatch[3].trim();
            }

            const segments = commandPart
                .split(/\s*(?:&&|;)\s*/)
                .map(s => s.trim())
                .filter(Boolean);

            const abortCtrl = new AbortController();
            activeAbortController = abortCtrl;
            isRunningJob = true;
            callbacksRef.current.onRunningChange(session.id, true);

            let capturedOutput = '';
            const plainLogBuffer: string[] = [];
            let exitCode = 0;

            const outPrintln = (text = '') => {
                plainLogBuffer.push(stripAnsi(text));
                if (redirectFile) {
                    capturedOutput += `${stripAnsi(text)}\n`;
                } else {
                    term.writeln(text);
                }
            };

            try {
                for (const seg of segments) {
                    if (abortCtrl.signal.aborted) break;
                    const tokens = seg.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
                    const args = tokens.map(t => t.replace(/^["']|["']$/g, ''));
                    const cmd = (args[0] || '').toLowerCase();
                    const rest = args.slice(1);

                    switch (cmd) {
                        case 'help': {
                            outPrintln('\x1b[1;36mAvailable In-Browser Workspace Commands:\x1b[0m');
                            outPrintln('  \x1b[1;33mls\x1b[0m [-l]                    List active workspace files, line counts & sizes');
                            outPrintln('  \x1b[1;33mlog\x1b[0m [file|#id]             Inspect revision history in interactionData.fileHistories');
                            outPrintln('  \x1b[1;33mdiff\x1b[0m <file|#id> [rA] [rB]  Diff file revisions in interactionData.fileHistories');
                            outPrintln('  \x1b[1;33mcheckout\x1b[0m <file|#id> <rev>  Restore a file to revision rN from fileHistories');
                            outPrintln('  \x1b[1;33mcat\x1b[0m <file|#id>             Print file contents');
                            outPrintln('  \x1b[1;33mhead\x1b[0m / \x1b[1;33mtail\x1b[0m [-n N] <file>  Print first or last N lines of a file');
                            outPrintln('  \x1b[1;33mgrep\x1b[0m [-i] <pat> [file]     Search text across workspace files');
                            outPrintln('  \x1b[1;33mwc\x1b[0m <file>                  Count lines, words, and bytes');
                            outPrintln('  \x1b[1;33mtouch\x1b[0m <path>               Create a new workspace file');
                            outPrintln('  \x1b[1;33mwrite\x1b[0m <path> <text>        Write or overwrite text to a workspace file');
                            outPrintln('  \x1b[1;33mcp\x1b[0m / \x1b[1;33mmv\x1b[0m / \x1b[1;33mrm\x1b[0m              Copy, rename/move, or delete workspace files');
                            outPrintln('  \x1b[1;33mopen\x1b[0m <file|#id>            Open file in Code Editor tab');
                            outPrintln('  \x1b[1;33mnode\x1b[0m / \x1b[1;33mjs\x1b[0m <file|-e ..>     Execute JS file or expression in-browser');
                            outPrintln('  \x1b[1;33msleep\x1b[0m <seconds>            Run background timer (test background tabs!)');
                            outPrintln('  \x1b[1;33mclear\x1b[0m / \x1b[1;33mhistory\x1b[0m / \x1b[1;33mexit\x1b[0m     Clear screen, view history, or close tab');
                            break;
                        }
                        case 'log': {
                            const histories = callbacksRef.current.getFileHistoriesSnapshot();
                            const targetArg = rest[0];
                            if (!targetArg) {
                                const keys = Object.keys(histories).sort(
                                    (a, b) => (Number.parseInt(a, 10) || 0) - (Number.parseInt(b, 10) || 0),
                                );
                                if (keys.length === 0) {
                                    outPrintln('\x1b[90m(no fileHistories recorded in interactionData)\x1b[0m');
                                    break;
                                }
                                outPrintln('\x1b[1;36mWorkspace fileHistories Summary:\x1b[0m');
                                for (const k of keys) {
                                    const list = histories[k] || [];
                                    if (list.length === 0) continue;
                                    const latest = list[list.length - 1];
                                    const lastNamed = [...list].reverse().find(e => e.path && e.path.trim() !== '');
                                    const isDeleted = !latest.path || latest.path.trim() === '';
                                    const statusBadge = isDeleted
                                        ? '\x1b[31m[DELETED]\x1b[0m'
                                        : '\x1b[32m[ACTIVE]\x1b[0m ';
                                    outPrintln(
                                        `  \x1b[1;36m#${k.padEnd(3)}\x1b[0m ${statusBadge} ${String(list.length).padStart(2)} rev(s)  \x1b[1;37m${lastNamed?.path || '(unnamed)'}\x1b[0m`,
                                    );
                                }
                                outPrintln('\x1b[90mTip: Run \x1b[1;33mlog <#id|file>\x1b[90m to inspect individual revisions.\x1b[0m');
                                break;
                            }

                            const resolved = resolveHistoryKey(targetArg);
                            if (!resolved) {
                                exitCode = 1;
                                outPrintln(`\x1b[31mlog: '${targetArg}': No matching entry in fileHistories\x1b[0m`);
                                break;
                            }
                            const { key, entries } = resolved;
                            const lastNamed = [...entries].reverse().find(e => e.path && e.path.trim() !== '');
                            outPrintln(
                                `\x1b[1;36mRevision History for #${key} (${lastNamed?.path || 'file'}):\x1b[0m`,
                            );
                            entries.forEach((rev, idx) => {
                                const revNum = idx + 1;
                                const isLatest = idx === entries.length - 1;
                                const isDeletion = !rev.path || rev.path.trim() === '';
                                const ts = rev.lastUpdatedTimestamp || rev.firstCreatedTimestamp;
                                const dateStr = ts ? new Date(ts).toLocaleTimeString() : 'n/a';
                                const bytes = new Blob([rev.content ?? '']).size;
                                const lineCount = rev.content ? rev.content.split('\n').length : 0;
                                const tag = isDeletion
                                    ? '\x1b[31mDELETED\x1b[0m'
                                    : `${String(bytes).padStart(6)}B  ${String(lineCount).padStart(4)}L  path=${rev.path}`;
                                outPrintln(
                                    `  \x1b[1;33mr${revNum}\x1b[0m${isLatest ? ' \x1b[32m(HEAD)\x1b[0m' : '       '}  \x1b[90m${dateStr}\x1b[0m  ${tag}`,
                                );
                            });
                            break;
                        }
                        case 'diff': {
                            const targetArg = rest[0];
                            if (!targetArg) {
                                exitCode = 1;
                                outPrintln('\x1b[31mdiff: usage: diff <file|#id> [revA] [revB]\x1b[0m');
                                break;
                            }
                            const resolved = resolveHistoryKey(targetArg);
                            if (!resolved || resolved.entries.length === 0) {
                                exitCode = 1;
                                outPrintln(`\x1b[31mdiff: '${targetArg}': No history found\x1b[0m`);
                                break;
                            }
                            const { key, entries } = resolved;
                            if (entries.length < 2 && !rest[1]) {
                                outPrintln(
                                    `\x1b[90mFile #${key} only has 1 revision (r1) in fileHistories — no previous revision to diff against.\x1b[0m`,
                                );
                                break;
                            }
                            const parseRev = (arg: string | undefined, fallbackIdx: number) => {
                                if (!arg) return fallbackIdx;
                                const n = Number.parseInt(arg.replace(/^r/i, ''), 10);
                                return Number.isFinite(n)
                                    ? Math.max(0, Math.min(entries.length - 1, n - 1))
                                    : fallbackIdx;
                            };
                            const idxA = rest[2]
                                ? parseRev(rest[1], Math.max(0, entries.length - 2))
                                : Math.max(0, entries.length - 2);
                            const idxB = rest[2]
                                ? parseRev(rest[2], entries.length - 1)
                                : parseRev(rest[1], entries.length - 1);

                            const revA = entries[idxA];
                            const revB = entries[idxB];
                            const diff = computeLineDiff(revA?.content ?? '', revB?.content ?? '');
                            outPrintln(
                                `\x1b[1;36mDiff #${key}: r${idxA + 1} -> r${idxB + 1}\x1b[0m (\x1b[32m+${diff.added}\x1b[0m / \x1b[31m-${diff.removed}\x1b[0m)`,
                            );
                            if (diff.identical) {
                                outPrintln('\x1b[90m(Revisions are identical)\x1b[0m');
                            } else {
                                for (const row of diff.lines) {
                                    if (row.type === 'add') {
                                        outPrintln(
                                            `\x1b[32m+ ${String(row.newLineNum ?? '').padStart(4)} | ${row.text}\x1b[0m`,
                                        );
                                    } else if (row.type === 'del') {
                                        outPrintln(
                                            `\x1b[31m- ${String(row.oldLineNum ?? '').padStart(4)} | ${row.text}\x1b[0m`,
                                        );
                                    }
                                }
                            }
                            break;
                        }
                        case 'checkout': {
                            const [targetArg, revArg] = rest;
                            if (!targetArg || !revArg) {
                                exitCode = 1;
                                outPrintln('\x1b[31mcheckout: usage: checkout <file|#id> <rN>\x1b[0m');
                                break;
                            }
                            const resolved = resolveHistoryKey(targetArg);
                            if (!resolved) {
                                exitCode = 1;
                                outPrintln(`\x1b[31mcheckout: '${targetArg}': No history found\x1b[0m`);
                                break;
                            }
                            const revNum = Number.parseInt(revArg.replace(/^r/i, ''), 10);
                            if (!Number.isFinite(revNum) || revNum < 1 || revNum > resolved.entries.length) {
                                exitCode = 1;
                                outPrintln(
                                    `\x1b[31mcheckout: invalid revision '${revArg}' (available: r1..r${resolved.entries.length})\x1b[0m`,
                                );
                                break;
                            }
                            const chosen = resolved.entries[revNum - 1];
                            const fallbackPath =
                                chosen.path ||
                                [...resolved.entries].reverse().find(e => e.path && e.path.trim() !== '')?.path;
                            if (!fallbackPath) {
                                exitCode = 1;
                                outPrintln('\x1b[31mcheckout: target revision has no valid file path\x1b[0m');
                                break;
                            }
                            callbacksRef.current.onUpsertWorkspaceFile(fallbackPath, chosen.content ?? '');
                            outPrintln(
                                `\x1b[32m✓ Restored #${resolved.key} (${fallbackPath}) to revision r${revNum}\x1b[0m`,
                            );
                            break;
                        }
                        case 'clear':
                        case 'cls': {
                            term.clear();
                            break;
                        }
                        case 'pwd': {
                            outPrintln(cwd);
                            break;
                        }
                        case 'cd': {
                            const target = rest[0] || '/workspace';
                            if (target === '..') {
                                const parts = cwd.split('/').filter(Boolean);
                                parts.pop();
                                cwd = '/' + parts.join('/') || '/workspace';
                            } else if (target.startsWith('/')) {
                                cwd = target;
                            } else {
                                cwd = `${cwd.replace(/\/$/, '')}/${target}`;
                            }
                            break;
                        }
                        case 'whoami': {
                            outPrintln(externalActorName || envVars.USER);
                            break;
                        }
                        case 'date': {
                            outPrintln(new Date().toString());
                            break;
                        }
                        case 'echo': {
                            const expanded = rest
                                .join(' ')
                                .replace(/\$([A-Za-z_]\w*)/g, (_, k) => envVars[k] ?? '');
                            outPrintln(expanded);
                            break;
                        }
                        case 'export': {
                            for (const pair of rest) {
                                const eq = pair.indexOf('=');
                                if (eq !== -1) {
                                    envVars[pair.slice(0, eq)] = pair.slice(eq + 1);
                                }
                            }
                            break;
                        }
                        case 'env': {
                            Object.entries(envVars).forEach(([k, v]) => outPrintln(`${k}=${v}`));
                            break;
                        }
                        case 'history': {
                            history.forEach((h, i) => outPrintln(`  ${i + 1}  ${h}`));
                            break;
                        }
                        case 'ls':
                        case 'dir': {
                            const files = callbacksRef.current.getFilesSnapshot();
                            const longFmt = rest.includes('-l') || rest.includes('-la') || rest.includes('-al');
                            if (files.length === 0) {
                                outPrintln('\x1b[90m(empty workspace)\x1b[0m');
                            } else if (longFmt) {
                                for (const f of files) {
                                    const size = new Blob([f.content ?? '']).size;
                                    const linesCount = f.content ? f.content.split('\n').length : 0;
                                    outPrintln(
                                        `\x1b[1;36m#${f.fileIndex.padEnd(3)}\x1b[0m ${String(size).padStart(7)}B  ${String(
                                            linesCount,
                                        ).padStart(5)}L  \x1b[1;37m${f.path}\x1b[0m`,
                                    );
                                }
                            } else {
                                outPrintln(
                                    files
                                        .map(f => `\x1b[1;36m[#${f.fileIndex}]\x1b[0m ${getFileBaseName(f.path)}`)
                                        .join('   '),
                                );
                            }
                            break;
                        }
                        case 'cat': {
                            if (rest.length === 0) {
                                exitCode = 1;
                                outPrintln('\x1b[31mcat: missing file operand\x1b[0m');
                                break;
                            }
                            for (const target of rest) {
                                const entry = resolveWorkspaceFile(target);
                                if (!entry) {
                                    exitCode = 1;
                                    outPrintln(`\x1b[31mcat: ${target}: No such workspace file\x1b[0m`);
                                } else {
                                    outPrintln(entry.content);
                                }
                            }
                            break;
                        }
                        case 'head':
                        case 'tail': {
                            let count = 10;
                            const fileArgs: string[] = [];
                            for (let i = 0; i < rest.length; i++) {
                                if (rest[i] === '-n' && rest[i + 1]) {
                                    count = Math.max(1, Number.parseInt(rest[i + 1], 10) || 10);
                                    i++;
                                } else if (/^-\d+$/.test(rest[i])) {
                                    count = Math.max(1, Number.parseInt(rest[i].slice(1), 10) || 10);
                                } else {
                                    fileArgs.push(rest[i]);
                                }
                            }
                            const target = fileArgs[0];
                            const entry = target ? resolveWorkspaceFile(target) : undefined;
                            if (!entry) {
                                exitCode = 1;
                                outPrintln(`\x1b[31m${cmd}: ${target || ''}: No such workspace file\x1b[0m`);
                            } else {
                                const allLines = entry.content.split('\n');
                                const slice =
                                    cmd === 'head' ? allLines.slice(0, count) : allLines.slice(-count);
                                outPrintln(slice.join('\n'));
                            }
                            break;
                        }
                        case 'wc': {
                            const target = rest.find(r => !r.startsWith('-'));
                            const entry = target ? resolveWorkspaceFile(target) : undefined;
                            if (!entry) {
                                exitCode = 1;
                                outPrintln(`\x1b[31mwc: ${target || ''}: No such workspace file\x1b[0m`);
                            } else {
                                const l = entry.content ? entry.content.split('\n').length : 0;
                                const w = entry.content.trim() ? entry.content.trim().split(/\s+/).length : 0;
                                const b = new Blob([entry.content]).size;
                                outPrintln(`  ${l} lines   ${w} words   ${b} bytes  ${entry.path}`);
                            }
                            break;
                        }
                        case 'grep': {
                            const ignoreCase = rest.includes('-i');
                            const positional = rest.filter(r => !r.startsWith('-'));
                            const pattern = positional[0];
                            const fileFilter = positional[1];
                            if (!pattern) {
                                exitCode = 1;
                                outPrintln('\x1b[31mgrep: usage: grep [-i] <pattern> [file]\x1b[0m');
                                break;
                            }
                            const re = new RegExp(pattern, ignoreCase ? 'gi' : 'g');
                            const allFiles = callbacksRef.current.getFilesSnapshot();
                            const targets = fileFilter
                                ? allFiles.filter(
                                      f =>
                                          f.path.includes(fileFilter) ||
                                          `#${f.fileIndex}` === fileFilter,
                                  )
                                : allFiles;
                            let matchTotal = 0;
                            for (const f of targets) {
                                if (!isTextFileEntry(f.path, f.content)) continue;
                                const fLines = f.content.split('\n');
                                fLines.forEach((lineText, idx) => {
                                    re.lastIndex = 0;
                                    if (re.test(lineText)) {
                                        matchTotal++;
                                        const highlighted = lineText.replace(
                                            re,
                                            m => `\x1b[1;33m${m}\x1b[0m`,
                                        );
                                        outPrintln(
                                            `\x1b[35m${getFileBaseName(f.path)}\x1b[0m:\x1b[32m${
                                                idx + 1
                                            }\x1b[0m: ${highlighted}`,
                                        );
                                    }
                                });
                            }
                            if (matchTotal === 0) {
                                outPrintln('\x1b[90m(no matches)\x1b[0m');
                            }
                            break;
                        }
                        case 'touch': {
                            const targetPath = rest[0];
                            if (!targetPath) {
                                exitCode = 1;
                                outPrintln('\x1b[31mtouch: missing file operand\x1b[0m');
                                break;
                            }
                            const existing = resolveWorkspaceFile(targetPath);
                            callbacksRef.current.onUpsertWorkspaceFile(
                                existing ? existing.path : targetPath,
                                existing ? existing.content : '',
                            );
                            outPrintln(`\x1b[32m✓ Touched ${existing ? existing.path : targetPath}\x1b[0m`);
                            break;
                        }
                        case 'write': {
                            const targetPath = rest[0];
                            const content = rest.slice(1).join(' ');
                            if (!targetPath) {
                                exitCode = 1;
                                outPrintln('\x1b[31mwrite: usage: write <path> <content>\x1b[0m');
                                break;
                            }
                            const existing = resolveWorkspaceFile(targetPath);
                            callbacksRef.current.onUpsertWorkspaceFile(
                                existing ? existing.path : targetPath,
                                content,
                            );
                            outPrintln(`\x1b[32m✓ Wrote ${content.length} chars to ${targetPath}\x1b[0m`);
                            break;
                        }
                        case 'cp': {
                            const [src, dest] = rest;
                            if (!src || !dest) {
                                exitCode = 1;
                                outPrintln('\x1b[31mcp: usage: cp <source> <destination>\x1b[0m');
                                break;
                            }
                            const entry = resolveWorkspaceFile(src);
                            if (!entry) {
                                exitCode = 1;
                                outPrintln(`\x1b[31mcp: cannot stat '${src}': No such file\x1b[0m`);
                            } else {
                                callbacksRef.current.onUpsertWorkspaceFile(dest, entry.content);
                                outPrintln(`\x1b[32m✓ Copied ${entry.path} -> ${dest}\x1b[0m`);
                            }
                            break;
                        }
                        case 'mv': {
                            const [src, dest] = rest;
                            if (!src || !dest) {
                                exitCode = 1;
                                outPrintln('\x1b[31mmv: usage: mv <source> <destination>\x1b[0m');
                                break;
                            }
                            const entry = resolveWorkspaceFile(src);
                            if (!entry) {
                                exitCode = 1;
                                outPrintln(`\x1b[31mmv: cannot stat '${src}': No such file\x1b[0m`);
                            } else {
                                callbacksRef.current.onUpsertWorkspaceFile(dest, entry.content);
                                callbacksRef.current.onDeleteWorkspaceFile(entry.fileIndex);
                                outPrintln(`\x1b[32m✓ Moved ${entry.path} -> ${dest}\x1b[0m`);
                            }
                            break;
                        }
                        case 'rm': {
                            const target = rest.find(r => !r.startsWith('-'));
                            if (!target) {
                                exitCode = 1;
                                outPrintln('\x1b[31mrm: missing operand\x1b[0m');
                                break;
                            }
                            const ok = callbacksRef.current.onDeleteWorkspaceFile(target);
                            if (ok) {
                                outPrintln(`\x1b[32m✓ Removed ${target}\x1b[0m`);
                            } else {
                                exitCode = 1;
                                outPrintln(`\x1b[31mrm: cannot remove '${target}': No such file\x1b[0m`);
                            }
                            break;
                        }
                        case 'open':
                        case 'code': {
                            const target = rest[0];
                            const entry = target ? resolveWorkspaceFile(target) : undefined;
                            if (!entry) {
                                exitCode = 1;
                                outPrintln(`\x1b[31mopen: ${target || ''}: No such workspace file\x1b[0m`);
                            } else {
                                callbacksRef.current.onOpenWorkspaceFile(entry.fileIndex);
                                outPrintln(`\x1b[32m✓ Opened ${entry.path} (#${entry.fileIndex})\x1b[0m`);
                            }
                            break;
                        }
                        case 'node':
                        case 'js': {
                            let codeToRun = '';
                            if (rest[0] === '-e' || rest[0] === '--eval') {
                                codeToRun = rest.slice(1).join(' ');
                            } else if (rest[0]) {
                                const entry = resolveWorkspaceFile(rest[0]);
                                if (entry) {
                                    codeToRun = entry.content;
                                } else {
                                    codeToRun = rest.join(' ');
                                }
                            }
                            if (!codeToRun) {
                                exitCode = 1;
                                outPrintln('\x1b[31mUsage: node <file.js> or node -e "<js expression>"\x1b[0m');
                                break;
                            }
                            try {
                                const customConsole = {
                                    log: (...a: any[]) =>
                                        outPrintln(
                                            a
                                                .map(x =>
                                                    typeof x === 'object' ? JSON.stringify(x, null, 2) : String(x),
                                                )
                                                .join(' '),
                                        ),
                                    warn: (...a: any[]) =>
                                        outPrintln(`\x1b[33m${a.map(String).join(' ')}\x1b[0m`),
                                    error: (...a: any[]) =>
                                        outPrintln(`\x1b[31m${a.map(String).join(' ')}\x1b[0m`),
                                };
                                const fn = new Function('console', 'files', `"use strict";\n${codeToRun}`);
                                const result = await Promise.resolve(
                                    fn(customConsole, callbacksRef.current.getFilesSnapshot()),
                                );
                                if (result !== undefined) {
                                    outPrintln(
                                        `\x1b[36m${
                                            typeof result === 'object'
                                                ? JSON.stringify(result, null, 2)
                                                : String(result)
                                        }\x1b[0m`,
                                    );
                                }
                            } catch (err: any) {
                                exitCode = 1;
                                outPrintln(`\x1b[31m${err?.stack || err?.message || String(err)}\x1b[0m`);
                            }
                            break;
                        }
                        case 'sleep': {
                            const secs = Math.min(3600, Math.max(0.1, Number.parseFloat(rest[0] || '1') || 1));
                            outPrintln(
                                `\x1b[90m[Running in ${session.title} for ${secs}s... switch tabs freely or press Ctrl+C to abort]\x1b[0m`,
                            );
                            await new Promise<void>((resolve, reject) => {
                                const timer = setTimeout(resolve, secs * 1000);
                                abortCtrl.signal.addEventListener(
                                    'abort',
                                    () => {
                                        clearTimeout(timer);
                                        reject(new Error('Interrupted'));
                                    },
                                    { once: true },
                                );
                            });
                            outPrintln(`\x1b[32m✓ Sleep (${secs}s) completed in ${session.title}.\x1b[0m`);
                            break;
                        }
                        case 'exit': {
                            callbacksRef.current.onCloseTerminalTab(session.id);
                            return { output: 'Terminal closed.', exitCode: 0 };
                        }
                        default: {
                            exitCode = 127;
                            outPrintln(
                                `\x1b[31mwsh: command not found: ${cmd}\x1b[0m (type \x1b[1;33mhelp\x1b[0m for available commands)`,
                            );
                            break;
                        }
                    }
                }

                if (redirectFile && !abortCtrl.signal.aborted) {
                    const existing = resolveWorkspaceFile(redirectFile);
                    const targetPath = existing ? existing.path : redirectFile;
                    const nextContent =
                        appendRedirect && existing
                            ? `${existing.content}${capturedOutput}`
                            : capturedOutput.replace(/\n$/, '');
                    callbacksRef.current.onUpsertWorkspaceFile(targetPath, nextContent);
                    term.writeln(`\x1b[32m✓ Redirected output to ${targetPath}\x1b[0m`);
                    plainLogBuffer.push(`Redirected output to ${targetPath}`);
                }
            } catch (err: any) {
                exitCode = 130;
                if (err?.message === 'Interrupted') {
                    term.writeln('\x1b[33m^C\x1b[0m');
                    plainLogBuffer.push('^C');
                } else {
                    term.writeln(`\x1b[31mError: ${err?.message || String(err)}\x1b[0m`);
                    plainLogBuffer.push(`Error: ${err?.message || String(err)}`);
                }
            } finally {
                isRunningJob = false;
                activeAbortController = null;
                callbacksRef.current.onRunningChange(session.id, false);
                writePrompt();
                if (inputBuffer) {
                    term.write(inputBuffer);
                }
            }

            return {
                output: plainLogBuffer.join('\n').trim(),
                exitCode,
            };
        };

        // Register this terminal session in the shared bridge so whitelisted characters with `tools.shell` can use it!
        const unregisterBridge = registerTerminalController({
            id: session.id,
            title: session.title,
            runExternalCommand: async (command: string, actorName?: string) => {
                const actorLabel = actorName || 'character';
                term.write(
                    `\r\x1b[K\x1b[1;35m🤖 [${actorLabel}@workspace\x1b[0m:\x1b[1;34m${cwd}\x1b[1;35m]\x1b[0m$ ${command}\r\n`,
                );
                return executeCommandLine(command, actorLabel);
            },
        });

        const disposable = term.onData(data => {
            if (data === '\x03') {
                if (isRunningJob && activeAbortController) {
                    activeAbortController.abort();
                } else {
                    term.write('^C');
                    inputBuffer = '';
                    cursorOffset = 0;
                    writePrompt();
                }
                return;
            }

            if (data === '\x0c') {
                term.clear();
                return;
            }

            if (isRunningJob) return;

            if (data === '\r') {
                const lineToRun = inputBuffer;
                inputBuffer = '';
                cursorOffset = 0;
                term.write('\r\n');
                void executeCommandLine(lineToRun);
                return;
            }

            // Backspace: fast-path at end of line so the cursor never jumps back to column 0!
            if (data === '\x7f') {
                if (cursorOffset > 0) {
                    if (cursorOffset === inputBuffer.length) {
                        inputBuffer = inputBuffer.slice(0, -1);
                        cursorOffset--;
                        term.write('\b \b');
                    } else {
                        const nextBuf =
                            inputBuffer.slice(0, cursorOffset - 1) + inputBuffer.slice(cursorOffset);
                        refreshInputLine(nextBuf, cursorOffset - 1);
                    }
                }
                return;
            }

            if (data === '\x1b[A') {
                if (history.length > 0 && historyIdx > 0) {
                    historyIdx--;
                    refreshInputLine(history[historyIdx]);
                }
                return;
            }

            if (data === '\x1b[B') {
                if (historyIdx < history.length - 1) {
                    historyIdx++;
                    refreshInputLine(history[historyIdx]);
                } else {
                    historyIdx = history.length;
                    refreshInputLine('');
                }
                return;
            }

            if (data === '\x1b[D') {
                if (cursorOffset > 0) {
                    cursorOffset--;
                    term.write(data);
                }
                return;
            }

            if (data === '\x1b[C') {
                if (cursorOffset < inputBuffer.length) {
                    cursorOffset++;
                    term.write(data);
                }
                return;
            }

            if (data === '\t') {
                const words = inputBuffer.slice(0, cursorOffset).split(/\s+/);
                const partial = words[words.length - 1] || '';
                if (partial) {
                    const files = callbacksRef.current.getFilesSnapshot();
                    const match = files.find(f =>
                        getFileBaseName(f.path).toLowerCase().startsWith(partial.toLowerCase()),
                    );
                    if (match) {
                        const baseName = getFileBaseName(match.path);
                        const completion = baseName.slice(partial.length);
                        if (completion) {
                            if (cursorOffset === inputBuffer.length) {
                                inputBuffer += completion;
                                cursorOffset += completion.length;
                                term.write(completion);
                            } else {
                                const nextBuf =
                                    inputBuffer.slice(0, cursorOffset) +
                                    completion +
                                    inputBuffer.slice(cursorOffset);
                                refreshInputLine(nextBuf, cursorOffset + completion.length);
                            }
                        }
                    }
                }
                return;
            }

            // Printable characters: fast-path when typing at the end of the line so the cursor NEVER flashes at column 0!
            if (data >= ' ' && !data.startsWith('\x1b')) {
                const clean = data.replace(/[\r\n]+/g, ' ');
                if (cursorOffset === inputBuffer.length) {
                    inputBuffer += clean;
                    cursorOffset += clean.length;
                    term.write(clean);
                } else {
                    const nextBuf =
                        inputBuffer.slice(0, cursorOffset) + clean + inputBuffer.slice(cursorOffset);
                    refreshInputLine(nextBuf, cursorOffset + clean.length);
                }
            }
        });

        const resizeObserver = new ResizeObserver(() => {
            if (container.offsetWidth > 0 && container.offsetHeight > 0) {
                try {
                    fitAddon.fit();
                } catch {
                    // Ignore transient layout errors
                }
            }
        });
        resizeObserver.observe(container);

        return () => {
            unregisterBridge();
            activeAbortController?.abort();
            resizeObserver.disconnect();
            disposable.dispose();
            term.dispose();
        };
    }, [session.id, session.title]);

    useEffect(() => {
        if (isActive && fitAddonRef.current && termRef.current) {
            setActiveTerminalControllerId(session.id);
            requestAnimationFrame(() => {
                try {
                    fitAddonRef.current?.fit();
                    termRef.current?.focus();
                } catch {
                    // Ignore
                }
            });
        }
    }, [isActive, session.id]);

    return (
        <div
            className="ce-terminal-pane"
            style={{ display: isActive ? 'flex' : 'none' }}
        >
            <div ref={hostRef} className="ce-xterm-host" />
        </div>
    );
});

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
 * Computes a line-by-line unified diff between `oldText` and `newText`.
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

    // ── Multi-Instance Background Terminal Tabs State ──────────────────
    const [terminalSessions, setTerminalSessions] = useState<TerminalSessionDescriptor[]>([]);
    const [runningTerminalIds, setRunningTerminalIds] = useState<Set<string>>(() => new Set());
    const nextTerminalCounterRef = useRef(1);

    // ── Non-Redundant IDE Code Editor Utilities (Find/Replace, Rename Symbol, Go to Line, Word Wrap) ──
    const [isFindOpen, setIsFindOpen] = useState(false);
    const [isReplaceExpanded, setIsReplaceExpanded] = useState(false);
    const [isRenameSymbolMode, setIsRenameSymbolMode] = useState(false);
    const [findQuery, setFindQuery] = useState('');
    const [replaceQuery, setReplaceQuery] = useState('');
    const [findCaseSensitive, setFindCaseSensitive] = useState(false);
    const [findWholeWord, setFindWholeWord] = useState(false);
    const [findRegex, setFindRegex] = useState(false);
    const [activeMatchIndex, setActiveMatchIndex] = useState(0);
    const [isGoToLineOpen, setIsGoToLineOpen] = useState(false);
    const [goToLineInput, setGoToLineInput] = useState('');
    const [wordWrap, setWordWrap] = useState(false);

    const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const editorScrollRef = useRef<HTMLDivElement | null>(null);
    const findInputRef = useRef<HTMLInputElement | null>(null);
    const replaceInputRef = useRef<HTMLInputElement | null>(null);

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

    const validFileIdsSet = useMemo(() => {
        const set = new Set(files.map(f => f.fileIndex));
        for (const t of terminalSessions) {
            set.add(t.id);
        }
        return set;
    }, [files, terminalSessions]);

    useEffect(() => {
        setTerminalSessions(prev => {
            const next = prev.filter(t => openTabIds.includes(t.id));
            return next.length === prev.length ? prev : next;
        });
    }, [openTabIds]);

    const handleSpawnTerminalTab = useCallback(() => {
        const num = nextTerminalCounterRef.current++;
        const tabId = `${TERMINAL_TAB_PREFIX}${num}`;
        const descriptor: TerminalSessionDescriptor = {
            id: tabId,
            title: `Terminal ${num}`,
            number: num,
        };
        setTerminalSessions(prev => [...prev, descriptor]);
        openFileTab(tabId, true);
        return tabId;
    }, [openFileTab]);

    useEffect(() => {
        registerTerminalSpawner(() => handleSpawnTerminalTab());
        return () => registerTerminalSpawner(null);
    }, [handleSpawnTerminalTab]);

    const handleTerminalRunningChange = useCallback((tabId: string, isRunning: boolean) => {
        setRunningTerminalIds(prev => {
            const next = new Set(prev);
            if (isRunning) next.add(tabId);
            else next.delete(tabId);
            return next;
        });
    }, []);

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
                if (validFileIdsSet.has(id) && !isTerminalTabId(id)) {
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
        () => closedTabIds.some(id => validFileIdsSet.has(id) && !isTerminalTabId(id)),
        [closedTabIds, validFileIdsSet],
    );

    const resolveFileMessage = useCallback(
        (fileIndex: string | null | undefined): FileMessage | null => {
            if (!fileIndex || isTerminalTabId(fileIndex)) return null;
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

    const isSelectedTabTerminal = isTerminalTabId(selectedFileId);
    const currentFile = useMemo(
        () => resolveFileMessage(selectedFileId),
        [selectedFileId, resolveFileMessage],
    );

    const currentLanguage = useMemo(
        () => getPrismLanguage(currentFile?.path),
        [currentFile?.path],
    );

    // ── Search / Find / Replace / Rename Symbol Matches Computation ────
    const searchMatches = useMemo<SearchMatchRange[]>(() => {
        if (!isFindOpen || !findQuery || !currentFile?.content) return [];
        const text = currentFile.content;
        try {
            let pattern = findRegex ? findQuery : escapeRegExp(findQuery);
            if (findWholeWord) {
                pattern = `\\b(?:${pattern})\\b`;
            }
            const flags = findCaseSensitive ? 'g' : 'gi';
            const regex = new RegExp(pattern, flags);
            const results: SearchMatchRange[] = [];
            let m: RegExpExecArray | null;
            while ((m = regex.exec(text)) !== null) {
                if (m[0].length === 0) {
                    regex.lastIndex++;
                    continue;
                }
                const lineNum = text.slice(0, m.index).split('\n').length;
                results.push({
                    start: m.index,
                    end: m.index + m[0].length,
                    line: lineNum,
                });
                if (results.length >= 2000) break;
            }
            return results;
        } catch {
            return [];
        }
    }, [isFindOpen, findQuery, currentFile?.content, findRegex, findWholeWord, findCaseSensitive]);

    useEffect(() => {
        if (activeMatchIndex >= searchMatches.length) {
            setActiveMatchIndex(0);
        }
    }, [searchMatches.length, activeMatchIndex]);

    const scrollToMatchRange = useCallback((match: SearchMatchRange | undefined, focusEditor = false) => {
        if (!match) return;
        const scrollEl = editorScrollRef.current;
        if (scrollEl) {
            const lineHeightPx = 13.5 * 1.68;
            const targetTop = Math.max(0, (match.line - 4) * lineHeightPx);
            scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
        if (focusEditor && codeTextareaRef.current) {
            const el = codeTextareaRef.current;
            el.focus();
            el.setSelectionRange(match.start, match.end);
        }
    }, []);

    const handleFindNext = useCallback(() => {
        if (searchMatches.length === 0) return;
        const nextIdx = (activeMatchIndex + 1) % searchMatches.length;
        setActiveMatchIndex(nextIdx);
        scrollToMatchRange(searchMatches[nextIdx], false);
    }, [searchMatches, activeMatchIndex, scrollToMatchRange]);

    const handleFindPrevious = useCallback(() => {
        if (searchMatches.length === 0) return;
        const prevIdx = (activeMatchIndex - 1 + searchMatches.length) % searchMatches.length;
        setActiveMatchIndex(prevIdx);
        scrollToMatchRange(searchMatches[prevIdx], false);
    }, [searchMatches, activeMatchIndex, scrollToMatchRange]);

    const currentFileExistsOnDisk = useMemo(
        () => Boolean(currentFile?.path && existingDiskPathsSet.has(currentFile.path.trim())),
        [currentFile?.path, existingDiskPathsSet],
    );

    const currentFileDiskContent = useMemo(() => {
        if (!currentFile?.path) return undefined;
        const trimmed = currentFile.path.trim();
        return existingDiskContentsMap[trimmed] ?? existingDiskContentsMap[currentFile.path];
    }, [currentFile?.path, existingDiskContentsMap]);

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

    const handleReplaceCurrentMatch = useCallback(() => {
        if (!currentFile?.content || searchMatches.length === 0) return;
        const target = searchMatches[activeMatchIndex] ?? searchMatches[0];
        if (!target) return;
        const updated =
            currentFile.content.slice(0, target.start) +
            replaceQuery +
            currentFile.content.slice(target.end);
        writeCurrent(updated);
    }, [currentFile?.content, searchMatches, activeMatchIndex, replaceQuery, writeCurrent]);

    const handleReplaceAllMatches = useCallback(() => {
        if (!currentFile?.content || searchMatches.length === 0) return;
        let result = '';
        let lastIdx = 0;
        for (const m of searchMatches) {
            result += currentFile.content.slice(lastIdx, m.start) + replaceQuery;
            lastIdx = m.end;
        }
        result += currentFile.content.slice(lastIdx);
        const count = searchMatches.length;
        writeCurrent(result);
        addToast(
            isRenameSymbolMode
                ? `Renamed ${count} symbol occurrence${count === 1 ? '' : 's'}.`
                : `Replaced ${count} occurrence${count === 1 ? '' : 's'}.`,
            'success',
        );
    }, [currentFile?.content, searchMatches, replaceQuery, writeCurrent, addToast, isRenameSymbolMode]);

    const openFindBar = useCallback(
        (options?: { replace?: boolean; renameSymbol?: boolean }) => {
            const el = codeTextareaRef.current;
            let selectedWord = '';
            if (el && el.selectionStart !== el.selectionEnd) {
                selectedWord = el.value.slice(el.selectionStart, el.selectionEnd);
            } else if (el && options?.renameSymbol) {
                const pos = el.selectionStart ?? 0;
                const left = el.value.slice(0, pos).match(/[A-Za-z0-9_$]+$/)?.[0] ?? '';
                const right = el.value.slice(pos).match(/^[A-Za-z0-9_$]+/)?.[0] ?? '';
                selectedWord = left + right;
            }

            setIsGoToLineOpen(false);
            setIsFindOpen(true);
            if (options?.renameSymbol) {
                setIsReplaceExpanded(true);
                setIsRenameSymbolMode(true);
                setFindWholeWord(true);
                setFindCaseSensitive(true);
                setFindRegex(false);
                if (selectedWord) {
                    setFindQuery(selectedWord);
                    setReplaceQuery(selectedWord);
                }
                requestAnimationFrame(() => {
                    replaceInputRef.current?.focus();
                    replaceInputRef.current?.select();
                });
            } else {
                setIsRenameSymbolMode(false);
                if (options?.replace !== undefined) {
                    setIsReplaceExpanded(options.replace);
                }
                if (selectedWord && !selectedWord.includes('\n')) {
                    setFindQuery(selectedWord);
                }
                requestAnimationFrame(() => {
                    findInputRef.current?.focus();
                    findInputRef.current?.select();
                });
            }
        },
        [],
    );

    const handleJumpToLine = useCallback(
        (lineNumber: number) => {
            if (!currentFile?.content) return;
            const allLines = currentFile.content.split('\n');
            const clampedLine = Math.max(1, Math.min(allLines.length, lineNumber));
            let charOffset = 0;
            for (let i = 0; i < clampedLine - 1; i++) {
                charOffset += allLines[i].length + 1;
            }
            const lineLen = allLines[clampedLine - 1]?.length ?? 0;
            const scrollEl = editorScrollRef.current;
            if (scrollEl) {
                const lineHeightPx = 13.5 * 1.68;
                scrollEl.scrollTo({
                    top: Math.max(0, (clampedLine - 4) * lineHeightPx),
                    behavior: 'smooth',
                });
            }
            if (codeTextareaRef.current) {
                const el = codeTextareaRef.current;
                el.focus();
                el.setSelectionRange(charOffset, charOffset + lineLen);
                setCursorPos({ ln: clampedLine, col: 1 });
            }
            setIsGoToLineOpen(false);
        },
        [currentFile?.content],
    );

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

    const getFilesSnapshotForTerminal = useCallback(() => files, [files]);
    const getFileHistoriesSnapshotForTerminal = useCallback(
        () => snapshotInteractionData?.fileHistories ?? interactionData?.fileHistories ?? {},
        [snapshotInteractionData?.fileHistories, interactionData?.fileHistories],
    );

    const handleTerminalUpsertFile = useCallback(
        (targetPath: string, content: string) => {
            if (!interactionData) return;
            const existing = files.find(
                f => f.path === targetPath || getFileBaseName(f.path) === targetPath,
            );
            const { updatedData, fileIndex } = upsertFileInHistories(
                interactionData,
                existing ? existing.path : targetPath,
                content,
                existing?.fileIndex,
                Date.now(),
            );
            autoOpenedIdsRef.current.add(fileIndex);
            persist(updatedData);
        },
        [interactionData, files, persist],
    );

    const handleTerminalDeleteFile = useCallback(
        (pathOrIndex: string): boolean => {
            if (!interactionData) return false;
            const cleaned = pathOrIndex.replace(/^#/, '').trim();
            const entry =
                files.find(f => f.fileIndex === cleaned) ??
                files.find(f => f.path === cleaned || getFileBaseName(f.path) === cleaned);
            if (!entry) return false;
            persist(deleteFileInHistories(interactionData, entry.fileIndex, Date.now()));
            closeFileTab(entry.fileIndex);
            return true;
        },
        [interactionData, files, persist, closeFileTab],
    );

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
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            openFindBar({ replace: false });
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
            e.preventDefault();
            openFindBar({ replace: true });
            return;
        }
        if (e.key === 'F2') {
            e.preventDefault();
            openFindBar({ renameSymbol: true });
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
            e.preventDefault();
            setIsFindOpen(false);
            setIsGoToLineOpen(v => !v);
            setGoToLineInput(String(cursorPos.ln));
            return;
        }
        if (e.altKey && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            setWordWrap(w => !w);
            return;
        }

        if (e.key === 'Tab') {
            e.preventDefault();
            const el = e.currentTarget;
            const { selectionStart: start, selectionEnd: end, value } = el;

            if (start !== end || e.shiftKey) {
                const lineStart = value.lastIndexOf('\n', start - 1) + 1;
                const block = value.slice(lineStart, end);
                const blockLines = block.split('\n');
                const transformed = e.shiftKey
                    ? blockLines.map(l => l.replace(/^ {1,4}|\t/, '')).join('\n')
                    : blockLines.map(l => `    ${l}`).join('\n');
                writeCurrent(`${value.slice(0, lineStart)}${transformed}${value.slice(end)}`);
                requestAnimationFrame(() => {
                    el.selectionStart = lineStart;
                    el.selectionEnd = lineStart + transformed.length;
                    updateCursorMetrics(el);
                });
                return;
            }

            writeCurrent(`${value.slice(0, start)}    ${value.slice(end)}`);
            requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = start + 4;
                updateCursorMetrics(el);
            });
        }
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
            {!panes.fileViewer && (
                <div className="ce-floating-toggles">
                    {renderTimelineSnapshotBar()}
                    {renderPaneToggles()}
                </div>
            )}

            <div className="ce-body">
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
                                {isTerminalTabId(tabMenuTarget.fileIndex)
                                    ? `Terminal — ${tabMenuTarget.path}`
                                    : `Tab #${tabMenuTarget.fileIndex} — ${getFileBaseName(tabMenuTarget.path)}`}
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

                {panes.fileViewer && (
                    <main className="ce-card ce-editor">
                        <div className="ce-tabs">
                            <div className="ce-tabs-scroll">
                                {openTabIds.map(id => {
                                    if (isTerminalTabId(id)) {
                                        const termSession = terminalSessions.find(t => t.id === id);
                                        if (!termSession) return null;
                                        const isActive = id === selectedFileId;
                                        const isTabMenuOpenForThis = tabMenuTarget?.fileIndex === id;
                                        const isJobRunning = runningTerminalIds.has(id);
                                        return (
                                            <div
                                                key={id}
                                                className={`ce-tab ce-tab-terminal ${isActive ? 'active' : ''} ${
                                                    isTabMenuOpenForThis ? 'menu-open' : ''
                                                }`}
                                                title={`${termSession.title} — Runs in background until tab is closed`}
                                                onContextMenu={e => openTabMenu(e, id, termSession.title)}
                                            >
                                                <button
                                                    type="button"
                                                    className="ce-tab-label"
                                                    onClick={() => setSelectedFileId(id)}
                                                    onContextMenu={e => openTabMenu(e, id, termSession.title)}
                                                >
                                                    <span className="ce-term-tab-icon">&gt;_</span>
                                                    <span>{termSession.title}</span>
                                                    <span
                                                        className={`ce-term-tab-dot ${isJobRunning ? 'running' : ''}`}
                                                        title={isJobRunning ? 'Process running in terminal' : 'Idle'}
                                                    />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="ce-tab-close"
                                                    title="Close terminal tab (terminates session)"
                                                    onClick={e => {
                                                        e.stopPropagation();
                                                        closeFileTab(id);
                                                    }}
                                                    onContextMenu={e => openTabMenu(e, id, termSession.title)}
                                                >
                                                    ×
                                                </button>
                                            </div>
                                        );
                                    }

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
                                {currentFile && !isSelectedTabTerminal && isTextFileEntry(currentFile.path, currentFile.content) && (
                                    <div className="ce-editor-tools-group">
                                        <button
                                            type="button"
                                            className={`ce-tool-btn ${isFindOpen && !isRenameSymbolMode ? 'active' : ''}`}
                                            onClick={() => {
                                                if (isFindOpen && !isRenameSymbolMode) setIsFindOpen(false);
                                                else openFindBar({ replace: false });
                                            }}
                                            title="Find / Search in File (Ctrl+F)"
                                        >
                                            🔍
                                        </button>
                                        <button
                                            type="button"
                                            className={`ce-tool-btn ${isFindOpen && isRenameSymbolMode ? 'active' : ''}`}
                                            onClick={() => {
                                                if (isFindOpen && isRenameSymbolMode) setIsFindOpen(false);
                                                else openFindBar({ renameSymbol: true });
                                            }}
                                            title="Rename Symbol / Identifier across File (F2)"
                                        >
                                            ab✎
                                        </button>
                                        <button
                                            type="button"
                                            className={`ce-tool-btn ${isGoToLineOpen ? 'active' : ''}`}
                                            onClick={() => {
                                                setIsFindOpen(false);
                                                setIsGoToLineOpen(v => !v);
                                                setGoToLineInput(String(cursorPos.ln));
                                            }}
                                            title="Go to Line (Ctrl+G)"
                                        >
                                            :Ln
                                        </button>
                                        <button
                                            type="button"
                                            className={`ce-tool-btn ${wordWrap ? 'active' : ''}`}
                                            onClick={() => setWordWrap(w => !w)}
                                            title="Toggle Word Wrap (Alt+Z)"
                                        >
                                            ↵
                                        </button>
                                    </div>
                                )}

                                <button
                                    type="button"
                                    className="ce-spawn-term-btn"
                                    onClick={handleSpawnTerminalTab}
                                    title="Open a new persistent Browser Terminal tab (keeps running in background until tab is closed)"
                                >
                                    &gt;_+
                                </button>

                                {isWriteMode && currentFile && !isSelectedTabTerminal && isTextFileEntry(currentFile.path, currentFile.content) && (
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

                        {isFindOpen && currentFile && !isSelectedTabTerminal && (
                            <div className="ce-find-bar">
                                <div className="ce-find-row">
                                    <button
                                        type="button"
                                        className="ce-find-chevron"
                                        onClick={() => setIsReplaceExpanded(v => !v)}
                                        title={isReplaceExpanded ? 'Hide Replace' : 'Show Replace (Ctrl+H)'}
                                    >
                                        {isReplaceExpanded ? '▾' : '▸'}
                                    </button>
                                    <input
                                        ref={findInputRef}
                                        type="text"
                                        className="ce-find-input"
                                        value={findQuery}
                                        placeholder={isRenameSymbolMode ? 'Symbol to rename...' : 'Find in file (Enter = Next, Shift+Enter = Prev)...'}
                                        onChange={e => {
                                            setFindQuery(e.target.value);
                                            setActiveMatchIndex(0);
                                        }}
                                        onKeyDown={e => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                if (e.shiftKey) handleFindPrevious();
                                                else handleFindNext();
                                            } else if (e.key === 'Escape') {
                                                e.preventDefault();
                                                setIsFindOpen(false);
                                            }
                                        }}
                                    />
                                    <div className="ce-find-toggles">
                                        <button
                                            type="button"
                                            className={`ce-find-opt ${findCaseSensitive ? 'active' : ''}`}
                                            onClick={() => setFindCaseSensitive(v => !v)}
                                            title="Match Case (Aa)"
                                        >
                                            Aa
                                        </button>
                                        <button
                                            type="button"
                                            className={`ce-find-opt ${findWholeWord ? 'active' : ''}`}
                                            onClick={() => setFindWholeWord(v => !v)}
                                            title="Match Whole Word (\b)"
                                        >
                                            [ab]
                                        </button>
                                        <button
                                            type="button"
                                            className={`ce-find-opt ${findRegex ? 'active' : ''}`}
                                            onClick={() => setFindRegex(v => !v)}
                                            title="Use Regular Expression (.*)"
                                        >
                                            .*
                                        </button>
                                    </div>
                                    <span className="ce-find-count">
                                        {findQuery
                                            ? searchMatches.length > 0
                                                ? `${activeMatchIndex + 1} of ${searchMatches.length}`
                                                : '0 results'
                                            : ''}
                                    </span>
                                    <button
                                        type="button"
                                        className="ce-find-nav-btn"
                                        disabled={searchMatches.length === 0}
                                        onClick={handleFindPrevious}
                                        title="Find Previous (Shift+Enter)"
                                    >
                                        ↑
                                    </button>
                                    <button
                                        type="button"
                                        className="ce-find-nav-btn"
                                        disabled={searchMatches.length === 0}
                                        onClick={handleFindNext}
                                        title="Find Next (Enter)"
                                    >
                                        ↓
                                    </button>
                                    <button
                                        type="button"
                                        className="ce-find-close-btn"
                                        onClick={() => setIsFindOpen(false)}
                                        title="Close Find Bar (Esc)"
                                    >
                                        ✕
                                    </button>
                                </div>

                                {isReplaceExpanded && (
                                    <div className="ce-find-row ce-replace-row">
                                        <span className="ce-replace-label">
                                            {isRenameSymbolMode ? 'Rename:' : 'Replace:'}
                                        </span>
                                        <input
                                            ref={replaceInputRef}
                                            type="text"
                                            className="ce-find-input"
                                            value={replaceQuery}
                                            placeholder={isRenameSymbolMode ? 'New symbol identifier...' : 'Replace with...'}
                                            onChange={e => setReplaceQuery(e.target.value)}
                                            onKeyDown={e => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    if (isRenameSymbolMode || e.ctrlKey || e.metaKey) {
                                                        handleReplaceAllMatches();
                                                    } else {
                                                        handleReplaceCurrentMatch();
                                                    }
                                                } else if (e.key === 'Escape') {
                                                    e.preventDefault();
                                                    setIsFindOpen(false);
                                                }
                                            }}
                                        />
                                        {!isRenameSymbolMode && (
                                            <button
                                                type="button"
                                                className="ce-replace-btn"
                                                disabled={searchMatches.length === 0}
                                                onClick={handleReplaceCurrentMatch}
                                                title="Replace Current Match (Enter)"
                                            >
                                                Replace
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className="ce-replace-btn ce-replace-all-btn"
                                            disabled={searchMatches.length === 0}
                                            onClick={handleReplaceAllMatches}
                                            title={isRenameSymbolMode ? 'Rename All Symbol Occurrences (Enter)' : 'Replace All Matches (Ctrl+Enter)'}
                                        >
                                            {isRenameSymbolMode ? `Rename All (${searchMatches.length})` : `Replace All (${searchMatches.length})`}
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}

                        {isGoToLineOpen && currentFile && !isSelectedTabTerminal && (
                            <div className="ce-find-bar ce-gotoline-bar">
                                <div className="ce-find-row">
                                    <span className="ce-replace-label">Go to Line (1–{lines.length}):</span>
                                    <input
                                        type="number"
                                        min={1}
                                        max={Math.max(1, lines.length)}
                                        autoFocus
                                        className="ce-find-input"
                                        style={{ maxWidth: '140px' }}
                                        value={goToLineInput}
                                        onChange={e => setGoToLineInput(e.target.value)}
                                        onKeyDown={e => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                const n = Number.parseInt(goToLineInput, 10);
                                                if (Number.isFinite(n)) handleJumpToLine(n);
                                            } else if (e.key === 'Escape') {
                                                e.preventDefault();
                                                setIsGoToLineOpen(false);
                                            }
                                        }}
                                    />
                                    <button
                                        type="button"
                                        className="ce-replace-btn ce-replace-all-btn"
                                        onClick={() => {
                                            const n = Number.parseInt(goToLineInput, 10);
                                            if (Number.isFinite(n)) handleJumpToLine(n);
                                        }}
                                    >
                                        Go
                                    </button>
                                    <button
                                        type="button"
                                        className="ce-find-close-btn"
                                        onClick={() => setIsGoToLineOpen(false)}
                                    >
                                        ✕
                                    </button>
                                </div>
                            </div>
                        )}

                        {isWriteMode && isDiffPreviewActive && currentFile && !isSelectedTabTerminal && isTextFileEntry(currentFile.path, currentFile.content) && (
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

                        {/* Persistent Background Terminal Host Layer:
                            Stays mounted for all open terminal tabs (`display: none` when inactive)
                            so background commands keep running until their tab is closed! */}
                        {terminalSessions.length > 0 && (
                            <div
                                className="ce-terminals-layer"
                                style={{ display: isSelectedTabTerminal ? 'flex' : 'none' }}
                            >
                                {terminalSessions.map(session => (
                                    <BrowserTerminalPane
                                        key={session.id}
                                        session={session}
                                        isActive={selectedFileId === session.id}
                                        getFilesSnapshot={getFilesSnapshotForTerminal}
                                        getFileHistoriesSnapshot={getFileHistoriesSnapshotForTerminal}
                                        onUpsertWorkspaceFile={handleTerminalUpsertFile}
                                        onDeleteWorkspaceFile={handleTerminalDeleteFile}
                                        onOpenWorkspaceFile={idx => openFileTab(idx, true)}
                                        onCloseTerminalTab={tabId => closeFileTab(tabId)}
                                        onRunningChange={handleTerminalRunningChange}
                                    />
                                ))}
                                {isSelectedTabTerminal && (
                                    <div className="ce-statusbar">
                                        <span className="ce-statusbar-path">
                                            &gt;_ {terminalSessions.find(t => t.id === selectedFileId)?.title || 'Terminal'}
                                        </span>
                                        <div className="ce-statusbar-metrics">
                                            <span>
                                                {runningTerminalIds.has(selectedFileId || '')
                                                    ? '● RUNNING'
                                                    : '● IDLE'}
                                            </span>
                                            <span>{terminalSessions.length} active terminal(s)</span>
                                            <span>XTERM.JS</span>
                                            <span>UTF-8</span>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {!isSelectedTabTerminal && (
                            !currentFile?.path ? (
                                <div className="ce-empty-workspace">
                                    <span className="ce-empty-icon">📄</span>
                                    <p className="ce-empty">
                                        Select a file from the sidebar, click <strong>＋</strong> to create one, or click <strong>&gt;_+</strong> to open a terminal.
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
                                                        <span className="ce-diff-text">
                                                            <Highlight
                                                                theme={themes.vsDark}
                                                                code={row.text || ' '}
                                                                language={currentLanguage}
                                                            >
                                                                {({ tokens }) => (
                                                                    <>
                                                                        {(tokens[0] || []).map((token, key) => {
                                                                            const cls = resolvePrismTokenClass(
                                                                                token.types,
                                                                                token.content,
                                                                            );
                                                                            return cls ? (
                                                                                <span key={key} className={cls}>
                                                                                    {token.content}
                                                                                </span>
                                                                            ) : (
                                                                                <React.Fragment key={key}>
                                                                                    {token.content}
                                                                                </React.Fragment>
                                                                            );
                                                                        })}
                                                                    </>
                                                                )}
                                                            </Highlight>
                                                        </span>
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
                                        <div ref={editorScrollRef} className="ce-scroll">
                                            <div className="ce-gutter">
                                                {lines.map((_, i) => (
                                                    <div key={i}>{i + 1}</div>
                                                ))}
                                            </div>
                                            <div className={`ce-editor-surface ${wordWrap ? 'is-wrapped' : ''}`}>
                                                <Highlight
                                                    theme={themes.vsDark}
                                                    code={currentFile.content}
                                                    language={currentLanguage}
                                                >
                                                    {({ tokens }) => {
                                                        let runningCharOffset = 0;
                                                        return (
                                                            <pre className="ce-highlight-layer" aria-hidden="true">
                                                                {tokens.map((line, lineIdx) => {
                                                                    const lineNodes = line.map((token, tokenIdx) => {
                                                                        const tokenStart = runningCharOffset;
                                                                        runningCharOffset += token.content.length;
                                                                        const cls = resolvePrismTokenClass(
                                                                            token.types,
                                                                            token.content,
                                                                        );
                                                                        return renderTokenWithSearchHighlights(
                                                                            token.content,
                                                                            tokenStart,
                                                                            cls,
                                                                            searchMatches,
                                                                            activeMatchIndex,
                                                                            `${lineIdx}-${tokenIdx}`,
                                                                        );
                                                                    });
                                                                    runningCharOffset += 1; // Account for '\n'
                                                                    return (
                                                                        <React.Fragment key={lineIdx}>
                                                                            {lineNodes}
                                                                            {lineIdx < tokens.length - 1 ? '\n' : null}
                                                                        </React.Fragment>
                                                                    );
                                                                })}
                                                                {currentFile.content.endsWith('\n') ? '\n' : null}
                                                            </pre>
                                                        );
                                                    }}
                                                </Highlight>
                                                <textarea
                                                    ref={codeTextareaRef}
                                                    className="ce-code"
                                                    aria-label={currentFile.path}
                                                    wrap={wordWrap ? 'soft' : 'off'}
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
                                                <button
                                                    type="button"
                                                    className="ce-statusbar-ln-btn"
                                                    onClick={() => {
                                                        setIsFindOpen(false);
                                                        setIsGoToLineOpen(v => !v);
                                                        setGoToLineInput(String(cursorPos.ln));
                                                    }}
                                                    title="Click to Go to Line (Ctrl+G)"
                                                >
                                                    Ln {cursorPos.ln}, Col {cursorPos.col}
                                                </button>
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
                            )
                        )}
                    </main>
                )}

                {showSide && (
                    <aside className="ce-card ce-side ce-pip-stage-card">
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