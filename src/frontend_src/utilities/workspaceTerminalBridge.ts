// src/frontend_src/utilities/workspaceTerminalBridge.ts

import type {
    Character,
    HistoryMessage,
    InteractionData,
    Profile,
    ToolPermissions,
} from '../types';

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

const controllers = new Map<string, RegisteredTerminalController>();
let activeTerminalId: string | null = null;
let spawnTerminalHandler: (() => Promise<string> | string) | null = null;

export function registerTerminalController(controller: RegisteredTerminalController): () => void {
    controllers.set(controller.id, controller);
    if (!activeTerminalId) {
        activeTerminalId = controller.id;
    }
    return () => {
        controllers.delete(controller.id);
        if (activeTerminalId === controller.id) {
            const firstRemaining = controllers.keys().next().value ?? null;
            activeTerminalId = firstRemaining;
        }
    };
}

export function setActiveTerminalControllerId(id: string | null): void {
    if (id && controllers.has(id)) {
        activeTerminalId = id;
    }
}

export function registerTerminalSpawner(spawner: (() => Promise<string> | string) | null): void {
    spawnTerminalHandler = spawner;
}

export function getOpenTerminalSummaries(): Array<{ id: string; title: string; isActive: boolean }> {
    return Array.from(controllers.values()).map(c => ({
        id: c.id,
        title: c.title,
        isActive: c.id === activeTerminalId,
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

    if (params.targetTerminalId && controllers.has(params.targetTerminalId)) {
        controller = controllers.get(params.targetTerminalId);
    } else if (activeTerminalId && controllers.has(activeTerminalId)) {
        controller = controllers.get(activeTerminalId);
    } else {
        const first = controllers.values().next().value;
        if (first) {
            controller = first;
        }
    }

    // If no terminal tab is open yet, auto-spawn one if CodeEditorView registered a spawner
    if (!controller && spawnTerminalHandler) {
        const spawnedId = await Promise.resolve(spawnTerminalHandler());
        // Wait a animation frame for the new xterm instance to mount and register
        await new Promise(r => setTimeout(r, 40));
        controller = controllers.get(spawnedId) ?? controllers.values().next().value;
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