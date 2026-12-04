// src/frontend_src/services/DataPortabilityEngine.ts

import type {
    Character, Context, Location, AudioTrack, World,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    TokenSampler, PromptBlock, StopPattern, RetrievalConfiguration,
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Profile, InteractionData, InterjectableActions, Memory,
    Account, MultiplayerData, SessionData, MultiplayerJoinData, ActionFormatData,
    ModelUsageData,
    EntityFolder,
} from '../types';
import type { FormatPreferenceData } from './FormatPreferenceEngine';
import {
    loadRawCharacter, saveRawCharacter,
    loadRawContext, saveRawContext,
    loadRawLocation, saveRawLocation,
    loadRawAudioTrack, saveRawAudioTrack,
    loadRawWorld, saveRawWorld,
    loadRawLanguageModel, saveRawLanguageModel,
    loadRawTextToSpeechModel, saveRawTextToSpeechModel,
    loadRawSpeechToTextModel, saveRawSpeechToTextModel,
    loadRawImageGenerationModel, saveRawImageGenerationModel,
    loadRawVideoGenerationModel, saveRawVideoGenerationModel,
    loadRawDecisionModel, saveRawDecisionModel,
    loadRawTokenSampler, saveRawTokenSampler,
    loadRawPromptBlock, saveRawPromptBlock,
    loadRawStopPattern, saveRawStopPattern,
    loadRawRetrievalConfiguration, saveRawRetrievalConfiguration,
    loadRawLanguageModelStrategy, saveRawLanguageModelStrategy,
    loadRawTextToSpeechModelStrategy, saveRawTextToSpeechModelStrategy,
    loadRawSpeechToTextModelStrategy, saveRawSpeechToTextModelStrategy,
    loadRawImageGenerationModelStrategy, saveRawImageGenerationModelStrategy,
    loadRawVideoGenerationModelStrategy, saveRawVideoGenerationModelStrategy,
    loadRawDecisionModelStrategy, saveRawDecisionModelStrategy,
    loadRawProfile, saveRawProfile,
    loadRawMemory, saveRawMemory,
    loadInterjectableActions, saveInterjectableActions,
    loadRawInteractionData, saveRawInteractionData,
    loadInteractionMessages,
    loadRawAccount, saveRawAccount,
    loadRawMultiplayerData, saveRawMultiplayerData,
    loadRawSessionData, saveRawSessionData,
    loadRawMultiplayerJoinData, saveRawMultiplayerJoinData,
    loadActionFormatData, saveActionFormatData,
    loadRawFormatPreferences, saveRawFormatPreferences,
    loadRawModelUsageData, saveRawModelUsageData,
    loadRawEntityFolder, saveRawEntityFolder,
} from '../storages/serverStorage';
import { dataPortabilityVersion } from '../dictionaries/versions';

export interface LoreReactorExport {
    version: number;
    exportedAt: number;
    chats: InteractionData[];
    characters: Character[];
    contexts: Context[];
    locations: Location[];
    audioTracks: AudioTrack[];
    worlds: World[];
    languageModels: LanguageModel[];
    textToSpeechModels?: TextToSpeechModel[];
    speechToTextModels?: SpeechToTextModel[];
    imageGenerationModels: ImageGenerationModel[];
    videoGenerationModels?: VideoGenerationModel[];
    decisionModels?: DecisionModel[];
    tokenSamplers: TokenSampler[];
    promptBlocks: PromptBlock[];
    stopPatterns: StopPattern[];
    retrievalConfigurations?: RetrievalConfiguration[];
    languageModelStrategies: LanguageModelStrategy[];
    textToSpeechModelStrategies?: TextToSpeechModelStrategy[];
    speechToTextModelStrategies?: SpeechToTextModelStrategy[];
    imageGenerationModelStrategies?: ImageGenerationModelStrategy[];
    videoGenerationModelStrategies?: VideoGenerationModelStrategy[];
    decisionModelStrategies?: DecisionModelStrategy[];
    profiles: Profile[];
    memories: Memory[];
    accounts: Account[];
    multiplayerData: MultiplayerData[];
    entityFolders: EntityFolder[];
    
