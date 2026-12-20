// src/frontend_src/components/ContextBar.tsx

import { useEffect, useRef } from 'react';
import type { viewMode } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { useUIStore, type ContextCategoryId } from '../hooks/useUIStore';
import { entityIcons, entitySupersetIcons } from '../dictionaries/icons';

// Centralized icon map: uses entitySupersetIcons and entityIcons as single source of truth
const CONTEXT_ICONS = {
    // Categories
    universe: entitySupersetIcons.universe,
    assets: entitySupersetIcons.asset,
    components: entitySupersetIcons.component,
    models: entitySupersetIcons.model,
    strategies: entitySupersetIcons.strategy,

    // Universe Items
    sessions: entityIcons.interactionData,
    profiles: entityIcons.profile,
    worlds: entityIcons.world,
    accounts: entityIcons.account,
    multiplayerData: entityIcons.multiplayerData,
    joinSession: '🔗',

    // Asset Items
    characters: entityIcons.character,
    contexts: entityIcons.context,
    locations: entityIcons.location,
    audioTracks: entityIcons.audioTrack,
    transports: entityIcons.transport,
    events: entityIcons.event,

    // Model & Strategy Types
    languageModels: entityIcons.languageModel,
    textToSpeech: entityIcons.textToSpeechModel,
    speechToText: entityIcons.speechToTextModel,
    imageGeneration: entityIcons.imageGenerationModel,
    videoGeneration: entityIcons.videoGenerationModel,
    decisionModels: entityIcons.decisionModel,

    // Component Items
    promptBlocks: entityIcons.promptBlock,
    tokenSamplers: entityIcons.tokenSampler,
    stopPatterns: entityIcons.stopPattern,
    summarizers: entityIcons.summarizer,
    retrievalConfigurations: entityIcons.retrievalConfiguration,
    applicationProgrammingInterfaceKeyContainers: entityIcons.applicationProgrammingInterfaceKeyContainer,
} as const;

interface ContextBarProps {
    viewMode: viewMode;
    onOpenInteractionDataList?: () => void;
    onOpenCharacters?: () => void;
    onOpenContexts?: () => void;
    onOpenLocations?: () => void;
    onOpenAudioTracks?: () => void;
    onOpenTransports?: () => void;
    onOpenEvents?: () => void;
    onOpenWorlds?: () => void;
    onOpenLanguageModels?: () => void;
    onOpenTextToSpeechModels?: () => void;
    onOpenSpeechToTextModels?: () => void;
    onOpenImageGenerationModels?: () => void;
    onOpenVideoGenerationModels?: () => void;
    onOpenDecisionModels?: () => void;
    onOpenPromptBlocks?: () => void;
    onOpenTokenSamplers?: () => void;
    onOpenStopPatterns?: () => void;
    onOpenSummarizers?: () => void;
    onOpenRetrievalConfigurations?: () => void;
    onOpenApplicationProgrammingInterfaceKeyContainers?: () => void;
    onOpenProfiles?: () => void;
    onOpenBudgets?: () => void;
    onOpenLanguageModelStrategies?: () => void;
    onOpenTextToSpeechModelStrategies?: () => void;
    onOpenSpeechToTextModelStrategies?: () => void;
    onOpenImageGenerationModelStrategies?: () => void;
    onOpenVideoGenerationModelStrategies?: () => void;
    onOpenDecisionModelStrategies?: () => void;
    onOpenAccounts?: () => void;
    onOpenMultiplayerData?: () => void;
    onOpenJoinSession?: () => void;
}

interface CategoryItem {
    id: string;
    icon: string;
    label: string;
    onOpen?: () => void;
}

interface CategoryDefinition {
    id: ContextCategoryId;
    icon: string;
    label: string;
    items: CategoryItem[];
}

