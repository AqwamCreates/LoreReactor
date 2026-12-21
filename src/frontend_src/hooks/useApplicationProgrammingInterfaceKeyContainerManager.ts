// src/frontend_src/hooks/useApplicationProgrammingInterfaceKeyContainerManager.ts

import { useState, useEffect, useCallback } from 'react';
import type { ApplicationProgrammingInterfaceKeyContainer } from '../types';
import {
    loadAllRawApplicationProgrammingInterfaceKeyContainers,
    saveRawApplicationProgrammingInterfaceKeyContainer,
    deleteRawApplicationProgrammingInterfaceKeyContainer,
} from '../storages/serverStorage';
import { useChatStore } from './useChatStore';

export function useApplicationProgrammingInterfaceKeyContainerManager() {
    const [applicationProgrammingInterfaceKeyContainers, setApplicationProgrammingInterfaceKeyContainers] = useState<ApplicationProgrammingInterfaceKeyContainer[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    const selectedApplicationProgrammingInterfaceKeyContainerId = useChatStore(
        s => s.selectedApplicationProgrammingInterfaceKeyContainerId
    );
    const setSelectedApplicationProgrammingInterfaceKeyContainerId = useChatStore(
        s => s.setSelectedApplicationProgrammingInterfaceKeyContainerId
    );
    const setSelectedApplicationProgrammingInterfaceKeyContainer = useChatStore(
        s => s.setSelectedApplicationProgrammingInterfaceKeyContainer
    );

    const loadApplicationProgrammingInterfaceKeyContainers = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawApplicationProgrammingInterfaceKeyContainers();
            setApplicationProgrammingInterfaceKeyContainers(data);
        } catch (error) {
            console.error("Failed to load application programming interface key containers", error);
        } finally {
            setIsLoading(false);
        }
    };

    // Load on mount without useEffect
    useState(() => { loadApplicationProgrammingInterfaceKeyContainers(); });

    // Hydrate & sync the selected container object whenever the ID or list updates
    useEffect(() => {
        if (!selectedApplicationProgrammingInterfaceKeyContainerId) {
            setSelectedApplicationProgrammingInterfaceKeyContainer(null);
            return;
        }
        const matched = applicationProgrammingInterfaceKeyContainers.find(
            c => c.id === selectedApplicationProgrammingInterfaceKeyContainerId
        ) ?? null;
        setSelectedApplicationProgrammingInterfaceKeyContainer(matched);
    }, [
        selectedApplicationProgrammingInterfaceKeyContainerId,
        applicationProgrammingInterfaceKeyContainers,
        setSelectedApplicationProgrammingInterfaceKeyContainer,
    ]);

    const toggleApplicationProgrammingInterfaceKeyContainer = useCallback((id: string) => {
        const currentId = useChatStore.getState().selectedApplicationProgrammingInterfaceKeyContainerId;
        const nextId = currentId === id ? null : id;
        setSelectedApplicationProgrammingInterfaceKeyContainerId(nextId);
    }, [setSelectedApplicationProgrammingInterfaceKeyContainerId]);

    const saveApplicationProgrammingInterfaceKeyContainer = async (container: ApplicationProgrammingInterfaceKeyContainer) => {
        try {
            await saveRawApplicationProgrammingInterfaceKeyContainer(container);
            await loadApplicationProgrammingInterfaceKeyContainers();
            return true;
        } catch (error) {
            console.error("Failed to save application programming interface key container", error);
            return false;
        }
    };

    const deleteApplicationProgrammingInterfaceKeyContainer = async (id: string) => {
        try {
            await deleteRawApplicationProgrammingInterfaceKeyContainer(id);
            if (useChatStore.getState().selectedApplicationProgrammingInterfaceKeyContainerId === id) {
                setSelectedApplicationProgrammingInterfaceKeyContainerId(null);
            }
            await loadApplicationProgrammingInterfaceKeyContainers();
            return true;
        } catch (error) {
            console.error("Failed to delete application programming interface key container", error);
            return false;
        }
    };

    return {
        applicationProgrammingInterfaceKeyContainers,
        isLoading,
        selectedApplicationProgrammingInterfaceKeyContainerId,
        setSelectedApplicationProgrammingInterfaceKeyContainerId,
        toggleApplicationProgrammingInterfaceKeyContainer,
        saveApplicationProgrammingInterfaceKeyContainer,
        deleteApplicationProgrammingInterfaceKeyContainer,
        refresh: loadApplicationProgrammingInterfaceKeyContainers,
    };
}