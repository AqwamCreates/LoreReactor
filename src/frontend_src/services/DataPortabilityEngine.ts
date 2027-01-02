// src/frontend_src/services/DataPortabilityEngine.ts

import { zip, unzip, strToU8, strFromU8, type AsyncZippable } from 'fflate';
import { v4 as uuidv4 } from 'uuid';
import type {
    Character, Context, Location, AudioTrack, Transport, Event, World,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    PromptBlock, TokenSampler, StopPattern, Summarizer, RetrievalConfiguration, ApplicationProgrammingInterfaceKeyContainer,
    Profile, LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Account, MultiplayerData, EntityFolder,
    InteractionData, InterjectableActions, Memory,
    SessionData, MultiplayerJoinData, ActionFormatData,
    ModelUsageData,
    LocationMessage,
    TransportMessage,
    FileMessage,
    RawInteractionData,
    RawHistoryMessage,
    RawLocationMessage,
    RawTransportMessage,
    RawFileMessage,
} from '../types';
import type { FormatPreferenceData } from './FormatPreferenceEngine';
import {
    loadRawCharacter, saveRawCharacter,
    loadRawContext, saveRawContext,
    loadRawLocation, saveRawLocation,
    loadRawAudioTrack, saveRawAudioTrack,
    loadRawTransport, saveRawTransport,
    loadRawEvent, saveRawEvent,
    loadRawWorld, saveRawWorld,
    loadRawLanguageModel, saveRawLanguageModel,
    loadRawTextToSpeechModel, saveRawTextToSpeechModel,
    loadRawSpeechToTextModel, saveRawSpeechToTextModel,
    loadRawImageGenerationModel, saveRawImageGenerationModel,
    loadRawVideoGenerationModel, saveRawVideoGenerationModel,
    loadRawDecisionModel, saveRawDecisionModel,
    loadRawPromptBlock, saveRawPromptBlock,
    loadRawTokenSampler, saveRawTokenSampler,
    loadRawStopPattern, saveRawStopPattern,
    loadRawSummarizer, saveRawSummarizer,
    loadRawRetrievalConfiguration, saveRawRetrievalConfiguration,
    loadRawApplicationProgrammingInterfaceKeyContainer, saveRawApplicationProgrammingInterfaceKeyContainer,
    loadRawProfile, saveRawProfile,
    loadRawLanguageModelStrategy, saveRawLanguageModelStrategy,
    loadRawTextToSpeechModelStrategy, saveRawTextToSpeechModelStrategy,
    loadRawSpeechToTextModelStrategy, saveRawSpeechToTextModelStrategy,
    loadRawImageGenerationModelStrategy, saveRawImageGenerationModelStrategy,
    loadRawVideoGenerationModelStrategy, saveRawVideoGenerationModelStrategy,
    loadRawDecisionModelStrategy, saveRawDecisionModelStrategy,
    loadRawAccount, saveRawAccount,
    loadRawMultiplayerData, saveRawMultiplayerData,
    loadRawEntityFolder, saveRawEntityFolder,
    loadRawMemory, saveRawMemory,
    loadInterjectableActions, saveInterjectableActions,
    loadRawInteractionData, saveRawInteractionData,
    loadInteractionMessages,
    loadRawSessionData, saveRawSessionData,
    loadRawMultiplayerJoinData, saveRawMultiplayerJoinData,
    loadActionFormatData, saveActionFormatData,
    loadRawFormatPreferences, saveRawFormatPreferences,
    loadRawModelUsageData, saveRawModelUsageData,
    loadRawFileContent,
    saveRawFileMessage,
    inferMimeTypeFromPath,
    getCharacterImageUrl, uploadCharacterImage,
    getCharacterVoiceURL, uploadCharacterVoice,
    getContextImageUrl, uploadContextImage,
    getLocationImageUrl, uploadLocationImage,
    getAudioTrackUrl, uploadAudioTrack,
    getTransportImageUrl, uploadTransportImage,
    getEventImageUrl, uploadEventImage,
    getPromptBlockImageUrl, uploadPromptBlockImage,
    getSceneFileUrl, uploadSceneFile,
} from '../storages/serverStorage';
import { dataPortabilityVersion } from '../dictionaries/versions';
import {
    EXPORT_ARRAY_KEYS,
    isPlainObject,
    isSchemaPlaceholder,
    omitEmptyCollections,
    promoteSingularProfile,
    flattenEmbeddedWorlds,
    ensureEntityIds,
    repairInvalidIds,
} from '../utilities/importNormalization';
import { fillAuthoredEntityDefaults, omitEmptyFields, restoreOmittedFields } from '../utilities/dataConverters';
import type { HistoryMessage } from '../types';

export interface LoreReactorExport {
    version: number;
    exportedAt: number;
    chats: InteractionData[];
    fileContents?: Record<string, string>; // FileMessage.id -> decoupled content
    characters: Character[];
    contexts: Context[];
    locations: Location[];
    audioTracks: AudioTrack[];
    transports: Transport[];
    events: Event[];
    worlds: World[];
    languageModels: LanguageModel[];
    textToSpeechModels: TextToSpeechModel[];
    speechToTextModels: SpeechToTextModel[];
    imageGenerationModels: ImageGenerationModel[];
    videoGenerationModels: VideoGenerationModel[];
    decisionModels: DecisionModel[];
    promptBlocks: PromptBlock[];
    tokenSamplers: TokenSampler[];
    stopPatterns: StopPattern[];
    summarizers: Summarizer[];
    retrievalConfigurations: RetrievalConfiguration[];
    applicationProgrammingInterfaceKeyContainers: ApplicationProgrammingInterfaceKeyContainer[];
    profiles: Profile[];
    languageModelStrategies: LanguageModelStrategy[];
    textToSpeechModelStrategies: TextToSpeechModelStrategy[];
    speechToTextModelStrategies: SpeechToTextModelStrategy[];
    imageGenerationModelStrategies: ImageGenerationModelStrategy[];
    videoGenerationModelStrategies: VideoGenerationModelStrategy[];
    decisionModelStrategies: DecisionModelStrategy[];
    accounts: Account[];
    multiplayerData: MultiplayerData[];
    entityFolders: EntityFolder[];
    memories: Memory[];
    // STRICT ORDER: Actions -> Action Format -> Format Preferences -> Session -> Budget
    interjectableActions: InterjectableActions;
    actionFormatData?: ActionFormatData;
    formatPreferences?: FormatPreferenceData;
    sessionData?: SessionData;
    multiplayerJoinData?: MultiplayerJoinData;
    modelUsageData?: ModelUsageData; // Includes Factorization Machine state
}

export interface ExportSelection {
    chatIds: string[];
    characterIds: string[];
    contextIds: string[];
    locationIds: string[];
    audioTrackIds: string[];
    transportIds: string[];
    eventIds: string[];
    worldIds: string[];
    languageModelIds: string[];
    textToSpeechModelIds?: string[];
    speechToTextModelIds?: string[];
    imageGenerationModelIds: string[];
    videoGenerationModelIds?: string[];
    decisionModelIds?: string[];
    promptBlockIds: string[];
    tokenSamplerIds: string[];
    stopPatternIds: string[];
    summarizerIds: string[];
    retrievalConfigurationIds: string[];
    applicationProgrammingInterfaceKeyContainerIds: string[];
    profileIds: string[];
    languageModelStrategyIds: string[];
    textToSpeechModelStrategyIds?: string[];
    speechToTextModelStrategyIds?: string[];
    imageGenerationModelStrategyIds?: string[];
    videoGenerationModelStrategyIds?: string[];
    decisionModelStrategyIds?: string[];
    accountIds: string[];
    multiplayerDataIds: string[];
    entityFolderIds: string[];
    memoryIds: string[];
    includeActions: boolean;
    includeActionFormatData: boolean;
    includeFormatPreferences: boolean;
    includeSessionData: boolean;
    includeModelUsageData: boolean;
}

export interface ImportResult {
    success: boolean;
    counts: {
        chats: number;
        characters: number;
        contexts: number;
        locations: number;
        audioTracks: number;
        transports: number;
        events: number;
        worlds: number;
        languageModels: number;
        textToSpeechModels: number;
        speechToTextModels: number;
        imageGenerationModels: number;
        videoGenerationModels: number;
        decisionModels: number;
        promptBlocks: number;
        tokenSamplers: number;
        stopPatterns: number;
        summarizers: number;
        retrievalConfigurations: number;
        applicationProgrammingInterfaceKeyContainers: number;
        profiles: number;
        languageModelStrategies: number;
        textToSpeechModelStrategies: number;
        speechToTextModelStrategies: number;
        imageGenerationModelStrategies: number;
        videoGenerationModelStrategies: number;
        decisionModelStrategies: number;
        accounts: number;
        multiplayerData: number;
        entityFolders: number;
        memories: number;
        interjectableActions: number;
        formatPreferences: number;
        assets: number;
    };
    errors: string[];
}

