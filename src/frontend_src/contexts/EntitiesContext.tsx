// src/frontend_src/contexts/EntitiesContext.tsx

import type React from 'react';
import type {
    EntitiesStoreState,
    RunningModelStatusMap,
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
