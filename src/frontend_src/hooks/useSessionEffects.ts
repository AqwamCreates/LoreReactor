// src/frontend_src/hooks/useSessionEffects.ts
import { useEffect, useRef } from 'react';
import type { BudgetData, BudgetStrategy, Character, LanguageModel } from '../types';
import { loadRawCharacter, saveRawSessionData } from '../storages/serverStorage';
import { getBudgetStrategyEngine, initializeBudgetStrategyEngine } from '../services/BudgetStrategyEngine';
import { useChatStore } from './useChatStore';

interface UseSessionEffectsOptions {
    interactionDataId: string | null | undefined;
    isMultiplayerClient: boolean;
    selectedLanguageModelId: string | null;
    setSelectedLanguageModelId: (id: string | null) => void;
    selectedBudgetStrategyId: string | null;
    allBudgetStrategies: BudgetStrategy[];
    setActiveBudgetStrategy: (strategy: BudgetStrategy | null) => void;
    allLanguageModels: LanguageModel[];
    runningLanguageModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    setSelectedGlobalModel: (model: LanguageModel | null) => void;
    selectedCharacterId: string | null;
    selectedProfileId: string | null | undefined;
    allCharacters: Character[];
    setSelectedCharacter: (char: Character | null) => void;
    activeStrategy: BudgetStrategy | null;
    budgetData: BudgetData | null;
    loadLocalModelForBudgetStrategyEngine: (modelId: string) => Promise<number | null>;
}

export function useSessionEffects(options: UseSessionEffectsOptions) {
    const {
        interactionDataId, isMultiplayerClient, selectedLanguageModelId, setSelectedLanguageModelId,
        selectedBudgetStrategyId, allBudgetStrategies, setActiveBudgetStrategy,
        allLanguageModels, runningLanguageModels, setSelectedGlobalModel,
        selectedCharacterId, selectedProfileId, allCharacters, setSelectedCharacter,
        activeStrategy, budgetData, loadLocalModelForBudgetStrategyEngine,
    } = options;

    const isInitialMount = useRef(true);

    // Persist active chat ID
    useEffect(() => {
        if (isMultiplayerClient) return;
        if (interactionDataId) {
            saveRawSessionData({ activeChatId: interactionDataId });
        }
    }, [interactionDataId, isMultiplayerClient]);

    // Persist active profile ID
    useEffect(() => {
        if (isMultiplayerClient) return;
        if (selectedProfileId) {
            saveRawSessionData({ selectedProfileId });
        }
    }, [selectedProfileId, isMultiplayerClient]);

    // Persist selected model ID
    useEffect(() => {
        if (isInitialMount.current) {
            isInitialMount.current = false;
            if (selectedLanguageModelId) {
                saveRawSessionData({ selectedLanguageModelId });
            }
            return;
        }
        saveRawSessionData({ selectedLanguageModelId: selectedLanguageModelId ?? null });
    }, [selectedLanguageModelId]);

    // ─── FIXED: Synchronize activeStrategy state when selectedBudgetStrategyId becomes null ───
    useEffect(() => {
        if (!selectedBudgetStrategyId) {
            if (activeStrategy !== null) {
                setActiveBudgetStrategy(null);
            }
            return;
        }
        if (allBudgetStrategies.length === 0) return;
        const strategy = allBudgetStrategies.find(s => s.id === selectedBudgetStrategyId);
        if (!strategy) {
            saveRawSessionData({ selectedBudgetStrategyId: null });
            setActiveBudgetStrategy(null);
            return;
        }
        setActiveBudgetStrategy(strategy);
    }, [selectedBudgetStrategyId, allBudgetStrategies, setActiveBudgetStrategy, activeStrategy]);

    // Clear selected model if it's no longer running (local models only)
    useEffect(() => {
        if (!selectedLanguageModelId || allLanguageModels.length === 0) return;
        const selectedLanguageModel = allLanguageModels.find(m => m.id === selectedLanguageModelId);
        if (!selectedLanguageModel) { 
            setSelectedLanguageModelId(null); 
            return; 
        }
        const isCloudModel = !!(selectedLanguageModel.apiKey && selectedLanguageModel.backend);
        if (isCloudModel) return;
        
        if (!runningLanguageModels[selectedLanguageModelId]?.isRunning) {
            setSelectedLanguageModelId(null);
        }
    }, [selectedLanguageModelId, allLanguageModels, runningLanguageModels, setSelectedLanguageModelId]);

    // Apply default character (without overwriting an already-hydrated character with a shell)
    useEffect(() => {
        if (isMultiplayerClient) return;
        if (!selectedCharacterId || allCharacters.length === 0) return;

        const defaultChar = allCharacters.find(c => c.id === selectedCharacterId);
        if (!defaultChar) return;

        const store = useChatStore.getState();
        const existingProtagonist = store.localProtagonist;
        const activeParticipant = store.interactionData?.participants.find(p => p.id === selectedCharacterId);

        // If the active chat already owns this participant, useEntitySync / restoration handles hydrating & syncing it
        if (activeParticipant) {
            if (existingProtagonist?.id !== selectedCharacterId) {
                setSelectedCharacter(activeParticipant);
            }
            return;
        }

        // If localProtagonist is already hydrated at the same timestamp, do not overwrite with a shell
        if (
            existingProtagonist?.id === selectedCharacterId &&
            existingProtagonist.lastUpdatedTimestamp === defaultChar.lastUpdatedTimestamp
        ) {
            return;
        }

        let cancelled = false;
        (async () => {
            const fullChar = await loadRawCharacter(selectedCharacterId);
            if (!cancelled) {
                setSelectedCharacter(fullChar || defaultChar);
            }
        })();

        return () => { cancelled = true; };
    }, [selectedCharacterId, allCharacters, setSelectedCharacter, isMultiplayerClient]);

    // Sync selected model to global model
    useEffect(() => {
        if (selectedLanguageModelId && runningLanguageModels[selectedLanguageModelId]?.isRunning) {
            const foundModel = allLanguageModels.find(m => m.id === selectedLanguageModelId);
            const portNumber = runningLanguageModels[selectedLanguageModelId].port;
            if (foundModel && portNumber) {
                setSelectedGlobalModel({ ...foundModel, parameters: { ...foundModel.parameters, _runtimePort: portNumber } });
            }
        } else if (selectedLanguageModelId) {
            setSelectedGlobalModel(allLanguageModels.find(m => m.id === selectedLanguageModelId) || null);
        } else {
            setSelectedGlobalModel(null);
        }
    }, [selectedLanguageModelId, runningLanguageModels, allLanguageModels, setSelectedGlobalModel]);

    // Initialize/update budget strategy engine
    useEffect(() => {
        if (!activeStrategy || !budgetData) return;
        
        try {
            const engine = getBudgetStrategyEngine();
            engine.setStrategy(activeStrategy);
            engine.setBudgetData(budgetData);
            engine.setRunningModels(runningLanguageModels);
            engine.setallLanguageModels(allLanguageModels);
            engine.setLoadLocalModel(loadLocalModelForBudgetStrategyEngine);
        } catch {
            initializeBudgetStrategyEngine(activeStrategy, budgetData, runningLanguageModels, allLanguageModels, loadLocalModelForBudgetStrategyEngine);
        }
    }, [activeStrategy, budgetData, allLanguageModels, runningLanguageModels, loadLocalModelForBudgetStrategyEngine]);
}