export interface LorePackAssetMap {
    /** Key is exact archive path inside .lorepack, e.g. "character_images/<id>/<file>" */
    files: Map<string, Uint8Array>;
}

export interface ParsedLorePack {
    exportData: LoreReactorExport;
    assets: LorePackAssetMap;
}

/** A stored entity may point at a nested object through a `<field>Id` string instead of embedding it. */
type WithReferenceIds<T, K extends keyof T & string> = T & Partial<Record<`${K}Id`, string>>;

type StoredTokenSampler = TokenSampler & { stopPatternIds?: string[] };

type StoredCharacter = WithReferenceIds<
    Omit<Character, 'memories'>,
    | 'languageModelTokenSampler'
    | 'textToSpeechModelTokenSampler'
    | 'dialogueRetrievalConfiguration'
    | 'starterPromptRetrievalConfiguration'
    | 'knowledgeRetrievalConfiguration'
    | 'memoryRetrievalConfiguration'
> & {
    memories?: Record<string, Array<string | Memory>>;
    stopPatternIds?: string[];
};

type StoredProfile = WithReferenceIds<
    Profile,
    | 'characterLanguageModelTokenSampler'
    | 'characterTextToSpeechModelTokenSampler'
    | 'webpageSummarizationTokenSampler'
    | 'interactionDataSummarizationTokenSampler'
    | 'characterStopPattern'
    | 'webpageSummarizationStopPattern'
    | 'interactionDataSummarizationStopPattern'
    | 'characterDialogueRetrievalConfiguration'
    | 'characterStarterPromptRetrievalConfiguration'
    | 'characterKnowledgeRetrievalConfiguration'
    | 'characterMemoryRetrievalConfiguration'
> & { summarizerIds?: string[] };

type StoredModelUsageData = WithReferenceIds<
    ModelUsageData,
    | 'languageModelStrategy'
    | 'textToSpeechModelStrategy'
    | 'speechToTextModelStrategy'
    | 'imageGenerationModelStrategy'
    | 'videoGenerationModelStrategy'
    | 'decisionModelStrategy'
>;

function describeType(value: unknown): string {
    if (Array.isArray(value)) return 'an array';
    if (value === null) return 'null';
    return `a ${typeof value}`;
}

/**
 * Returns a human-readable list of everything wrong with an import payload (empty list = importable).
 *
 * Strict about the format, relaxed about emptiness. "version" must equal dataPortabilityVersion exactly
 * (no older or newer formats) and "exportedAt" must be present. Top-level arrays and
 * "interjectableActions" may simply be left out when empty: normalizeExport() supplies [] / {}.
 * Wrongly-typed values, unfilled schema placeholders and payloads with no importable data at all
 * are rejected.
 */
export function getExportValidationErrors(data: unknown): string[] {
    if (!isPlainObject(data)) {
        return ['The top-level JSON value must be an object ({ ... }).'];
    }
    const errors: string[] = [];

    if (data.version !== dataPortabilityVersion) {
        errors.push(
            data.version === undefined
                ? `"version" is missing. This build only imports version ${dataPortabilityVersion}.`
                : `"version" is ${JSON.stringify(data.version)}, but this build only imports version ${dataPortabilityVersion}. Other versions are not supported.`
        );
    }
    if (typeof data.exportedAt !== 'number' && typeof data.exportedAt !== 'string') {
        errors.push(
            data.exportedAt === undefined
                ? '"exportedAt" is missing (expected a timestamp number or an ISO date string).'
                : `"exportedAt" must be a timestamp number or an ISO date string (found ${describeType(data.exportedAt)}).`
        );
    }

    const headerErrors = errors.length; // version / exportedAt problems never hide the "no data" message
    let recognised = (isPlainObject(data.world) ? 1 : 0) + (isPlainObject(data.profile) ? 1 : 0);
    for (const key of EXPORT_ARRAY_KEYS) {
        const value = data[key];
        if (value === undefined) continue; // omitted = empty
        if (isSchemaPlaceholder(value)) {
            errors.push(`"${key}" still holds the schema placeholder. Replace it with an array, or delete the key if there are no entries.`);
            continue;
        }
        if (!Array.isArray(value)) {
            errors.push(`"${key}" must be an array (found ${describeType(value)}).`);
            continue;
        }
        if (value.length > 0) recognised++;
        value.forEach((item, index) => {
            if (!isPlainObject(item)) errors.push(`"${key}[${index}]" must be an object (found ${describeType(item)}).`);
        });
    }
    if (data.interjectableActions !== undefined && !isPlainObject(data.interjectableActions)) {
        errors.push(`"interjectableActions" must be an object (found ${describeType(data.interjectableActions)}).`);
    }
    if (errors.length === headerErrors && recognised === 0) {
        errors.push('No importable data found. Expected non-empty top-level arrays such as "characters", "locations" or "worlds", or a "world" object.');
    }

    const MAX_REPORTED = 12;
    if (errors.length > MAX_REPORTED) {
        const extra = errors.length - MAX_REPORTED;
        errors.length = MAX_REPORTED;
        errors.push(`...and ${extra} more problem${extra === 1 ? '' : 's'}.`);
    }
    return errors;
}

/**
 * JSON text for a .json export. Empty top-level lists and empty-valued keys inside entities are left out;
 * the importer reads "omitted" as empty (see omitEmptyFields for exactly which keys qualify).
 */
export function serializeExportJson(data: LoreReactorExport): string {
    return JSON.stringify(omitEmptyCollections(omitEmptyFields(data)), null, 2);
}

// Type guard kept for existing callers.
export function validateExport(data: unknown): data is LoreReactorExport {
    return getExportValidationErrors(data).length === 0;
}

export function normalizeExport(data: LoreReactorExport): LoreReactorExport {
    const root = data as unknown as Record<string, unknown>;

    if (typeof data.exportedAt === 'string') {
        data.exportedAt = new Date(data.exportedAt).getTime() || Date.now();
    }
    if (!data.fileContents) {
        data.fileContents = {};
    }
    if (!isPlainObject(data.interjectableActions)) {
        data.interjectableActions = {};
    }
    // Omitted arrays mean "empty" (this is what lets exports and AI output skip empty lists).
    for (const key of EXPORT_ARRAY_KEYS) {
        if (!Array.isArray(root[key])) root[key] = [];
    }

    // Hand-written / AI-generated JSON only (each step is a no-op for real exports and .lorepack data):
    promoteSingularProfile(root);     // { profile: {...} } (as the schema tab shows it) -> profiles: [...]
    flattenEmbeddedWorlds(root);      // { world: { characters: [...] } } -> flat arrays + World id lists
    ensureEntityIds(root);            // entities without an id
    repairInvalidIds(root);           // invented, non-UUID ids (+ every reference to them)
    fillAuthoredEntityDefaults(root); // entities without timestamps: memories, bindings, tools, stamina...
    restoreOmittedFields(root);       // exported entities: put back the empty keys the exporter left out

    for (const chat of data.chats || []) {
        if (!chat.interactionHistories) chat.interactionHistories = {};
        if (!chat.locationHistories) chat.locationHistories = {};
        if (!chat.transportHistories) chat.transportHistories = {};
        if (!chat.fileHistories) chat.fileHistories = {};

        for (const lms of Object.values(chat.locationHistories)) {
            for (const lm of lms || []) {
                if (!lm.id) lm.id = uuidv4();
            }
        }
        for (const tms of Object.values(chat.transportHistories)) {
            for (const tm of tms || []) {
                if (!tm.id) tm.id = uuidv4();
            }
        }
        for (const fms of Object.values(chat.fileHistories)) {
            for (const fm of fms || []) {
                if (!fm.id) fm.id = uuidv4();
            }
        }
    }

    return data;
}

// =============================================================================
// PURE JSON EXPORT & IMPORT PATH
// =============================================================================

