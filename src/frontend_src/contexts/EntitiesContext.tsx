// src/frontend_src/contexts/EntitiesContext.tsx

import type React from 'react';
import {
    useEntitiesStore,
    type EntitiesStoreState,
    type RunningModelStatusMap,
} from '../hooks/useEntitiesStore';

export type { RunningModelStatusMap };
export type EntitiesContextValue = EntitiesStoreState;

export function EntitiesProvider({
    children,
}: {
    value?: Partial<EntitiesStoreState>;
    children: React.ReactNode;
}) {
    return <>{children}</>;
}

export function useEntities(): EntitiesStoreState {
    return useEntitiesStore();
}
