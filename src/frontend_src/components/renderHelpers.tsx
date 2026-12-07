// src/frontend_src/components/renderHelpers.tsx

import type React from 'react';
import type { 
    LanguageModel, 
    TextToSpeechModel,
    SpeechToTextModel,
    ImageGenerationModel, 
    VideoGenerationModel, 
    DecisionModel,
    LanguageModelStrategy, 
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy, 
    VideoGenerationModelStrategy, 
    DecisionModelStrategy,
    Profile, 
    RawInteractionData, 
    cloudBackend, 
    promptBlockType 
} from '../types';
import { cloudBackends } from '../dictionaries/languageModelInformation';

export function getRenderSubTextForTriStates(value: number, text: string): React.ReactNode {
    if (value === 0) return null;
    if (value < 0) return `${text} Disabled`;
    return `${text} Enabled`;
}

export function renderLanguageModelSubtext(
    model: LanguageModel,
    runningLanguageModels: Record<string, { isRunning?: boolean; isIdle?: boolean }>,
    selectedLanguageModelId: string | null,
): React.ReactNode {
    const ms = runningLanguageModels[model.id];
    const isCloud = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);

    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8, flexWrap: 'wrap' }}>
            {!!model.mmproj && <span style={{ fontSize: '0.7rem', background: '#8b5cf6', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Multi-Modal</span>}
            {isCloud && <span style={{ fontSize: '0.7rem', background: '#3b82f6', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Cloud</span>}
            {ms?.isRunning && ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#10b981', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Idle</span>}
            {ms?.isRunning && !ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#f59e0b', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Loading</span>}
            {selectedLanguageModelId === model.id && !ms?.isRunning && !isCloud && <span style={{ fontSize: '0.7rem', background: '#6b7280', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Selected (Not Loaded)</span>}
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Context: {(model.contextLength / 1024).toFixed(0)}k</span>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Backend: {model.backend || 'other'}</span>
            <span>{model.description}</span>
        </span>
    );
}

export function renderTextToSpeechModelSubtext(
    model: TextToSpeechModel,
    runningTextToSpeechModels: Record<string, { isRunning?: boolean; isIdle?: boolean }>,
    selectedTextToSpeechModelId: string | null,
): React.ReactNode {
    const ms = runningTextToSpeechModels[model.id];
    const isCloud = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);

    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8, flexWrap: 'wrap' }}>
            {isCloud && <span style={{ fontSize: '0.7rem', background: '#3b82f6', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Cloud</span>}
            {ms?.isRunning && ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#10b981', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Idle</span>}
            {ms?.isRunning && !ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#f59e0b', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Loading</span>}
            {selectedTextToSpeechModelId === model.id && !ms?.isRunning && !isCloud && <span style={{ fontSize: '0.7rem', background: '#6b7280', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Selected (Not Loaded)</span>}
            {model.language && <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Language: {model.language}</span>}
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Backend: {model.backend || 'other'}</span>
            <span>{model.description}</span>
        </span>
    );
}

export function renderSpeechToTextModelSubtext(
    model: SpeechToTextModel,
    runningSpeechToTextModels: Record<string, { isRunning?: boolean; isIdle?: boolean }>,
    selectedSpeechToTextModelId: string | null,
): React.ReactNode {
    const ms = runningSpeechToTextModels[model.id];
    const isCloud = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);

    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8, flexWrap: 'wrap' }}>
            {isCloud && <span style={{ fontSize: '0.7rem', background: '#3b82f6', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Cloud</span>}
            {ms?.isRunning && ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#10b981', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Idle</span>}
            {ms?.isRunning && !ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#f59e0b', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Loading</span>}
            {selectedSpeechToTextModelId === model.id && !ms?.isRunning && !isCloud && <span style={{ fontSize: '0.7rem', background: '#6b7280', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Selected (Not Loaded)</span>}
            {model.language && <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Language: {model.language}</span>}
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Backend: {model.backend || 'other'}</span>
            <span>{model.description}</span>
        </span>
    );
}

export function renderImageGenerationModelSubtext(
    model: ImageGenerationModel,
    runningImageGenerationModels: Record<string, { isRunning?: boolean; isIdle?: boolean }>,
    selectedImageGenerationModelId: string | null,
): React.ReactNode {
    const ms = runningImageGenerationModels[model.id];
    const isCloud = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);

    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8, flexWrap: 'wrap' }}>
            {isCloud && <span style={{ fontSize: '0.7rem', background: '#3b82f6', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Cloud</span>}
            {ms?.isRunning && ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#10b981', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Idle</span>}
            {ms?.isRunning && !ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#f59e0b', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Loading</span>}
            {selectedImageGenerationModelId === model.id && !ms?.isRunning && !isCloud && <span style={{ fontSize: '0.7rem', background: '#6b7280', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Selected (Not Loaded)</span>}
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Backend: {model.backend || 'other'}</span>
            <span>{model.description}</span>
        </span>
    );
}

export function renderVideoGenerationModelSubtext(
    model: VideoGenerationModel,
    runningVideoGenerationModels: Record<string, { isRunning?: boolean; isIdle?: boolean }>,
    selectedVideoGenerationModelId: string | null,
): React.ReactNode {
    const ms = runningVideoGenerationModels[model.id];
    const isCloud = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);

    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8, flexWrap: 'wrap' }}>
            {isCloud && <span style={{ fontSize: '0.7rem', background: '#3b82f6', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Cloud</span>}
            {ms?.isRunning && ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#10b981', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Idle</span>}
            {ms?.isRunning && !ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#f59e0b', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Loading</span>}
            {selectedVideoGenerationModelId === model.id && !ms?.isRunning && !isCloud && <span style={{ fontSize: '0.7rem', background: '#6b7280', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Selected (Not Loaded)</span>}
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Backend: {model.backend || 'other'}</span>
            <span>{model.description}</span>
        </span>
    );
}

export function renderDecisionModelSubtext(
    model: DecisionModel,
    runningDecisionModels: Record<string, { isRunning?: boolean; isIdle?: boolean }>,
    selectedDecisionModelId: string | null,
): React.ReactNode {
    const ms = runningDecisionModels[model.id];
    const isCloud = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);

    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8, flexWrap: 'wrap' }}>
            {isCloud && <span style={{ fontSize: '0.7rem', background: '#3b82f6', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Cloud</span>}
            {ms?.isRunning && ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#10b981', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Idle</span>}
            {ms?.isRunning && !ms?.isIdle && <span style={{ fontSize: '0.7rem', background: '#f59e0b', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Loading</span>}
            {selectedDecisionModelId === model.id && !ms?.isRunning && !isCloud && <span style={{ fontSize: '0.7rem', background: '#6b7280', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', textTransform: 'uppercase' }}>Selected (Not Loaded)</span>}
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Context: {(model.contextLength / 1024).toFixed(0)}k</span>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Temp: {model.temperature}</span>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Backend: {model.backend || 'other'}</span>
            <span>{model.description}</span>
        </span>
    );
}

export function renderLanguageModelStrategySubtext(strategy: LanguageModelStrategy): React.ReactNode {
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8 }}>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Language Models: {strategy.languageModelIds.length} • Budget: ${strategy.maximumBudget}</span>
        </span>
    );
}

export function renderTextToSpeechModelStrategySubtext(strategy: TextToSpeechModelStrategy): React.ReactNode {
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8 }}>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Text-To-Speech Models: {strategy.textToSpeechModelIds.length} • Budget: ${strategy.maximumBudget}</span>
        </span>
    );
}

export function renderSpeechToTextModelStrategySubtext(strategy: SpeechToTextModelStrategy): React.ReactNode {
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8 }}>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Speech-To-Text Models: {strategy.speechToTextModelIds.length} • Budget: ${strategy.maximumBudget}</span>
        </span>
    );
}

export function renderImageGenerationModelStrategySubtext(strategy: ImageGenerationModelStrategy): React.ReactNode {
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8 }}>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Image Models: {strategy.imageGenerationModelIds.length} • Budget: ${strategy.maximumBudget}</span>
        </span>
    );
}

export function renderVideoGenerationModelStrategySubtext(strategy: VideoGenerationModelStrategy): React.ReactNode {
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8 }}>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Video Models: {strategy.videoGenerationModelIds.length} • Budget: ${strategy.maximumBudget}</span>
        </span>
    );
}

export function renderDecisionModelStrategySubtext(strategy: DecisionModelStrategy): React.ReactNode {
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8 }}>
            <span style={{ fontSize: '0.7rem', opacity: 0.6 }}>Decision Models: {strategy.decisionModelIds.length} • Budget: ${strategy.maximumBudget}</span>
        </span>
    );
}