export async function exportSelectedData(selection: ExportSelection): Promise<LoreReactorExport> {
    const textToSpeechModels: TextToSpeechModel[] = [];
    const speechToTextModels: SpeechToTextModel[] = [];
    const videoGenerationModels: VideoGenerationModel[] = [];
    const decisionModels: DecisionModel[] = [];
    const summarizers: Summarizer[] = [];
    const retrievalConfigurations: RetrievalConfiguration[] = [];
    const applicationProgrammingInterfaceKeyContainers: ApplicationProgrammingInterfaceKeyContainer[] = [];
    const textToSpeechModelStrategies: TextToSpeechModelStrategy[] = [];
    const speechToTextModelStrategies: SpeechToTextModelStrategy[] = [];
    const imageGenerationModelStrategies: ImageGenerationModelStrategy[] = [];
    const videoGenerationModelStrategies: VideoGenerationModelStrategy[] = [];
    const decisionModelStrategies: DecisionModelStrategy[] = [];
    const fileContents: Record<string, string> = {};

    const data: LoreReactorExport = {
        version: dataPortabilityVersion,
        exportedAt: Date.now(),
        chats: [],
        fileContents,
        characters: [],
        contexts: [],
        locations: [],
        audioTracks: [],
        transports: [],
        events: [],
        worlds: [],
        languageModels: [],
        textToSpeechModels,
        speechToTextModels,
        imageGenerationModels: [],
        videoGenerationModels,
        decisionModels,
        promptBlocks: [],
        tokenSamplers: [],
        stopPatterns: [],
        summarizers,
        retrievalConfigurations,
        applicationProgrammingInterfaceKeyContainers,
        profiles: [],
        languageModelStrategies: [],
        textToSpeechModelStrategies,
        speechToTextModelStrategies,
        imageGenerationModelStrategies,
        videoGenerationModelStrategies,
        decisionModelStrategies,
        accounts: [],
        multiplayerData: [],
        entityFolders: [],
        memories: [],
        interjectableActions: {},
    };

    for (const id of selection.chatIds) {
        let full = await loadRawInteractionData(id, []);
        if (!full) continue;
        const messageCount = Object.values(full.interactionHistories || {}).reduce((sum, msgs) => sum + msgs.length, 0);
        if (messageCount === 0 && (full.numberOfMessages ?? 0) > 0) {
            try { full = await loadInteractionMessages(full); } catch (error) { /* use shell */ console.warn('[DataPortabilityEngine] Could not load interaction messages, exporting without them:', error); }
        }
        const fmList = Object.values(full.fileHistories || {}).flat();
        await Promise.all(
            fmList.map(async fm => {
                if (fm?.id) {
                    const content = await loadRawFileContent(fm.id);
                    if (content !== null) {
                        fileContents[fm.id] = content;
                    }
                }
            }),
        );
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
    for (const id of (selection.transportIds ?? [])) {
        const full = await loadRawTransport(id);
        if (full) data.transports.push(full);
    }
    for (const id of (selection.eventIds ?? [])) {
        const full = await loadRawEvent(id);
        if (full) data.events.push(full);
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
        if (full) textToSpeechModels.push(full);
    }
    for (const id of (selection.speechToTextModelIds ?? [])) {
        const full = await loadRawSpeechToTextModel(id);
        if (full) speechToTextModels.push(full);
    }
    for (const id of selection.imageGenerationModelIds) {
        const full = await loadRawImageGenerationModel(id);
        if (full) data.imageGenerationModels.push(full);
    }
    for (const id of (selection.videoGenerationModelIds ?? [])) {
        const full = await loadRawVideoGenerationModel(id);
        if (full) videoGenerationModels.push(full);
    }
    for (const id of (selection.decisionModelIds ?? [])) {
        const full = await loadRawDecisionModel(id);
        if (full) decisionModels.push(full);
    }
    for (const id of selection.promptBlockIds) {
        const full = await loadRawPromptBlock(id);
        if (full) data.promptBlocks.push(full);
    }
    for (const id of selection.tokenSamplerIds) {
        const full = await loadRawTokenSampler(id);
        if (full) data.tokenSamplers.push(full);
    }
    for (const id of selection.stopPatternIds) {
        const full = await loadRawStopPattern(id);
        if (full) data.stopPatterns.push(full);
    }
    for (const id of (selection.summarizerIds ?? [])) {
        const full = await loadRawSummarizer(id);
        if (full) summarizers.push(full);
    }
    for (const id of selection.retrievalConfigurationIds) {
        const full = await loadRawRetrievalConfiguration(id);
        if (full) retrievalConfigurations.push(full);
    }
    for (const id of (selection.applicationProgrammingInterfaceKeyContainerIds ?? [])) {
        const full = await loadRawApplicationProgrammingInterfaceKeyContainer(id);
        if (full) applicationProgrammingInterfaceKeyContainers.push(full);
    }
    for (const id of selection.profileIds) {
        const full = await loadRawProfile(id);
        if (full) data.profiles.push(full);
    }
    for (const id of selection.languageModelStrategyIds) {
        const full = await loadRawLanguageModelStrategy(id);
        if (full) data.languageModelStrategies.push(full);
    }
    for (const id of (selection.textToSpeechModelStrategyIds ?? [])) {
        const full = await loadRawTextToSpeechModelStrategy(id);
        if (full) textToSpeechModelStrategies.push(full);
    }
    for (const id of (selection.speechToTextModelStrategyIds ?? [])) {
        const full = await loadRawSpeechToTextModelStrategy(id);
        if (full) speechToTextModelStrategies.push(full);
    }
    for (const id of (selection.imageGenerationModelStrategyIds ?? [])) {
        const full = await loadRawImageGenerationModelStrategy(id);
        if (full) imageGenerationModelStrategies.push(full);
    }
    for (const id of (selection.videoGenerationModelStrategyIds ?? [])) {
        const full = await loadRawVideoGenerationModelStrategy(id);
        if (full) videoGenerationModelStrategies.push(full);
    }
    for (const id of (selection.decisionModelStrategyIds ?? [])) {
        const full = await loadRawDecisionModelStrategy(id);
        if (full) decisionModelStrategies.push(full);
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
    for (const id of selection.memoryIds) {
        const full = await loadRawMemory(id);
        if (full) data.memories.push(full);
    }

    // STRICT ORDER: Actions -> Action Format -> Format Preferences -> Session -> Budget
    if (selection.includeActions) {
        try { data.interjectableActions = await loadInterjectableActions(); } catch (error) { /* empty */ console.warn('[DataPortabilityEngine] Could not export interjectable actions:', error); }
    }
    if (selection.includeActionFormatData) {
        try { data.actionFormatData = await loadActionFormatData(); } catch (error) { /* empty */ console.warn('[DataPortabilityEngine] Could not export action format data:', error); }
    }
    if (selection.includeFormatPreferences) {
        try {
            const fp = await loadRawFormatPreferences();
            if (fp) data.formatPreferences = fp;
        } catch (error) {
            /* empty */
            console.warn('[DataPortabilityEngine] Could not export format preferences:', error);
        }
    }
    if (selection.includeSessionData) {
        try { data.sessionData = await loadRawSessionData(); } catch (error) { /* empty */ console.warn('[DataPortabilityEngine] Could not export session data:', error); }
        try { data.multiplayerJoinData = await loadRawMultiplayerJoinData(); } catch (error) { /* empty */ console.warn('[DataPortabilityEngine] Could not export multiplayer join data:', error); }
    }
    if (selection.includeModelUsageData) {
        try {
            const mud = await loadRawModelUsageData();
            if (mud) data.modelUsageData = mud; // Includes Factorization Machine state
        } catch (error) {
            /* empty */
            console.warn('[DataPortabilityEngine] Could not export model usage data:', error);
        }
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
            transports: 0,
            events: 0,
            worlds: 0,
            languageModels: 0,
            textToSpeechModels: 0,
            speechToTextModels: 0,
            imageGenerationModels: 0,
            videoGenerationModels: 0,
            decisionModels: 0,
            promptBlocks: 0,
            tokenSamplers: 0,
            stopPatterns: 0,
            summarizers: 0,
            retrievalConfigurations: 0,
            applicationProgrammingInterfaceKeyContainers: 0,
            profiles: 0,
            languageModelStrategies: 0,
            textToSpeechModelStrategies: 0,
            speechToTextModelStrategies: 0,
            imageGenerationModelStrategies: 0,
            videoGenerationModelStrategies: 0,
            decisionModelStrategies: 0,
            accounts: 0,
            multiplayerData: 0,
            entityFolders: 0,
            memories: 0,
            interjectableActions: 0,
            formatPreferences: 0,
            assets: 0,
        },
        errors: [],
    };

    // Memories first so character memory references hydrate cleanly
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
    for (const tr of (data.transports ?? [])) {
        try { await saveRawTransport(tr); result.counts.transports++; }
        catch (e) { result.errors.push(`Transport "${tr.name || tr.id}": ${(e as Error).message}`); }
    }
    for (const ev of (data.events ?? [])) {
        try { await saveRawEvent(ev); result.counts.events++; }
        catch (e) { result.errors.push(`Event "${ev.name || ev.id}": ${(e as Error).message}`); }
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
    for (const pb of data.promptBlocks) {
        try { await saveRawPromptBlock(pb); result.counts.promptBlocks++; }
        catch (e) { result.errors.push(`Prompt Block "${pb.name || pb.id}": ${(e as Error).message}`); }
    }
    for (const s of data.tokenSamplers) {
        try { await saveRawTokenSampler(s); result.counts.tokenSamplers++; }
        catch (e) { result.errors.push(`TokenSampler "${s.name || s.id}": ${(e as Error).message}`); }
    }
    for (const sp of data.stopPatterns) {
        try { await saveRawStopPattern(sp); result.counts.stopPatterns++; }
        catch (e) { result.errors.push(`Stop Pattern "${sp.name || sp.id}": ${(e as Error).message}`); }
    }
    for (const sum of (data.summarizers ?? [])) {
        try { await saveRawSummarizer(sum); result.counts.summarizers++; }
        catch (e) { result.errors.push(`Summarizer "${sum.name || sum.id}": ${(e as Error).message}`); }
    }
    for (const rc of (data.retrievalConfigurations ?? [])) {
        try { await saveRawRetrievalConfiguration(rc); result.counts.retrievalConfigurations++; }
        catch (e) { result.errors.push(`Retrieval Configuration "${rc.name || rc.id}": ${(e as Error).message}`); }
    }
    for (const kc of (data.applicationProgrammingInterfaceKeyContainers ?? [])) {
        try { await saveRawApplicationProgrammingInterfaceKeyContainer(kc); result.counts.applicationProgrammingInterfaceKeyContainers++; }
        catch (e) { result.errors.push(`API Key Container "${kc.name || kc.id}": ${(e as Error).message}`); }
    }
    for (const p of data.profiles) {
        try { await saveRawProfile(p); result.counts.profiles++; }
        catch (e) { result.errors.push(`Profile "${p.name || p.id}": ${(e as Error).message}`); }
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

    const fileContentsMap = data.fileContents || {};

    // Chats last
    for (const chat of data.chats) {
        try {
            await saveRawInteractionData(chat);
            const fmList = Object.values(chat.fileHistories || {}).flat();
            await Promise.all(
                fmList.map(async fm => {
                    if (fm?.id && fm.id in fileContentsMap) {
                        await saveRawFileMessage(fm, fileContentsMap[fm.id]);
                    }
                }),
            );
            result.counts.chats++;
        } catch (e) {
            result.errors.push(`Chat "${chat.name || chat.id}": ${(e as Error).message}`);
        }
    }

    if (result.errors.length > 0) result.success = false;
    return result;
}

// =============================================================================
// DEDICATED .LOREPACK ARCHIVE PATH (1:1 user_data/ FOLDER LAYOUT)
// =============================================================================

function zipAsync(data: AsyncZippable): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        zip(data, { level: 6 }, (err, out) => {
            if (err) reject(err);
            else resolve(out);
        });
    });
}