export function ContextBar({
    viewMode,
    onOpenInteractionDataList,
    onOpenCharacters,
    onOpenContexts,
    onOpenLocations,
    onOpenAudioTracks,
    onOpenTransports,
    onOpenEvents,
    onOpenWorlds,
    onOpenLanguageModels,
    onOpenTextToSpeechModels,
    onOpenSpeechToTextModels,
    onOpenImageGenerationModels,
    onOpenVideoGenerationModels,
    onOpenDecisionModels,
    onOpenPromptBlocks,
    onOpenTokenSamplers,
    onOpenStopPatterns,
    onOpenSummarizers,
    onOpenRetrievalConfigurations,
    onOpenApplicationProgrammingInterfaceKeyContainers,
    onOpenProfiles,
    onOpenBudgets,
    onOpenLanguageModelStrategies,
    onOpenTextToSpeechModelStrategies,
    onOpenSpeechToTextModelStrategies,
    onOpenImageGenerationModelStrategies,
    onOpenVideoGenerationModelStrategies,
    onOpenDecisionModelStrategies,
    onOpenAccounts,
    onOpenMultiplayerData,
    onOpenJoinSession,
}: ContextBarProps) {
    const modals = useEntitiesStore(s => s.modals);
    const activeCategory = useUIStore(s => s.activeContextCategory);
    const setActiveCategory = useUIStore(s => s.setActiveContextCategory);
    const barRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setActiveCategory(null);
    }, [viewMode, setActiveCategory]);

    useEffect(() => {
        if (!activeCategory) return;

        const handlePointerDown = (e: MouseEvent | TouchEvent) => {
            if (barRef.current && !barRef.current.contains(e.target as Node)) {
                setActiveCategory(null);
            }
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setActiveCategory(null);
            }
        };

        document.addEventListener('mousedown', handlePointerDown, true);
        document.addEventListener('touchstart', handlePointerDown, true);
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('mousedown', handlePointerDown, true);
            document.removeEventListener('touchstart', handlePointerDown, true);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [activeCategory, setActiveCategory]);

    if (viewMode === 'card') return null;

    const categories: CategoryDefinition[] = [
        {
            id: 'universe',
            icon: CONTEXT_ICONS.universe,
            label: 'Universe',
            items: [
                { id: 'sessions', icon: CONTEXT_ICONS.sessions, label: 'Sessions', onOpen: onOpenInteractionDataList ?? modals.interactionDataList?.onOpen },
                { id: 'profiles', icon: CONTEXT_ICONS.profiles, label: 'Profiles', onOpen: onOpenProfiles ?? modals.profileList?.onOpen },
                { id: 'worlds', icon: CONTEXT_ICONS.worlds, label: 'Worlds', onOpen: onOpenWorlds ?? modals.worldList?.onOpen },
                { id: 'accounts', icon: CONTEXT_ICONS.accounts, label: 'Accounts', onOpen: onOpenAccounts ?? modals.accountList?.onOpen },
                { id: 'multiplayerData', icon: CONTEXT_ICONS.multiplayerData, label: 'Multiplayer Data', onOpen: onOpenMultiplayerData ?? modals.multiplayerDataList?.onOpen },
                { id: 'joinSession', icon: CONTEXT_ICONS.joinSession, label: 'Join Session', onOpen: onOpenJoinSession ?? modals.joinSession?.onOpen },
            ],
        },
        {
            id: 'assets',
            icon: CONTEXT_ICONS.assets,
            label: 'Assets',
            items: [
                { id: 'characters', icon: CONTEXT_ICONS.characters, label: 'Characters', onOpen: onOpenCharacters ?? modals.characterList?.onOpen },
                { id: 'contexts', icon: CONTEXT_ICONS.contexts, label: 'Contexts', onOpen: onOpenContexts ?? modals.contextList?.onOpen },
                { id: 'locations', icon: CONTEXT_ICONS.locations, label: 'Locations', onOpen: onOpenLocations ?? modals.locationList?.onOpen },
                { id: 'audioTracks', icon: CONTEXT_ICONS.audioTracks, label: 'Audio Tracks', onOpen: onOpenAudioTracks ?? modals.audioTrackList?.onOpen },
                { id: 'transports', icon: CONTEXT_ICONS.transports, label: 'Transports', onOpen: onOpenTransports ?? modals.transportList?.onOpen },
                { id: 'events', icon: CONTEXT_ICONS.events, label: 'Events', onOpen: onOpenEvents ?? modals.eventList?.onOpen },
            ],
        },
        {
            id: 'components',
            icon: CONTEXT_ICONS.components,
            label: 'Components',
            items: [
                { id: 'promptBlocks', icon: CONTEXT_ICONS.promptBlocks, label: 'Prompt Blocks', onOpen: onOpenPromptBlocks ?? modals.promptBlockList?.onOpen },
                { id: 'tokenSamplers', icon: CONTEXT_ICONS.tokenSamplers, label: 'Token Samplers', onOpen: onOpenTokenSamplers ?? modals.tokenSamplerList?.onOpen },
                { id: 'stopPatterns', icon: CONTEXT_ICONS.stopPatterns, label: 'Stop Patterns', onOpen: onOpenStopPatterns ?? modals.stopPatternList?.onOpen },
                { id: 'summarizers', icon: CONTEXT_ICONS.summarizers, label: 'Summarizers', onOpen: onOpenSummarizers ?? modals.summarizerList?.onOpen },
                { id: 'retrievalConfigurations', icon: CONTEXT_ICONS.retrievalConfigurations, label: 'Retrieval Configurations', onOpen: onOpenRetrievalConfigurations ?? modals.retrievalConfigurationList?.onOpen },
                { id: 'applicationProgrammingInterfaceKeyContainers', icon: CONTEXT_ICONS.applicationProgrammingInterfaceKeyContainers, label: 'API Key Containers', onOpen: onOpenApplicationProgrammingInterfaceKeyContainers ?? modals.applicationProgrammingInterfaceKeyContainerList?.onOpen },
            ],
        },
        {
            id: 'models',
            icon: CONTEXT_ICONS.models,
            label: 'Models',
            items: [
                { id: 'languageModels', icon: CONTEXT_ICONS.languageModels, label: 'Language Models', onOpen: onOpenLanguageModels ?? modals.languageModelList?.onOpen },
                { id: 'textToSpeechModels', icon: CONTEXT_ICONS.textToSpeech, label: 'Text-To-Speech Models', onOpen: onOpenTextToSpeechModels ?? modals.textToSpeechModelList?.onOpen },
                { id: 'speechToTextModels', icon: CONTEXT_ICONS.speechToText, label: 'Speech-To-Text Models', onOpen: onOpenSpeechToTextModels ?? modals.speechToTextModelList?.onOpen },
                { id: 'imageGenerationModels', icon: CONTEXT_ICONS.imageGeneration, label: 'Image Generation Models', onOpen: onOpenImageGenerationModels ?? modals.imageGenerationModelList?.onOpen },
                { id: 'videoGenerationModels', icon: CONTEXT_ICONS.videoGeneration, label: 'Video Generation Models', onOpen: onOpenVideoGenerationModels ?? modals.videoGenerationModelList?.onOpen },
                { id: 'decisionModels', icon: CONTEXT_ICONS.decisionModels, label: 'Decision Models', onOpen: onOpenDecisionModels ?? modals.decisionModelList?.onOpen },
            ],
        },
        {
            id: 'strategies',
            icon: CONTEXT_ICONS.strategies,
            label: 'Strategies',
            items: [
                { id: 'languageModelStrategies', icon: entityIcons.languageModelStrategy, label: 'Language Model Strategies', onOpen: onOpenLanguageModelStrategies ?? onOpenBudgets ?? modals.languageModelStrategyList?.onOpen },
                { id: 'textToSpeechModelStrategies', icon: entityIcons.textToSpeechModelStrategy, label: 'Text-To-Speech Model Strategies', onOpen: onOpenTextToSpeechModelStrategies ?? modals.textToSpeechModelStrategyList?.onOpen },
                { id: 'speechToTextModelStrategies', icon: entityIcons.speechToTextModelStrategy, label: 'Speech-To-Text Model Strategies', onOpen: onOpenSpeechToTextModelStrategies ?? modals.speechToTextModelStrategyList?.onOpen },
                { id: 'imageGenerationModelStrategies', icon: entityIcons.imageGenerationModelStrategy, label: 'Image Generation Model Strategies', onOpen: onOpenImageGenerationModelStrategies ?? modals.imageGenerationModelStrategyList?.onOpen },
                { id: 'videoGenerationModelStrategies', icon: entityIcons.videoGenerationModelStrategy, label: 'Video Generation Model Strategies', onOpen: onOpenVideoGenerationModelStrategies ?? modals.videoGenerationModelStrategyList?.onOpen },
                { id: 'decisionModelStrategies', icon: entityIcons.decisionModelStrategy, label: 'Decision Model Strategies', onOpen: onOpenDecisionModelStrategies ?? modals.decisionModelStrategyList?.onOpen },
            ],
        },
    ];

    const handleToggleCategory = (id: ContextCategoryId) => {
        setActiveCategory(activeCategory === id ? null : id);
    };

    const handleSelectItem = (item: CategoryItem) => {
        if (!item.onOpen) return;
        setActiveCategory(null);
        item.onOpen();
    };

    return (
        <div ref={barRef} className="context-bar">
            <div className="context-bar-row">
                {categories.map((category) => {
                    const isOpen = activeCategory === category.id;
                    return (
                        <div key={category.id} className="context-bar-slot">
                            {isOpen && (
                                <div
                                    className="context-panel"
                                    role="menu"
                                    aria-label={category.label}
                                >
                                    <div className="context-panel-list">
                                        {category.items.map((item) => {
                                            const isDisabled = !item.onOpen;
                                            return (
                                                <button
                                                    key={item.id}
                                                    type="button"
                                                    role="menuitem"
                                                    disabled={isDisabled}
                                                    className={`context-panel-item ${isDisabled ? 'context-panel-item-disabled' : ''}`}
                                                    onClick={() => handleSelectItem(item)}
                                                >
                                                    <span className="context-panel-item-icon">{item.icon}</span>
                                                    <span className="context-panel-item-label">{item.label}</span>
                                                    {isDisabled && <span className="context-panel-item-badge">Soon</span>}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            <button
                                type="button"
                                className={`context-bar-trigger ${isOpen ? 'active' : ''}`}
                                onClick={() => handleToggleCategory(category.id)}
                                aria-expanded={isOpen}
                                aria-haspopup="menu"
                                title={category.label}
                            >
                                <span className="context-bar-trigger-icon">{category.icon}</span>
                                <span className="context-bar-trigger-label">{category.label}</span>
                            </button>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

export default ContextBar;