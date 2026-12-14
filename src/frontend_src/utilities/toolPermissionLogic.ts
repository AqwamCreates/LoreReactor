// src/frontend_src/utilities/toolPermissionLogic.ts

import type { Character, ToolPermissions, ToolPermissionInformation, tool, tristateInteger } from '../types';

// -1: blacklisted, 0: ask the user, 1: whitelisted
export function getToolPermission(toolPermissions: ToolPermissions, character: Character, toolType: tool): tristateInteger {
    const toolPermissionInformation = toolPermissions[character.id]?.[toolType];
    if (!toolPermissionInformation) return 0;

    const { startTimestamp, expirationTimestamp, isBlacklisted } = toolPermissionInformation;
    const currentTimestamp = Date.now();

    if (currentTimestamp < startTimestamp) return 0;
    if (expirationTimestamp !== undefined && currentTimestamp >= expirationTimestamp) return 0;

    return isBlacklisted ? -1 : 1;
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