function unzipAsync(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
    return new Promise((resolve, reject) => {
        unzip(bytes, (err, out) => {
            if (err) reject(err);
            else resolve(out);
        });
    });
}

async function fetchUrlAsBytes(url: string | null): Promise<Uint8Array | null> {
    if (!url) return null;
    try {
        const res = await fetch(url);
        if (!res.ok) return null;
        return new Uint8Array(await res.arrayBuffer());
    } catch (error) {
        console.debug('[DataPortabilityEngine] Using the fallback in fetchUrlAsBytes() after an error:', error);
        return null;
    }
}

function bytesToFile(bytes: Uint8Array, filename: string): File {
    const mime = inferMimeTypeFromPath(filename);
    return new File([bytes as BlobPart], filename, { type: mime });
}

function isLocalStoredFileRef(ref: unknown): ref is string {
    if (typeof ref !== 'string' || !ref.trim()) return false;
    return !(
        ref.startsWith('data:') ||
        ref.startsWith('http://') ||
        ref.startsWith('https://') ||
        ref.startsWith('blob:')
    );
}

function stripId<T extends { id?: string }>(obj: T): Omit<T, 'id'> {
    const { id: _id, ...rest } = obj;
    return rest;
}

function serializeCharacterToRaw(character: Character): Record<string, unknown> {
    const {
        id: _id,
        languageModelTokenSampler,
        textToSpeechModelTokenSampler,
        stopPatterns,
        dialogueRetrievalConfiguration,
        starterPromptRetrievalConfiguration,
        knowledgeRetrievalConfiguration,
        memoryRetrievalConfiguration,
        memories,
        ...rest
    } = character;

    const rawMemories: Record<string, string[]> = {};
    if (memories) {
        for (const [k, memList] of Object.entries(memories)) {
            rawMemories[k] = (memList || []).map(m => m.id);
        }
    }

    return {
        ...rest,
        languageModelTokenSamplerId: languageModelTokenSampler?.id,
        textToSpeechModelTokenSamplerId: textToSpeechModelTokenSampler?.id,
        stopPatternIds: stopPatterns?.map(sp => sp.id) || [],
        dialogueRetrievalConfigurationId: dialogueRetrievalConfiguration?.id,
        starterPromptRetrievalConfigurationId: starterPromptRetrievalConfiguration?.id,
        knowledgeRetrievalConfigurationId: knowledgeRetrievalConfiguration?.id,
        memoryRetrievalConfigurationId: memoryRetrievalConfiguration?.id,
        memories: rawMemories,
    };
}

function serializeTokenSamplerToRaw(sampler: TokenSampler): Record<string, unknown> {
    const { id: _id, stopPatterns, ...rest } = sampler;
    return {
        ...rest,
        stopPatternIds: (stopPatterns || []).map(sp => sp.id),
    };
}

function serializeProfileToRaw(profile: Profile): Record<string, unknown> {
    const {
        id: _id,
        summarizers,
        characterLanguageModelTokenSampler,
        characterTextToSpeechModelTokenSampler,
        webpageSummarizationTokenSampler,
        interactionDataSummarizationTokenSampler,
        characterStopPattern,
        webpageSummarizationStopPattern,
        interactionDataSummarizationStopPattern,
        characterDialogueRetrievalConfiguration,
        characterStarterPromptRetrievalConfiguration,
        characterKnowledgeRetrievalConfiguration,
        characterMemoryRetrievalConfiguration,
        ...rest
    } = profile;

    return {
        ...rest,
        summarizerIds: (summarizers || []).map(s => s.id),
        characterLanguageModelTokenSamplerId: characterLanguageModelTokenSampler?.id,
        characterTextToSpeechModelTokenSamplerId: characterTextToSpeechModelTokenSampler?.id,
        webpageSummarizationTokenSamplerId: webpageSummarizationTokenSampler?.id,
        interactionDataSummarizationTokenSamplerId: interactionDataSummarizationTokenSampler?.id,
        characterStopPatternId: characterStopPattern?.id,
        webpageSummarizationStopPatternId: webpageSummarizationStopPattern?.id,
        interactionDataSummarizationStopPatternId: interactionDataSummarizationStopPattern?.id,
        characterDialogueRetrievalConfigurationId: characterDialogueRetrievalConfiguration?.id,
        characterStarterPromptRetrievalConfigurationId: characterStarterPromptRetrievalConfiguration?.id,
        characterKnowledgeRetrievalConfigurationId: characterKnowledgeRetrievalConfiguration?.id,
        characterMemoryRetrievalConfigurationId: characterMemoryRetrievalConfiguration?.id,
    };
}

function serializeModelUsageToRaw(data: ModelUsageData): Record<string, unknown> {
    const {
        languageModelStrategy,
        textToSpeechModelStrategy,
        speechToTextModelStrategy,
        imageGenerationModelStrategy,
        videoGenerationModelStrategy,
        decisionModelStrategy,
        ...rest
    } = data;

    return {
        ...rest,
        languageModelStrategyId: languageModelStrategy.id,
        textToSpeechModelStrategyId: textToSpeechModelStrategy?.id,
        speechToTextModelStrategyId: speechToTextModelStrategy?.id,
        imageGenerationModelStrategyId: imageGenerationModelStrategy?.id,
        videoGenerationModelStrategyId: videoGenerationModelStrategy?.id,
        decisionModelStrategyId: decisionModelStrategy?.id,
    };
}

/**
 * Dedicated .lorepack exporter: packages split *_data/<id>.json + manifest.json folders and
 * binary media folders (character_images, character_voices, context_images, location_images,
 * audio_track_audio, transport_images, event_images, prompt_block_images, scene_files, files)
 * into a .lorepack ZIP archive.
 */
