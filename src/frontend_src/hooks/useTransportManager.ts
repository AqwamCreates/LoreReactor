// src/frontend_src/hooks/useTransportManager.ts

import { useState } from 'react';
import type { Transport } from '../types';
import { loadAllRawTransports, saveRawTransport, deleteRawTransport } from '../storages/serverStorage';

export function useTransportManager() {
    const [transports, setTransports] = useState<Transport[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    const loadTransports = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawTransports();
            setTransports(data);
        } catch (error) {
            console.error("Failed to load transports", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveTransport = async (transport: Transport) => {
        try {
            await saveRawTransport(transport);
            await loadTransports();
            return true;
        } catch (error) {
            console.error("Failed to save transport", error);
            return false;
        }
    };

    const deleteTransport = async (id: string) => {
        try {
            await deleteRawTransport(id);
            await loadTransports();
            return true;
        } catch (error) {
            console.error("Failed to delete transport", error);
            return false;
        }
    };

    useState(() => { loadTransports(); });

    return { transports, isLoading, saveTransport, deleteTransport, refresh: loadTransports };
}