    // STRICT ORDER: Actions -> Action Format -> Format Preferences -> Session -> Budget
    interjectableActions: InterjectableActions;
    actionFormatData?: ActionFormatData;
    formatPreferences?: FormatPreferenceData;
    sessionData?: SessionData;
    multiplayerJoinData?: MultiplayerJoinData;
    modelUsageData?: ModelUsageData; // Includes Factorization Machine state
}

export interface ImportResult {
    success: boolean;
    counts: {
        chats: number;
        characters: number;
        contexts: number;
        locations: number;
        audioTracks: number;
        worlds: number;
        languageModels: number;
        textToSpeechModels: number;
        speechToTextModels: number;
        imageGenerationModels: number;
        videoGenerationModels: number;
        decisionModels: number;
        tokenSamplers: number;
        promptBlocks: number;
        stopPatterns: number;
        retrievalConfigurations: number;
        languageModelStrategies: number;
        textToSpeechModelStrategies: number;
        speechToTextModelStrategies: number;
        imageGenerationModelStrategies: number;
        videoGenerationModelStrategies: number;
        decisionModelStrategies: number;
        profiles: number;
        memories: number;
        accounts: number;
        multiplayerData: number;
        entityFolders: number;
        interjectableActions: number;
        formatPreferences: number;
    };
    errors: string[];
}

export function validateExport(data: unknown): data is LoreReactorExport {
    if (!data || typeof data !== 'object') return false;
    const d = data as Record<string, unknown>;
    if (d.version !== 2) return false;
    if (typeof d.exportedAt !== 'number' && typeof d.exportedAt !== 'string') return false;
    if (!Array.isArray(d.chats)) return false;
    if (!Array.isArray(d.characters)) return false;
    if (!Array.isArray(d.contexts)) return false;
    if (!Array.isArray(d.locations)) return false;
    if (!Array.isArray(d.audioTracks)) return false;
    if (!Array.isArray(d.worlds)) return false;
    if (!Array.isArray(d.languageModels)) return false;
    if (d.textToSpeechModels !== undefined && !Array.isArray(d.textToSpeechModels)) return false;
    if (d.speechToTextModels !== undefined && !Array.isArray(d.speechToTextModels)) return false;
    if (d.imageGenerationModels !== undefined && !Array.isArray(d.imageGenerationModels)) return false;
    if (d.videoGenerationModels !== undefined && !Array.isArray(d.videoGenerationModels)) return false;
    if (d.decisionModels !== undefined && !Array.isArray(d.decisionModels)) return false;
    if (!Array.isArray(d.tokenSamplers)) return false;
    if (!Array.isArray(d.promptBlocks)) return false;
    if (!Array.isArray(d.stopPatterns)) return false;
    if (d.retrievalConfigurations !== undefined && !Array.isArray(d.retrievalConfigurations)) return false;
    if (!Array.isArray(d.languageModelStrategies)) return false;
    if (d.textToSpeechModelStrategies !== undefined && !Array.isArray(d.textToSpeechModelStrategies)) return false;
    if (d.speechToTextModelStrategies !== undefined && !Array.isArray(d.speechToTextModelStrategies)) return false;
    if (d.imageGenerationModelStrategies !== undefined && !Array.isArray(d.imageGenerationModelStrategies)) return false;
    if (d.videoGenerationModelStrategies !== undefined && !Array.isArray(d.videoGenerationModelStrategies)) return false;
    if (d.decisionModelStrategies !== undefined && !Array.isArray(d.decisionModelStrategies)) return false;
    if (!Array.isArray(d.profiles)) return false;
    if (d.memories !== undefined && !Array.isArray(d.memories)) return false;
    if (d.accounts !== undefined && !Array.isArray(d.accounts)) return false;
    if (d.multiplayerData !== undefined && !Array.isArray(d.multiplayerData)) return false;
    if (!Array.isArray(d.entityFolders)) return false;
    if (!d.interjectableActions || typeof d.interjectableActions !== 'object' || Array.isArray(d.interjectableActions)) return false;
    return true;
}

