// src/frontend_src/hooks/useApplicationProgrammingInterfaceKeyContainerManager.ts

import { useState } from 'react';
import type { ApplicationProgrammingInterfaceKeyContainer } from '../types';
import {
    loadAllRawApplicationProgrammingInterfaceKeyContainers,
    saveRawApplicationProgrammingInterfaceKeyContainer,
    deleteRawApplicationProgrammingInterfaceKeyContainer,
} from '../storages/serverStorage';

export function useApplicationProgrammingInterfaceKeyContainerManager() {
    const [applicationProgrammingInterfaceKeyContainers, setApplicationProgrammingInterfaceKeyContainers] = useState<ApplicationProgrammingInterfaceKeyContainer[]>([]);
    const [isLoading, setIsLoading] = useState(false);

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
        saveApplicationProgrammingInterfaceKeyContainer,
        deleteApplicationProgrammingInterfaceKeyContainer,
        refresh: loadApplicationProgrammingInterfaceKeyContainers,
    };
}
