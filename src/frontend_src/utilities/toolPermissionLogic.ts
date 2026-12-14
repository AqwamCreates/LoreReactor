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