export function normalizeExport(data: LoreReactorExport): LoreReactorExport {
    if (typeof data.exportedAt === 'string') {
        data.exportedAt = new Date(data.exportedAt).getTime() || Date.now();
    }
    if (!data.textToSpeechModels) {
        data.textToSpeechModels = [];
    }
    if (!data.speechToTextModels) {
        data.speechToTextModels = [];
    }
    if (!data.imageGenerationModels) {
        data.imageGenerationModels = [];
    }
    if (!data.videoGenerationModels) {
        data.videoGenerationModels = [];
    }
    if (!data.decisionModels) {
        data.decisionModels = [];
    }
    if (!data.textToSpeechModelStrategies) {
        data.textToSpeechModelStrategies = [];
    }
    if (!data.speechToTextModelStrategies) {
        data.speechToTextModelStrategies = [];
    }
    if (!data.imageGenerationModelStrategies) {
        data.imageGenerationModelStrategies = [];
    }
    if (!data.videoGenerationModelStrategies) {
        data.videoGenerationModelStrategies = [];
    }
    if (!data.decisionModelStrategies) {
        data.decisionModelStrategies = [];
    }
    return data;
}

export async function exportSelectedData(selection: {
    chatIds: string[];
    characterIds: string[];
    contextIds: string[];
    locationIds: string[];
    audioTrackIds: string[];
    worldIds: string[];
    languageModelIds: string[];
    textToSpeechModelIds?: string[];
    speechToTextModelIds?: string[];
    imageGenerationModelIds: string[];
    videoGenerationModelIds?: string[];
    decisionModelIds?: string[];
    tokenSamplerIds: string[];
    promptBlockIds: string[];
    stopPatternIds: string[];
    retrievalConfigurationIds: string[];
    languageModelStrategyIds: string[];
    textToSpeechModelStrategyIds?: string[];
    speechToTextModelStrategyIds?: string[];
    imageGenerationModelStrategyIds?: string[];
    videoGenerationModelStrategyIds?: string[];
    decisionModelStrategyIds?: string[];
    profileIds: string[];
    memoryIds: string[];
    accountIds: string[];
    multiplayerDataIds: string[];
    entityFolderIds: string[];
    includeActions: boolean;
    includeActionFormatData: boolean;
    includeFormatPreferences: boolean;
    includeSessionData: boolean;
    includeModelUsageData: boolean;
}): Promise<LoreReactorExport> {
    const data: LoreReactorExport = {
        version: dataPortabilityVersion,
        exportedAt: Date.now(),
        chats: [],
        characters: [],
        contexts: [],
        locations: [],
        audioTracks: [],
        worlds: [],
        languageModels: [],
        textToSpeechModels: [],
        speechToTextModels: [],
        imageGenerationModels: [],
        videoGenerationModels: [],
        decisionModels: [],
        tokenSamplers: [],
        promptBlocks: [],
        stopPatterns: [],
        retrievalConfigurations: [],
        languageModelStrategies: [],
        textToSpeechModelStrategies: [],
        speechToTextModelStrategies: [],
        imageGenerationModelStrategies: [],
        videoGenerationModelStrategies: [],
        decisionModelStrategies: [],
        profiles: [],
        memories: [],
        accounts: [],
        multiplayerData: [],
        entityFolders: [],
        interjectableActions: {},
    };

    for (const id of selection.chatIds) {
        let full = await loadRawInteractionData(id, []);
        if (!full) continue;
        
        const messageCount = Object.values(full.interactionHistories || {}).reduce((sum, msgs) => sum + msgs.length, 0);
        if (messageCount === 0 && (full.numberOfMessages ?? 0) > 0) {
            try { full = await loadInteractionMessages(full); } catch { /* use shell */ }
        }
        data.chats.push(full as InteractionData);
    }
    for (const id of selection.characterIds) {
        const full = await loadRawCharacter(id);
        if (full) data.characters.push(full);
    }
    for (const id of selection.contextIds) {
        const full = await loadRawContext(id);
        if (full) data.contexts.push(full);
    }
    for (const id of selection.locationIds) {
        const full = await loadRawLocation(id);
        if (full) data.locations.push(full);
    }
    for (const id of selection.audioTrackIds) {
        const full = await loadRawAudioTrack(id);
        if (full) data.audioTracks.push(full);
    }
    for (const id of selection.worldIds) {
        const full = await loadRawWorld(id);
        if (full) data.worlds.push(full);
    }
    for (const id of selection.languageModelIds) {
        const full = await loadRawLanguageModel(id);
        if (full) data.languageModels.push(full);
    }
    for (const id of (selection.textToSpeechModelIds ?? [])) {
        const full = await loadRawTextToSpeechModel(id);
        if (full) data.textToSpeechModels!.push(full);
    }
    for (const id of (selection.speechToTextModelIds ?? [])) {
        const full = await loadRawSpeechToTextModel(id);
        if (full) data.speechToTextModels!.push(full);
    }
    for (const id of selection.imageGenerationModelIds) {
        const full = await loadRawImageGenerationModel(id);
        if (full) data.imageGenerationModels.push(full);
    }
    for (const id of (selection.videoGenerationModelIds ?? [])) {
        const full = await loadRawVideoGenerationModel(id);
        if (full) data.videoGenerationModels!.push(full);
    }
    for (const id of (selection.decisionModelIds ?? [])) {
        const full = await loadRawDecisionModel(id);
        if (full) data.decisionModels!.push(full);
    }
    for (const id of selection.tokenSamplerIds) {
        const full = await loadRawTokenSampler(id);
        if (full) data.tokenSamplers.push(full);
    }
    for (const id of selection.promptBlockIds) {
        const full = await loadRawPromptBlock(id);
        if (full) data.promptBlocks.push(full);
    }
    for (const id of selection.stopPatternIds) {
        const full = await loadRawStopPattern(id);
        if (full) data.stopPatterns.push(full);
    }
    for (const id of selection.retrievalConfigurationIds) {
        const full = await loadRawRetrievalConfiguration(id);
        if (full) data.retrievalConfigurations!.push(full);
    }
    for (const id of selection.languageModelStrategyIds) {
        const full = await loadRawLanguageModelStrategy(id);
        if (full) data.languageModelStrategies.push(full);
    }
    for (const id of (selection.textToSpeechModelStrategyIds ?? [])) {
        const full = await loadRawTextToSpeechModelStrategy(id);
        if (full) data.textToSpeechModelStrategies!.push(full);
    }
    for (const id of (selection.speechToTextModelStrategyIds ?? [])) {
        const full = await loadRawSpeechToTextModelStrategy(id);
        if (full) data.speechToTextModelStrategies!.push(full);
    }
    for (const id of (selection.imageGenerationModelStrategyIds ?? [])) {
        const full = await loadRawImageGenerationModelStrategy(id);
        if (full) data.imageGenerationModelStrategies!.push(full);
    }
    for (const id of (selection.videoGenerationModelStrategyIds ?? [])) {
        const full = await loadRawVideoGenerationModelStrategy(id);
        if (full) data.videoGenerationModelStrategies!.push(full);
    }
    for (const id of (selection.decisionModelStrategyIds ?? [])) {
        const full = await loadRawDecisionModelStrategy(id);
        if (full) data.decisionModelStrategies!.push(full);
    }
    for (const id of selection.profileIds) {
        const full = await loadRawProfile(id);
        if (full) data.profiles.push(full);
    }
    for (const id of selection.memoryIds) {
        const full = await loadRawMemory(id);
        if (full) data.memories.push(full);
    }
    for (const id of selection.accountIds) {
        const full = await loadRawAccount(id);
        if (full) data.accounts.push(full);
    }
    for (const id of selection.multiplayerDataIds) {
        const full = await loadRawMultiplayerData(id);
        if (full) data.multiplayerData.push(full);
    }
    for (const id of selection.entityFolderIds) {
        const full = await loadRawEntityFolder(id);
        if (full) data.entityFolders.push(full);
    }

    // STRICT ORDER: Actions -> Action Format -> Format Preferences -> Session -> Budget
    if (selection.includeActions) {
        try { data.interjectableActions = await loadInterjectableActions(); } catch { /* empty */ }
    }
    if (selection.includeActionFormatData) {
        try { data.actionFormatData = await loadActionFormatData(); } catch { /* empty */ }
    }
    if (selection.includeFormatPreferences) {
        try { 
            const fp = await loadRawFormatPreferences(); 
            if (fp) data.formatPreferences = fp; 
        } catch { /* empty */ }
    }
    if (selection.includeSessionData) {
        try { data.sessionData = await loadRawSessionData(); } catch { /* empty */ }
        try { data.multiplayerJoinData = await loadRawMultiplayerJoinData(); } catch { /* empty */ }
    }
    if (selection.includeModelUsageData) {
        try { 
            const mud = await loadRawModelUsageData(); 
            if (mud) data.modelUsageData = mud; // Includes Factorization Machine state
        } catch { /* empty */ }
    }

    return data;
}