export async function exportLorePack(
    selection: ExportSelection,
): Promise<{ blob: Blob; summary: LoreReactorExport; assetCount: number }> {
    const data = await exportSelectedData(selection);
    const zipEntries: AsyncZippable = {};
    let assetCount = 0;

    const addJsonFile = (archivePath: string, payload: unknown) => {
        zipEntries[archivePath] = [strToU8(JSON.stringify(payload, null, 2)), { level: 6 }];
    };

    const addBinaryFile = (archivePath: string, bytes: Uint8Array) => {
        if (!zipEntries[archivePath]) {
            zipEntries[archivePath] = [bytes, { level: 0 }];
            assetCount++;
        }
    };

    const addEntityFolderWithManifest = <T extends { id: string }>(
        dirName: string,
        items: T[],
        serializer: (item: T) => unknown = stripId,
    ) => {
        if (!items || items.length === 0) return;
        const manifestIds: string[] = [];
        for (const item of items) {
            manifestIds.push(item.id);
            addJsonFile(`${dirName}/${item.id}.json`, serializer(item));
        }
        addJsonFile(`${dirName}/manifest.json`, manifestIds);
    };

    const memoryMap = new Map<string, Memory>();
    for (const m of data.memories) memoryMap.set(m.id, m);
    for (const c of data.characters) {
        for (const memList of Object.values(c.memories || {})) {
            for (const m of memList || []) {
                memoryMap.set(m.id, m);
            }
        }
    }

    // 1. Write split *_data/<id>.json + manifest.json folders matching user_data/
    addEntityFolderWithManifest('character_data', data.characters, serializeCharacterToRaw);
    addEntityFolderWithManifest('context_data', data.contexts);
    addEntityFolderWithManifest('location_data', data.locations);
    addEntityFolderWithManifest('audio_track_data', data.audioTracks);
    addEntityFolderWithManifest('transport_data', data.transports);
    addEntityFolderWithManifest('event_data', data.events);
    addEntityFolderWithManifest('world_data', data.worlds);
    addEntityFolderWithManifest('language_model_data', data.languageModels);
    addEntityFolderWithManifest('text_to_speech_model_data', data.textToSpeechModels ?? []);
    addEntityFolderWithManifest('speech_to_text_model_data', data.speechToTextModels ?? []);
    addEntityFolderWithManifest('image_generation_model_data', data.imageGenerationModels ?? []);
    addEntityFolderWithManifest('video_generation_model_data', data.videoGenerationModels ?? []);
    addEntityFolderWithManifest('decision_model_data', data.decisionModels ?? []);
    addEntityFolderWithManifest('prompt_block_data', data.promptBlocks);
    addEntityFolderWithManifest('token_sampler_data', data.tokenSamplers, serializeTokenSamplerToRaw);
    addEntityFolderWithManifest('stop_pattern_data', data.stopPatterns);
    addEntityFolderWithManifest('summarizer_data', data.summarizers ?? []);
    addEntityFolderWithManifest('retrieval_configuration_data', data.retrievalConfigurations ?? []);
    addEntityFolderWithManifest('application_programming_interface_key_container_data', data.applicationProgrammingInterfaceKeyContainers ?? []);
    addEntityFolderWithManifest('profile_data', data.profiles, serializeProfileToRaw);
    addEntityFolderWithManifest('language_model_strategy_data', data.languageModelStrategies);
    addEntityFolderWithManifest('text_to_speech_model_strategy_data', data.textToSpeechModelStrategies ?? []);
    addEntityFolderWithManifest('speech_to_text_model_strategy_data', data.speechToTextModelStrategies ?? []);
    addEntityFolderWithManifest('image_generation_model_strategy_data', data.imageGenerationModelStrategies ?? []);
    addEntityFolderWithManifest('video_generation_model_strategy_data', data.videoGenerationModelStrategies ?? []);
    addEntityFolderWithManifest('decision_model_strategy_data', data.decisionModelStrategies ?? []);
    addEntityFolderWithManifest('account_data', data.accounts ?? []);
    addEntityFolderWithManifest('multiplayer_data', data.multiplayerData ?? []);
    addEntityFolderWithManifest('entity_folders', data.entityFolders ?? []);
    addEntityFolderWithManifest('memory_data', Array.from(memoryMap.values()));

    // 2. Write interaction_data, interaction_messages, location_messages, transport_messages, file_messages, files
    if (data.chats.length > 0) {
        const chatManifestIds: string[] = [];
        const messageManifestIds: string[] = [];
        const locationMessageManifestIds: string[] = [];
        const transportMessageManifestIds: string[] = [];
        const fileMessageManifestIds: string[] = [];
        const exportedFileContents = data.fileContents || {};

        for (const chat of data.chats) {
            chatManifestIds.push(chat.id);
            const rawHistories: Record<string, string[]> = {};
            for (const [locId, messages] of Object.entries(chat.interactionHistories || {})) {
                rawHistories[locId] = messages.map(m => m.id);
                for (const message of messages) {
                    messageManifestIds.push(message.id);
                    const { id: _msgId, character, ...rawMsg } = message;
                    addJsonFile(`interaction_messages/${message.id}.json`, {
                        ...rawMsg,
                        characterId: character.id,
                    });
                }
            }

            const rawLocationHistories: Record<string, string[]> = {};
            for (const [locId, locationMessages] of Object.entries(chat.locationHistories || {})) {
                rawLocationHistories[locId] = [];
                for (const lm of locationMessages || []) {
                    if (!lm.id) lm.id = uuidv4();
                    rawLocationHistories[locId].push(lm.id);
                    locationMessageManifestIds.push(lm.id);
                    addJsonFile(`location_messages/${lm.id}.json`, stripId(lm));
                }
            }

            const rawTransportHistories: Record<string, string[]> = {};
            for (const [transportId, transportMessages] of Object.entries(chat.transportHistories || {})) {
                rawTransportHistories[transportId] = [];
                for (const tm of transportMessages || []) {
                    if (!tm.id) tm.id = uuidv4();
                    rawTransportHistories[transportId].push(tm.id);
                    transportMessageManifestIds.push(tm.id);
                    addJsonFile(`transport_messages/${tm.id}.json`, stripId(tm));
                }
            }

            const rawFileHistories: Record<string, string[]> = {};
            for (const [fileKey, fileMessages] of Object.entries(chat.fileHistories || {})) {
                rawFileHistories[fileKey] = [];
                for (const fm of fileMessages || []) {
                    if (!fm.id) fm.id = uuidv4();
                    rawFileHistories[fileKey].push(fm.id);
                    fileMessageManifestIds.push(fm.id);
                    addJsonFile(`file_messages/${fm.id}.json`, stripId(fm));
                    const fileContent =
                        exportedFileContents[fm.id] !== undefined
                            ? exportedFileContents[fm.id]
                            : await loadRawFileContent(fm.id);
                    if (fileContent !== null && fileContent !== undefined) {
                        addJsonFile(`files/${fm.id}.json`, { content: fileContent });
                    }
                }
            }

            const rawChat: Omit<RawInteractionData, 'id'> = {
                name: chat.name,
                description: chat.description,
                protagonistIds: chat.protagonistIds || [],
                participantIds: (chat.participants || []).map(p => p.id),
                contextIds: (chat.contexts || []).map(c => c.id),
                locationIds: (chat.locations || []).map(l => l.id),
                audioTrackIds: (chat.audioTracks || []).map(a => a.id),
                transportIds: (chat.transports || []).map(t => t.id),
                eventIds: (chat.events || []).map(e => e.id),
                interactionHistories: rawHistories,
                locationHistories: rawLocationHistories,
                transportHistories: rawTransportHistories,
                fileHistories: rawFileHistories,
                scenes: chat.scenes || {},
                parentInteractionDataId: chat.parentInteractionDataId ?? null,
                parentMessageId: chat.parentMessageId ?? null,
                profileId: chat.profile?.id,
                worldIds: chat.worldIds ?? [],
                firstCreatedTimestamp: chat.firstCreatedTimestamp,
                lastUpdatedTimestamp: chat.lastUpdatedTimestamp,
            };
            addJsonFile(`interaction_data/${chat.id}.json`, rawChat);
        }

        addJsonFile('interaction_data/manifest.json', chatManifestIds);
        if (messageManifestIds.length > 0) {
            addJsonFile('interaction_messages/manifest.json', Array.from(new Set(messageManifestIds)));
        }
        if (locationMessageManifestIds.length > 0) {
            addJsonFile('location_messages/manifest.json', Array.from(new Set(locationMessageManifestIds)));
        }
        if (transportMessageManifestIds.length > 0) {
            addJsonFile('transport_messages/manifest.json', Array.from(new Set(transportMessageManifestIds)));
        }
        if (fileMessageManifestIds.length > 0) {
            addJsonFile('file_messages/manifest.json', Array.from(new Set(fileMessageManifestIds)));
        }
    }

    // 3. Write singletons at root
    if (selection.includeActions && Object.keys(data.interjectableActions || {}).length > 0) {
        addJsonFile('actions.json', data.interjectableActions);
    }
    if (selection.includeActionFormatData && data.actionFormatData) {
        addJsonFile('action_format_data.json', data.actionFormatData);
    }
    if (selection.includeFormatPreferences && data.formatPreferences) {
        addJsonFile('format_preferences.json', data.formatPreferences);
    }
    if (selection.includeSessionData) {
        if (data.sessionData) addJsonFile('session_data.json', data.sessionData);
        if (data.multiplayerJoinData) addJsonFile('multiplayer_join_data.json', data.multiplayerJoinData);
    }
    if (selection.includeModelUsageData && data.modelUsageData) {
        addJsonFile('model_usage_data.json', serializeModelUsageToRaw(data.modelUsageData));
    }

    // 4. Harvest binary media assets using existing get*Url helpers
    const assetFetchTasks: Array<() => Promise<void>> = [];

    for (const char of data.characters) {
        const imageEntries = Object.entries(char.images || {});
        const triedTargets = new Set<string>();
        for (const [expr, filename] of imageEntries) {
            for (const target of [filename, expr]) {
                if (!target || triedTargets.has(target)) continue;
                triedTargets.add(target);
                assetFetchTasks.push(async () => {
                    const bytes = await fetchUrlAsBytes(getCharacterImageUrl(char.id, target));
                    if (bytes) addBinaryFile(`character_images/${char.id}/${target}`, bytes);
                });
            }
        }

        const triedVoiceIds = new Set<string>();
        for (const voice of char.voices || []) {
            const voiceId = voice?.id?.trim();
            if (!voiceId || triedVoiceIds.has(voiceId)) continue;
            triedVoiceIds.add(voiceId);
            assetFetchTasks.push(async () => {
                const bytes = await fetchUrlAsBytes(getCharacterVoiceURL(char.id, voiceId));
                if (bytes) addBinaryFile(`character_voices/${char.id}/${voiceId}`, bytes);
            });
        }
    }

    for (const ctx of data.contexts) {
        for (const img of ctx.images || []) {
            if (!img) continue;
            assetFetchTasks.push(async () => {
                const bytes = await fetchUrlAsBytes(getContextImageUrl(ctx.id, img));
                if (bytes) addBinaryFile(`context_images/${ctx.id}/${img}`, bytes);
            });
        }
    }

    for (const loc of data.locations) {
        for (const img of loc.images || []) {
            if (!img) continue;
            assetFetchTasks.push(async () => {
                const bytes = await fetchUrlAsBytes(getLocationImageUrl(loc.id, img));
                if (bytes) addBinaryFile(`location_images/${loc.id}/${img}`, bytes);
            });
        }
    }

    for (const track of data.audioTracks) {
        if (track.filename) {
            assetFetchTasks.push(async () => {
                const bytes = await fetchUrlAsBytes(getAudioTrackUrl(track.id, track.filename));
                if (bytes) addBinaryFile(`audio_track_audio/${track.id}/${track.filename}`, bytes);
            });
        }
    }

    for (const tr of data.transports) {
        for (const img of tr.images || []) {
            if (!img) continue;
            assetFetchTasks.push(async () => {
                const bytes = await fetchUrlAsBytes(getTransportImageUrl(tr.id, img));
                if (bytes) addBinaryFile(`transport_images/${tr.id}/${img}`, bytes);
            });
        }
    }

    for (const ev of data.events) {
        for (const img of ev.images || []) {
            if (!img) continue;
            assetFetchTasks.push(async () => {
                const bytes = await fetchUrlAsBytes(getEventImageUrl(ev.id, img));
                if (bytes) addBinaryFile(`event_images/${ev.id}/${img}`, bytes);
            });
        }
    }

    for (const pb of data.promptBlocks) {
        for (const img of pb.images || []) {
            if (!img) continue;
            assetFetchTasks.push(async () => {
                const bytes = await fetchUrlAsBytes(getPromptBlockImageUrl(pb.id, img));
                if (bytes) addBinaryFile(`prompt_block_images/${pb.id}/${img}`, bytes);
            });
        }
    }

    const sceneFileNames = new Set<string>();
    for (const chat of data.chats) {
        for (const scene of Object.values(chat.scenes || {})) {
            if (scene?.file && isLocalStoredFileRef(scene.file)) {
                sceneFileNames.add(scene.file);
            }
        }
    }
    for (const sceneFile of sceneFileNames) {
        assetFetchTasks.push(async () => {
            const bytes = await fetchUrlAsBytes(getSceneFileUrl(sceneFile));
            if (bytes) addBinaryFile(`scene_files/${sceneFile}`, bytes);
        });
    }

    const BATCH = 10;
    for (let i = 0; i < assetFetchTasks.length; i += BATCH) {
        await Promise.all(assetFetchTasks.slice(i, i + BATCH).map(fn => fn()));
    }

    const zippedBytes = await zipAsync(zipEntries);
    const blob = new Blob([zippedBytes as BlobPart], { type: 'application/zip' });
    return { blob, summary: data, assetCount };
}

