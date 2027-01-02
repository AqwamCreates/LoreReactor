// src/frontend_src/hooks/useAppModals.ts

import { useState, useCallback, useMemo } from 'react';

export type modalName =
    | 'interactionDataList'
    | 'characterList'
    | 'contextList'
    | 'locationList'
    | 'audioTrackList'
    | 'transportList'
    | 'eventList'
    | 'worldList'
    | 'languageModelList'
    | 'textToSpeechModelList'
    | 'speechToTextModelList'
    | 'imageGenerationModelList'
    | 'videoGenerationModelList'
    | 'decisionModelList'
    | 'promptBlockList'
    | 'tokenSamplerList'
    | 'stopPatternList'
    | 'summarizerList'
    | 'retrievalConfigurationList'
    | 'applicationProgrammingInterfaceKeyContainerList'
    | 'profileList'
    | 'languageModelStrategyList'
    | 'textToSpeechModelStrategyList'
    | 'speechToTextModelStrategyList'
    | 'imageGenerationModelStrategyList'
    | 'videoGenerationModelStrategyList'
    | 'decisionModelStrategyList'
    | 'accountList'
    | 'multiplayerDataList'
    | 'extensionList'
    | 'settings'
    | 'modelUsageControl'
    | 'participantControl'
    | 'alternateTimelines'
    | 'promptGuide'
    | 'aiRecommendation'
    | 'voiceGeneration'
    | 'restrictionReduction'
    | 'cardImport'
    | 'importData'
    | 'exportData'
    | 'dataManager'
    | 'joinSession'
    | 'superSearch'
    | 'gpuMonitor'
    | 'modelInferenceManager'
    | 'chatInspection'
    | 'toolPermissions'
    | 'deviceSecurity';

export interface ModalController {
    isOpen: boolean;
    onOpen: () => void;
    onClose: () => void;
    onToggle: () => void;
}

type ModalStateMap = Record<modalName, boolean>;

export function useAppModals() {
    const [modalStates, setModalStates] = useState<Partial<ModalStateMap>>({});

    const onOpenModal = useCallback((name: modalName) => {
        setModalStates(prev => ({ ...prev, [name]: true }));
    }, []);

    const onCloseModal = useCallback((name: modalName) => {
        setModalStates(prev => ({ ...prev, [name]: false }));
    }, []);

    const onToggleModal = useCallback((name: modalName) => {
        setModalStates(prev => ({ ...prev, [name]: !prev[name] }));
    }, []);

    const closeAll = useCallback(() => {
        setModalStates({});
    }, []);

    const modals = useMemo(() => {
        const names: modalName[] = [
            'interactionDataList',
            'characterList', 'contextList', 'locationList', 'audioTrackList',
            'transportList', 'eventList', 'worldList',
            'languageModelList', 'textToSpeechModelList', 'speechToTextModelList', 'imageGenerationModelList', 'videoGenerationModelList', 'decisionModelList',
            'promptBlockList', 'tokenSamplerList', 'stopPatternList', 'summarizerList', 'retrievalConfigurationList', 'applicationProgrammingInterfaceKeyContainerList',
            'profileList',
            'languageModelStrategyList', 'textToSpeechModelStrategyList', 'speechToTextModelStrategyList', 'imageGenerationModelStrategyList', 'videoGenerationModelStrategyList', 'decisionModelStrategyList',
            'accountList', 'multiplayerDataList', 'extensionList',
            'settings', 'modelUsageControl', 'participantControl', 'alternateTimelines',
            'promptGuide', 'aiRecommendation', 'voiceGeneration', 'restrictionReduction',
            'cardImport', 'importData', 'exportData', 'dataManager', 'joinSession',
            'superSearch', 'gpuMonitor', 'modelInferenceManager', 'chatInspection',
            'toolPermissions', 'deviceSecurity'
        ];

        const acc = {} as Record<modalName, ModalController>;
        for (const name of names) {
            acc[name] = {
                isOpen: !!modalStates[name],
                onOpen: () => onOpenModal(name),
                onClose: () => onCloseModal(name),
                onToggle: () => onToggleModal(name),
            };
        }
        return acc;
    }, [modalStates, onOpenModal, onCloseModal, onToggleModal]);

    return { modals, closeAll };
}