// src/frontend_src/components/ChatInput.tsx

import React, { useState } from 'react';
import type { LanguageModelStrategy, InteractionData, Character, viewMode } from '../types';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { useSlashAutocomplete } from '../hooks/useSlashAutocomplete';
import { useUIStore } from '../hooks/useUIStore';
import { FileDropArea } from './FileDropArea';
import { SlashAutocompleteMenu } from './SlashAutocompleteMenu';

interface ChatInputProps {
    viewMode?: viewMode;
    inputText: string;
    setInputText: (text: string) => void;
    pendingFiles: File[];
    setPendingFiles: React.Dispatch<React.SetStateAction<File[]>>;
    isRecording: boolean;
    isListening?: boolean;
    isMicLoading?: boolean;
    isTranscribing?: boolean;
    isLoading: boolean;
    isModelReady: boolean | undefined;
    isModelLoading: boolean;
    modelStatusMessage: string;
    hasSelectedSpeechToTextModel?: boolean;
    hasSelectedTextToSpeechModel?: boolean;
    hasEnabledNarrationTextType?: boolean;
    localProtagonist: Character | null;
    activeLanguageModelStrategy?: LanguageModelStrategy;
    selectedLanguageModelId: string | null;
    interactionData: InteractionData | null;
    fileInputRef: React.RefObject<HTMLInputElement | null>;
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
    onFileSelected: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onInstantSendFiles?: (files: File[]) => void;
    onToggleMicrophone: () => void;
    onSend: () => void;
    onStopGeneration: () => void;
    onOpenLanguageModels: () => void;
    onOpenSpeechToTextModels?: () => void;
    onOpenTextToSpeechModels?: () => void;
    onOpenProfiles?: () => void;
}

const SUPPRESSION_TOOLS = [
    { name: 'knowledge_suppression', icon: '📚', label: 'Knowledge' },
    { name: 'memory_suppression', icon: '🧠', label: 'Memory' },
    { name: 'history_suppression', icon: '🕰️', label: 'History' },
    { name: 'identity_suppression', icon: '🎭', label: 'Identity' },
];

