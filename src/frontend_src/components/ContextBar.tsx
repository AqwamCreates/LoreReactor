// src/frontend_src/components/ContextBar.tsx
import { useState, useEffect, useRef } from 'react';
import type { viewMode } from './views/types';

interface ContextBarProps {
    viewMode: viewMode;
    onOpenInteractionDataList: () => void;
    onOpenCharacters: () => void;
    onOpenContexts: () => void;
    onOpenLocations: () => void;
    onOpenAudioTracks: () => void;
    onOpenWorlds: () => void;
    onOpenLanguageModels: () => void;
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
    onOpenImageGenerationModels,
    onOpenVideoGenerationModels,
    onOpenDecisionModels,
    onOpenTokenSamplers,
    onOpenStopPatterns,
    onOpenRetrievalConfigurations,
    onOpenBudgets,
    onOpenProfiles,
    onOpenLanguageModelStrategies,
    onOpenImageGenerationModelStrategies,
    onOpenVideoGenerationModelStrategies,
    onOpenDecisionModelStrategies,
}: ContextBarProps) {
    const [activeCategory, setActiveCategory] = useState<CategoryId | null>(null);
    const barRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (viewMode !== 'ladder') {
            setActiveCategory(null);
        }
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

    if (viewMode !== 'ladder') return null;

    const categories: CategoryDefinition[] = [
        {
            id: 'universe',
            icon: '🌌',
            label: 'Universe',
            items: [
                { id: 'sessions', icon: '💬', label: 'Sessions', onOpen: onOpenInteractionDataList },
                { id: 'world', icon: '🌍', label: 'World', onOpen: onOpenWorlds },
            ],
        },
        {
            id: 'assets',
            icon: '🗂️',
            label: 'Assets',
            items: [
                { id: 'character', icon: '🎭', label: 'Character', onOpen: onOpenCharacters },
                { id: 'context', icon: '📜', label: 'Context', onOpen: onOpenContexts },
                { id: 'location', icon: '📍', label: 'Location', onOpen: onOpenLocations },
                { id: 'audio', icon: '🔊', label: 'Audio', onOpen: onOpenAudioTracks },
                { id: 'promptBlock', icon: '🧱', label: 'Prompt Block', onOpen: onOpenPromptBlocks },
                { id: 'profile', icon: '👤', label: 'Profile', onOpen: onOpenProfiles },
            ],
        },
        {
            id: 'models',
            icon: '🧠',
            label: 'Models',
            items: [
                { id: 'languageModel', icon: '🤖', label: 'Language Model', onOpen: onOpenLanguageModels },
                { id: 'imageGenerationModel', icon: '🎨', label: 'Image Generation Model', onOpen: onOpenImageGenerationModels },
                { id: 'videoGenerationModel', icon: '🎬', label: 'Video Generation Model', onOpen: onOpenVideoGenerationModels },
                { id: 'decisionModel', icon: '⚖️', label: 'Decision Model', onOpen: onOpenDecisionModels },
            ],
        },
        {
            id: 'components',
            icon: '🎛️',
            label: 'Components',
            items: [
                { id: 'tokenSampler', icon: '🎚️', label: 'Token Sampler', onOpen: onOpenTokenSamplers },
                { id: 'stopPattern', icon: '🛑', label: 'Stop Pattern', onOpen: onOpenStopPatterns },
                { id: 'retrievalStrategy', icon: '🧭', label: 'Retrieval Strategy', onOpen: onOpenRetrievalConfigurations },
            ],
        },
        {
            id: 'strategies',
            icon: '🎯',
            label: 'Strategies',
            items: [
                { id: 'languageModelStrategy', icon: '💰', label: 'Language Model Strategy', onOpen: onOpenLanguageModelStrategies ?? onOpenBudgets },
                { id: 'imageGenerationModelStrategy', icon: '🎨', label: 'Image Generation Model Strategy', onOpen: onOpenImageGenerationModelStrategies },
                { id: 'videoGenerationModelStrategy', icon: '🎬', label: 'Video Generation Model Strategy', onOpen: onOpenVideoGenerationModelStrategies },
                { id: 'decisionModelStrategy', icon: '⚖️', label: 'Decision Model Strategy', onOpen: onOpenDecisionModelStrategies },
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
                                    <div className="context-panel-header">
                                        <span>{category.icon} {category.label}</span>
                                    </div>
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