/**
 * Parses a .lorepack archive into a previewable LoreReactorExport + binary asset map.
 */
export async function parseLorePackFile(file: File): Promise<ParsedLorePack> {
    const buffer = await file.arrayBuffer();
    const entries = await unzipAsync(new Uint8Array(buffer));

    const assets: LorePackAssetMap = {
        files: new Map<string, Uint8Array>(),
    };

    const readJsonEntry = <T,>(pathKey: string): T | null => {
        const rawBytes = entries[pathKey];
        if (!rawBytes) return null;
        try {
            return JSON.parse(strFromU8(rawBytes)) as T;
        } catch (error) {
            console.debug('[DataPortabilityEngine] Using the fallback in readJsonEntry() after an error:', error);
            return null;
        }
    };

    const readFolderEntities = <T,>(dirName: string): Array<T & { id: string }> => {
        const prefix = `${dirName}/`;
        const results: Array<T & { id: string }> = [];
        for (const [entryPath, bytes] of Object.entries(entries)) {
            if (!entryPath.startsWith(prefix) || !entryPath.endsWith('.json')) continue;
            const fileName = entryPath.slice(prefix.length);
            if (fileName === 'manifest.json' || fileName.includes('/')) continue;
            const id = fileName.replace(/\.json$/, '');
            try {
                const parsed = JSON.parse(strFromU8(bytes));
                results.push({ ...parsed, id });
            } catch (error) {
                // Skip malformed entry
                console.warn(`[DataPortabilityEngine] Skipping malformed LorePack entry ${id}:`, error);
            }
        }
        return results;
    };

    const mediaPrefixes = [
        'character_images/',
        'character_voices/',
        'context_images/',
        'location_images/',
        'audio_track_audio/',
        'transport_images/',
        'event_images/',
        'prompt_block_images/',
        'scene_files/',
    ];

    for (const [entryPath, bytes] of Object.entries(entries)) {
        if (entryPath.endsWith('/')) continue;
        if (mediaPrefixes.some(p => entryPath.startsWith(p))) {
            assets.files.set(entryPath, bytes);
        }
    }

    const memories = readFolderEntities<Memory>('memory_data');
    const memoryById = new Map<string, Memory>(memories.map(m => [m.id, m]));

    const stopPatterns = readFolderEntities<StopPattern>('stop_pattern_data');
    const stopPatternById = new Map<string, StopPattern>(stopPatterns.map(s => [s.id, s]));

    const summarizers = readFolderEntities<Summarizer>('summarizer_data');
    const summarizerById = new Map<string, Summarizer>(summarizers.map(s => [s.id, s]));

    const retrievalConfigurations = readFolderEntities<RetrievalConfiguration>('retrieval_configuration_data');
    const retrievalById = new Map<string, RetrievalConfiguration>(retrievalConfigurations.map(r => [r.id, r]));

    const applicationProgrammingInterfaceKeyContainers = readFolderEntities<ApplicationProgrammingInterfaceKeyContainer>(
        'application_programming_interface_key_container_data'
    );

    const rawTokenSamplers = readFolderEntities<StoredTokenSampler>('token_sampler_data');
    const tokenSamplers: TokenSampler[] = rawTokenSamplers.map(raw => ({
        ...raw,
        stopPatterns: (raw.stopPatternIds || [])
            .map((sid: string) => stopPatternById.get(sid))
            .filter((s: StopPattern | undefined): s is StopPattern => !!s),
    }));
    const samplerById = new Map<string, TokenSampler>(tokenSamplers.map(s => [s.id, s]));

    const rawCharacters = readFolderEntities<StoredCharacter>('character_data');
    const characters: Character[] = rawCharacters.map(raw => {
        const hydratedMemories: Record<string, Memory[]> = {};
        if (raw.memories && typeof raw.memories === 'object') {
            for (const [key, ids] of Object.entries(raw.memories as Record<string, unknown[]>)) {
                if (Array.isArray(ids)) {
                    hydratedMemories[key] = ids
                        .map(item => (typeof item === 'string' ? memoryById.get(item) : (item as Memory)))
                        .filter((m): m is Memory => !!m);
                }
            }
        }
        return {
            ...raw,
            voices: Array.isArray(raw.voices) ? raw.voices : undefined,
            languageModelTokenSampler: raw.languageModelTokenSamplerId ? samplerById.get(raw.languageModelTokenSamplerId) : raw.languageModelTokenSampler,
            textToSpeechModelTokenSampler: raw.textToSpeechModelTokenSamplerId ? samplerById.get(raw.textToSpeechModelTokenSamplerId) : raw.textToSpeechModelTokenSampler,
            stopPatterns: Array.isArray(raw.stopPatternIds)
                ? raw.stopPatternIds.map((id: string) => stopPatternById.get(id)).filter(Boolean)
                : (raw.stopPatterns || []),
            dialogueRetrievalConfiguration: raw.dialogueRetrievalConfigurationId ? retrievalById.get(raw.dialogueRetrievalConfigurationId) : raw.dialogueRetrievalConfiguration,
            starterPromptRetrievalConfiguration: raw.starterPromptRetrievalConfigurationId ? retrievalById.get(raw.starterPromptRetrievalConfigurationId) : raw.starterPromptRetrievalConfiguration,
            knowledgeRetrievalConfiguration: raw.knowledgeRetrievalConfigurationId ? retrievalById.get(raw.knowledgeRetrievalConfigurationId) : raw.knowledgeRetrievalConfiguration,
            memoryRetrievalConfiguration: raw.memoryRetrievalConfigurationId ? retrievalById.get(raw.memoryRetrievalConfigurationId) : raw.memoryRetrievalConfiguration,
            memories: hydratedMemories,
        } as Character;
    });
    const charById = new Map<string, Character>(characters.map(c => [c.id, c]));

    const contexts = readFolderEntities<Context>('context_data');
    const ctxById = new Map<string, Context>(contexts.map(c => [c.id, c]));

    const locations = readFolderEntities<Location>('location_data');
    const locById = new Map<string, Location>(locations.map(l => [l.id, l]));

    const audioTracks = readFolderEntities<AudioTrack>('audio_track_data');
    const audioById = new Map<string, AudioTrack>(audioTracks.map(a => [a.id, a]));

    const transports = readFolderEntities<Transport>('transport_data');
    const transportById = new Map<string, Transport>(transports.map(t => [t.id, t]));

    const events = readFolderEntities<Event>('event_data');
    const eventById = new Map<string, Event>(events.map(e => [e.id, e]));

    const worlds = readFolderEntities<World>('world_data');
    const languageModels = readFolderEntities<LanguageModel>('language_model_data');
    const textToSpeechModels = readFolderEntities<TextToSpeechModel>('text_to_speech_model_data');
    const speechToTextModels = readFolderEntities<SpeechToTextModel>('speech_to_text_model_data');
    const imageGenerationModels = readFolderEntities<ImageGenerationModel>('image_generation_model_data');
    const videoGenerationModels = readFolderEntities<VideoGenerationModel>('video_generation_model_data');
    const decisionModels = readFolderEntities<DecisionModel>('decision_model_data');
    const promptBlocks = readFolderEntities<PromptBlock>('prompt_block_data');
    const languageModelStrategies = readFolderEntities<LanguageModelStrategy>('language_model_strategy_data');
    const textToSpeechModelStrategies = readFolderEntities<TextToSpeechModelStrategy>('text_to_speech_model_strategy_data');
    const speechToTextModelStrategies = readFolderEntities<SpeechToTextModelStrategy>('speech_to_text_model_strategy_data');
    const imageGenerationModelStrategies = readFolderEntities<ImageGenerationModelStrategy>('image_generation_model_strategy_data');
    const videoGenerationModelStrategies = readFolderEntities<VideoGenerationModelStrategy>('video_generation_model_strategy_data');
    const decisionModelStrategies = readFolderEntities<DecisionModelStrategy>('decision_model_strategy_data');

    const rawProfiles = readFolderEntities<StoredProfile>('profile_data');
    const profiles: Profile[] = rawProfiles.map(raw => ({
        ...raw,
        summarizers: Array.isArray(raw.summarizerIds)
            ? raw.summarizerIds.map((id: string) => summarizerById.get(id)).filter((s: Summarizer | undefined): s is Summarizer => !!s)
            : (raw.summarizers || []),
        characterLanguageModelTokenSampler: raw.characterLanguageModelTokenSamplerId ? samplerById.get(raw.characterLanguageModelTokenSamplerId) : raw.characterLanguageModelTokenSampler,
        characterTextToSpeechModelTokenSampler: raw.characterTextToSpeechModelTokenSamplerId ? samplerById.get(raw.characterTextToSpeechModelTokenSamplerId) : raw.characterTextToSpeechModelTokenSampler,
        webpageSummarizationTokenSampler: raw.webpageSummarizationTokenSamplerId ? samplerById.get(raw.webpageSummarizationTokenSamplerId) : raw.webpageSummarizationTokenSampler,
        interactionDataSummarizationTokenSampler: raw.interactionDataSummarizationTokenSamplerId ? samplerById.get(raw.interactionDataSummarizationTokenSamplerId) : raw.interactionDataSummarizationTokenSampler,
        characterStopPattern: raw.characterStopPatternId ? stopPatternById.get(raw.characterStopPatternId) : raw.characterStopPattern,
        webpageSummarizationStopPattern: raw.webpageSummarizationStopPatternId ? stopPatternById.get(raw.webpageSummarizationStopPatternId) : raw.webpageSummarizationStopPattern,
        interactionDataSummarizationStopPattern: raw.interactionDataSummarizationStopPatternId ? stopPatternById.get(raw.interactionDataSummarizationStopPatternId) : raw.interactionDataSummarizationStopPattern,
        characterDialogueRetrievalConfiguration: raw.characterDialogueRetrievalConfigurationId ? retrievalById.get(raw.characterDialogueRetrievalConfigurationId) : raw.characterDialogueRetrievalConfiguration,
        characterStarterPromptRetrievalConfiguration: raw.characterStarterPromptRetrievalConfigurationId ? retrievalById.get(raw.characterStarterPromptRetrievalConfigurationId) : raw.characterStarterPromptRetrievalConfiguration,
        characterKnowledgeRetrievalConfiguration: raw.characterKnowledgeRetrievalConfigurationId ? retrievalById.get(raw.characterKnowledgeRetrievalConfigurationId) : raw.characterKnowledgeRetrievalConfiguration,
        characterMemoryRetrievalConfiguration: raw.characterMemoryRetrievalConfigurationId ? retrievalById.get(raw.characterMemoryRetrievalConfigurationId) : raw.characterMemoryRetrievalConfiguration,
    }));
    const profileById = new Map<string, Profile>(profiles.map(p => [p.id, p]));

    const accounts = readFolderEntities<Account>('account_data');
    const multiplayerData = readFolderEntities<MultiplayerData>('multiplayer_data');
    const entityFolders = readFolderEntities<EntityFolder>('entity_folders');

    const interactionMessages = new Map<string, RawHistoryMessage>(
        readFolderEntities<RawHistoryMessage>('interaction_messages').map(m => [m.id, m])
    );
    const locationMessages = new Map<string, RawLocationMessage>(
        readFolderEntities<RawLocationMessage>('location_messages').map(lm => [lm.id, lm])
    );
    const transportMessages = new Map<string, RawTransportMessage>(
        readFolderEntities<RawTransportMessage>('transport_messages').map(tm => [tm.id, tm])
    );
    const fileMessages = new Map<string, RawFileMessage>(
        readFolderEntities<RawFileMessage>('file_messages').map(fm => [fm.id, fm])
    );

    const fileContents: Record<string, string> = {};
    for (const [entryPath, bytes] of Object.entries(entries)) {
        if (entryPath.startsWith('files/') && entryPath.endsWith('.json')) {
            const id = entryPath.slice('files/'.length).replace(/\.json$/, '');
            if (id === 'manifest' || id.includes('/')) continue;
            try {
                const parsed = JSON.parse(strFromU8(bytes));
                if (parsed && typeof parsed.content === 'string') {
                    fileContents[id] = parsed.content;
                }
            } catch (error) {
                // skip malformed
                console.warn(`[DataPortabilityEngine] Skipping malformed LorePack file ${id}:`, error);
            }
        }
    }

    const rawChats = readFolderEntities<RawInteractionData>('interaction_data');
    const chats: InteractionData[] = rawChats.map(rawChat => {
        const interactionHistories: Record<string, HistoryMessage[]> = {};
        for (const [locId, msgIds] of Object.entries(rawChat.interactionHistories || {})) {
            interactionHistories[locId] = (msgIds || [])
                .map(msgId => {
                    const rawMsg = interactionMessages.get(msgId);
                    if (!rawMsg) return null;
                    const { characterId, ...restMsg } = rawMsg;
                    return {
                        id: msgId,
                        ...restMsg,
                        character: charById.get(characterId) || ({ id: characterId, name: 'Character' } as Character),
                    } as HistoryMessage;
                })
                .filter((message): message is HistoryMessage => !!message);
        }

        const locationHistories: Record<string, LocationMessage[]> = {};
        for (const [locId, lmIds] of Object.entries(rawChat.locationHistories || {})) {
            locationHistories[locId] = (lmIds || [])
                .map(lmId => {
                    const rawLm = locationMessages.get(lmId);
                    if (!rawLm) return null;
                    return {
                        ...rawLm,
                        id: lmId,
                        isLocked: rawLm.isLocked ?? false,
                    };
                })
                .filter((lm): lm is LocationMessage => !!lm);
        }

        const transportHistories: Record<string, TransportMessage[]> = {};
        for (const [transportId, tmIds] of Object.entries(rawChat.transportHistories || {})) {
            transportHistories[transportId] = (tmIds || [])
                .map(tmId => {
                    const rawTm = transportMessages.get(tmId);
                    if (!rawTm) return null;
                    return {
                        ...rawTm,
                        id: tmId,
                        isLocked: rawTm.isLocked ?? false,
                        attachedTransportIds: rawTm.attachedTransportIds ?? [],
                    };
                })
                .filter((tm): tm is TransportMessage => !!tm);
        }

        const fileHistories: Record<string, FileMessage[]> = {};
        for (const [fileKey, fmIds] of Object.entries(rawChat.fileHistories || {})) {
            fileHistories[fileKey] = (fmIds || [])
                .map(fmId => {
                    const rawFm = fileMessages.get(fmId);
                    if (!rawFm) return null;
                    return {
                        id: fmId,
                        path: rawFm.path,
                        byteSize: rawFm.byteSize ?? 0,
                        mimeType: rawFm.mimeType ?? 'application/octet-stream',
                        firstCreatedTimestamp: rawFm.firstCreatedTimestamp,
                        lastUpdatedTimestamp: rawFm.lastUpdatedTimestamp,
                    };
                })
                .filter((fm): fm is FileMessage => !!fm);
        }

        return {
            id: rawChat.id || uuidv4(),
            name: rawChat.name || 'Untitled Session',
            description: rawChat.description,
            protagonistIds: rawChat.protagonistIds || [],
            participants: (rawChat.participantIds || []).map(pid => charById.get(pid) || ({ id: pid, name: 'Character' } as Character)),
            contexts: (rawChat.contextIds || []).map(cid => ctxById.get(cid)).filter((c): c is Context => !!c),
            locations: (rawChat.locationIds || []).map(lid => locById.get(lid)).filter((l): l is Location => !!l),
            audioTracks: (rawChat.audioTrackIds || []).map(aid => audioById.get(aid)).filter((a): a is AudioTrack => !!a),
            transports: (rawChat.transportIds || []).map(tid => transportById.get(tid)).filter((t): t is Transport => !!t),
            events: (rawChat.eventIds || []).map(eid => eventById.get(eid)).filter((e): e is Event => !!e),
            interactionHistories,
            locationHistories,
            transportHistories,
            fileHistories,
            scenes: rawChat.scenes || {},
            parentInteractionDataId: rawChat.parentInteractionDataId ?? null,
            parentMessageId: rawChat.parentMessageId ?? null,
            profile: rawChat.profileId ? profileById.get(rawChat.profileId) : undefined,
            worldIds: rawChat.worldIds ?? [],
            firstCreatedTimestamp: rawChat.firstCreatedTimestamp || Date.now(),
            lastUpdatedTimestamp: rawChat.lastUpdatedTimestamp || Date.now(),
        };
    });

    const interjectableActions = readJsonEntry<InterjectableActions>('actions.json') || {};
    const actionFormatData = readJsonEntry<ActionFormatData>('action_format_data.json') ?? undefined;
    const formatPreferences = readJsonEntry<FormatPreferenceData>('format_preferences.json') ?? undefined;
    const sessionData = readJsonEntry<SessionData>('session_data.json') ?? undefined;
    const multiplayerJoinData = readJsonEntry<MultiplayerJoinData>('multiplayer_join_data.json') ?? undefined;

    const rawModelUsage = readJsonEntry<StoredModelUsageData>('model_usage_data.json');
    let modelUsageData: ModelUsageData | undefined = undefined;
    if (rawModelUsage) {
        const lmStrat = languageModelStrategies.find(s => s.id === rawModelUsage.languageModelStrategyId) || languageModelStrategies[0];
        if (lmStrat) {
            modelUsageData = {
                ...rawModelUsage,
                id: rawModelUsage.id || 'global-model-usage-data',
                languageModelStrategy: lmStrat,
                textToSpeechModelStrategy: textToSpeechModelStrategies.find(s => s.id === rawModelUsage.textToSpeechModelStrategyId),
                speechToTextModelStrategy: speechToTextModelStrategies.find(s => s.id === rawModelUsage.speechToTextModelStrategyId),
                imageGenerationModelStrategy: imageGenerationModelStrategies.find(s => s.id === rawModelUsage.imageGenerationModelStrategyId),
                videoGenerationModelStrategy: videoGenerationModelStrategies.find(s => s.id === rawModelUsage.videoGenerationModelStrategyId),
                decisionModelStrategy: decisionModelStrategies.find(s => s.id === rawModelUsage.decisionModelStrategyId),
            } as ModelUsageData;
        }
    }

    const exportData: LoreReactorExport = normalizeExport({
        version: dataPortabilityVersion,
        exportedAt: file.lastModified || Date.now(),
        chats,
        fileContents,
        characters,
        contexts,
        locations,
        audioTracks,
        transports,
        events,
        worlds,
        languageModels,
        textToSpeechModels,
        speechToTextModels,
        imageGenerationModels,
        videoGenerationModels,
        decisionModels,
        promptBlocks,
        tokenSamplers,
        stopPatterns,
        summarizers,
        retrievalConfigurations,
        applicationProgrammingInterfaceKeyContainers,
        profiles,
        languageModelStrategies,
        textToSpeechModelStrategies,
        speechToTextModelStrategies,
        imageGenerationModelStrategies,
        videoGenerationModelStrategies,
        decisionModelStrategies,
        accounts,
        multiplayerData,
        entityFolders,
        memories,
        interjectableActions,
        actionFormatData,
        formatPreferences,
        sessionData,
        multiplayerJoinData,
        modelUsageData,
    });

    return { exportData, assets };
}

