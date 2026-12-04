// src/frontend_src/components/ContextBar.tsx

import { useState, useEffect, useRef } from 'react';
import type { viewMode } from '../types';

interface ContextBarProps {
    viewMode: viewMode;
    onOpenInteractionDataList: () => void;
    onOpenCharacters: () => void;
    onOpenContexts: () => void;
    onOpenLocations: () => void;
    onOpenAudioTracks: () => void;
    onOpenWorlds: () => void;
    onOpenLanguageModels: () => void;
    onOpenTextToSpeechModels?: () => void;
    onOpenSpeechToTextModels?: () => void;
    onOpenImageGenerationModels: () => void;
    onOpenVideoGenerationModels: () => void;
    onOpenDecisionModels: () => void;
    onOpenTokenSamplers: () => void;
    onOpenPromptBlocks: () => void;
    onOpenStopPatterns: () => void;
    onOpenRetrievalConfigurations: () => void;
    onOpenBudgets?: () => void;
    onOpenProfiles: () => void;
    onOpenLanguageModelStrategies?: () => void;
    onOpenTextToSpeechModelStrategies?: () => void;
    onOpenSpeechToTextModelStrategies?: () => void;
    onOpenImageGenerationModelStrategies?: () => void;
    onOpenVideoGenerationModelStrategies?: () => void;
    onOpenDecisionModelStrategies?: () => void;
}

type CategoryId = 'universe' | 'assets' | 'models' | 'components' | 'strategies';

interface CategoryItem {
    id: string;
    icon: string;
    label: string;
    onOpen?: () => void;
}

interface CategoryDefinition {
    id: CategoryId;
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
    onOpenWorlds,
    onOpenPromptBlocks,
    onOpenLanguageModels,
    onOpenTextToSpeechModels,
    onOpenSpeechToTextModels,
    onOpenImageGenerationModels,
    onOpenVideoGenerationModels,
    onOpenDecisionModels,
    onOpenTokenSamplers,
    onOpenStopPatterns,
    onOpenRetrievalConfigurations,
    onOpenBudgets,
    onOpenProfiles,
    onOpenLanguageModelStrategies,
    onOpenTextToSpeechModelStrategies,
    onOpenSpeechToTextModelStrategies,
    onOpenImageGenerationModelStrategies,
    onOpenVideoGenerationModelStrategies,
    onOpenDecisionModelStrategies,
}: ContextBarProps) {
    const [activeCategory, setActiveCategory] = useState<CategoryId | null>(null);
    const barRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setActiveCategory(null);
    }, [viewMode]);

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
    }, [activeCategory]);

    if (viewMode === 'card') return null;

    const categories: CategoryDefinition[] = [
        {
            id: 'universe',
            icon: '🌌',
            label: 'Universe',
            items: [
                { id: 'sessions', icon: '💬', label: 'Sessions', onOpen: onOpenInteractionDataList },
                { id: 'worlds', icon: '🌍', label: 'Worlds', onOpen: onOpenWorlds },
                { id: 'profiles', icon: '👤', label: 'Profiles', onOpen: onOpenProfiles },
            ],
        },
        {
            id: 'assets',
            icon: '🗂️',
            label: 'Assets',
            items: [
                { id: 'characters', icon: '🎭', label: 'Characters', onOpen: onOpenCharacters },
                { id: 'contexts', icon: '📜', label: 'Contexts', onOpen: onOpenContexts },
                { id: 'locations', icon: '📍', label: 'Locations', onOpen: onOpenLocations },
                { id: 'audioTracks', icon: '🔊', label: 'Audio Tracks', onOpen: onOpenAudioTracks },
            ],
        },
        {
            id: 'models',
            icon: '🧠',
            label: 'Models',
            items: [
                { id: 'languageModels', icon: '🤖', label: 'Language Models', onOpen: onOpenLanguageModels },
                { id: 'textToSpeechModels', icon: '🔊', label: 'Text-To-Speech Models', onOpen: onOpenTextToSpeechModels },
                { id: 'speechToTextModels', icon: '🎙️', label: 'Speech-To-Text Models', onOpen: onOpenSpeechToTextModels },
                { id: 'imageGenerationModels', icon: '🎨', label: 'Image Generation Models', onOpen: onOpenImageGenerationModels },
                { id: 'videoGenerationModels', icon: '🎬', label: 'Video Generation Models', onOpen: onOpenVideoGenerationModels },
                { id: 'decisionModels', icon: '⚖️', label: 'Decision Models', onOpen: onOpenDecisionModels },
            ],
        },
        {
            id: 'components',
            icon: '🎛️',
            label: 'Components',
            items: [
                { id: 'promptBlocks', icon: '🧱', label: 'Prompt Blocks', onOpen: onOpenPromptBlocks },
                { id: 'tokenSamplers', icon: '🎚️', label: 'Token Samplers', onOpen: onOpenTokenSamplers },
                { id: 'stopPatterns', icon: '🛑', label: 'Stop Patterns', onOpen: onOpenStopPatterns },
                { id: 'retrievalConfigurations', icon: '🧭', label: 'Retrieval Configurations', onOpen: onOpenRetrievalConfigurations },
            ],
        },
        {
            id: 'strategies',
            icon: '🎯',
            label: 'Strategies',
            items: [
                { id: 'languageModelStrategies', icon: '🤖', label: 'Language Model Strategies', onOpen: onOpenLanguageModelStrategies ?? onOpenBudgets },
                { id: 'textToSpeechModelStrategies', icon: '🔊', label: 'Text-To-Speech Model Strategies', onOpen: onOpenTextToSpeechModelStrategies },
                { id: 'speechToTextModelStrategies', icon: '🎙️', label: 'Speech-To-Text Model Strategies', onOpen: onOpenSpeechToTextModelStrategies },
                { id: 'imageGenerationModelStrategies', icon: '🎨', label: 'Image Generation Model Strategies', onOpen: onOpenImageGenerationModelStrategies },
                { id: 'videoGenerationModelStrategies', icon: '🎬', label: 'Video Generation Model Strategies', onOpen: onOpenVideoGenerationModelStrategies },
                { id: 'decisionModelStrategies', icon: '⚖️', label: 'Decision Model Strategies', onOpen: onOpenDecisionModelStrategies },
            ],
        },
    ];

    const handleToggleCategory = (id: CategoryId) => {
        setActiveCategory(prev => (prev === id ? null : id));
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