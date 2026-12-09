// src/frontend_src/components/AIRecommendationModal.tsx

import type React from 'react';
import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import type { entityImageType } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { buildGenericCompletionBody } from '../utilities/genericRequestBuilderLogic';
import { EntitySelectList } from './EntitySelectList';
import { EntitySelect } from './EntitySelect';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { v4 as uuidv4 } from 'uuid';
import type { EntityType, ViewTab, ImagePriorityItem, GeneratedOutput, JsonHistoryEntry } from '../utilities/dataTypes';
import { IMAGE_PRIORITY_ITEMS, IMAGE_LABELS, IMAGE_SHORT_LABELS, IMAGE_PROMPT_DESCRIPTIONS, ENTITY_OPTIONS } from '../utilities/dataTypes';
import { buildJsonSchema } from '../utilities/dataSchema';
import { tryParseGeneratedOutput, deriveHistoryLabel, resolveWorldCrossReferences } from '../utilities/dataConverters';
import '../main.css';

const recommendationEngine = getLanguageModelEngine();

export function AIRecommendationModal() {
    const {
        modals,
        entityModals,
        allTokenSamplers,
        allCharacters,
        allContexts,
        allLocations,
        allAudioTracks,
        allTransports,
        allEvents,
        allPromptBlocks,
        allEntityFolders,
        allLanguageModels,
        runningLanguageModels,
    } = useEntitiesStore();

    const safeTransports = useMemo(() => allTransports || [], [allTransports]);
    const safeEvents = useMemo(() => allEvents || [], [allEvents]);

    const onClose = modals.aiRecommendation.onClose;

    const [selectedEntities, setSelectedEntities] = useState<EntityType[]>(['Character']);
    const [userPrompt, setUserPrompt] = useState('');
    const [maxTokens, setMaxTokens] = useState(2048);
    const [error, setError] = useState<string | null>(null);
    const [imageInjectionPriority, setImageInjectionPriority] = useState<ImagePriorityItem[]>(['reference', 'character', 'context', 'location', 'promptBlock']);
    const [dragIndex, setDragIndex] = useState<number | null>(null);
    const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
    const [jsonHistory, setJsonHistory] = useState<JsonHistoryEntry[]>([]);
    const [editingHistoryId, setEditingHistoryId] = useState<string | null>(null);
    const [editingJsonText, setEditingJsonText] = useState('');
    const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
    
    const [localModelId, setLocalModelId] = useState<string>('');
    const [modelSearchQuery, setModelSearchQuery] = useState('');
    
    const [localTokenSamplerId, setLocalTokenSamplerId] = useState<string>('');
    const [tokenSamplerSearchQuery, setTokenSamplerSearchQuery] = useState('');

    const activeModel = useMemo(() => {
        if (!localModelId) return null;
        return allLanguageModels.find(m => m.id === localModelId) || null;
    }, [localModelId, allLanguageModels]);

    const activeTokenSampler = useMemo(() => {
        if (!localTokenSamplerId) return null;
        return allTokenSamplers.find(s => s.id === localTokenSamplerId) || null;
    }, [localTokenSamplerId, allTokenSamplers]);

    const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
    const [selectedContextIds, setSelectedContextIds] = useState<string[]>([]);
    const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);
    const [selectedAudioTrackIds, setSelectedAudioTrackIds] = useState<string[]>([]);
    const [selectedTransportIds, setSelectedTransportIds] = useState<string[]>([]);
    const [selectedEventIds, setSelectedEventIds] = useState<string[]>([]);
    const [selectedPromptBlockIds, setSelectedPromptBlockIds] = useState<string[]>([]);
    const [selectedEntityFolderIds, setSelectedEntityFolderIds] = useState<string[]>([]);

    const [charSearch, setCharSearch] = useState('');
    const [ctxSearch, setCtxSearch] = useState('');
    const [locSearch, setLocSearch] = useState('');
    const [audioSearch, setAudioSearch] = useState('');
    const [transportSearch, setTransportSearch] = useState('');
    const [eventSearch, setEventSearch] = useState('');
    const [promptBlockSearch, setPromptBlockSearch] = useState('');
    const [entityFolderSearch, setEntityFolderSearch] = useState('');

    const [referenceImages, setReferenceImages] = useState<File[]>([]);
    const [referenceImagePreviews, setReferenceImagePreviews] = useState<string[]>([]);
    const [isUploadingImages, setIsUploadingImages] = useState(false);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const [isResultOpen, setIsResultOpen] = useState(false);
    const [isGenerating, setIsGenerating] = useState(false);
    const [streamingText, setStreamingText] = useState('');
    const [parsedOutput, setParsedOutput] = useState<GeneratedOutput | null>(null);
    const [activeTab, setActiveTab] = useState<ViewTab>('raw');
    const [resultError, setResultError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const abortControllerRef = useRef<AbortController | null>(null);

    const entityOptions = useMemo(() => {
        const list = ENTITY_OPTIONS.map(o =>
            o.type === ('EntityFolder' as any) ? { ...o, label: 'Entity Folder' } : o
        );
        if (!list.some(o => o.type === ('Transport' as any))) {
            list.push({ type: 'Transport' as EntityType, label: 'Transport', icon: '🛞' });
        }
        if (!list.some(o => o.type === ('Event' as any))) {
            list.push({ type: 'Event' as EntityType, label: 'Event', icon: '📅' });
        }
        if (!list.some(o => o.type === ('EntityFolder' as any))) {
            list.push({ type: 'EntityFolder' as EntityType, label: 'Entity Folder', icon: '📁' });
        }
        return list;
    }, []);

    const [userPromptTokenCount, setUserPromptTokenCount] = useState(0);
    const tokenDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        let cancelled = false;
        const debounceRef = tokenDebounceRef.current;
        if (debounceRef) clearTimeout(debounceRef);

        tokenDebounceRef.current = setTimeout(async () => {
            if (!userPrompt) {
                if (!cancelled) setUserPromptTokenCount(0);
                return;
            }
            const count = await recommendationEngine.countTokens(userPrompt);
            if (!cancelled) setUserPromptTokenCount(count);
        }, 400);

        return () => {
            cancelled = true;
            const ref = tokenDebounceRef.current;
            if (ref) clearTimeout(ref);
        };
    }, [userPrompt]);

    const injectCharacterImages = imageInjectionPriority.includes('character');
    const injectContextImages = imageInjectionPriority.includes('context');
    const injectLocationImages = imageInjectionPriority.includes('location');
    const injectPromptBlockImages = imageInjectionPriority.includes('promptBlock');

    const resetForm = useCallback(() => {
        setError(null); setUserPrompt(''); setMaxTokens(2048);
        setLocalModelId(''); setModelSearchQuery('');
        setLocalTokenSamplerId(''); setTokenSamplerSearchQuery('');
        setImageInjectionPriority(['reference', 'character', 'context', 'location', 'promptBlock']);
        setDragIndex(null); setDragOverIndex(null);
        setJsonHistory([]); setEditingHistoryId(null); setEditingJsonText(''); setExpandedHistoryId(null);
        setSelectedCharacterIds([]); setSelectedContextIds([]); setSelectedLocationIds([]); 
        setSelectedAudioTrackIds([]); setSelectedTransportIds([]); setSelectedEventIds([]);
        setSelectedPromptBlockIds([]); setSelectedEntityFolderIds([]);
        setCharSearch(''); setCtxSearch(''); setLocSearch(''); setAudioSearch('');
        setTransportSearch(''); setEventSearch(''); setPromptBlockSearch(''); setEntityFolderSearch('');
        setReferenceImages([]);
        setReferenceImagePreviews(prev => {
            for (const p of prev) {
                if (!p.startsWith('data:image')) URL.revokeObjectURL(p);
            }
            return [];
        });
    }, []);

    const resetResult = useCallback(() => {
        setStreamingText(''); setParsedOutput(null); setResultError(null);
        setIsGenerating(false); setIsSaving(false); setActiveTab('raw');
    }, []);

    const handleCloseForm = useCallback(() => {
        if (isGenerating) abortControllerRef.current?.abort();
        resetForm(); resetResult(); setIsResultOpen(false); onClose();
    }, [isGenerating, resetForm, resetResult, onClose]);

    const handleCloseResult = useCallback(() => {
        if (isGenerating) abortControllerRef.current?.abort();
        resetResult(); setIsResultOpen(false);
    }, [isGenerating, resetResult]);

    const handleStopGeneration = useCallback(() => {
        abortControllerRef.current?.abort(); abortControllerRef.current = null;
        setIsGenerating(false);
        if (streamingText) {
            const p = tryParseGeneratedOutput(streamingText, allTokenSamplers);
            setParsedOutput(p);
            if (!p) setResultError('Stopped. Output was not valid JSON.');
        }
    }, [streamingText, allTokenSamplers]);

    const toggleEntity = (type: EntityType) => setSelectedEntities(prev => prev.includes(type) ? prev.filter(e => e !== type) : [...prev, type]);
    const toggleInOrderedList = (_ids: string[], setIds: React.Dispatch<React.SetStateAction<string[]>>, id: string) => setIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    const toggleImagePriorityItem = (item: ImagePriorityItem) => setImageInjectionPriority(prev => prev.includes(item) ? prev.filter(x => x !== item) : [...prev, item]);
    const handleDragStart = (i: number) => setDragIndex(i);
    const handleDragOver = (e: React.DragEvent, i: number) => { e.preventDefault(); if (dragIndex !== null && dragIndex !== i) setDragOverIndex(i); };
    const handleDrop = (i: number) => { if (dragIndex === null || dragIndex === i) { setDragIndex(null); setDragOverIndex(null); return; } setImageInjectionPriority(prev => { const n = [...prev]; const [m] = n.splice(dragIndex, 1); n.splice(i, 0, m); return n; }); setDragIndex(null); setDragOverIndex(null); };
    const handleDragEnd = () => { setDragIndex(null); setDragOverIndex(null); };

    const handleReferenceImageChange = (e: React.ChangeEvent<HTMLInputElement>) => { if (e.target.files?.length) { const f = Array.from(e.target.files); setReferenceImages(prev => [...prev, ...f]); setReferenceImagePreviews(prev => [...prev, ...f.map(x => URL.createObjectURL(x))]); } e.target.value = ''; };
    const handleRemoveReferenceImage = (i: number) => { setReferenceImages(prev => prev.filter((_, j) => j !== i)); if (!referenceImagePreviews[i].startsWith('data:image')) URL.revokeObjectURL(referenceImagePreviews[i]); setReferenceImagePreviews(prev => prev.filter((_, j) => j !== i)); };

    const addToHistory = useCallback((jsonText: string, parsed: GeneratedOutput, isEdited = false) => {
        setJsonHistory(prev => [{ id: uuidv4(), timestamp: Date.now(), jsonText, parsedOutput: parsed, label: deriveHistoryLabel(parsed), isEdited }, ...prev]);
    }, []);

    const deleteHistoryEntry = useCallback((id: string) => { setJsonHistory(prev => prev.filter(e => e.id !== id)); if (editingHistoryId === id) { setEditingHistoryId(null); setEditingJsonText(''); } if (expandedHistoryId === id) setExpandedHistoryId(null); }, [editingHistoryId, expandedHistoryId]);
    const startEditingHistory = useCallback((entry: JsonHistoryEntry) => { setEditingHistoryId(entry.id); setEditingJsonText(entry.jsonText); setExpandedHistoryId(entry.id); }, []);
    const saveHistoryEdit = useCallback(() => {
        if (!editingHistoryId) return;
        const p = tryParseGeneratedOutput(editingJsonText, allTokenSamplers);
        if (!p) { setError('Edited JSON is not valid.'); return; }
        setJsonHistory(prev => prev.map(e => e.id === editingHistoryId ? { ...e, jsonText: editingJsonText, parsedOutput: p, label: deriveHistoryLabel(p), isEdited: true } : e));
        setEditingHistoryId(null); setEditingJsonText(''); setError(null);
    }, [editingHistoryId, editingJsonText, allTokenSamplers]);
    const cancelHistoryEdit = useCallback(() => { setEditingHistoryId(null); setEditingJsonText(''); }, []);
    const loadHistoryToResult = useCallback((entry: JsonHistoryEntry) => { setStreamingText(entry.jsonText); setParsedOutput(entry.parsedOutput); setResultError(null); setIsResultOpen(true); setActiveTab('raw'); }, []);
    const refineFromHistory = useCallback((entry: JsonHistoryEntry) => { setUserPrompt(prev => { const b = prev; const r = `\n\nREFINE THIS EXISTING OUTPUT:\n${entry.jsonText}`; return b ? `${b}${r}` : `Refine and improve this JSON output.${r}`; }); setError(null); }, []);

    const buildExistingReferenceBlock = (): string => {
        const parts: string[] = [];
        if (selectedCharacterIds.length > 0) {
            parts.push('EXISTING CHARACTERS:');
            for (let i = 0; i < selectedCharacterIds.length; i++) {
                const id = selectedCharacterIds[i];
                const c = allCharacters.find(ch => ch.id === id);
                if (c) parts.push(`${i + 1}. ID: ${c.id} | Name: ${c.name}${c.description ? ` | ${c.description.substring(0, 200)}` : ''}`);
            }
            parts.push('');
        }
        if (selectedContextIds.length > 0) {
            parts.push('EXISTING CONTEXTS:');
            for (let i = 0; i < selectedContextIds.length; i++) {
                const id = selectedContextIds[i];
                const c = allContexts.find(x => x.id === id);
                if (c) parts.push(`${i + 1}. ID: ${c.id} | Name: ${c.name}${c.text ? ` | ${c.text.substring(0, 200)}` : ''}`);
            }
            parts.push('');
        }
        if (selectedLocationIds.length > 0) {
            parts.push('EXISTING LOCATIONS:');
            for (let i = 0; i < selectedLocationIds.length; i++) {
                const id = selectedLocationIds[i];
                const l = allLocations.find(x => x.id === id);
                if (l) parts.push(`${i + 1}. ID: ${l.id} | Name: ${l.name}${l.text ? ` | ${l.text.substring(0, 200)}` : ''}`);
            }
            parts.push('');
        }
        if (selectedAudioTrackIds.length > 0) {
            parts.push('EXISTING AUDIO TRACKS:');
            for (let i = 0; i < selectedAudioTrackIds.length; i++) {
                const id = selectedAudioTrackIds[i];
                const t = allAudioTracks.find(x => x.id === id);
                if (t) parts.push(`${i + 1}. ID: ${t.id} | Name: ${t.name} | File: ${t.filename} | Category: ${t.audioCategory}`);
            }
            parts.push('');
        }
        if (selectedTransportIds.length > 0) {
            parts.push('EXISTING TRANSPORTS:');
            for (let i = 0; i < selectedTransportIds.length; i++) {
                const id = selectedTransportIds[i];
                const tr = safeTransports.find(x => x.id === id);
                if (tr) parts.push(`${i + 1}. ID: ${tr.id} | Name: ${tr.name} | Capacity: ${tr.capacity} | Max Energy: ${tr.maximumEnergy}${tr.description ? ` | ${tr.description.substring(0, 200)}` : ''}`);
            }
            parts.push('');
        }
        if (selectedEventIds.length > 0) {
            parts.push('EXISTING EVENTS:');
            for (let i = 0; i < selectedEventIds.length; i++) {
                const id = selectedEventIds[i];
                const ev = safeEvents.find(x => x.id === id);
                if (ev) parts.push(`${i + 1}. ID: ${ev.id} | Name: ${ev.name}${ev.text ? ` | ${ev.text.substring(0, 200)}` : (ev.description ? ` | ${ev.description.substring(0, 200)}` : '')}`);
            }
            parts.push('');
        }
        if (selectedPromptBlockIds.length > 0) {
            parts.push('EXISTING PROMPT BLOCKS:');
            for (let i = 0; i < selectedPromptBlockIds.length; i++) {
                const id = selectedPromptBlockIds[i];
                const b = allPromptBlocks.find(x => x.id === id);
                if (b) parts.push(`${i + 1}. ID: ${b.id} | Name: ${b.name}${b.textContent ? ` | ${b.textContent.substring(0, 200)}` : ''}`);
            }
            parts.push('');
        }
        if (selectedEntityFolderIds.length > 0 && allEntityFolders.length > 0) {
            parts.push('EXISTING ENTITY FOLDERS:');
            for (let i = 0; i < selectedEntityFolderIds.length; i++) {
                const id = selectedEntityFolderIds[i];
                const f = allEntityFolders.find(x => x.id === id);
                if (f) parts.push(`${i + 1}. ID: ${f.id} | Name: ${f.name} | Type: ${f.entityType} | Items: [${f.itemIds.join(', ')}]${f.description ? ` | ${f.description.substring(0, 200)}` : ''}`);
            }
            parts.push('');
        }
        return parts.join('\n');
    };

    const buildSystemPrompt = (): string => {
        const parts: string[] = [];
        const hasWorld = selectedEntities.includes('World');
        parts.push('You are a creative writing assistant for roleplay. Generate entities matching the schema below.');
        parts.push('You MUST output ONLY valid JSON matching the schema below. No markdown, no commentary, no code fences.');
        parts.push('Use {{protagonist}} to refer to the user. Use {{character}} instead of character names in prompts.');
        parts.push('The "description" field is for UI display only. It is NOT injected into prompts or used as AI input. Write it as a short human-readable summary.');
        parts.push('Generate a valid UUID v4 for every "id" field.');
        parts.push('Do not make references to the existing entities at all costs and at all times unless stated otherwise.');
        if (hasWorld) {
            parts.push('For World generation: use EITHER entity names OR entity IDs in bindings. Existing IDs are in references above. New entities use names for cross-reference within the world.');
            parts.push('Generate ALL sub-entities INSIDE the "world" object. Also generate them at the top level if their entity type is selected.');
        }
        parts.push('');
        const eb = buildExistingReferenceBlock(); if (eb) parts.push(eb);
        parts.push('OUTPUT JSON SCHEMA:', buildJsonSchema(selectedEntities), '');
        parts.push('Fill all required fields. Omit optional fields if not applicable.');
        return parts.join('\n');
    };

    const handleGenerate = async () => {
        if (selectedEntities.length === 0) { setError('Select at least one entity type.'); return; }
        if (!activeModel) { setError('No model selected. Please choose a language model for generation.'); return; }

        recommendationEngine.setRunningModels(runningLanguageModels);
        recommendationEngine.setContext(activeModel);

        let imgDesc = '';
        if (referenceImages.length > 0) { setIsUploadingImages(true); imgDesc = `\nREFERENCE IMAGES:\n${referenceImages.map((f, i) => `[Image ${i + 1}: ${f.name}]`).join('\n')}\n`; setIsUploadingImages(false); }

        const injNotes: string[] = [];
        if (imageInjectionPriority.length > 0) {
            injNotes.push('IMAGE INJECTION PRIORITY:');
            for (let i = 0; i < imageInjectionPriority.length; i++) {
                injNotes.push(`${i + 1}. ${IMAGE_PROMPT_DESCRIPTIONS[imageInjectionPriority[i]]}`);
            }
            const dis = IMAGE_PRIORITY_ITEMS.filter(x => !imageInjectionPriority.includes(x));
            if (dis.length > 0) injNotes.push(`DISABLED: ${dis.map(d => IMAGE_PROMPT_DESCRIPTIONS[d]).join(', ')}`);
        } else { injNotes.push('ALL IMAGE TYPES DISABLED.'); }
        const injBlock = injNotes.length > 0 ? `\n${injNotes.join('\n')}\n` : '';

        setError(null); resetResult(); setIsResultOpen(true); setIsGenerating(true);
        const ctrl = new AbortController(); abortControllerRef.current = ctrl;
        try {
            const sp = buildSystemPrompt();
            const urp = userPrompt ? `\n\nUser Request: ${userPrompt}` : '\n\nUser Request: Generate freely.';
            const fp = `${sp}${urp}${imgDesc}${injBlock}`;
            let acc = '';
            const requestBody = buildGenericCompletionBody(fp, maxTokens, activeTokenSampler ?? undefined, []);
            const res = await recommendationEngine.generateStream(
                { ...requestBody, stream: true },
                ctrl,
                { onToken: (s) => { acc = s.fullText; setStreamingText(s.fullText); const p = tryParseGeneratedOutput(s.fullText, allTokenSamplers); if (p) setParsedOutput(p); } },
            );
            const ft = res.text || acc; setStreamingText(ft);
            const parsed = tryParseGeneratedOutput(ft, allTokenSamplers); setParsedOutput(parsed);
            if (!parsed) setResultError('AI response was not valid JSON.');
            else if (!ft) setResultError('AI returned empty response.');
            else addToHistory(ft, parsed, false);
        } catch (err) { if ((err as Error).name !== 'AbortError') setResultError(`Generation failed: ${(err as Error).message}`); }
        finally { setIsGenerating(false); abortControllerRef.current = null; }
    };

    const handleSave = async () => {
        if (!parsedOutput) { setResultError('No parsed output to save.'); return; }
        setIsSaving(true); setResultError(null); const now = Date.now();
        
        const savedEntityImageTypes = imageInjectionPriority
            .filter(item => item !== 'reference') as entityImageType[];

        const parsedAny = parsedOutput as GeneratedOutput & {
            transports?: any[];
            events?: any[];
            world?: GeneratedOutput['world'] & { transports?: any[]; events?: any[] };
        };

        try {
            if (parsedOutput.characters) {
                for (const char of parsedOutput.characters) {
                    const toSave = !injectCharacterImages ? { ...char, doNotInjectCharacterImage: true } : char;
                    try { await entityModals.onSave(toSave as any, 'character'); } catch { throw new Error(`Failed to save character "${toSave.name}".`); }
                }
            }
            if (parsedOutput.contexts) {
                for (const context of parsedOutput.contexts) {
                    const toSave = !injectContextImages ? { ...context, includeLinkImages: false } : context;
                    try { await entityModals.onSave(toSave as any, 'context'); } catch { throw new Error(`Failed to save context "${toSave.name}".`); }
                }
            }
            if (parsedOutput.locations) {
                for (const loc of parsedOutput.locations) {
                    const toSave = !injectLocationImages ? { ...loc, images: [] } : loc;
                    try { await entityModals.onSave(toSave as any, 'location'); } catch { throw new Error(`Failed to save location "${toSave.name}".`); }
                }
            }
            if (parsedOutput.audioTracks) {
                for (const track of parsedOutput.audioTracks) {
                    try { await entityModals.onSave(track as any, 'audioTrack'); } catch { throw new Error(`Failed to save audio track "${track.name}".`); }
                }
            }
            if (parsedAny.transports) {
                for (const tr of parsedAny.transports) {
                    try { await entityModals.onSave(tr as any, 'transport'); } catch { throw new Error(`Failed to save transport "${tr.name}".`); }
                }
            }
            if (parsedAny.events) {
                for (const ev of parsedAny.events) {
                    try { await entityModals.onSave(ev as any, 'event'); } catch { throw new Error(`Failed to save event "${ev.name}".`); }
                }
            }
            if (parsedOutput.promptBlocks) {
                for (const block of parsedOutput.promptBlocks) {
                    const toSave = !injectPromptBlockImages ? { ...block, images: [] } : block;
                    try { await entityModals.onSave(toSave as any, 'promptBlock'); } catch { throw new Error(`Failed to save prompt block "${toSave.name}".`); }
                }
            }
            if (parsedOutput.entityFolders) {
                for (const folder of parsedOutput.entityFolders) {
                    try { await entityModals.onSave(folder as any, 'entityFolder'); } catch { throw new Error(`Failed to save entity folder "${folder.name}".`); }
                }
            }
            if (parsedOutput.profile) {
                let profileToSave = parsedOutput.profile;
                profileToSave = { ...profileToSave, entityImageTypes: savedEntityImageTypes };
                try { await entityModals.onSave(profileToSave as any, 'profile'); } catch { throw new Error(`Failed to save profile "${profileToSave.name}".`); }
            }
            if (parsedOutput.world) {
                const resolved = resolveWorldCrossReferences(parsedOutput.world, injectLocationImages, allAudioTracks) as ReturnType<typeof resolveWorldCrossReferences> & {
                    transports?: any[];
                    events?: any[];
                };
                const charsToSave = !injectCharacterImages
                    ? resolved.characters.map(c => ({ ...c, doNotInjectCharacterImage: true }))
                    : resolved.characters;
                const blocksToSave = !injectPromptBlockImages
                    ? resolved.promptBlocks.map(pb => ({ ...pb, images: [] }))
                    : resolved.promptBlocks;
                const worldTransportsToSave = resolved.transports ?? parsedAny.world?.transports ?? [];
                const worldEventsToSave = resolved.events ?? parsedAny.world?.events ?? [];
                let profileToSave = resolved.profile;
                if (profileToSave) {
                    profileToSave = { ...profileToSave, entityImageTypes: savedEntityImageTypes };
                }
                for (const ch of charsToSave) { try { await entityModals.onSave(ch as any, 'character'); } catch { throw new Error(`Failed to save "${ch.name}".`); } }
                for (const cx of resolved.contexts) { try { await entityModals.onSave(cx as any, 'context'); } catch { throw new Error(`Failed to save "${cx.name}".`); } }
                for (const lo of resolved.locations) { try { await entityModals.onSave(lo as any, 'location'); } catch { throw new Error(`Failed to save "${lo.name}".`); } }
                for (const at of resolved.audioTracks) { try { await entityModals.onSave(at as any, 'audioTrack'); } catch { throw new Error(`Failed to save audio track "${at.name}".`); } }
                for (const tr of worldTransportsToSave) { try { await entityModals.onSave(tr as any, 'transport'); } catch { throw new Error(`Failed to save transport "${tr.name}".`); } }
                for (const ev of worldEventsToSave) { try { await entityModals.onSave(ev as any, 'event'); } catch { throw new Error(`Failed to save event "${ev.name}".`); } }
                for (const pb of blocksToSave) { try { await entityModals.onSave(pb as any, 'promptBlock'); } catch { throw new Error(`Failed to save prompt block "${pb.name}".`); } }
                if (profileToSave) { try { await entityModals.onSave(profileToSave as any, 'profile'); } catch { throw new Error(`Failed to save "${profileToSave.name}".`); } }
                const world = {
                    id: uuidv4(), name: parsedOutput.world.name, description: parsedOutput.world.description || undefined,
                    characterIds: charsToSave.map(c => c.id), contextIds: resolved.contexts.map(c => c.id),
                    locationIds: resolved.locations.map(l => l.id), audioTrackIds: resolved.audioTracks.map(a => a.id),
                    transportIds: worldTransportsToSave.map((t: any) => t.id),
                    eventIds: worldEventsToSave.map((e: any) => e.id),
                    profileId: profileToSave?.id, firstCreatedTimestamp: now, lastUpdatedTimestamp: now,
                };
                try { await entityModals.onSave(world as any, 'world'); } catch { throw new Error('Failed to save world.'); }
            }
            resetResult(); setIsResultOpen(false);
        } catch (err) { setResultError((err as Error).message); } finally { setIsSaving(false); }
    };

    const parsedAny = parsedOutput as (GeneratedOutput & {
        transports?: any[];
        events?: any[];
        world?: GeneratedOutput['world'] & { transports?: any[]; events?: any[] };
    }) | null;

    const characters = parsedOutput?.characters ?? [];
    const contexts = parsedOutput?.contexts ?? [];
    const locations = parsedOutput?.locations ?? [];
    const audioTracks = parsedOutput?.audioTracks ?? [];
    const transports = parsedAny?.transports ?? [];
    const events = parsedAny?.events ?? [];
    const profile = parsedOutput?.profile ?? null;
    const promptBlocks = parsedOutput?.promptBlocks ?? [];
    const entityFolders = parsedOutput?.entityFolders ?? [];
    const world = parsedAny?.world ?? null;

    const hasChars = characters.length > 0;
    const hasCtxs = contexts.length > 0;
    const hasLocs = locations.length > 0;
    const hasTracks = audioTracks.length > 0;
    const hasTransports = transports.length > 0;
    const hasEvents = events.length > 0;
    const hasProf = !!profile;
    const hasBlocks = promptBlocks.length > 0;
    const hasEntityFolders = entityFolders.length > 0;
    const hasWorld = !!world;
    const hasAnyParsed = hasChars || hasCtxs || hasLocs || hasTracks || hasTransports || hasEvents || hasProf || hasBlocks || hasEntityFolders || hasWorld;
    const hasOutput = streamingText.length > 0;

    const availableTabs: ViewTab[] = ['raw'];
    if (hasChars) availableTabs.push('Character');
    if (hasCtxs) availableTabs.push('Context');
    if (hasLocs) availableTabs.push('Location');
    if (hasTracks) availableTabs.push('AudioTrack');
    if (hasTransports) availableTabs.push('Transport' as ViewTab);
    if (hasEvents) availableTabs.push('Event' as ViewTab);
    if (hasProf) availableTabs.push('Profile');
    if (hasBlocks) availableTabs.push('PromptBlock');
    if (hasEntityFolders) availableTabs.push('EntityFolder' as ViewTab);
    if (hasWorld) availableTabs.push('World');

    const effectiveTab = availableTabs.includes(activeTab) ? activeTab : 'raw';
    const disabledImageItems = IMAGE_PRIORITY_ITEMS.filter(item => !imageInjectionPriority.includes(item));

    const renderFieldList = (entries: [string, unknown][], excludeKeys: string[] = []) => entries.filter(([k, v]) => v !== undefined && v !== null && !excludeKeys.includes(k)).map(([key, val]) => (
        <div key={key} className="entity-field-block">
            <div className="entity-field-title">{key.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase())}</div>
            <div className="entity-field-content">{typeof val === 'object' ? JSON.stringify(val) : String(val)}</div>
        </div>
    ));

    const renderSummary = (desc?: string) => desc ? (
        <div className="entity-field-block" style={{ borderLeft: '3px solid var(--accent)', paddingLeft: '10px', marginBottom: '12px' }}>
            <div className="entity-field-title" style={{ opacity: 0.6, fontSize: '0.65rem' }}>AI SUMMARY (display only)</div>
            <div className="entity-field-content" style={{ fontStyle: 'italic', opacity: 0.9 }}>{desc}</div>
        </div>
    ) : null;

    const editBtnStyle = { fontSize: '0.7rem', padding: '4px 14px', minHeight: '28px' };
    const worldEditBtnStyle = { fontSize: '0.65rem', padding: '3px 10px', minHeight: '24px', justifyContent: 'flex-start' as const };

    return (
        <>
            {/* FORM MODAL */}
            <div className="modal-overlay" onClick={handleCloseForm}>
                <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                    <div className="modal-header"><h2>Get AI Recommendation</h2><div className="editor-modal-actions"><button type="button" className="editor-button editor-button-cancel" onClick={handleCloseForm} disabled={isGenerating || isUploadingImages}>Cancel</button></div></div>
                    <div className="modal-body editor-modal-body">
                        <div className="editor-section">
                            <span className="editor-section-title">Generate</span>
                            <div className="entity-type-buttons">
                                {entityOptions.map(opt => (
                                    <button 
                                        key={opt.type} 
                                        type="button" 
                                        onClick={() => toggleEntity(opt.type)} 
                                        className={`editor-button ${selectedEntities.includes(opt.type) ? 'editor-button-save' : 'editor-button-cancel'} entity-type-button`}
                                    >
                                        {opt.icon} {opt.label}
                                    </button>
                                ))}
                            </div>
                            <div className="entity-type-hint">Select entity types. Co-selected types with World generate inside the world.</div>
                        </div>
                        <div className="editor-section">
                            <span className="editor-section-title">Reference Existing Entities (Optional)</span>
                            <div className="entity-ref-hint">Select existing entities for consistency.</div>
                            <EntitySelectList label="Characters" items={allCharacters} selectedIds={selectedCharacterIds} onToggle={(id) => toggleInOrderedList(selectedCharacterIds, setSelectedCharacterIds, id)} searchQuery={charSearch} onSearchChange={setCharSearch} />
                            <EntitySelectList label="Contexts" items={allContexts} selectedIds={selectedContextIds} onToggle={(id) => toggleInOrderedList(selectedContextIds, setSelectedContextIds, id)} searchQuery={ctxSearch} onSearchChange={setCtxSearch} />
                            <EntitySelectList label="Locations" items={allLocations} selectedIds={selectedLocationIds} onToggle={(id) => toggleInOrderedList(selectedLocationIds, setSelectedLocationIds, id)} searchQuery={locSearch} onSearchChange={setLocSearch} />
                            <EntitySelectList label="Audio Tracks" items={allAudioTracks} selectedIds={selectedAudioTrackIds} onToggle={(id) => toggleInOrderedList(selectedAudioTrackIds, setSelectedAudioTrackIds, id)} searchQuery={audioSearch} onSearchChange={setAudioSearch} />
                            <EntitySelectList label="Transports" items={safeTransports} selectedIds={selectedTransportIds} onToggle={(id) => toggleInOrderedList(selectedTransportIds, setSelectedTransportIds, id)} searchQuery={transportSearch} onSearchChange={setTransportSearch} />
                            <EntitySelectList label="Events" items={safeEvents} selectedIds={selectedEventIds} onToggle={(id) => toggleInOrderedList(selectedEventIds, setSelectedEventIds, id)} searchQuery={eventSearch} onSearchChange={setEventSearch} />
                            <EntitySelectList label="Prompt Blocks" items={allPromptBlocks} selectedIds={selectedPromptBlockIds} onToggle={(id) => toggleInOrderedList(selectedPromptBlockIds, setSelectedPromptBlockIds, id)} searchQuery={promptBlockSearch} onSearchChange={setPromptBlockSearch} />
                            {allEntityFolders.length > 0 && (
                                <EntitySelectList label="Entity Folders" items={allEntityFolders} selectedIds={selectedEntityFolderIds} onToggle={(id) => toggleInOrderedList(selectedEntityFolderIds, setSelectedEntityFolderIds, id)} searchQuery={entityFolderSearch} onSearchChange={setEntityFolderSearch} />
                            )}
                        </div>
                        <div className="editor-section">
                            <label className="editor-label">Describe what you want <span className="optional-label">(optional)</span></label>
                            <textarea value={userPrompt} onChange={e => setUserPrompt(e.target.value)} className="editor-textarea" placeholder={selectedEntities.includes('World') ? "e.g., A haunted Victorian mansion with 5 NPCs..." : "Leave empty for free generation..."} rows={3} />
                            <div className="context-token-count">~{userPromptTokenCount} token(s)</div>
                        </div>
                        <div className="editor-section"><span className="editor-section-title">Reference Images <span className="optional-label">(optional)</span></span><div className="entity-ref-hint">Upload images as visual reference.</div><div className="editor-image-grid">{referenceImagePreviews.map((p, i) => (<div key={p} className="editor-image-square active"><img src={p} alt={`Ref ${i + 1}`} /><button type="button" onClick={() => handleRemoveReferenceImage(i)} className="editor-image-remove-button">×</button></div>))}<div className={`editor-image-square editor-upload-square ${isUploadingImages ? 'disabled' : ''}`} onClick={() => !isUploadingImages && imageInputRef.current?.click()}><div className="context-image-placeholder"><div className="context-image-placeholder-icon">{isUploadingImages ? '⏳' : '📷'}</div><div className="context-image-placeholder-text">{isUploadingImages ? 'Processing...' : 'Upload'}</div></div></div></div><input ref={imageInputRef} type="file" accept="image/*" multiple hidden onChange={handleReferenceImageChange} disabled={isUploadingImages} /></div>
                        <div className="editor-section"><span className="editor-section-title">Image Injection Priority</span><div className="entity-ref-hint">Drag to reorder. × to disable.</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>{imageInjectionPriority.map((item, index) => (<div key={item} draggable onDragStart={() => handleDragStart(index)} onDragOver={(e) => handleDragOver(e, index)} onDrop={() => handleDrop(index)} onDragEnd={handleDragEnd} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 8px', background: dragIndex === index ? 'var(--accent-dim, rgba(255,255,255,0.05))' : 'var(--social-bg)', border: dragOverIndex === index ? '2px dashed var(--accent)' : '1px solid var(--border)', borderRadius: '4px', fontSize: '0.75rem', cursor: 'grab', opacity: dragIndex === index ? 0.5 : 1, transition: 'border 0.15s, background 0.15s, opacity 0.15s', userSelect: 'none' }}><span style={{ opacity: 0.3, fontSize: '0.8rem', minWidth: '16px', textAlign: 'center' }}>☰</span><span style={{ opacity: 0.5, minWidth: '16px', textAlign: 'center' }}>{index + 1}</span><span style={{ flex: 1 }}>{IMAGE_LABELS[item]}</span><button type="button" onClick={() => toggleImagePriorityItem(item)} className="context-character-binding-remove" title="Remove">×</button></div>))}</div>{disabledImageItems.length > 0 && <div style={{ marginTop: '6px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>{disabledImageItems.map(item => (<button key={item} type="button" onClick={() => toggleImagePriorityItem(item)} className="editor-button editor-button-cancel" style={{ fontSize: '0.6rem', padding: '2px 8px', minHeight: '22px', opacity: 0.6 }}>+ {IMAGE_SHORT_LABELS[item]}</button>))}</div>}</div>
                        {jsonHistory.length > 0 && <div className="editor-section"><span className="editor-section-title">Generated Output History ({jsonHistory.length})</span><div className="entity-ref-hint">Previous generations. Edit, refine, or preview.</div><div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '400px', overflowY: 'auto' }}>{jsonHistory.map(entry => { const isEditing = editingHistoryId === entry.id; const isExpanded = expandedHistoryId === entry.id; return (<div key={entry.id} style={{ border: '1px solid var(--border)', borderRadius: '6px', background: 'var(--social-bg)', overflow: 'hidden' }}><div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 8px', cursor: 'pointer', background: isExpanded ? 'var(--accent-dim, rgba(255,255,255,0.03))' : undefined }} onClick={() => setExpandedHistoryId(isExpanded ? null : entry.id)}><span style={{ fontSize: '0.7rem', opacity: 0.5 }}>{isExpanded ? '▼' : '▶'}</span><span style={{ flex: 1, fontSize: '0.75rem', fontWeight: 600 }}>{entry.label}</span>{entry.isEdited && <span style={{ fontSize: '0.55rem', background: '#f59e0b', color: '#000', padding: '1px 4px', borderRadius: '3px' }}>Edited</span>}<span style={{ fontSize: '0.6rem', opacity: 0.4 }}>{new Date(entry.timestamp).toLocaleTimeString()}</span></div>{isExpanded && <div style={{ padding: '0 8px 8px' }}>{isEditing ? <><textarea value={editingJsonText} onChange={e => setEditingJsonText(e.target.value)} className="editor-textarea" style={{ fontFamily: 'monospace', fontSize: '0.65rem', minHeight: '120px', maxHeight: '300px' }} rows={8} /><div style={{ display: 'flex', gap: '4px', marginTop: '4px' }}><button type="button" className="editor-button editor-button-save" onClick={saveHistoryEdit} style={{ fontSize: '0.65rem', padding: '3px 10px', minHeight: '24px' }}>✅ Save</button><button type="button" className="editor-button editor-button-cancel" onClick={cancelHistoryEdit} style={{ fontSize: '0.65rem', padding: '3px 10px', minHeight: '24px' }}>Cancel</button></div></> : <><pre style={{ background: 'var(--bg, #000)', border: '1px solid var(--border)', borderRadius: '4px', padding: '8px', fontSize: '0.6rem', fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '200px', overflowY: 'auto', color: 'var(--text-h)', margin: '4px 0' }}>{entry.jsonText.length > 2000 ? entry.jsonText.substring(0, 2000) + '\n...(truncated)' : entry.jsonText}</pre><div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}><button type="button" className="editor-button editor-button-cancel" onClick={() => startEditingHistory(entry)} style={{ fontSize: '0.6rem', padding: '2px 8px', minHeight: '22px' }}>✏️ Edit</button><button type="button" className="editor-button editor-button-save" onClick={() => refineFromHistory(entry)} style={{ fontSize: '0.6rem', padding: '2px 8px', minHeight: '22px' }}>🔄 Refine</button><button type="button" className="editor-button editor-button-cancel" onClick={() => loadHistoryToResult(entry)} style={{ fontSize: '0.6rem', padding: '2px 8px', minHeight: '22px' }}>👁️ Preview</button><button type="button" className="editor-button editor-button-cancel" onClick={() => deleteHistoryEntry(entry.id)} style={{ fontSize: '0.6rem', padding: '2px 8px', minHeight: '22px', color: '#ef4444' }}>🗑️</button></div></>}</div>}</div>); })}</div></div>}
                        
                        <div className="editor-section">
                            <span className="editor-section-title">Generation Model</span>
                            <EntitySelect 
                                label="Language Model" 
                                description="The model used to generate the AI recommendation."
                                items={allLanguageModels} 
                                selectedId={localModelId} 
                                onSelect={setLocalModelId} 
                                searchQuery={modelSearchQuery} 
                                onSearchChange={setModelSearchQuery} 
                                renderDescription={model => model.backend ? `${model.backend} • Context: ${model.contextLength}` : ''}
                            />
                        </div>

                        <div className="editor-section">
                            <span className="editor-section-title">Generation TokenSampler</span>
                            <EntitySelect 
                                label="TokenSampler" 
                                description="Generation parameters used for the AI recommendation."
                                items={allTokenSamplers} 
                                selectedId={localTokenSamplerId} 
                                onSelect={setLocalTokenSamplerId} 
                                searchQuery={tokenSamplerSearchQuery} 
                                onSearchChange={setTokenSamplerSearchQuery} 
                                allowNone={true}
                                noneLabel="No TokenSampler (Use Model Defaults)"
                                noneDescription="Falls back to the language model's native generation settings."
                                renderDescription={tokenSampler => `Temp: ${tokenSampler.parameters?.temperature ?? '?'}, TopP: ${tokenSampler.parameters?.top_p ?? '?'}, Tokens: ${tokenSampler.maximumNumberOfTokens ?? '?'}`}
                            />
                        </div>

                        <div className="editor-section"><label className="editor-label editor-label-small">Max Tokens</label><input type="number" className="editor-input context-input-small" min={256} max={16384} step={256} value={maxTokens} onChange={e => setMaxTokens(Math.max(256, Math.min(16384, Number(e.target.value) || 2048)))} /><div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Default: 2048. Range: 256–16384.</div></div>
                        <button type="button" className="editor-button editor-button-save entity-generate-button" onClick={handleGenerate} disabled={selectedEntities.length === 0 || isUploadingImages}>✨ Generate Recommendation</button>
                        {error && <div className="editor-error-message editor-error-centered entity-error-below">{error}</div>}
                    </div>
                </div>
            </div>

            {/* RESULT MODAL */}
            {isResultOpen && (
                <div className="modal-overlay" onClick={handleCloseResult}>
                    <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                        <div className="modal-header"><h2>Recommendation Result</h2><div className="editor-modal-actions"><button type="button" className="editor-button editor-button-cancel" onClick={handleCloseResult} disabled={isGenerating || isSaving}>{hasOutput ? 'Back to Form' : 'Cancel'}</button></div></div>
                        <div className="modal-body editor-modal-body">
                            {hasAnyParsed && <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
                                {hasChars && <button type="button" className={`editor-button ${activeTab === 'Character' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('Character')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>🎭 Characters ({characters.length})</button>}
                                {hasCtxs && <button type="button" className={`editor-button ${activeTab === 'Context' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('Context')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>📜 Contexts ({contexts.length})</button>}
                                {hasLocs && <button type="button" className={`editor-button ${activeTab === 'Location' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('Location')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>📍 Locations ({locations.length})</button>}
                                {hasTracks && <button type="button" className={`editor-button ${activeTab === 'AudioTrack' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('AudioTrack')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>🔊 Audio Tracks ({audioTracks.length})</button>}
                                {hasTransports && <button type="button" className={`editor-button ${activeTab === ('Transport' as ViewTab) ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('Transport' as ViewTab)} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>🛞 Transports ({transports.length})</button>}
                                {hasEvents && <button type="button" className={`editor-button ${activeTab === ('Event' as ViewTab) ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('Event' as ViewTab)} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>📅 Events ({events.length})</button>}
                                {hasProf && profile && <button type="button" className={`editor-button ${activeTab === 'Profile' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('Profile')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>👤 {profile.name}</button>}
                                {hasBlocks && <button type="button" className={`editor-button ${activeTab === 'PromptBlock' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('PromptBlock')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>🧱 Prompt Blocks ({promptBlocks.length})</button>}
                                {hasEntityFolders && (
                                    <button 
                                        type="button" 
                                        className={`editor-button ${activeTab === ('EntityFolder' as ViewTab) ? 'editor-button-save' : 'editor-button-cancel'}`} 
                                        onClick={() => setActiveTab('EntityFolder' as ViewTab)} 
                                        style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}
                                    >
                                        📁 Entity Folders ({entityFolders.length})
                                    </button>
                                )}
                                {hasWorld && world && <button type="button" className={`editor-button ${activeTab === 'World' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('World')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>🌍 {world.name}</button>}
                                <button type="button" className={`editor-button ${activeTab === 'raw' ? 'editor-button-save' : 'editor-button-cancel'}`} onClick={() => setActiveTab('raw')} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px' }}>📄 Raw JSON</button>
                            </div>}

                            {effectiveTab === 'raw' && <div className="entity-raw-output"><pre className="entity-raw-pre">{streamingText || (isGenerating ? '⏳ Waiting...' : '')}</pre></div>}

                            {effectiveTab === 'Character' && hasChars && <div className="entity-field-list">
                                {characters.map((char, i) => (
                                    <div key={char.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                        {renderSummary(char.description)}
                                        {renderFieldList(Object.entries(char).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'memories' && k !== 'tokenSampler' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp' && k !== 'images'))}
                                        <div style={{ marginTop: '8px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('character', char as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                                    </div>
                                ))}
                            </div>}

                            {effectiveTab === 'Context' && hasCtxs && <div className="entity-field-list">
                                {contexts.map((context, i) => (
                                    <div key={context.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                        {renderSummary(context.description)}
                                        {renderFieldList(Object.entries(context).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                        <div style={{ marginTop: '8px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('context', context as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                                    </div>
                                ))}
                            </div>}

                            {effectiveTab === 'Location' && hasLocs && <div className="entity-field-list">
                                {locations.map((loc, i) => (
                                    <div key={loc.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                        {renderSummary(loc.description)}
                                        {renderFieldList(Object.entries(loc).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                        <div style={{ marginTop: '8px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('location', loc as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                                    </div>
                                ))}
                            </div>}

                            {effectiveTab === 'AudioTrack' && hasTracks && <div className="entity-field-list">
                                {audioTracks.map((track, i) => (
                                    <div key={track.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                        {renderSummary(track.description)}
                                        {renderFieldList(Object.entries(track).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                        <div style={{ marginTop: '8px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('audioTrack', track as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                                    </div>
                                ))}
                            </div>}

                            {effectiveTab === ('Transport' as ViewTab) && hasTransports && <div className="entity-field-list">
                                {transports.map((tr, i) => (
                                    <div key={tr.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                        {renderSummary(tr.description)}
                                        {renderFieldList(Object.entries(tr).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                        <div style={{ marginTop: '8px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('transport', tr as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                                    </div>
                                ))}
                            </div>}

                            {effectiveTab === ('Event' as ViewTab) && hasEvents && <div className="entity-field-list">
                                {events.map((ev, i) => (
                                    <div key={ev.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                        {renderSummary(ev.description)}
                                        {renderFieldList(Object.entries(ev).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                        <div style={{ marginTop: '8px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('event', ev as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                                    </div>
                                ))}
                            </div>}

                            {effectiveTab === 'Profile' && hasProf && profile && <div className="entity-field-list">
                                {renderSummary(profile.description)}
                                {renderFieldList(Object.entries(profile).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                <div style={{ marginTop: '12px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('profile', profile as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                            </div>}

                            {effectiveTab === 'PromptBlock' && hasBlocks && <div className="entity-field-list">
                                {promptBlocks.map((block, i) => (
                                    <div key={block.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                        {renderSummary(block.description)}
                                        {renderFieldList(Object.entries(block).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                        <div style={{ marginTop: '8px', textAlign: 'center' }}><button type="button" className="editor-button editor-button-save" onClick={() => entityModals.onOpenModal('promptBlock', block as any, false, () => {})} style={editBtnStyle}>✏️ Open in Editor</button></div>
                                    </div>
                                ))}
                            </div>}

                            {effectiveTab === ('EntityFolder' as ViewTab) && hasEntityFolders && (
                                <div className="entity-field-list">
                                    {entityFolders.map((folder, i) => (
                                        <div key={folder.id || i} style={{ marginBottom: '16px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                            {renderSummary(folder.description)}
                                            {renderFieldList(Object.entries(folder).filter(([k]) => k !== 'description' && k !== 'id' && k !== 'firstCreatedTimestamp' && k !== 'lastUpdatedTimestamp'))}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {effectiveTab === 'World' && hasWorld && world && <div className="entity-field-list">
                                {renderSummary(world.description)}
                                <div className="entity-field-block"><div className="entity-field-title">Name</div><div className="entity-field-content">{world.name}</div></div>
                                <div className="entity-field-block"><div className="entity-field-title">Characters ({world.characters.length})</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>{world.characters.map((c, i) => <div key={c.id || i} style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem' }}><div style={{ fontWeight: 600 }}>🎭 {c.name}</div>{c.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{c.description.length > 150 ? c.description.substring(0, 150) + '...' : c.description}</div>}</div>)}</div></div>
                                <div className="entity-field-block"><div className="entity-field-title">Contexts ({world.contexts.length})</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>{world.contexts.map((c, i) => <div key={c.id || i} style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem' }}><div style={{ fontWeight: 600 }}>📜 {c.name}</div>{c.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{c.description.length > 150 ? c.description.substring(0, 150) + '...' : c.description}</div>}</div>)}</div></div>
                                <div className="entity-field-block"><div className="entity-field-title">Locations ({world.locations.length})</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>{world.locations.map((l, i) => <div key={l.id || i} style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem' }}><div style={{ fontWeight: 600 }}>📍 {l.name}</div>{l.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{l.description.length > 150 ? l.description.substring(0, 150) + '...' : l.description}</div>}</div>)}</div></div>
                                <div className="entity-field-block"><div className="entity-field-title">Audio Tracks ({world.audioTracks.length})</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>{world.audioTracks.map((t, i) => <div key={t.id || i} style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem' }}><div style={{ fontWeight: 600 }}>🔊 {t.name}</div>{t.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{t.description.length > 150 ? t.description.substring(0, 150) + '...' : t.description}</div>}<div style={{ opacity: 0.5, fontSize: '0.6rem', marginTop: '1px' }}>{t.audioCategory || 'ambient'} • {t.filename}</div></div>)}</div></div>
                                {world.transports && world.transports.length > 0 && (
                                    <div className="entity-field-block"><div className="entity-field-title">Transports ({world.transports.length})</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>{world.transports.map((tr: any, i: number) => <div key={tr.id || i} style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem' }}><div style={{ fontWeight: 600 }}>🛞 {tr.name}</div>{tr.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{tr.description.length > 150 ? tr.description.substring(0, 150) + '...' : tr.description}</div>}</div>)}</div></div>
                                )}
                                {world.events && world.events.length > 0 && (
                                    <div className="entity-field-block"><div className="entity-field-title">Events ({world.events.length})</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>{world.events.map((ev: any, i: number) => <div key={ev.id || i} style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem' }}><div style={{ fontWeight: 600 }}>📅 {ev.name}</div>{ev.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{ev.description.length > 150 ? ev.description.substring(0, 150) + '...' : ev.description}</div>}</div>)}</div></div>
                                )}
                                <div className="entity-field-block"><div className="entity-field-title">Prompt Blocks ({world.promptBlocks.length})</div><div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>{world.promptBlocks.map((b, i) => <div key={b.id || i} style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem' }}><div style={{ fontWeight: 600 }}>🧱 {b.name}</div>{b.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{b.description.length > 150 ? b.description.substring(0, 150) + '...' : b.description}</div>}</div>)}</div></div>
                                {world.profile && <div className="entity-field-block"><div className="entity-field-title">profile</div><div style={{ padding: '4px 8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '0.7rem', marginTop: '4px' }}><div style={{ fontWeight: 600 }}>👤 {world.profile.name}</div>{world.profile.description && <div style={{ opacity: 0.7, fontStyle: 'italic', marginTop: '2px', fontSize: '0.65rem' }}>{world.profile.description.length > 150 ? world.profile.description.substring(0, 150) + '...' : world.profile.description}</div>}</div></div>}
                                <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                    {world.characters.map((c, i) => <button key={c.id || `wc-${i}`} type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('character', c as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 🎭 {c.name}</button>)}
                                    {world.contexts.map((c, i) => <button key={c.id || `wx-${i}`} type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('context', c as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 📜 {c.name}</button>)}
                                    {world.locations.map((l, i) => <button key={l.id || `wl-${i}`} type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('location', l as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 📍 {l.name}</button>)}
                                    {world.audioTracks.map((t, i) => <button key={t.id || `wt-${i}`} type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('audioTrack', t as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 🔊 {t.name}</button>)}
                                    {(world.transports || []).map((tr: any, i: number) => <button key={tr.id || `wtr-${i}`} type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('transport', tr as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 🛞 {tr.name}</button>)}
                                    {(world.events || []).map((ev: any, i: number) => <button key={ev.id || `wev-${i}`} type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('event', ev as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 📅 {ev.name}</button>)}
                                    {world.promptBlocks.map((b, i) => <button key={b.id || `wb-${i}`} type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('promptBlock', b as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 🧱 {b.name}</button>)}
                                    {world.profile && <button type="button" className="editor-button editor-button-cancel" onClick={() => entityModals.onOpenModal('profile', world.profile! as any, false, () => {})} style={worldEditBtnStyle}>✏️ Edit 👤 {world.profile.name}</button>}
                                </div>
                            </div>}

                            <div className="entity-action-buttons">
                                {isGenerating ? (
                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleStopGeneration} style={{ flex: 1 }}>⏹ Stop</button>
                                ) : (
                                    <>
                                        <button type="button" className="editor-button editor-button-cancel" onClick={resetResult} disabled={isSaving} style={{ flex: 1 }}>Regenerate</button>
                                        {hasAnyParsed && (
                                            <button type="button" className="editor-button editor-button-save" onClick={handleSave} disabled={isSaving} style={{ flex: 1 }}>
                                                {isSaving ? 'Saving...' : hasWorld ? '💾 Save World + All' : '💾 Save All'}
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>
                            {resultError && <div className="editor-error-message editor-error-centered entity-error-below">{resultError}</div>}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}