export function renderProfileSubtext(profile: Profile): React.ReactNode {
    const tools = profile?.tools;
    const enableWebSearchText = getRenderSubTextForTriStates(tools.web, "Web Search");
    const enableCalculatorText = getRenderSubTextForTriStates(tools.calculator, "Calculator");
    const enableDialogue = getRenderSubTextForTriStates(tools.dialogue, "Dialogue");
    const enableKnowledge = getRenderSubTextForTriStates(tools.knowledge, "Knowledge"); 
    const enableMemory = getRenderSubTextForTriStates(tools.memory, "Memory");

    const inputStrategy = profile.inputStrategy as promptBlockType[];

    const flags: string[] = [];
    if (profile.forceNameReveal) flags.push('Force Names');
    if (profile.enableCharacterExpression) flags.push('Expressions');
    if (inputStrategy.includes('Sky View')) flags.push('Sky View');
    if (inputStrategy.includes('Weather')) flags.push('Weather');
    if (inputStrategy.includes('Date')) flags.push('Date');
    if (inputStrategy.includes('Time')) flags.push('Time');
    if (inputStrategy.includes('Time Elapsed')) flags.push('Time Elapsed');
    if (inputStrategy.includes('Tool Instructions')) flags.push('Tools');
    if (enableWebSearchText) flags.push(enableWebSearchText as string);
    if (enableCalculatorText) flags.push(enableCalculatorText as string);
    if (enableDialogue) flags.push(enableDialogue as string);
    if (enableKnowledge) flags.push(enableKnowledge as string);
    if (enableMemory) flags.push(enableMemory as string);
    if (profile.narrateTexts && Object.values(profile.narrateTexts).some(Boolean)) flags.push('Narration');
    if (profile.forceEqualInitiative || profile.chatProbability !== -1 || profile.maximumChatStamina !== -1 || profile.nameSensitivity !== -1 || profile.chatImpatienceSensitivity !== -1 || profile.skipProbability !== -1 || profile.memoryRetentionWeight !== -1 || profile.contextSensitivity !== -1) flags.push('Chat Stats Override');

    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '4px', opacity: 0.8, flexWrap: 'wrap' }}>
            {flags.length > 0
                ? flags.map(f => <span key={f} style={{ fontSize: '0.65rem', background: 'var(--accent-bg)', color: 'var(--accent)', padding: '1px 5px', borderRadius: '3px' }}>{f}</span>)
                : <span style={{ fontSize: '0.7rem', opacity: 0.5 }}>No special settings</span>}
        </span>
    );
}

