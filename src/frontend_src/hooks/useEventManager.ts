// src/frontend_src/hooks/useEventManager.ts

import { useState } from 'react';
import type { Event } from '../types';
import { loadAllRawEvents, saveRawEvent, deleteRawEvent } from '../storages/serverStorage';

export function useEventManager() {
    const [events, setEvents] = useState<Event[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    const loadEvents = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawEvents();
            setEvents(data);
        } catch (error) {
            console.error("Failed to load events", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveEvent = async (event: Event) => {
        try {
            await saveRawEvent(event);
            await loadEvents();
            return true;
        } catch (error) {
            console.error("Failed to save event", error);
            return false;
        }
    };

    const deleteEvent = async (id: string) => {
        try {
            await deleteRawEvent(id);
            await loadEvents();
            return true;
        } catch (error) {
            console.error("Failed to delete event", error);
            return false;
        }
    };

    useState(() => { loadEvents(); });

    return { events, isLoading, saveEvent, deleteEvent, refresh: loadEvents };
}