export async function importSelectedData(data: LoreReactorExport): Promise<ImportResult> {
    const result: ImportResult = {
        success: true,
        counts: {
            chats: 0,
            characters: 0,
            contexts: 0,
            locations: 0,
            audioTracks: 0,
            worlds: 0,
            languageModels: 0,
            textToSpeechModels: 0,
            speechToTextModels: 0,
            imageGenerationModels: 0,
            videoGenerationModels: 0,
            decisionModels: 0,
            tokenSamplers: 0,
            promptBlocks: 0,
            stopPatterns: 0,
            retrievalConfigurations: 0,
            languageModelStrategies: 0,
            textToSpeechModelStrategies: 0,
            speechToTextModelStrategies: 0,
            imageGenerationModelStrategies: 0,
            videoGenerationModelStrategies: 0,
            decisionModelStrategies: 0,
            profiles: 0,
            memories: 0,
            accounts: 0,
            multiplayerData: 0,
            entityFolders: 0,
            interjectableActions: 0,
            formatPreferences: 0,
        },
        errors: [],
    };

    // Base entities first
    for (const mem of (data.memories ?? [])) {
        try { await saveRawMemory(mem); result.counts.memories++; }
        catch (e) { result.errors.push(`Memory "${mem.name || mem.id}": ${(e as Error).message}`); }
    }
    for (const char of data.characters) {
        try { await saveRawCharacter(char); result.counts.characters++; }
        catch (e) { result.errors.push(`Character "${char.name || char.id}": ${(e as Error).message}`); }
    }
    for (const context of data.contexts) {
        try { await saveRawContext(context); result.counts.contexts++; }
        catch (e) { result.errors.push(`Context "${context.name || context.id}": ${(e as Error).message}`); }
    }
    for (const loc of data.locations) {
        try { await saveRawLocation(loc); result.counts.locations++; }
        catch (e) { result.errors.push(`Location "${loc.name || loc.id}": ${(e as Error).message}`); }
    }
    for (const t of data.audioTracks) {
        try { await saveRawAudioTrack(t); result.counts.audioTracks++; }
        catch (e) { result.errors.push(`Audio Track "${t.name || t.id}": ${(e as Error).message}`); }
    }
    for (const w of data.worlds) {
        try { await saveRawWorld(w); result.counts.worlds++; }
        catch (e) { result.errors.push(`World "${w.name || w.id}": ${(e as Error).message}`); }
    }
    for (const m of data.languageModels) {
        try { await saveRawLanguageModel(m); result.counts.languageModels++; }
        catch (e) { result.errors.push(`Language Model "${m.name || m.id}": ${(e as Error).message}`); }
    }
    for (const m of (data.textToSpeechModels ?? [])) {
        try { await saveRawTextToSpeechModel(m); result.counts.textToSpeechModels++; }
        catch (e) { result.errors.push(`Text-To-Speech Model "${m.name || m.id}": ${(e as Error).message}`); }
    }
    for (const m of (data.speechToTextModels ?? [])) {
        try { await saveRawSpeechToTextModel(m); result.counts.speechToTextModels++; }
        catch (e) { result.errors.push(`Speech-To-Text Model "${m.name || m.id}": ${(e as Error).message}`); }
    }
    for (const m of (data.imageGenerationModels ?? [])) {
        try { await saveRawImageGenerationModel(m); result.counts.imageGenerationModels++; }
        catch (e) { result.errors.push(`Image Generation Model "${m.name || m.id}": ${(e as Error).message}`); }
    }
    for (const m of (data.videoGenerationModels ?? [])) {
        try { await saveRawVideoGenerationModel(m); result.counts.videoGenerationModels++; }
        catch (e) { result.errors.push(`Video Generation Model "${m.name || m.id}": ${(e as Error).message}`); }
    }
    for (const m of (data.decisionModels ?? [])) {
        try { await saveRawDecisionModel(m); result.counts.decisionModels++; }
        catch (e) { result.errors.push(`Decision Model "${m.name || m.id}": ${(e as Error).message}`); }
    }
    for (const s of data.tokenSamplers) {
        try { await saveRawTokenSampler(s); result.counts.tokenSamplers++; }
        catch (e) { result.errors.push(`TokenSampler "${s.name || s.id}": ${(e as Error).message}`); }
    }
    for (const pb of data.promptBlocks) {
        try { await saveRawPromptBlock(pb); result.counts.promptBlocks++; }
        catch (e) { result.errors.push(`Prompt Block "${pb.name || pb.id}": ${(e as Error).message}`); }
    }
    for (const sp of data.stopPatterns) {
        try { await saveRawStopPattern(sp); result.counts.stopPatterns++; }
        catch (e) { result.errors.push(`Stop Pattern "${sp.name || sp.id}": ${(e as Error).message}`); }
    }
    for (const rc of (data.retrievalConfigurations ?? [])) {
        try { await saveRawRetrievalConfiguration(rc); result.counts.retrievalConfigurations++; }
        catch (e) { result.errors.push(`Retrieval Configuration "${rc.name || rc.id}": ${(e as Error).message}`); }
    }
    for (const b of data.languageModelStrategies) {
        try { await saveRawLanguageModelStrategy(b); result.counts.languageModelStrategies++; }
        catch (e) { result.errors.push(`Language Model Strategy "${b.name || b.id}": ${(e as Error).message}`); }
    }
    for (const s of (data.textToSpeechModelStrategies ?? [])) {
        try { await saveRawTextToSpeechModelStrategy(s); result.counts.textToSpeechModelStrategies++; }
        catch (e) { result.errors.push(`Text-To-Speech Model Strategy "${s.name || s.id}": ${(e as Error).message}`); }
    }
    for (const s of (data.speechToTextModelStrategies ?? [])) {
        try { await saveRawSpeechToTextModelStrategy(s); result.counts.speechToTextModelStrategies++; }
        catch (e) { result.errors.push(`Speech-To-Text Model Strategy "${s.name || s.id}": ${(e as Error).message}`); }
    }
    for (const s of (data.imageGenerationModelStrategies ?? [])) {
        try { await saveRawImageGenerationModelStrategy(s); result.counts.imageGenerationModelStrategies++; }
        catch (e) { result.errors.push(`Image Generation Model Strategy "${s.name || s.id}": ${(e as Error).message}`); }
    }
    for (const s of (data.videoGenerationModelStrategies ?? [])) {
        try { await saveRawVideoGenerationModelStrategy(s); result.counts.videoGenerationModelStrategies++; }
        catch (e) { result.errors.push(`Video Generation Model Strategy "${s.name || s.id}": ${(e as Error).message}`); }
    }
    for (const s of (data.decisionModelStrategies ?? [])) {
        try { await saveRawDecisionModelStrategy(s); result.counts.decisionModelStrategies++; }
        catch (e) { result.errors.push(`Decision Model Strategy "${s.name || s.id}": ${(e as Error).message}`); }
    }
    for (const p of data.profiles) {
        try { await saveRawProfile(p); result.counts.profiles++; }
        catch (e) { result.errors.push(`Profile "${p.name || p.id}": ${(e as Error).message}`); }
    }
    for (const acc of (data.accounts ?? [])) {
        try { await saveRawAccount(acc); result.counts.accounts++; }
        catch (e) { result.errors.push(`Account "${acc.name || acc.id}": ${(e as Error).message}`); }
    }
    for (const md of (data.multiplayerData ?? [])) {
        try { await saveRawMultiplayerData(md); result.counts.multiplayerData++; }
        catch (e) { result.errors.push(`Multiplayer Data "${md.name || md.id}": ${(e as Error).message}`); }
    }

    // STRICT ORDER: Actions -> Action Format -> Format Preferences -> Session -> Budget
    const actionCount = Object.keys(data.interjectableActions || {}).length;
    if (actionCount > 0) {
        try {
            await saveInterjectableActions(data.interjectableActions);
            result.counts.interjectableActions = actionCount;
        } catch (e) {
            result.errors.push(`Interjectable Actions: ${(e as Error).message}`);
        }
    }
    if (data.actionFormatData) {
        try { await saveActionFormatData(data.actionFormatData); result.counts.formatPreferences++; }
        catch (e) { result.errors.push(`Action Format Data: ${(e as Error).message}`); }
    }
    if (data.formatPreferences) {
        try { await saveRawFormatPreferences(data.formatPreferences); result.counts.formatPreferences++; }
        catch (e) { result.errors.push(`Format Preferences: ${(e as Error).message}`); }
    }
    if (data.sessionData) {
        try { await saveRawSessionData(data.sessionData); result.counts.formatPreferences++; }
        catch (e) { result.errors.push(`Session Data: ${(e as Error).message}`); }
    }
    if (data.multiplayerJoinData) {
        try { await saveRawMultiplayerJoinData(data.multiplayerJoinData); result.counts.formatPreferences++; }
        catch (e) { result.errors.push(`Multiplayer Join Data: ${(e as Error).message}`); }
    }
    if (data.modelUsageData) {
        try { await saveRawModelUsageData(data.modelUsageData); result.counts.formatPreferences++; }
        catch (e) { result.errors.push(`Model Usage Data: ${(e as Error).message}`); }
    }

    for (const folder of (data.entityFolders ?? [])) {
        try { await saveRawEntityFolder(folder); result.counts.entityFolders++; }
        catch (e) { result.errors.push(`Entity Folder "${folder.name || folder.id}": ${(e as Error).message}`); }
    }

    // Chats last
    for (const chat of data.chats) {
        try { await saveRawInteractionData(chat); result.counts.chats++; }
        catch (e) { result.errors.push(`Chat "${chat.name || chat.id}": ${(e as Error).message}`); }
    }

    if (result.errors.length > 0) result.success = false;
    return result;
}