/**
 * Dedicated .lorepack importer: uploads binary media assets for selected entities first,
 * and then saves all selected entities.
 */
export async function importLorePackData(
    filteredData: LoreReactorExport,
    assets: LorePackAssetMap,
): Promise<ImportResult> {
    const selectedCharIds = new Set(filteredData.characters.map(c => c.id));
    const selectedCtxIds = new Set(filteredData.contexts.map(c => c.id));
    const selectedLocIds = new Set(filteredData.locations.map(l => l.id));
    const selectedAudioIds = new Set(filteredData.audioTracks.map(a => a.id));
    const selectedTransportIds = new Set((filteredData.transports ?? []).map(t => t.id));
    const selectedEventIds = new Set((filteredData.events ?? []).map(e => e.id));
    const selectedPromptBlockIds = new Set(filteredData.promptBlocks.map(p => p.id));

    const selectedSceneFiles = new Set<string>();
    for (const chat of filteredData.chats) {
        for (const scene of Object.values(chat.scenes || {})) {
            if (scene?.file) selectedSceneFiles.add(scene.file);
        }
    }

    const assetErrors: string[] = [];
    let importedAssetCount = 0;

    for (const [archivePath, bytes] of assets.files.entries()) {
        try {
            if (archivePath.startsWith('character_images/')) {
                const [charId, ...rest] = archivePath.slice('character_images/'.length).split('/');
                const filename = rest.join('/');
                if (charId && filename && selectedCharIds.has(charId)) {
                    await uploadCharacterImage(charId, bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('character_voices/')) {
                const [charId, ...rest] = archivePath.slice('character_voices/'.length).split('/');
                const filename = rest.join('/');
                if (charId && filename && selectedCharIds.has(charId)) {
                    await uploadCharacterVoice(charId, bytesToFile(bytes, filename), filename);
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('context_images/')) {
                const [ctxId, ...rest] = archivePath.slice('context_images/'.length).split('/');
                const filename = rest.join('/');
                if (ctxId && filename && selectedCtxIds.has(ctxId)) {
                    await uploadContextImage(ctxId, bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('location_images/')) {
                const [locId, ...rest] = archivePath.slice('location_images/'.length).split('/');
                const filename = rest.join('/');
                if (locId && filename && selectedLocIds.has(locId)) {
                    await uploadLocationImage(locId, bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('audio_track_audio/')) {
                const [trackId, ...rest] = archivePath.slice('audio_track_audio/'.length).split('/');
                const filename = rest.join('/');
                if (trackId && filename && selectedAudioIds.has(trackId)) {
                    await uploadAudioTrack(trackId, bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('transport_images/')) {
                const [transportId, ...rest] = archivePath.slice('transport_images/'.length).split('/');
                const filename = rest.join('/');
                if (transportId && filename && selectedTransportIds.has(transportId)) {
                    await uploadTransportImage(transportId, bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('event_images/')) {
                const [eventId, ...rest] = archivePath.slice('event_images/'.length).split('/');
                const filename = rest.join('/');
                if (eventId && filename && selectedEventIds.has(eventId)) {
                    await uploadEventImage(eventId, bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('prompt_block_images/')) {
                const [pbId, ...rest] = archivePath.slice('prompt_block_images/'.length).split('/');
                const filename = rest.join('/');
                if (pbId && filename && selectedPromptBlockIds.has(pbId)) {
                    await uploadPromptBlockImage(pbId, bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            } else if (archivePath.startsWith('scene_files/')) {
                const filename = archivePath.slice('scene_files/'.length);
                if (filename && selectedSceneFiles.has(filename)) {
                    await uploadSceneFile(bytesToFile(bytes, filename));
                    importedAssetCount++;
                }
            }
        } catch (e) {
            assetErrors.push(`Asset "${archivePath}": ${(e as Error).message}`);
        }
    }

    const result = await importSelectedData(filteredData);
    result.counts.assets = importedAssetCount;
    if (assetErrors.length > 0) {
        result.errors.push(...assetErrors);
        result.success = false;
    }
    return result;
}