// src/frontend_src/utilities/toolPermissionLogic.ts

import type { Character, ToolPermissions, ToolPermissionInformation, tool, tristateInteger } from '../types';
import { TOOL_SECURITY_RULES, type ToolRule } from './toolDetection';

export const TOOL_RULE_MAP: Record<tool, ToolRule> = Object.fromEntries(
    TOOL_SECURITY_RULES.map(rule => [rule.tool, rule])
) as Record<tool, ToolRule>;

export function getToolRule(toolType: tool): ToolRule | undefined {
    return TOOL_RULE_MAP[toolType];
}

export function doesToolRequirePermission(toolType: tool): boolean {
    const rule = TOOL_RULE_MAP[toolType];
    if (!rule) return true;
    return rule.tier !== 'in_world_readonly' && rule.tier !== 'in_world_mutating';
}

export function isControlTool(toolType: tool): boolean {
    return toolType === 'virtual_input' || toolType === 'virtual_controller';
}

export const EXTERNAL_PERMISSION_TOOLS: ToolRule[] = TOOL_SECURITY_RULES.filter(
    rule => doesToolRequirePermission(rule.tool)
);

export const PERMISSION_DURATION_OPTIONS: Array<{ label: string; durationMs: number | null }> = [
    { label: 'Once (This Call Only)', durationMs: 0 },
    { label: '10 minutes', durationMs: 10 * 60 * 1000 },
    { label: '30 minutes', durationMs: 30 * 60 * 1000 },
    { label: '1 hour', durationMs: 60 * 60 * 1000 },
    { label: '1 day', durationMs: 24 * 60 * 60 * 1000 },
    { label: '1 week', durationMs: 7 * 24 * 60 * 60 * 1000 },
    { label: '1 month', durationMs: 30 * 24 * 60 * 60 * 1000 },
    { label: '1 year', durationMs: 365 * 24 * 60 * 60 * 1000 },
    { label: 'Forever', durationMs: null },
];

export const MANAGER_DURATION_OPTIONS: Array<{ label: string; durationMs: number | null }> =
    PERMISSION_DURATION_OPTIONS.filter(opt => opt.durationMs !== 0);

export function formatRemainingTime(expirationTimestamp: number | undefined, now = Date.now()): string {
    if (expirationTimestamp === undefined) return 'Forever';
    const remainingMs = Math.max(0, expirationTimestamp - now);
    const totalSeconds = Math.ceil(remainingMs / 1000);
    if (totalSeconds <= 0) return 'Expired';

    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts: string[] = [];
    if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
    if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
    if (minutes > 0 && days === 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
    if (seconds > 0 && days === 0 && hours === 0) parts.push(`${seconds} ${seconds === 1 ? 'second' : 'seconds'}`);

    return `${parts.join(' ')} remaining`;
}

// -1: blacklisted, 0: ask the user, 1: whitelisted
export function getToolPermission(toolPermissions: ToolPermissions, character: Character, toolType: tool): tristateInteger {
    const toolPermissionInformation = toolPermissions[character.id]?.[toolType];
    if (toolPermissionInformation) {
        const { startTimestamp, expirationTimestamp, isBlacklisted } = toolPermissionInformation;
        const currentTimestamp = Date.now();

        if (
            currentTimestamp >= startTimestamp &&
            (expirationTimestamp === undefined || currentTimestamp < expirationTimestamp)
        ) {
            return isBlacklisted ? -1 : 1;
        }
    }

    if (!doesToolRequirePermission(toolType)) return 1;

    return 0;
}

export function setToolPermission(
    toolPermissions: ToolPermissions,
    character: Character,
    toolType: tool,
    expirationTimestamp?: number,
    isBlacklisted?: boolean
): ToolPermissions {
    const toolPermissionInformation: ToolPermissionInformation = {
        startTimestamp: Date.now(),
        expirationTimestamp,
        isBlacklisted,
    };

    const updatedToolPermissions: ToolPermissions = {
        ...toolPermissions,
        [character.id]: {
            ...toolPermissions[character.id],
            [toolType]: toolPermissionInformation,
        },
    };

    return updatedToolPermissions;
}

export function removeToolPermission(
    toolPermissions: ToolPermissions,
    character: Character,
    toolType: tool
): ToolPermissions {
    const updatedCharacterToolPermissions = { ...toolPermissions[character.id] };
    delete updatedCharacterToolPermissions[toolType];

    const updatedToolPermissions: ToolPermissions = { ...toolPermissions };
    if (Object.keys(updatedCharacterToolPermissions).length === 0) {
        delete updatedToolPermissions[character.id];
    } else {
        updatedToolPermissions[character.id] = updatedCharacterToolPermissions;
    }

    return updatedToolPermissions;
}