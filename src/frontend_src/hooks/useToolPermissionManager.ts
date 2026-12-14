// src/frontend_src/hooks/useToolPermissionManager.ts

import { useState, useRef } from 'react';
import type { ToolPermissions, ToolPermissionInformation, tool } from '../types';
import { loadRawToolPermissions, saveRawToolPermissions } from '../storages/serverStorage';

export function useToolPermissionManager() {
    const [toolPermissions, setToolPermissions] = useState<ToolPermissions>({});
    const toolPermissionsRef = useRef<ToolPermissions>({});
    const [isLoading, setIsLoading] = useState(false);

    const updateState = (nextPermissions: ToolPermissions) => {
        toolPermissionsRef.current = nextPermissions;
        setToolPermissions(nextPermissions);
    };

    const loadToolPermissions = async () => {
        setIsLoading(true);
        try {
            const data = await loadRawToolPermissions();
            updateState(data || {});
        } catch (error) {
            console.error("Failed to load tool permissions", error);
        } finally {
            setIsLoading(false);
        }
    };

    // Load on mount without useEffect
    useState(() => { loadToolPermissions(); });

    const saveToolPermission = async (
        characterId: string,
        toolType: tool,
        permissionInfo: ToolPermissionInformation
    ) => {
        try {
            const nextPermissions: ToolPermissions = {
                ...toolPermissionsRef.current,
                [characterId]: {
                    ...(toolPermissionsRef.current[characterId] || {}),
                    [toolType]: permissionInfo,
                },
            };
            await saveRawToolPermissions(nextPermissions);
            updateState(nextPermissions);
            return true;
        } catch (error) {
            console.error("Failed to save tool permission", error);
            return false;
        }
    };

    const deleteToolPermission = async (characterId: string, toolType: tool) => {
        try {
            const currentCharacterPermissions = { ...(toolPermissionsRef.current[characterId] || {}) };
            delete currentCharacterPermissions[toolType];

            const nextPermissions: ToolPermissions = { ...toolPermissionsRef.current };
            if (Object.keys(currentCharacterPermissions).length === 0) {
                delete nextPermissions[characterId];
            } else {
                nextPermissions[characterId] = currentCharacterPermissions;
            }

            await saveRawToolPermissions(nextPermissions);
            updateState(nextPermissions);
            return true;
        } catch (error) {
            console.error("Failed to delete tool permission", error);
            return false;
        }
    };

    const deleteCharacterToolPermissions = async (characterId: string) => {
        try {
            const nextPermissions: ToolPermissions = { ...toolPermissionsRef.current };
            delete nextPermissions[characterId];

            await saveRawToolPermissions(nextPermissions);
            updateState(nextPermissions);
            return true;
        } catch (error) {
            console.error("Failed to delete character tool permissions", error);
            return false;
        }
    };

    return {
        toolPermissions,
        toolPermissionsRef,
        isLoading,
        saveToolPermission,
        deleteToolPermission,
        deleteCharacterToolPermissions,
        refresh: loadToolPermissions,
    };
}