export function ChatInput({
    viewMode,
    inputText, setInputText, pendingFiles, setPendingFiles,
    isRecording, isListening = false, isMicLoading = false, isTranscribing = false,
    isLoading, isModelReady, isModelLoading, modelStatusMessage,
    hasSelectedSpeechToTextModel = true,
    hasSelectedTextToSpeechModel = true,
    hasEnabledNarrationTextType = true,
    localProtagonist, activeLanguageModelStrategy, selectedLanguageModelId,
    interactionData,
    fileInputRef, textareaRef,
    onFileSelected, onInstantSendFiles, onToggleMicrophone, onSend, onStopGeneration, onOpenLanguageModels,
    onOpenSpeechToTextModels, onOpenTextToSpeechModels, onOpenProfiles,
}: ChatInputProps) {
    const isVideoChat = viewMode === 'video chat';
    const isNarrating = useGenerationStore(s => s.isNarrating);
    const isBottomUiHidden = useUIStore(s => s.isBottomUiHidden);
    const showStopButton = isLoading || isNarrating;
    const [showSuppressionMenu, setShowSuppressionMenu] = useState(false);

    const handleFilesDropped = (droppedFiles: File[]) => {
        if (isLoading || !isModelReady || isBottomUiHidden) return;
        if (isVideoChat && onInstantSendFiles) {
            onInstantSendFiles(droppedFiles);
        } else {
            setPendingFiles(prev => [...prev, ...droppedFiles]);
        }
    };

    const handleInternalFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files ? Array.from(e.target.files) : [];
        if (files.length > 0) {
            if (isVideoChat && onInstantSendFiles) {
                onInstantSendFiles(files);
            } else {
                onFileSelected(e);
            }
        }
        requestAnimationFrame(() => { if (fileInputRef.current) fileInputRef.current.value = ''; });
    };

    const handleSuppressionClick = (toolName: string) => {
        setInputText(prev => prev + (prev && !prev.endsWith(' ') ? ' ' : '') + `/${toolName} `);
        setShowSuppressionMenu(false);
        textareaRef.current?.focus();
    };

    const hasSendableInput = isVideoChat
        ? pendingFiles.length > 0
        : (inputText.length > 0 || pendingFiles.length > 0);

    const canSend = !isLoading && Boolean(isModelReady) && Boolean(localProtagonist) && !isTranscribing && !isMicLoading && hasSendableInput;

    const slash = useSlashAutocomplete({
        inputText, setInputText, interactionData, localProtagonist,
        enabled: !isVideoChat,
        focusInput: () => textareaRef.current?.focus(),
        canSubmit: canSend,
        onSubmit: onSend,
    });

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (slash.handleKeyDown(e)) return;

        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (canSend) {
                onSend();
            }
        }
    };

    const micIcon = isMicLoading ? '⏳' : isTranscribing ? '📝' : isRecording ? '⏹' : isListening ? '👂' : '🎙️';
    const micTitle = isMicLoading
        ? 'Loading speech recognition...'
        : isTranscribing
            ? 'Transcribing audio...'
            : isRecording
                ? 'Stop recording'
                : isListening
                    ? 'Hands-free listening (speak to record, click to mute)'
                    : 'Start voice input';
    const isMicDisabled = (!isRecording && !isListening && (isVideoChat ? !isModelReady : (isLoading || !isModelReady))) || isMicLoading || isTranscribing;

    const isSendDisabled = !showStopButton && (!hasSendableInput || !isModelReady || !localProtagonist || isTranscribing || isMicLoading);
    const sendButtonIcon = showStopButton ? '⏹' : (isTranscribing || isMicLoading) ? '⏳' : !isModelReady ? '⏳' : '↑';

    const showLmBanner = !activeLanguageModelStrategy && !isModelReady;
    const showSttBanner = isVideoChat && !hasSelectedSpeechToTextModel;
    const showTtsBanner = isVideoChat && !hasSelectedTextToSpeechModel;
    const showNarrationBanner = isVideoChat && hasSelectedTextToSpeechModel && !hasEnabledNarrationTextType;
    const hasAnyBanner = showLmBanner || showSttBanner || showTtsBanner || showNarrationBanner;

    return (
        <FileDropArea
            disabled={isLoading || !isModelReady || isBottomUiHidden}
            onDropFiles={handleFilesDropped}
            overlayTitle="Drop Files to Send"
            overlaySubtitle="Files will be instantly transmitted to the call"
            className="input-wrapper"
            style={{ 
                position: 'relative', 
                height: 'auto', 
                flex: '0 0 auto', 
                overflow: 'visible' 
            }}
        >
            {hasAnyBanner && (
                <div className="model-status-banner-stack">
                    {showLmBanner && (
                        <div className={`model-status-banner ${!selectedLanguageModelId ? 'model-status-warning' : 'model-status-loading'}`}>
                            {!selectedLanguageModelId && <span className="model-status-icon">🤖</span>}
                            {isModelLoading && <span className="model-status-spinner" />}
                            <span className="model-status-text">{modelStatusMessage}</span>
                            {!selectedLanguageModelId && (
                                <button type="button" className="model-status-action-button" onClick={onOpenLanguageModels}>Open Language Models</button>
                            )}
                        </div>
                    )}

                    {showSttBanner && (
                        <div className="model-status-banner model-status-warning">
                            <span className="model-status-icon">🎙️</span>
                            <span className="model-status-text">No Speech-to-Text model selected- voice input disabled.</span>
                            {onOpenSpeechToTextModels && (
                                <button type="button" className="model-status-action-button" onClick={onOpenSpeechToTextModels}>Open STT Models</button>
                            )}
                        </div>
                    )}

                    {showTtsBanner && (
                        <div className="model-status-banner model-status-warning">
                            <span className="model-status-icon">🗣️</span>
                            <span className="model-status-text">No Text-to-Speech model selected- voice replies muted.</span>
                            {onOpenTextToSpeechModels && (
                                <button type="button" className="model-status-action-button" onClick={onOpenTextToSpeechModels}>Open TTS Models</button>
                            )}
                        </div>
                    )}

                    {showNarrationBanner && (
                        <div className="model-status-banner model-status-warning">
                            <span className="model-status-icon">👤</span>
                            <span className="model-status-text">Voice narration is disabled in the active Profile.</span>
                            {onOpenProfiles && (
                                <button type="button" className="model-status-action-button" onClick={onOpenProfiles}>Open Profiles</button>
                            )}
                        </div>
                    )}
                </div>
            )}

            {!isVideoChat && pendingFiles.length > 0 && (
                <div className="attachment-strip">
                    {pendingFiles.map((f, i) => (
                        <div key={`${f.name}-${i}`} className="attachment-chip">
                            <span className="attachment-name">{f.name}</span>
                            <span className="attachment-size">{(f.size / 1024).toFixed(1)} KB</span>
                            <button type="button" onClick={() => setPendingFiles(p => p.filter((_, j) => j !== i))} className="attachment-remove">×</button>
                        </div>
                    ))}
                </div>
            )}

            {slash.isOpen && <SlashAutocompleteMenu {...slash.menuProps} />}

            <div className="input-area">
                <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isLoading || !isModelReady}
                    className="attach-button toolbar-button"
                    title={isVideoChat ? 'Attach and instantly send file' : 'Attach files'}
                >
                    📎
                </button>
                <input ref={fileInputRef} type="file" multiple hidden onChange={handleInternalFileSelected} />
                
                <button
                    type="button"
                    onClick={onToggleMicrophone}
                    disabled={isMicDisabled}
                    className={`attach-button toolbar-button ${isRecording ? 'stt-mic-active' : ''} ${isTranscribing ? 'stt-mic-transcribing' : ''}`}
                    title={micTitle}
                >
                    {micIcon}
                </button>

                {/* ─── Suppression Tools Dropdown ─── */}
                <div style={{ position: 'relative' }}>
                    <button
                        type="button"
                        onClick={() => setShowSuppressionMenu(prev => !prev)}
                        className="attach-button toolbar-button"
                        title="Suppression Tools (Amnesia / Memory Loss)"
                    >
                        📉
                    </button>
                    {showSuppressionMenu && (
                        <div 
                            className="suppression-menu" 
                            style={{ 
                                position: 'absolute', 
                                bottom: '100%', 
                                left: '50%', 
                                transform: 'translateX(-50%)', 
                                background: 'var(--bg, #222)', 
                                border: '1px solid var(--border, #444)', 
                                borderRadius: '8px', 
                                padding: '8px', 
                                display: 'flex', 
                                gap: '8px', 
                                zIndex: 10,
                                marginBottom: '8px',
                                boxShadow: '0 4px 12px rgba(0,0,0,0.3)'
                            }}
                        >
                            {SUPPRESSION_TOOLS.map(tool => (
                                <button
                                    key={tool.name}
                                    type="button"
                                    onClick={() => handleSuppressionClick(tool.name)}
                                    className="suppression-menu-item"
                                    title={`${tool.label} Suppression`}
                                    style={{ 
                                        background: 'var(--social-bg, #333)', 
                                        border: '1px solid var(--border, #444)', 
                                        borderRadius: '6px', 
                                        cursor: 'pointer', 
                                        fontSize: '1.2rem', 
                                        padding: '8px', 
                                        display: 'flex', 
                                        flexDirection: 'column', 
                                        alignItems: 'center', 
                                        gap: '4px', 
                                        minWidth: '60px',
                                        transition: 'background 0.2s'
                                    }}
                                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--accent-bg, #444)')}
                                    onMouseLeave={e => (e.currentTarget.style.background = 'var(--social-bg, #333)')}
                                >
                                    <span>{tool.icon}</span>
                                    <span style={{ fontSize: '0.7rem', opacity: 0.8, whiteSpace: 'nowrap' }}>{tool.label}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {!isVideoChat && (
                    <textarea
                        ref={textareaRef}
                        value={inputText}
                        onChange={e => setInputText(e.target.value)}
                        onKeyDown={handleKeyDown}
                        {...slash.inputAriaProps}
                        placeholder={isModelReady ? `Chat as ${localProtagonist?.name || 'User'}. Type / for commands.` : isModelLoading ? 'Warming up... please wait' : 'Load a model to start chatting...'}
                        className="chat-input"
                    />
                )}
                {!isVideoChat && (
                    <button
                        type="button"
                        onClick={showStopButton ? onStopGeneration : onSend}
                        disabled={isSendDisabled}
                        className={`send-button ${isSendDisabled && !showStopButton ? 'send-button-disabled' : ''}`}
                        title={showStopButton ? 'Stop generation / audio' : 'Send message'}
                    >
                        {sendButtonIcon}
                    </button>
                )}
            </div>
        </FileDropArea>
    );
}