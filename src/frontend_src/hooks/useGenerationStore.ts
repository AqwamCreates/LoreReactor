// src/frontend_src/hooks/useGenerationStore.ts

import { create } from 'zustand';
import type { Character } from '../types';

type GenerationStats = Pick<
    GenerationState,
    'numberOfCacheInvalidations' | 'numberOfRequests' | 'totalCost' | 'costWithoutCacheMisses' | 'latency' | 'timeToFirstToken'
>;

interface GenerationState {
    isTurnActive: boolean;
    isLoading: boolean;
    isNarrating: boolean;
    streamingText: string;
    streamingCharacter: Character | null;
    streamingMessageId: string | null;
    currentCharacterExpression: string;
    currentCharacterNotSafeForWorkAction: string | null;
    loadingLocations: Record<string, boolean>;

    latency: number;
    timeToFirstToken: number;
    numberOfCacheInvalidations: number;
    numberOfRequests: number;
    totalCost: number;
    costWithoutCacheMisses: number;

    setStreamingState: (char: Character | null, text: string) => void;
    setStreamingText: (text: string) => void;
    setStreamingCharacter: (character: Character | null) => void;
    setStreamingMessageId: (msgId: string | null) => void;
    setIsTurnActive: (isTurnActive: boolean) => void;
    setIsLoading: (isLoading: boolean) => void;
    setIsNarrating: (isNarrating: boolean) => void;
    resetStreaming: () => void;
    setSelectedCharacterExpression: (expr: string) => void;
    setCurrentCharacterNotSafeForWorkAction: (action: string | null) => void;
    setStats: (newStats: Partial<GenerationStats> | ((current: GenerationStats) => Partial<GenerationStats> | null)) => void;
}

export const useGenerationStore = create<GenerationState>()((set) => ({
    isTurnActive: false,
    isLoading: false,
    isNarrating: false,
    streamingText: '',
    streamingCharacter: null,
    streamingMessageId: null,
    currentCharacterExpression: 'neutral',
    currentCharacterNotSafeForWorkAction: null,
    loadingLocations: {},
    latency: 0,
    timeToFirstToken: 0,
    numberOfCacheInvalidations: 0,
    numberOfRequests: 0,
    totalCost: 0,
    costWithoutCacheMisses: 0,

    setStreamingState: (char, text) => set({ streamingCharacter: char, streamingText: text }),
    setStreamingText: (text) => set({ streamingText: text }),
    setStreamingCharacter: (character) => set({ streamingCharacter: character }),
    setStreamingMessageId: (streamingMessageId) => set({ streamingMessageId }),
    setIsTurnActive: (isTurnActive) => set({ isTurnActive }),
    setIsLoading: (isLoading) => set({ isLoading }),
    setIsNarrating: (isNarrating) => set({ isNarrating }),

    resetStreaming: () => set({
        streamingText: '',
        streamingCharacter: null,
        streamingMessageId: null,
        currentCharacterNotSafeForWorkAction: null,
        isTurnActive: false,
        isLoading: false,
        isNarrating: false,
        loadingLocations: {},
    }),

    setSelectedCharacterExpression: (expr) => set({ currentCharacterExpression: expr }),
    setCurrentCharacterNotSafeForWorkAction: (action) => set({ currentCharacterNotSafeForWorkAction: action }),

    setStats: (newStats) => {
        set((prev) => {
            const current = {
                numberOfCacheInvalidations: prev.numberOfCacheInvalidations,
                numberOfRequests: prev.numberOfRequests,
                totalCost: prev.totalCost,
                costWithoutCacheMisses: prev.costWithoutCacheMisses,
                latency: prev.latency,
                timeToFirstToken: prev.timeToFirstToken,
            };
            const patch = typeof newStats === 'function' ? newStats(current) : newStats;
            if (!patch) return prev;

            let hasChanged = false;
            for (const key of Object.keys(patch) as Array<keyof typeof current>) {
                if (prev[key] !== patch[key]) {
                    hasChanged = true;
                    break;
                }
            }
            if (!hasChanged) return prev;

            return { ...prev, ...patch };
        });
    },
}));