export function renderInteractionDataSubtext(c: RawInteractionData): string {
    const parts: string[] = [];
    if (c.parentInteractionDataId) parts.push(`Branch of ${c.parentInteractionDataId.substring(0, 8)}...`);
    
    const msgCount = c.interactionHistories 
        ? Object.values(c.interactionHistories).reduce((sum, msgs) => sum + msgs.length, 0) 
        : 0;
        
    parts.push(`${msgCount} message${msgCount !== 1 ? 's' : ''}`);
    const characterCount = c.participantIds?.length ?? 0;
    parts.push(`${characterCount} character${characterCount !== 1 ? 's' : ''}`);
    const contextCount = c.contextIds?.length ?? 0;
    if (contextCount > 0) parts.push(`${contextCount} context${contextCount !== 1 ? 's' : ''}`);
    const locationCount = c.locationIds?.length ?? 0;
    if (locationCount > 0) parts.push(`${locationCount} location${locationCount !== 1 ? 's' : ''}`);
    const audioTrackCount = c.audioTrackIds?.length ?? 0;
    if (audioTrackCount > 0) parts.push(`${audioTrackCount} audio track${audioTrackCount !== 1 ? 's' : ''}`);
    return parts.join(' • ');
}

export function renderContextSubtext(i: {
    regularExpressionActivationTriggers?: unknown[];
    images?: unknown[];
    searchTerms?: unknown[];
    urls?: unknown[];
    text?: string;
}): string {
    const parts: string[] = [];
    const imageCount = i.images?.length ?? 0;
    const searchTermCount = i.searchTerms?.length ?? 0;
    const urlCount = i.urls?.length ?? 0;
    
    if (!i.regularExpressionActivationTriggers?.length) parts.push('📌'); else parts.push('⚡');
    
    if (imageCount > 0) parts.push(`🖼️${imageCount}`);
    if (searchTermCount > 0) parts.push(`🔎${searchTermCount}`);
    if (urlCount > 0) parts.push(`🔗${urlCount}`);
    parts.push(`${i.text?.substring(0, 50) || ''}...`);
    return parts.join(' ');
}

export function renderLocationSubtext(loc: {
    regularExpressionActivationTriggers?: unknown[];
    images?: unknown[];
    text?: string;
    characterIdBindings?: string[];
}): string {
    const parts: string[] = [];
    
    if (loc.regularExpressionActivationTriggers?.length) parts.push('⚡');
    else parts.push('📍');
    
    const imageCount = loc.images?.length ?? 0;
    if (imageCount > 0) parts.push(`🖼️${imageCount}`);
    const bindingCount = loc.characterIdBindings?.length ?? 0;
    if (bindingCount > 0) parts.push(`👤${bindingCount}`);
    parts.push(`${loc.text?.substring(0, 50) || ''}...`);
    return parts.join(' ');
}

export function renderExtensionSubtext(ext: { extensionType: string; description: string }): React.ReactNode {
    return (
        <span style={{ display: 'flex', alignItems: 'center', gap: '3px', opacity: 0.8 }}>
            <span style={{ fontSize: '0.65rem', background: 'var(--border)', padding: '2px 3px', borderRadius: '4px', textTransform: 'uppercase' }}>{ext.extensionType.replace(/_/g, ' ')}</span>
            <span>{ext.description}</span>
        </span>
    );
}