// src/frontend_src/components/CharacterCardImporterModal.tsx

import type React from 'react';
import { useState, useRef } from 'react';
import type { Character, Context, tool, StarterPrompt, DialoguePrompt } from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { parseCharacterCard, mapCardToEditorFields, type ParsedCharacterCardExtended } from '../utilities/characterCardParser';
import {
    getInitiativeWeightValueFromText,
    getChatProbabilityValue,
    getThinkingLevelValueFromText,
    getMaximumChatStaminaValueFromText,
    getChatStaminaRegenerationRateValueFromText,
    getNameSensitivityValueFromText,
    getSkipProbabilityValueFromText,
    getChatImpatienceSensitivityValueFromText,
    getVisualSensitivityValueFromText,
    getAudioSensitivityValueFromText,
    getMemoryRetentionWeightValueFromText,
    getContextSensitivityValueFromText,
    getMaximumActionStaminaValueFromText,
    getActionStaminaRegenerationRateValueFromText,
} from '../utilities/traitDetection';
import { detectToolsFromText, type DetectedToolsResult } from '../utilities/toolDetection';
import { ToolPermissionModal } from './ToolPermissionModal';
import { uploadCharacterImage } from '../storages/serverStorage';
import { FileDropArea } from './FileDropArea';
import { v4 as uuidv4 } from 'uuid';
import { defaultCharacterTools } from '../dictionaries/defaults';
import '../main.css';

interface ImportPreview {
    character: Character;
    lorebookContexts: Context[];
    emotionImageCount: number;
    cardFileName: string;
    specVersion?: string;
    nickname?: string;
    detectedTools: DetectedToolsResult;
}

export function CharacterCardImporterModal() {
    const { modals, entityModals, allTokenSamplers } = useRuntimeStore();
    const onClose = modals.cardImport.onClose;

    const [preview, setPreview] = useState<ImportPreview | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [includeLorebook, setIncludeLorebook] = useState(true);
    const [showToolPermissionModal, setShowToolPermissionModal] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const reset = () => {
        setPreview(null);
        setError(null);
        setIsProcessing(false);
        setIsSaving(false);
        setIncludeLorebook(true);
        setShowToolPermissionModal(false);
    };

    const handleClose = () => {
        if (isSaving) return;
        reset();
        onClose();
    };

    const processCardFile = async (file: File) => {
        setIsProcessing(true);
        setError(null);
        setPreview(null);
        setShowToolPermissionModal(false);

        try {
            const card = await parseCharacterCard(file);
            if (!card) {
                setError('Not a valid character card. Ensure it follows TavernAI V1/V2/V3 spec (PNG, CharX, or JSON).');
                setIsProcessing(false);
                return;
            }

            const extended = card as ParsedCharacterCardExtended;
            const fields = mapCardToEditorFields(card);
            const now = Date.now();
            const charId = uuidv4();

            // Upload the card image as the neutral portrait (only for PNG files)
            let neutralFilename: string | undefined;
            const fileNameLower = file.name.toLowerCase();
            if (fileNameLower.endsWith('.png') || file.type === 'image/png') {
                try {
                    neutralFilename = await uploadCharacterImage(charId, file);
                } catch {
                    setError('Failed to upload character image from card.');
                    setIsProcessing(false);
                    return;
                }
            }

            // Build images record with neutral + any extracted emotion images
            const images: Record<string, string> = {};
            if (neutralFilename) images.neutral = neutralFilename;
            if (extended.emotionImages) {
                for (const [emotion, filename] of Object.entries(extended.emotionImages)) {
                    if (filename && !images[emotion]) images[emotion] = filename;
                }
            }

            // Auto-detect traits from combined text
            const traitText = `${fields.name} ${fields.systemPrompt}`;
            const initiativeWeight = getInitiativeWeightValueFromText(traitText);
            const chatProbability = getChatProbabilityValue(traitText);
            const thinkingLevel = getThinkingLevelValueFromText(traitText);
            const maximumChatStamina = getMaximumChatStaminaValueFromText(traitText);
            const chatStaminaRegenerationRate = getChatStaminaRegenerationRateValueFromText(traitText);
            const nameSensitivity = getNameSensitivityValueFromText(traitText);
            const visualSensitivity = getVisualSensitivityValueFromText(traitText);
            const audioSensitivity = getAudioSensitivityValueFromText(traitText);
            const skipProbability = getSkipProbabilityValueFromText(traitText);
            const chatImpatienceSensitivity = getChatImpatienceSensitivityValueFromText(traitText);
            const memoryRetentionWeight = getMemoryRetentionWeightValueFromText(traitText);
            const contextSensitivity = getContextSensitivityValueFromText(traitText);
            const maximumActionStamina = getMaximumActionStaminaValueFromText(traitText);
            const actionStaminaRegenerationRate = getActionStaminaRegenerationRateValueFromText(traitText);

            // Auto-detect recommended tools from card text
            const detectedTools = detectToolsFromText(traitText);

            // By default, enable safe in-world tools that matched persona, plus baseline defaults.
            const initialTools: Record<tool, boolean> = { ...defaultCharacterTools };
            for (const rule of detectedTools.inWorldReadonly) {
                initialTools[rule.tool] = true;
            }
            for (const rule of detectedTools.inWorldMutating) {
                initialTools[rule.tool] = true;
            }

            // Assign default tokenSampler if available
            const defaultLanguageModelTokenSampler = allTokenSamplers.length > 0 ? allTokenSamplers[0] : undefined;

            // Build starterPrompts from firstMes / alternateGreetings
            const starterPromptsArray: StarterPrompt[] = [];
            const seenStarterTexts = new Set<string>();

            const addStarterPrompt = (text: string) => {
                if (text && !seenStarterTexts.has(text)) {
                    seenStarterTexts.add(text);
                    starterPromptsArray.push({
                        id: uuidv4(),
                        name: `Starter Prompt ${starterPromptsArray.length + 1}`,
                        text: text,
                        weight: 1,
                        skipProbability: 0,
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    });
                }
            };

            if (fields.firstMessage) {
                addStarterPrompt(fields.firstMessage);
            }
            if (extended.alternateGreetings) {
                for (const greeting of extended.alternateGreetings) {
                    addStarterPrompt(greeting);
                }
            }

            // Each <START> block in mes_example is a separate example dialogue
            const dialoguePromptsArray: DialoguePrompt[] = fields.dialoguePrompt
                .split(/<START>/i)
                .map(block => block.trim())
                .filter(Boolean)
                .map((text, index) => ({
                    id: uuidv4(),
                    name: `Example Dialogue ${index + 1}`,
                    text,
                    dialoguePromptBindings: [],
                    weight: 1,
                    breakProbability: 0,
                    skipProbability: 0,
                    firstCreatedTimestamp: now,
                    lastUpdatedTimestamp: now,
                }));

            // Use nickname as aliases if present
            const aliases: string[] = [];
            if (extended.nickname && extended.nickname !== fields.name) {
                aliases.push(extended.nickname);
            }

            const character: Character = {
                id: charId,
                name: fields.name || 'Unnamed Character',
                description: fields.description || '',
                aliases: aliases.length > 0 ? aliases : undefined,
                systemPrompt: fields.systemPrompt || '',
                thinkPrompt: undefined,
                appearancePrompt: fields.appearancePrompt || undefined,
                dialoguePrompts: dialoguePromptsArray.length > 0 ? dialoguePromptsArray : undefined,
                starterPrompts: starterPromptsArray.length > 0 ? starterPromptsArray : undefined,
                images: Object.keys(images).length > 0 ? images : undefined,
                languageModelTokenSampler: defaultLanguageModelTokenSampler,
                stopPatterns: undefined,
                characterStatistics: {
                    initiativeWeight,
                    chatProbability,
                    thinkingLevel,
                    maximumChatStamina,
                    chatStaminaRegenerationRate,
                    nameSensitivity,
                    chatImpatienceSensitivity,
                    visualSensitivity,
                    audioSensitivity,
                    skipProbability,
                    memoryRetentionWeight,
                    contextSensitivity,
                    maximumActionStamina,
                    actionStaminaRegenerationRate,
                },
                doNotInjectCharacterImage: false,
                tools: initialTools,
                clothings: [],
                knownCharacterNames: {},
                textCharacterInjections: [],
                memories: {},
                numberOfMessagesToDisableThinkPrompt: 1,
                numberOfMessagesToDisableMetaThinkInstructions: 1,
                numberOfMessagesToDisableDialoguePrompt: 1,
                numberOfMessagesToDisableStarterPrompt: 1,
                firstCreatedTimestamp: extended.creationDate || now,
                lastUpdatedTimestamp: extended.modificationDate || now,
            };

            // Build finalized lorebook contexts
            const lorebookContexts: Context[] = (extended.lorebookContexts || []).map(entry => ({
                id: uuidv4(),
                name: entry.name || 'Lorebook Entry',
                description: undefined,
                text: entry.text || '',
                images: undefined,
                searchTerms: undefined,
                searchEngine: undefined,
                urls: undefined,
                includeLinkImages: false,
                maximumLinkDepth: 1,
                linkFetchMode: 'summary' as const,
                limitLinksToSubdirectory: false,
                fetchCacheTimeToLiveMs: undefined,
                regularExpressionActivationTriggers: entry.regularExpressionActivationTriggers,
                regularExpressionDeactivationTriggers: undefined,
                regularExpressionExclusionActivationTriggers: undefined,
                regularExpressionExclusionDeactivationTriggers: undefined,
                messageFilterRegularExpressionActivationTriggers: undefined,
                messageFilterRegularExpressionDeactivationTriggers: undefined,
                messageFilterRegularExpressionExclusionActivationTriggers: undefined,
                messageFilterRegularExpressionExclusionDeactivationTriggers: undefined,
                tokenBudget: entry.tokenBudget,
                maximumRecursionDepth: 1,
                insertionDepth: entry.insertionDepth ?? 0,
                // Lore naming {{character}} would read as the speaker's own history to anyone else
                characterIdBindings: entry.text?.includes('{{character}}') ? [charId] : [],
                useBase64Encoding: false,
                isAutoGenerated: undefined,
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
            } as Context));

            setPreview({
                character,
                lorebookContexts,
                emotionImageCount: extended.emotionImages ? Object.keys(extended.emotionImages).length : 0,
                cardFileName: file.name,
                specVersion: extended.specVersion,
                nickname: extended.nickname,
                detectedTools,
            });

            if (detectedTools.osPrivileged.length > 0 || detectedTools.entityAdmin.length > 0 || detectedTools.ambient.length > 0) {
                setShowToolPermissionModal(true);
            }
        } catch (error) {
            setError(`Failed to parse character card: ${(error as Error).message}`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = '';
        await processCardFile(file);
    };

    const handleDropFiles = async (files: File[]) => {
        const file = files[0];
        if (!file) return;
        await processCardFile(file);
    };

    const handleConfirmSave = async () => {
        if (!preview) return;
        setIsSaving(true);
        setError(null);

        try {
            await entityModals.onSave(preview.character, 'character');

            if (includeLorebook && preview.lorebookContexts.length > 0) {
                let savedCount = 0;
                for (const context of preview.lorebookContexts) {
                    try {
                        await entityModals.onSave(context, 'context');
                        savedCount++;
                    } catch (error) {
                        // continue saving remaining contexts
                        console.warn('[CharacterCardImporterModal] Failed to save a context, continuing with the rest:', error);
                    }
                }
                if (savedCount < preview.lorebookContexts.length) {
                    setError(`Character saved, but only ${savedCount}/${preview.lorebookContexts.length} lorebook entries were saved.`);
                    setIsSaving(false);
                    return;
                }
            }

            reset();
            onClose();
        } catch (error) {
            setError(`Save failed: ${(error as Error).message}`);
        } finally {
            setIsSaving(false);
        }
    };

    const activeToolsCount = preview
        ? Object.values(preview.character.tools).filter(Boolean).length
        : 0;

    return (
        <>
            <div className="modal-overlay" onClick={handleClose}>
                <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                    <FileDropArea
                        disabled={isSaving || isProcessing}
                        onDropFiles={handleDropFiles}
                        overlayTitle="Drop Character Card"
                        overlaySubtitle="Drop TavernAI Card (PNG, CharX, JSON)"
                    >
                        <div className="modal-header">
                            <h2>Import Character Card</h2>
                            <div className="editor-modal-actions">
                                <button
                                    type="button"
                                    className="editor-button editor-button-cancel"
                                    onClick={handleClose}
                                    disabled={isSaving || isProcessing}
                                >
                                    {preview ? 'Cancel' : 'Close'}
                                </button>
                            </div>
                        </div>

                        <div className="modal-body editor-modal-body">
                            {error && <div className="editor-error-message editor-error-centered">{error}</div>}

                            {/* File Selection */}
                            {!preview && !isProcessing && (
                                <div className="entity-upload-state" style={{ textAlign: 'center', padding: '40px 20px' }}>
                                    <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🎴</div>
                                    <div style={{ fontSize: '0.9rem', fontWeight: 'bold', marginBottom: '8px' }}>Select or Drop a Character Card</div>
                                    <div style={{ fontSize: '0.7rem', opacity: 0.6, marginBottom: '20px' }}>
                                        Supports TavernAI V1, V2, and V3 formats.<br />
                                        Accepts PNG, CharX (.charx), and JSON files.<br />
                                        Characters, emotion images, and lorebook entries will be extracted automatically.
                                    </div>
                                    <button
                                        type="button"
                                        className="editor-button editor-button-save entity-upload-button"
                                        onClick={() => fileInputRef.current?.click()}
                                    >
                                        Choose File
                                    </button>
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept=".png,.charx,.json,image/png,application/zip,application/json"
                                        hidden
                                        onChange={handleFileSelected}
                                    />
                                </div>
                            )}

                            {/* Processing State */}
                            {isProcessing && (
                                <div style={{ textAlign: 'center', padding: '60px 20px' }}>
                                    <div style={{ fontSize: '2rem', marginBottom: '12px' }}>⏳</div>
                                    <div style={{ fontSize: '0.85rem', opacity: 0.7 }}>Parsing character card & analyzing persona...</div>
                                </div>
                            )}

                            {/* Preview & Confirm */}
                            {preview && !isProcessing && (
                                <>
                                    {/* Character Summary */}
                                    <div className="editor-section">
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                            <span className="editor-section-title" style={{ margin: 0 }}>Character Preview</span>
                                            <button
                                                type="button"
                                                className="editor-button editor-button-save"
                                                disabled={isSaving}
                                                onClick={() =>
                                                    entityModals.onOpenModal('character', preview.character, false, (updated: Character) => {
                                                        setPreview(prev => (prev ? { ...prev, character: updated } : null));
                                                    })
                                                }
                                                style={{ fontSize: '0.7rem', padding: '4px 12px', minHeight: '26px' }}
                                            >
                                                ✏️ Open in Editor
                                            </button>
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '0.75rem' }}>
                                            <div><strong>Name:</strong> {preview.character.name}</div>
                                            <div><strong>Source:</strong> {preview.cardFileName}</div>
                                            {preview.nickname && <div><strong>Nickname:</strong> {preview.nickname}</div>}
                                            {preview.specVersion && <div><strong>Spec:</strong> V{preview.specVersion}</div>}
                                            <div><strong>Description:</strong> {preview.character.description?.substring(0, 80) || '(none)'}{preview.character.description && preview.character.description.length > 80 ? '...' : ''}</div>
                                            <div><strong>Emotion Images:</strong> {preview.emotionImageCount}</div>
                                            <div><strong>System Prompt:</strong> {preview.character.systemPrompt ? `${preview.character.systemPrompt.length} chars` : '(none)'}</div>
                                            <div><strong>Starter Prompts:</strong> {preview.character.starterPrompts ? preview.character.starterPrompts.length : 0}</div>
                                            <div><strong>Example Dialogues:</strong> {preview.character.dialoguePrompts?.length ?? 0}</div>
                                        </div>
                                        <div style={{ marginTop: '8px', fontSize: '0.65rem', opacity: 0.5 }}>
                                            Traits auto-detected: IW={preview.character.characterStatistics.initiativeWeight.toFixed(1)} · CP={preview.character.characterStatistics.chatProbability.toFixed(2)} · TL={preview.character.characterStatistics.thinkingLevel} · Chat Stamina={preview.character.characterStatistics.maximumChatStamina} · Chat Regen={preview.character.characterStatistics.chatStaminaRegenerationRate.toFixed(2)} · Action Stamina={preview.character.characterStatistics.maximumActionStamina} · Action Regen={preview.character.characterStatistics.actionStaminaRegenerationRate.toFixed(2)} · NS={preview.character.characterStatistics.nameSensitivity.toFixed(1)} · CIS={preview.character.characterStatistics.chatImpatienceSensitivity.toFixed(1)} · VS={preview.character.characterStatistics.visualSensitivity.toFixed(1)} · AS={preview.character.characterStatistics.audioSensitivity.toFixed(1)}
                                        </div>
                                    </div>

                                    {/* Tool Permissions & Detection Banner */}
                                    <div className="editor-section">
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                            <span className="editor-section-title" style={{ margin: 0 }}>
                                                Tool Permissions ({activeToolsCount} active)
                                            </span>
                                            <button
                                                type="button"
                                                className="toolbar-button"
                                                onClick={() => setShowToolPermissionModal(true)}
                                                style={{ fontSize: '0.7rem', width: 'auto', padding: '2px 8px', height: '26px' }}
                                            >
                                                🛡️ Configure Tools
                                            </button>
                                        </div>

                                        {/* Warning for High-Privilege Tools */}
                                        {(preview.detectedTools.osPrivileged.length > 0 || preview.detectedTools.entityAdmin.length > 0) && (
                                            <div
                                                className="model-status-banner model-status-warning"
                                                style={{ margin: '8px 0 0 0', padding: '6px 10px', fontSize: '0.7rem', borderRadius: '6px', cursor: 'pointer' }}
                                                onClick={() => setShowToolPermissionModal(true)}
                                            >
                                                <span className="model-status-icon">⚠️</span>
                                                <div className="model-status-text" style={{ textAlign: 'left' }}>
                                                    <strong>{preview.detectedTools.osPrivileged.length + preview.detectedTools.entityAdmin.length} Privileged Tool(s) Detected</strong>: {[...preview.detectedTools.osPrivileged, ...preview.detectedTools.entityAdmin].map(p => p.tool).join(', ')}. Click to review permissions.
                                                </div>
                                            </div>
                                        )}

                                        {(preview.detectedTools.osPrivileged.length + preview.detectedTools.entityAdmin.length) === 0 && (preview.detectedTools.inWorldReadonly.length + preview.detectedTools.inWorldMutating.length) > 0 && (
                                            <div style={{ fontSize: '0.65rem', opacity: 0.6, marginTop: '4px' }}>
                                                Roleplay tools enabled from persona: {[...preview.detectedTools.inWorldReadonly, ...preview.detectedTools.inWorldMutating].map(s => s.tool).join(', ')}
                                            </div>
                                        )}
                                    </div>

                                    {/* Lorebook Summary */}
                                    {preview.lorebookContexts.length > 0 && (
                                        <div className="editor-section">
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <span className="editor-section-title">Lorebook Entries ({preview.lorebookContexts.length})</span>
                                                <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={includeLorebook}
                                                        onChange={e => setIncludeLorebook(e.target.checked)}
                                                        className="editor-checkbox-input"
                                                        disabled={isSaving}
                                                    />
                                                    <span style={{ fontSize: '0.7rem' }}>Import</span>
                                                </label>
                                            </div>
                                            {includeLorebook && (
                                                <div style={{ maxHeight: '180px', overflowY: 'auto', marginTop: '8px', border: '1px solid var(--border)', borderRadius: '6px', padding: '6px' }}>
                                                    {preview.lorebookContexts.map((context, i) => {
                                                        const firstTrigger = context.regularExpressionActivationTriggers?.[0]?.trigger;
                                                        return (
                                                            <div
                                                                key={context.id}
                                                                style={{
                                                                    display: 'flex',
                                                                    justifyContent: 'space-between',
                                                                    alignItems: 'center',
                                                                    gap: '8px',
                                                                    fontSize: '0.7rem',
                                                                    padding: '6px 4px',
                                                                    borderBottom: i < preview.lorebookContexts.length - 1 ? '1px solid var(--border)' : 'none',
                                                                }}
                                                            >
                                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                                    <strong>{context.name}</strong>
                                                                    {firstTrigger && (
                                                                        <span style={{ opacity: 0.5, marginLeft: '6px', fontFamily: 'monospace', fontSize: '0.6rem' }}>
                                                                            /{firstTrigger}/
                                                                        </span>
                                                                    )}
                                                                    <div style={{ opacity: 0.6, fontSize: '0.6rem', marginTop: '2px' }}>
                                                                        {context.text?.substring(0, 100) || '(no content)'}{context.text && context.text.length > 100 ? '...' : ''}
                                                                    </div>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    className="editor-button editor-button-cancel"
                                                                    disabled={isSaving}
                                                                    onClick={() =>
                                                                        entityModals.onOpenModal('context', context, false, (updated: Context) => {
                                                                            setPreview(prev =>
                                                                                prev
                                                                                    ? {
                                                                                          ...prev,
                                                                                          lorebookContexts: prev.lorebookContexts.map((item, idx) =>
                                                                                              idx === i ? updated : item
                                                                                          ),
                                                                                      }
                                                                                    : null
                                                                            );
                                                                        })
                                                                    }
                                                                    style={{ fontSize: '0.65rem', padding: '2px 8px', minHeight: '24px', flexShrink: 0 }}
                                                                >
                                                                    ✏️ Edit
                                                                </button>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Confirm Button */}
                                    <div style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
                                        <button
                                            type="button"
                                            className="editor-button editor-button-cancel"
                                            onClick={() => { reset(); }}
                                            disabled={isSaving}
                                            style={{ flex: 1 }}
                                        >
                                            Choose Different File
                                        </button>
                                        <button
                                            type="button"
                                            className="editor-button editor-button-save"
                                            onClick={handleConfirmSave}
                                            disabled={isSaving}
                                            style={{ flex: 1 }}
                                        >
                                            {isSaving ? 'Saving...' : `✅ Save Character${includeLorebook && preview.lorebookContexts.length > 0 ? ` + ${preview.lorebookContexts.length} Contexts` : ''}`}
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>
                    </FileDropArea>
                </div>
            </div>

            {/* Tool Permission Configuration Modal */}
            {showToolPermissionModal && preview && (
                <ToolPermissionModal
                    characterName={preview.character.name}
                    detectedTools={preview.detectedTools}
                    onClose={() => setShowToolPermissionModal(false)}
                    onConfirm={(grantedTools) => {
                        setPreview(prev => {
                            if (!prev) return null;
                            return {
                                ...prev,
                                character: {
                                    ...prev.character,
                                    tools: {
                                        ...prev.character.tools,
                                        ...grantedTools,
                                    },
                                },
                            };
                        });
                        setShowToolPermissionModal(false);
                    }}
                />
            )}
        </>
    );
}