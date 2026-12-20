// src/frontend_src/storages/serverStorage.tsx

import { v4 as uuidv4 } from 'uuid';
import type {
    StopPattern, RawStopPattern, TokenSampler, RawTokenSampler, Context, RawContext, LanguageModel, RawLanguageModel,
    ImageGenerationModel, RawImageGenerationModel, VideoGenerationModel, RawVideoGenerationModel,
    DecisionModel, RawDecisionModel,
    TextToSpeechModel, RawTextToSpeechModel, SpeechToTextModel, RawSpeechToTextModel,
    Character, RawCharacter, Voice,
    InteractionData, RawInteractionData, EntityFolder, RawEntityFolder,
    LanguageModelStrategy, RawLanguageModelStrategy,
    TextToSpeechModelStrategy, RawTextToSpeechModelStrategy,
    SpeechToTextModelStrategy, RawSpeechToTextModelStrategy,
    ImageGenerationModelStrategy, RawImageGenerationModelStrategy,
    VideoGenerationModelStrategy, RawVideoGenerationModelStrategy,
    DecisionModelStrategy, RawDecisionModelStrategy,
    InterjectableActions, Profile, RawProfile,
    Summarizer, RawSummarizer, Webpage, RawWebpage,
    Memory, RawMemory, Location, RawLocation, LocationMessage, RawLocationMessage, World,
    ModelUsageData, RawModelUsageData,
    AudioTrack, RawAudioTrack,
    Transport, RawTransport, TransportMessage, RawTransportMessage,
    FileMessage, RawFileMessage,
    Event, RawEvent,
    PromptBlock, RawPromptBlock,
    Account, RawAccount,
    MultiplayerData, RawMultiplayerData,
    ApplicationProgrammingInterfaceKeyContainer, RawApplicationProgrammingInterfaceKeyContainer,
    tool,
    HistoryMessage,
    RawHistoryMessage,
    tristateInteger,
    cacheConfigurationType,
    participantScopeMode,
    participantInsertionMode,
    textType,
    ActionFormatData,
    MultiplayerJoinData,
    SessionData,
    RetrievalConfiguration,
    RawRetrievalConfiguration,
    ToolPermissions,
} from '../types';
import type { FormatPreferenceData } from '../services/FormatPreferenceEngine';
import { localURL, clientId } from '../../configurations';
import {
    browserReadJson, browserWriteJson, browserDeleteFile,
    browserListDirectory, browserExportAll,
} from './browserStorage';
import {
    isServerAvailable,
    setServerAvailability,
    resetServerAvailability as resetSharedServerAvailability,
} from '../utilities/serverAvailability';
import {
    inferMimeTypeFromPath,
    inferExtensionFromMimeType,
} from '../utilities/fileTypeHelper';
import { defaultActions, defaultCharacterTools, defaultInputStrategy, defaultCharacter, defaultNarrateTexts } from '../dictionaries/defaults';
import { createDemoData, type DemoDataBundle } from '../dictionaries/demoData';
import type { FMSerialized } from '../libraries/factorizationMachine';

export { inferMimeTypeFromPath, inferExtensionFromMimeType };

// =============================================================================
// DEMO DATA FALLBACK (In-Memory until Edited)
// =============================================================================

let _demoData: DemoDataBundle | null = null;
const deletedDemoIds = new Set<string>();

function getDemoData(): DemoDataBundle {
    if (!_demoData) {
        _demoData = createDemoData();
    }
    return _demoData;
}

// =============================================================================
// CONFIGURATION & CONSTANTS
// =============================================================================

const MANIFEST_FILE = 'manifest.json';
const BATCH_SIZE = 10;
const BATCH_DELAY_MS = 10;

const ENTITY_REGISTRY = {
    characters: { dir: 'character_data', hasManifest: true },
    characterImages: { dir: 'character_images', hasManifest: false },
    characterVoices: { dir: 'character_voices', hasManifest: false },
    tokenSamplers: { dir: 'token_sampler_data', hasManifest: true },
    applicationProgrammingInterfaceKeyContainers: { dir: 'application_programming_interface_key_container_data', hasManifest: true },
    contexts: { dir: 'context_data', hasManifest: true },
    contextImages: { dir: 'context_images', hasManifest: false },
    locations: { dir: 'location_data', hasManifest: true },
    locationImages: { dir: 'location_images', hasManifest: false },
    locationMessages: { dir: 'location_messages', hasManifest: false },
    audioTracks: { dir: 'audio_track_data', hasManifest: true },
    audioTrackAudios: { dir: 'audio_track_audio', hasManifest: false },
    transports: { dir: 'transport_data', hasManifest: true },
    transportImages: { dir: 'transport_images', hasManifest: false },
    transportMessages: { dir: 'transport_messages', hasManifest: false },
    fileMessages: { dir: 'file_messages', hasManifest: false },
    files: { dir: 'files', hasManifest: false }, // Dedicated directory for decoupled file content
    events: { dir: 'event_data', hasManifest: true },
    eventImages: { dir: 'event_images', hasManifest: false },
    languageModels: { dir: 'language_model_data', hasManifest: true },
    textToSpeechModels: { dir: 'text_to_speech_model_data', hasManifest: true },
    speechToTextModels: { dir: 'speech_to_text_model_data', hasManifest: true },
    imageGenerationModels: { dir: 'image_generation_model_data', hasManifest: true },
    videoGenerationModels: { dir: 'video_generation_model_data', hasManifest: true },
    decisionModels: { dir: 'decision_model_data', hasManifest: true },
    stopPatterns: { dir: 'stop_pattern_data', hasManifest: true },
    summarizers: { dir: 'summarizer_data', hasManifest: true },
    retrievalConfigurations: { dir: 'retrieval_configuration_data', hasManifest: true },
    interactionMessages: { dir: 'interaction_messages', hasManifest: false },
    interactionData: { dir: 'interaction_data', hasManifest: true },
    sceneFiles: { dir: 'scene_files', hasManifest: false },
    entityFolders: { dir: 'entity_folders', hasManifest: true },
    kvCaches: { dir: 'kv_caches', hasManifest: false },
    languageModelStrategies: { dir: 'language_model_strategy_data', hasManifest: true },
    textToSpeechModelStrategies: { dir: 'text_to_speech_model_strategy_data', hasManifest: true },
    speechToTextModelStrategies: { dir: 'speech_to_text_model_strategy_data', hasManifest: true },
    imageGenerationModelStrategies: { dir: 'image_generation_model_strategy_data', hasManifest: true },
    videoGenerationModelStrategies: { dir: 'video_generation_model_strategy_data', hasManifest: true },
    decisionModelStrategies: { dir: 'decision_model_strategy_data', hasManifest: true },
    profiles: { dir: 'profile_data', hasManifest: true },
    worlds: { dir: 'world_data', hasManifest: true },
    webpages: { dir: 'webpage_data', hasManifest: true },
    memories: { dir: 'memory_data', hasManifest: true },
    promptBlocks: { dir: 'prompt_block_data', hasManifest: true },
    promptBlockImages: { dir: 'prompt_block_images', hasManifest: false },
    accounts: { dir: 'account_data', hasManifest: true },
    multiplayerData: { dir: 'multiplayer_data', hasManifest: true },
    multiplayerCharacters: { dir: 'multiplayer_character_data', hasManifest: true },
    multiplayerCharacterImages: { dir: 'multiplayer_character_images', hasManifest: false },
    multiplayerCharacterVoices: { dir: 'multiplayer_character_voices', hasManifest: false },
    factorizationMachines: { dir: 'factorization_machine_data', hasManifest: false },
} as const;

type EntityKey = keyof typeof ENTITY_REGISTRY;

const PATHS = Object.fromEntries(
    Object.entries(ENTITY_REGISTRY).map(([key, config]) => [
        key,
        `/user_data/${config.dir}`,
    ])
) as Record<EntityKey, string>;

const ACTIONS_PATH = '/user_data/actions.json';
const MODEL_USAGE_DATA_PATH = '/user_data/model_usage_data.json';

// =============================================================================
// DEFAULTS
// =============================================================================

const DEFAULT_NARRATE_TEXT_CHARACTER_IDS: Partial<Record<textType, string>> = {
    normal: '',
    quote: '',
    bold: '',
    italic: '',
    underline: '',
    parenthesis: '',
    bracket: '',
    brace: '',
    strikethrough: '',
    code: '',
    code_block: '',
    block_quote: '',
    header: '',
    hide: '',
    invisible: '',
    think_block: '',
};

// =============================================================================
// SERVER AVAILABILITY & HTTP HELPERS
// =============================================================================

let _serverAvailable: boolean | null = null;
const browserMediaUrlCache = new Map<string, string>();
let browserMediaCacheHydrated = false;

async function hydrateBrowserMediaCache(): Promise<void> {
    if (browserMediaCacheHydrated) return;
    browserMediaCacheHydrated = true;
    try {
        const allData = await browserExportAll();
        for (const [key, val] of Object.entries(allData)) {
            const cleanKey = normalizeUrl(key);
            if (val && typeof val === 'object' && 'base64' in (val as Record<string, unknown>)) {
                const b64 = String((val as { base64: string }).base64 || '');
                if (b64) {
                    const mime = inferMimeTypeFromPath(cleanKey);
                    browserMediaUrlCache.set(cleanKey, b64.startsWith('data:') ? b64 : `data:${mime};base64,${b64}`);
                }
            } else if (typeof val === 'string' && val.startsWith('data:')) {
                browserMediaUrlCache.set(cleanKey, val);
            }
        }
    } catch (e) {
        console.warn('Failed to hydrate browser media cache:', e);
    }
}

async function getServerAvailable(): Promise<boolean> {
    if (_serverAvailable !== null) return _serverAvailable;
    _serverAvailable = await isServerAvailable();
    if (!_serverAvailable) {
        await hydrateBrowserMediaCache();
    }
    return _serverAvailable;
}

export function resetServerAvailability(): void {
    _serverAvailable = null;
    resetSharedServerAvailability();
}

function normalizeUrl(url: string): string {
    return url.startsWith('/') ? url : `/${url}`;
}

async function fetchJson<T>(url: string): Promise<T | null> {
    const cleanUrl = normalizeUrl(url);
    if (!(await getServerAvailable())) {
        return browserReadJson<T>(cleanUrl);
    }
    try {
        const targetUrl = `${localURL}${cleanUrl}`;
        const response = await fetch(targetUrl, {
            cache: 'no-store',
            headers: {
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache',
            },
        });
        if (!response.ok) {
            if (response.status === 404) return null;
            console.warn(`HTTP Error ${response.status} for ${cleanUrl}`);
            return null;
        }
        const contentType = response.headers.get('content-type');
        if (!contentType || (!contentType.includes('application/json') && !contentType.includes('text/plain'))) {
            if (contentType?.includes('text')) {
                // Fall through to parse
            } else {
                return null;
            }
        }
        const text = await response.text();
        if (!text) return null;
        return JSON.parse(text) as T;
    } catch (error) {
        if ((error as Error).message.includes('Failed to fetch') || (error as Error).message.includes('NetworkError')) {
            console.warn(`Network error for ${cleanUrl}, falling back to browser storage`);
            _serverAvailable = false;
            setServerAvailability(false);
            await hydrateBrowserMediaCache();
            return browserReadJson<T>(cleanUrl);
        }
        console.warn(`Failed to parse JSON from ${cleanUrl}:`, error);
        return null;
    }
}

async function putJson<T>(url: string, data: T): Promise<void> {
    const cleanUrl = normalizeUrl(url);
    if (!(await getServerAvailable())) {
        await browserWriteJson(cleanUrl, data);
        return;
    }
    try {
        const targetUrl = `${localURL}${cleanUrl}`;
        const response = await fetch(targetUrl, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'X-Client-Id': clientId,
            },
            body: JSON.stringify(data),
        });
        if (!response.ok) throw new Error(`Failed to save data to ${targetUrl}: HTTP ${response.status}`);
    } catch (e) {
        if ((e as Error).message.includes('Failed to fetch') || (e as Error).message.includes('NetworkError')) {
            console.warn(`Network error saving ${cleanUrl}, falling back to browser storage`);
            _serverAvailable = false;
            setServerAvailability(false);
            await hydrateBrowserMediaCache();
            await browserWriteJson(cleanUrl, data);
        } else {
            throw e;
        }
    }
}

async function deleteResource(url: string): Promise<void> {
    const cleanUrl = normalizeUrl(url);
    browserMediaUrlCache.delete(cleanUrl);
    if (!(await getServerAvailable())) {
        await browserDeleteFile(cleanUrl);
        return;
    }
    try {
        const targetUrl = `${localURL}${cleanUrl}`;
        const response = await fetch(targetUrl, {
            method: 'DELETE',
            headers: {
                'X-Client-Id': clientId,
            },
        });
        if (!response.ok && response.status !== 404) {
            throw new Error(`Failed to delete resource at ${targetUrl}: HTTP ${response.status}`);
        }
    } catch (e) {
        if ((e as Error).message.includes('Failed to fetch') || (e as Error).message.includes('NetworkError')) {
            console.warn(`Network error deleting ${cleanUrl}, falling back to browser storage`);
            _serverAvailable = false;
            setServerAvailability(false);
            await browserDeleteFile(cleanUrl);
        } else {
            throw e;
        }
    }
}

function getURL(entityKey: EntityKey, ...pathParts: string[]): string | null {
    const basePath = PATHS[entityKey];
    const relativePath = pathParts.filter(Boolean).join('/');
    const cleanPath = normalizeUrl(`${basePath}/${relativePath}`);
    if (_serverAvailable === false) {
        return browserMediaUrlCache.get(cleanPath) ?? null;
    }
    if (browserMediaUrlCache.has(cleanPath)) {
        return browserMediaUrlCache.get(cleanPath)!;
    }
    return `${localURL}${cleanPath}`;
}

async function upload(
    entityKey: EntityKey,
    pathParts: string | undefined,
    file: File,
    customFilename?: string,
): Promise<string> {
    const base64 = await fileToBase64(file);
    const filename = customFilename ? getCleanFileName({ name: customFilename }) : getCleanFileName(file);
    const relativePath = [pathParts, filename].filter(Boolean).join('/');
    const mediaPath = normalizeUrl(`${PATHS[entityKey]}/${relativePath}`);
    const mime = file.type || inferMimeTypeFromPath(filename);
    browserMediaUrlCache.set(mediaPath, `data:${mime};base64,${base64}`);
    await putJson(mediaPath, { base64 });
    return filename;
}

// =============================================================================
// MANIFEST MANAGEMENT (With Per-Entity Concurrency Lock)
// =============================================================================

const manifestLocks = new Map<EntityKey, Promise<void>>();

async function withManifestLock<T>(entityKey: EntityKey, fn: () => Promise<T>): Promise<T> {
    const prevLock = manifestLocks.get(entityKey) ?? Promise.resolve();
    let releaseLock!: () => void;
    const nextLock = new Promise<void>((resolve) => {
        releaseLock = resolve;
    });
    manifestLocks.set(entityKey, prevLock.then(() => nextLock));
    await prevLock;
    try {
        return await fn();
    } finally {
        releaseLock();
    }
}

async function ensureManifest(entityKey: EntityKey): Promise<string[]> {
    const folderPath = PATHS[entityKey];
    const manifestUrl = `${folderPath}/${MANIFEST_FILE}`;
    const currentIds = await fetchJson<string[]>(manifestUrl);
    if (currentIds && Array.isArray(currentIds) && currentIds.length > 0) {
        return currentIds;
    }
    try {
        if (!(await getServerAvailable())) {
            const entries = await browserListDirectory(folderPath);
            const ids = entries
                .filter(f => f.endsWith('.json') && f !== MANIFEST_FILE)
                .map(f => f.replace(/\.json$/, ''));
            if (ids.length > 0) {
                await putJson(manifestUrl, ids);
            }
            return ids;
        }
        const files = await fetchJson<string[]>(folderPath);
        if (files && Array.isArray(files)) {
            const ids = files
                .filter(f => f.endsWith('.json') && f !== MANIFEST_FILE)
                .map(f => f.replace(/\.json$/, ''));
            if (ids.length > 0) {
                await putJson(manifestUrl, ids);
            }
            return ids;
        }
    } catch (e) {
        console.warn(`Failed to scan directory ${folderPath}:`, e);
    }
    return [];
}

async function updateManifest(entityKey: EntityKey, id: string, action: 'add' | 'remove'): Promise<void> {
    return withManifestLock(entityKey, async () => {
        const folderPath = PATHS[entityKey];
        const currentIds = await ensureManifest(entityKey);
        let newIds: string[];
        if (action === 'add') {
            if (currentIds.includes(id)) return;
            newIds = [...currentIds, id];
        } else {
            if (!currentIds.includes(id)) return;
            newIds = currentIds.filter(existingId => existingId !== id);
        }
        const manifestUrl = `${folderPath}/${MANIFEST_FILE}`;
        await putJson(manifestUrl, newIds);
    });
}

// =============================================================================
// BATCH LOADING UTILITY
// =============================================================================

async function loadInBatches<T>(ids: string[], loader: (id: string) => Promise<T | null>): Promise<(T | null)[]> {
    const results: (T | null)[] = [];
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        const batch = ids.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(batch.map(loader));
        results.push(...batchResults);
        if (i + BATCH_SIZE < ids.length) {
            await new Promise(resolve => setTimeout(resolve, BATCH_DELAY_MS));
        }
    }
    return results;
}

// =============================================================================
// FILE UTILITIES
// =============================================================================

function fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            const base64 = result.includes(',') ? result.split(',')[1] : result;
            resolve(base64 || '');
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function getCleanFileName(file: { name: string }): string {
    return file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function resolveVoiceFilename(file: File, voiceId?: string): string {
    if (!voiceId) return getCleanFileName(file);
    if (/\.[a-zA-Z0-9]{1,8}$/.test(voiceId)) {
        return getCleanFileName({ name: voiceId });
    }
    const extMatch = file.name.match(/\.([a-zA-Z0-9]{1,8})$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : inferExtensionFromMimeType(file.type || 'audio/wav');
    return getCleanFileName({ name: `${voiceId}.${ext}` });
}

export async function urlToFile(url: string, filename: string): Promise<File | null> {
    try {
        const response = await fetch(url);
        if (!response.ok) return null;
        const blob = await response.blob();
        return new File([blob], filename, { type: blob.type || 'application/octet-stream' });
    } catch (error) {
        console.warn(`Failed to fetch file from ${url}:`, error);
        return null;
    }
}

// =============================================================================
// GENERIC HYDRATION UTILITY
// =============================================================================

function hydrateEntity<T extends { id: string }, R extends Record<string, any>>(
    raw: R,
    id: string,
    defaults?: Partial<T>,
    transforms?: Partial<Record<keyof T, (raw: R, id: string) => any>>
): T {
    const now = Date.now();
    const base = {
        ...defaults,
        ...raw,
        id,
        firstCreatedTimestamp: raw.firstCreatedTimestamp || now,
        lastUpdatedTimestamp: raw.lastUpdatedTimestamp || now,
    } as unknown as T;
    if (transforms) {
        for (const [key, fn] of Object.entries(transforms)) {
            if (fn) (base as any)[key] = fn(raw, id);
        }
    }
    return base;
}

// =============================================================================
// GENERIC REPOSITORY FACTORY
// =============================================================================

interface RepositoryConfig<T, R> {
    entityKey: EntityKey;
    hydrate: (raw: R, id: string) => T | Promise<T>;
    serialize?: (entity: T) => R | Promise<R>;
    postLoad?: (entity: T) => T | Promise<T>;
    preSave?: (entity: T) => T | Promise<T>;
    getDemoItems?: () => T[];
}

function createRepository<T extends { id: string }, R>(config: RepositoryConfig<T, R>) {
    const { entityKey, hydrate, serialize, postLoad, preSave, getDemoItems } = config;
    const folderPath = PATHS[entityKey];

    async function loadManifest(): Promise<string[]> {
        const storedIds = await ensureManifest(entityKey);
        if (storedIds.length === 0 && getDemoItems) {
            return getDemoItems()
                .map(item => item.id)
                .filter(id => !deletedDemoIds.has(id));
        }
        return storedIds;
    }

    async function loadRaw(id: string): Promise<T | null> {
        try {
            const raw = await fetchJson<R>(`${folderPath}/${id}.json`);
            if (!raw) {
                if (getDemoItems && !deletedDemoIds.has(id)) {
                    const demoItem = getDemoItems().find(item => item.id === id);
                    if (demoItem) {
                        return structuredClone(demoItem);
                    }
                }
                return null;
            }
            let entity = await hydrate(raw, id);
            if (postLoad) entity = await postLoad(entity);
            return entity;
        } catch (e) {
            console.warn(`Failed to load ${entityKey} ${id}`, e);
            return null;
        }
    }

    async function loadAll(): Promise<T[]> {
        const ids = await loadManifest();
        const results = await loadInBatches(ids, loadRaw);
        return results.filter((item): item is T => item !== null);
    }

    async function save(entity: T): Promise<void> {
        deletedDemoIds.delete(entity.id);
        let processed = entity;
        if (preSave) processed = await preSave(processed);
        const { id, ...rest } = processed as any;
        const now = Date.now();
        let payload: any;
        if (serialize) {
            const serialized = await serialize({ ...processed, lastUpdatedTimestamp: now });
            const { id: _ignoredId, ...serializedRest } = serialized as any;
            payload = { ...serializedRest, lastUpdatedTimestamp: now };
        } else {
            payload = { ...rest, lastUpdatedTimestamp: now };
        }
        await putJson(`${folderPath}/${id}.json`, payload);
        await updateManifest(entityKey, id, 'add');
    }

    async function remove(id: string): Promise<void> {
        deletedDemoIds.add(id);
        await deleteResource(`${folderPath}/${id}.json`);
        await updateManifest(entityKey, id, 'remove');
    }

    return { loadManifest, loadRaw, loadAll, save, remove };
}

// =============================================================================
// APPLICATION PROGRAMMING INTERFACE KEY CONTAINER REPOSITORY
// =============================================================================

const applicationProgrammingInterfaceKeyContainerRepo = createRepository<
    ApplicationProgrammingInterfaceKeyContainer,
    RawApplicationProgrammingInterfaceKeyContainer
>({
    entityKey: 'applicationProgrammingInterfaceKeyContainers',
    getDemoItems: () => (getDemoData() as any).applicationProgrammingInterfaceKeyContainers ?? [],
    hydrate: (raw, id) =>
        hydrateEntity<ApplicationProgrammingInterfaceKeyContainer, RawApplicationProgrammingInterfaceKeyContainer>(
            raw,
            id,
            {
                name: 'Untitled API Key Container',
                applicationProgrammingInterfaceKeys: {
                    OpenWeather: [],
                    'OpenWeb Ninja': [],
                    SerpApi: [],
                },
            },
            {
                applicationProgrammingInterfaceKeys: (r) => ({
                    OpenWeather: r.applicationProgrammingInterfaceKeys?.OpenWeather ?? [],
                    'OpenWeb Ninja': r.applicationProgrammingInterfaceKeys?.['OpenWeb Ninja'] ?? [],
                    SerpApi: r.applicationProgrammingInterfaceKeys?.SerpApi ?? [],
                }),
            }
        ),
});

export const loadRawApplicationProgrammingInterfaceKeyContainerManifest =
    applicationProgrammingInterfaceKeyContainerRepo.loadManifest;
export const loadRawApplicationProgrammingInterfaceKeyContainer =
    applicationProgrammingInterfaceKeyContainerRepo.loadRaw;
export const loadAllRawApplicationProgrammingInterfaceKeyContainers =
    applicationProgrammingInterfaceKeyContainerRepo.loadAll;
export const saveRawApplicationProgrammingInterfaceKeyContainer =
    applicationProgrammingInterfaceKeyContainerRepo.save;
export const deleteRawApplicationProgrammingInterfaceKeyContainer =
    applicationProgrammingInterfaceKeyContainerRepo.remove;

// =============================================================================
// MEMORY REPOSITORY
// =============================================================================

const memoryRepo = createRepository<Memory, RawMemory>({
    entityKey: 'memories',
    hydrate: (raw, id) => {
        return hydrateEntity<Memory, RawMemory>(raw, id, {
            name: 'Untitled Memory',
            text: '',
            interactionDataId: '',
        });
    },
    serialize: (memory) => {
        const { id: _id, ...rest } = memory;
        return {
            ...rest,
            lastUpdatedTimestamp: Date.now(),
        } as RawMemory;
    },
});

export const loadRawMemoryManifest = memoryRepo.loadManifest;
export const loadRawMemory = memoryRepo.loadRaw;
export const loadAllRawMemories = memoryRepo.loadAll;
export const saveRawMemory = memoryRepo.save;
export const deleteRawMemory = memoryRepo.remove;

async function hydrateMemories(rawMemoryIds: Record<string, string[]> | undefined): Promise<Record<string, Memory[]>> {
    const memories: Record<string, Memory[]> = {};
    if (!rawMemoryIds) return memories;
    for (const [key, ids] of Object.entries(rawMemoryIds)) {
        const loadedResults = await Promise.all(ids.map(id => loadRawMemory(id)));
        memories[key] = loadedResults.filter((mem): mem is Memory => mem !== null);
    }
    return memories;
}

async function serializeMemories(memories: Record<string, Memory[]> | undefined): Promise<Record<string, string[]>> {
    const rawMemories: Record<string, string[]> = {};
    if (!memories) return rawMemories;
    for (const [key, mems] of Object.entries(memories)) {
        const ids: string[] = [];
        for (const mem of mems) {
            await saveRawMemory(mem);
            ids.push(mem.id);
        }
        rawMemories[key] = ids;
    }
    return rawMemories;
}

// =============================================================================
// STOP PATTERN REPOSITORY
// =============================================================================

const stopPatternRepo = createRepository<StopPattern, RawStopPattern>({
    entityKey: 'stopPatterns',
    getDemoItems: () => getDemoData().stopPatterns,
    hydrate: (raw, id) => hydrateEntity<StopPattern, RawStopPattern>(raw, id, {
        name: 'Unknown Pattern',
        pattern: '',
    }),
});

export const loadRawStopPatternManifest = stopPatternRepo.loadManifest;
export const loadRawStopPattern = stopPatternRepo.loadRaw;
export const loadAllRawStopPatterns = stopPatternRepo.loadAll;
export const saveRawStopPattern = stopPatternRepo.save;
export const deleteRawStopPattern = stopPatternRepo.remove;

// =============================================================================
// SUMMARIZER REPOSITORY
// =============================================================================

const summarizerRepo = createRepository<Summarizer, RawSummarizer>({
    entityKey: 'summarizers',
    getDemoItems: () => (getDemoData() as any).summarizers ?? [],
    hydrate: (raw, id) => hydrateEntity<Summarizer, RawSummarizer>(raw, id, {
        name: raw.name || raw.strategyType || 'Unknown Summarizer',
        strategyType: 'Sliding Window Replace',
        slidingWindowSize: raw.strategyType === 'Sliding Window Replace' || !raw.strategyType ? 10 : undefined,
        summaryTokenBudget: 256,
        triggerTokenThreshold: 0,
    }),
});

export const loadRawSummarizerManifest = summarizerRepo.loadManifest;
export const loadRawSummarizer = summarizerRepo.loadRaw;
export const loadAllRawSummarizers = summarizerRepo.loadAll;
export const saveRawSummarizer = summarizerRepo.save;
export const deleteRawSummarizer = summarizerRepo.remove;

// =============================================================================
// RETRIEVAL CONFIGURATION REPOSITORY
// =============================================================================

const retrievalConfigurationRepo = createRepository<RetrievalConfiguration, RawRetrievalConfiguration>({
    entityKey: 'retrievalConfigurations',
    getDemoItems: () => getDemoData().retrievalConfigurations,
    hydrate: (raw, id) => hydrateEntity<RetrievalConfiguration, RawRetrievalConfiguration>(raw, id, {
        name: 'Unknown Retrieval Configuration',
        retrievalStrategy: 'dense',
        topK: 5,
        similarityThreshold: 0.65,
        tokenBudget: 1024,
        sortOrderFromTop: 'highest',
    }),
});

export const loadRawRetrievalConfigurationManifest = retrievalConfigurationRepo.loadManifest;
export const loadRawRetrievalConfiguration = retrievalConfigurationRepo.loadRaw;
export const loadAllRawRetrievalConfigurations = retrievalConfigurationRepo.loadAll;
export const saveRawRetrievalConfiguration = retrievalConfigurationRepo.save;
export const deleteRawRetrievalConfiguration = retrievalConfigurationRepo.remove;

// =============================================================================
// SAMPLER REPOSITORY
// =============================================================================

const tokenSamplerRepo = createRepository<TokenSampler, RawTokenSampler>({
    entityKey: 'tokenSamplers',
    getDemoItems: () => getDemoData().tokenSamplers,
    hydrate: async (raw, id) => {
        const stopPatternIds = raw.stopPatternIds || [];
        const stopPatternsResults = await Promise.all(stopPatternIds.map(sid => loadRawStopPattern(sid)));
        const stopPatterns = stopPatternsResults.filter((p): p is StopPattern => p !== null);
        return hydrateEntity<TokenSampler, RawTokenSampler>(raw, id, {
            name: 'Unknown Token Sampler',
            parameters: {},
            stopPatterns: [],
        }, {
            stopPatterns: () => stopPatterns,
        });
    },
    serialize: (tokenSampler) => {
        const { id: _id, stopPatterns, ...rest } = tokenSampler;
        return {
            ...rest,
            stopPatternIds: (stopPatterns || []).map(sp => sp.id),
            lastUpdatedTimestamp: Date.now(),
        } as RawTokenSampler;
    },
});

export const loadRawTokenSamplerManifest = tokenSamplerRepo.loadManifest;
export const loadRawTokenSampler = tokenSamplerRepo.loadRaw;
export const loadAllRawTokenSamplers = tokenSamplerRepo.loadAll;
export const saveRawTokenSampler = tokenSamplerRepo.save;
export const deleteRawTokenSampler = tokenSamplerRepo.remove;

// =============================================================================
// CHARACTER REPOSITORY
// =============================================================================

function createDeletedCharacterStub(id: string): Character {
    const deletedCharacter: Character = structuredClone(defaultCharacter);
    deletedCharacter.id = id;
    deletedCharacter.name = 'Deleted Character';
    return deletedCharacter;
}

const characterRepo = createRepository<Character, RawCharacter>({
    entityKey: 'characters',
    getDemoItems: () => getDemoData().characters,
    hydrate: async (raw, id) => {
        const lmTokenSamplerId = raw.languageModelTokenSamplerId;
        let languageModelTokenSampler: TokenSampler | undefined = undefined;
        if (lmTokenSamplerId) {
            const loaded = await loadRawTokenSampler(lmTokenSamplerId);
            if (loaded) languageModelTokenSampler = loaded;
        }
        const ttsTokenSamplerId = raw.textToSpeechModelTokenSamplerId;
        let textToSpeechModelTokenSampler: TokenSampler | undefined = undefined;
        if (ttsTokenSamplerId) {
            const loaded = await loadRawTokenSampler(ttsTokenSamplerId);
            if (loaded) textToSpeechModelTokenSampler = loaded;
        }
        const stopPatternIds = raw.stopPatternIds || [];
        const stopPatternsResults = await Promise.all(stopPatternIds.map(sid => loadRawStopPattern(sid)));
        const stopPatterns = stopPatternsResults.filter((p): p is StopPattern => p !== null);
        let dialogueRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.dialogueRetrievalConfigurationId) {
            dialogueRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.dialogueRetrievalConfigurationId)) ?? undefined;
        }
        let starterPromptRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.starterPromptRetrievalConfigurationId) {
            starterPromptRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.starterPromptRetrievalConfigurationId)) ?? undefined;
        }
        let knowledgeRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.knowledgeRetrievalConfigurationId) {
            knowledgeRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.knowledgeRetrievalConfigurationId)) ?? undefined;
        }
        let memoryRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.memoryRetrievalConfigurationId) {
            memoryRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.memoryRetrievalConfigurationId)) ?? undefined;
        }
        const memories = await hydrateMemories(raw.memories);
        const images: Record<string, string> = raw.images ?? {};
        const voices: Voice[] | undefined = Array.isArray(raw.voices) ? raw.voices : undefined;
        return hydrateEntity<Character, RawCharacter>(raw, id, {
            name: 'Unknown Character',
            images: {},
            voices: undefined,
            voicePrompt: '',
            initiativeWeight: 1,
            chatProbability: 1,
            maximumChatStamina: 100,
            chatStaminaRegenerationRate: 0.3,
            nameSensitivity: 1,
            chatImpatienceSensitivity: 1,
            visualSensitivity: 1,
            audioSensitivity: 1,
            skipProbability: 0,
            memoryRetentionWeight: 1,
            contextSensitivity: 1,
            maximumActionStamina: 100,
            actionStaminaRegenerationRate: 0.03,
            numberOfMessagesToDisableThinkPrompt: -1,
            numberOfMessagesToDisableMetaThinkInstructions: -1,
            numberOfMessagesToDisableDialoguePrompt: -1,
            numberOfMessagesToDisableStarterPrompt: -1,
            tools: { ...defaultCharacterTools },
            clothings: [],
            knownCharacterNames: {},
            textCharacterInjections: [],
            memories: {},
        }, {
            languageModelTokenSampler: () => languageModelTokenSampler,
            textToSpeechModelTokenSampler: () => textToSpeechModelTokenSampler,
            stopPatterns: () => stopPatterns,
            dialogueRetrievalConfiguration: () => dialogueRetrievalConfiguration,
            starterPromptRetrievalConfiguration: () => starterPromptRetrievalConfiguration,
            knowledgeRetrievalConfiguration: () => knowledgeRetrievalConfiguration,
            memoryRetrievalConfiguration: () => memoryRetrievalConfiguration,
            memories: () => memories,
            images: () => images,
            voices: () => voices,
        });
    },
    serialize: async (character) => {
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
        const serializedMemories = await serializeMemories(memories);
        return {
            ...rest,
            languageModelTokenSamplerId: languageModelTokenSampler?.id,
            textToSpeechModelTokenSamplerId: textToSpeechModelTokenSampler?.id,
            stopPatternIds: stopPatterns?.map(sp => sp.id) || [],
            dialogueRetrievalConfigurationId: dialogueRetrievalConfiguration?.id,
            starterPromptRetrievalConfigurationId: starterPromptRetrievalConfiguration?.id,
            knowledgeRetrievalConfigurationId: knowledgeRetrievalConfiguration?.id,
            memoryRetrievalConfigurationId: memoryRetrievalConfiguration?.id,
            memories: serializedMemories,
            lastUpdatedTimestamp: Date.now(),
        } as RawCharacter;
    },
});

export const loadRawCharacterManifest = characterRepo.loadManifest;
export const loadRawCharacter = characterRepo.loadRaw;
export const loadAllRawCharacters = characterRepo.loadAll;
export const saveRawCharacter = characterRepo.save;
export const deleteRawCharacter = characterRepo.remove;

export async function loadCharacterShell(id: string): Promise<Character | null> {
    const rawCharacter = await fetchJson<RawCharacter>(`${PATHS.characters}/${id}.json`);
    if (!rawCharacter) {
        if (!deletedDemoIds.has(id)) {
            const demoChar = getDemoData().characters.find(c => c.id === id);
            if (demoChar) return structuredClone(demoChar);
        }
        return null;
    }
    const memories = await hydrateMemories(rawCharacter.memories);
    const images: Record<string, string> = rawCharacter.images ?? {};
    const voices: Voice[] | undefined = Array.isArray(rawCharacter.voices) ? rawCharacter.voices : undefined;
    return hydrateEntity<Character, RawCharacter>(rawCharacter, id, {
        name: 'Unknown Character',
        images: {},
        voices: undefined,
        voicePrompt: '',
        initiativeWeight: 1,
        chatProbability: 1,
        maximumChatStamina: 100,
        chatStaminaRegenerationRate: 0.3,
        nameSensitivity: 1,
        chatImpatienceSensitivity: 1,
        visualSensitivity: 1,
        audioSensitivity: 1,
        skipProbability: 0,
        memoryRetentionWeight: 1,
        contextSensitivity: 1,
        maximumActionStamina: 100,
        actionStaminaRegenerationRate: 0.03,
        numberOfMessagesToDisableThinkPrompt: -1,
        numberOfMessagesToDisableMetaThinkInstructions: -1,
        numberOfMessagesToDisableDialoguePrompt: -1,
        numberOfMessagesToDisableStarterPrompt: -1,
        tools: { ...defaultCharacterTools },
        clothings: [],
        knownCharacterNames: {},
        textCharacterInjections: [],
        memories: {},
        languageModelTokenSampler: undefined,
        textToSpeechModelTokenSampler: undefined,
        stopPatterns: [],
        dialogueRetrievalConfiguration: undefined,
        starterPromptRetrievalConfiguration: undefined,
        knowledgeRetrievalConfiguration: undefined,
        memoryRetrievalConfiguration: undefined,
    }, {
        memories: () => memories,
        images: () => images,
        voices: () => voices,
    });
}

export async function loadAllCharacterShells(): Promise<Character[]> {
    const ids = await loadRawCharacterManifest();
    const results = await loadInBatches(ids, loadCharacterShell);
    return results.filter((c): c is Character => c !== null);
}

// =============================================================================
// MULTIPLAYER CHARACTER REPOSITORY (Isolated from Host Library)
// =============================================================================

const multiplayerCharacterRepo = createRepository<Character, RawCharacter>({
    entityKey: 'multiplayerCharacters',
    hydrate: async (raw, id) => {
        const lmTokenSamplerId = raw.languageModelTokenSamplerId;
        let languageModelTokenSampler: TokenSampler | undefined = undefined;
        if (lmTokenSamplerId) {
            const loaded = await loadRawTokenSampler(lmTokenSamplerId);
            if (loaded) languageModelTokenSampler = loaded;
        }
        const ttsTokenSamplerId = raw.textToSpeechModelTokenSamplerId;
        let textToSpeechModelTokenSampler: TokenSampler | undefined = undefined;
        if (ttsTokenSamplerId) {
            const loaded = await loadRawTokenSampler(ttsTokenSamplerId);
            if (loaded) textToSpeechModelTokenSampler = loaded;
        }
        const stopPatternIds = raw.stopPatternIds || [];
        const stopPatternsResults = await Promise.all(stopPatternIds.map(sid => loadRawStopPattern(sid)));
        const stopPatterns = stopPatternsResults.filter((p): p is StopPattern => p !== null);
        let dialogueRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.dialogueRetrievalConfigurationId) {
            dialogueRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.dialogueRetrievalConfigurationId)) ?? undefined;
        }
        let starterPromptRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.starterPromptRetrievalConfigurationId) {
            starterPromptRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.starterPromptRetrievalConfigurationId)) ?? undefined;
        }
        let knowledgeRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.knowledgeRetrievalConfigurationId) {
            knowledgeRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.knowledgeRetrievalConfigurationId)) ?? undefined;
        }
        let memoryRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.memoryRetrievalConfigurationId) {
            memoryRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.memoryRetrievalConfigurationId)) ?? undefined;
        }
        const memories = await hydrateMemories(raw.memories);
        const images: Record<string, string> = raw.images ?? {};
        const voices: Voice[] | undefined = Array.isArray(raw.voices) ? raw.voices : undefined;
        return hydrateEntity<Character, RawCharacter>(raw, id, {
            name: 'Unknown Multiplayer Character',
            images: {},
            voices: undefined,
            voicePrompt: '',
            initiativeWeight: 1,
            chatProbability: 1,
            maximumChatStamina: 100,
            chatStaminaRegenerationRate: 0.3,
            nameSensitivity: 1,
            chatImpatienceSensitivity: 1,
            visualSensitivity: 1,
            audioSensitivity: 1,
            skipProbability: 0,
            memoryRetentionWeight: 1,
            contextSensitivity: 1,
            maximumActionStamina: 100,
            actionStaminaRegenerationRate: 0.03,
            numberOfMessagesToDisableThinkPrompt: -1,
            numberOfMessagesToDisableMetaThinkInstructions: -1,
            numberOfMessagesToDisableDialoguePrompt: -1,
            numberOfMessagesToDisableStarterPrompt: -1,
            tools: { ...defaultCharacterTools },
            clothings: [],
            knownCharacterNames: {},
            textCharacterInjections: [],
            memories: {},
        }, {
            languageModelTokenSampler: () => languageModelTokenSampler,
            textToSpeechModelTokenSampler: () => textToSpeechModelTokenSampler,
            stopPatterns: () => stopPatterns,
            dialogueRetrievalConfiguration: () => dialogueRetrievalConfiguration,
            starterPromptRetrievalConfiguration: () => starterPromptRetrievalConfiguration,
            knowledgeRetrievalConfiguration: () => knowledgeRetrievalConfiguration,
            memoryRetrievalConfiguration: () => memoryRetrievalConfiguration,
            memories: () => memories,
            images: () => images,
            voices: () => voices,
        });
    },
    serialize: async (character) => {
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
        const serializedMemories = await serializeMemories(memories);
        return {
            ...rest,
            languageModelTokenSamplerId: languageModelTokenSampler?.id,
            textToSpeechModelTokenSamplerId: textToSpeechModelTokenSampler?.id,
            stopPatternIds: stopPatterns?.map(sp => sp.id) || [],
            dialogueRetrievalConfigurationId: dialogueRetrievalConfiguration?.id,
            starterPromptRetrievalConfigurationId: starterPromptRetrievalConfiguration?.id,
            knowledgeRetrievalConfigurationId: knowledgeRetrievalConfiguration?.id,
            memoryRetrievalConfigurationId: memoryRetrievalConfiguration?.id,
            memories: serializedMemories,
            lastUpdatedTimestamp: Date.now(),
        } as RawCharacter;
    },
});

export const loadRawMultiplayerCharacter = multiplayerCharacterRepo.loadRaw;
export const saveRawMultiplayerCharacter = multiplayerCharacterRepo.save;
export const deleteRawMultiplayerCharacter = multiplayerCharacterRepo.remove;

// =============================================================================
// CONTEXT REPOSITORY
// =============================================================================

const contextRepo = createRepository<Context, RawContext>({
    entityKey: 'contexts',
    getDemoItems: () => getDemoData().contexts,
    hydrate: (raw, id) => hydrateEntity<Context, RawContext>(raw, id, {
        name: 'Unknown Context',
        text: '',
        searchTerms: [],
        urls: [],
        linkFetchMode: 'full',
        limitLinksToSubdirectory: false,
        characterIdBindings: [],
        locationIdBindings: [],
        transportIdBindings: [],
        eventIdBindings: [],
        useBase64Encoding: false,
        isAutoGenerated: false,
    }),
});

export const loadRawContextManifest = contextRepo.loadManifest;
export const loadRawContext = contextRepo.loadRaw;
export const loadAllRawContexts = contextRepo.loadAll;
export const saveRawContext = contextRepo.save;
export const deleteRawContext = contextRepo.remove;

// =============================================================================
// LOCATION REPOSITORY
// =============================================================================

const locationRepo = createRepository<Location, RawLocation>({
    entityKey: 'locations',
    getDemoItems: () => getDemoData().locations,
    hydrate: (raw, id) => hydrateEntity<Location, RawLocation>(raw, id, {
        name: 'Unknown Location',
        text: '',
        hasSkyView: true,
        hasWeather: true,
        chatStaminaRegenerationRateMultiplier: 1,
        actionStaminaRegenerationRateMultiplier: 1,
        backgroundImageRegularExpressionActivationTriggers: {},
        backgroundImageWeights: {},
        playAudioTrackOnEnterWeights: {},
        locationIdBindings: [],
        locationIdBindingRegularExpressionTriggers: {},
        characterIdBindings: [],
        globalWeight: 1,
        characterWeights: {},
        ownerIdBindings: [],
        latitude: undefined,
        longitude: undefined,
        locationIdDistances: {},
        transportIdEnergyRegenerationRate: {},
        transportIdEnergyRegenerationRateMultiplier: {},
        messageFilterNonCoLocatedParticipants: false,
        useBase64Encoding: false,
    }),
});

export const loadRawLocationManifest = locationRepo.loadManifest;
export const loadRawLocation = locationRepo.loadRaw;
export const loadAllRawLocations = locationRepo.loadAll;
export const saveRawLocation = locationRepo.save;
export const deleteRawLocation = locationRepo.remove;

// =============================================================================
// AUDIO TRACK REPOSITORY
// =============================================================================

const audioTrackRepo = createRepository<AudioTrack, RawAudioTrack>({
    entityKey: 'audioTracks',
    getDemoItems: () => getDemoData().audioTracks,
    hydrate: (raw, id) => hydrateEntity<AudioTrack, RawAudioTrack>(raw, id, {
        name: 'Untitled Track',
        filename: '',
        loop: false,
        volume: 1,
        audioCategory: 'ambient',
        playableByParticipants: false,
        startFadeDurationMs: 1000,
        endFadeDurationMs: 1000,
        locationIdBindings: [],
        eventIdBindings: [],
        transportIdBindings: [],
        contextIdBindings: [],
        characterIdBindings: [],
        priority: 0,
    }),
});

export const loadRawAudioTrackManifest = audioTrackRepo.loadManifest;
export const loadRawAudioTrack = audioTrackRepo.loadRaw;
export const loadAllRawAudioTracks = audioTrackRepo.loadAll;
export const saveRawAudioTrack = audioTrackRepo.save;
export const deleteRawAudioTrack = audioTrackRepo.remove;

// =============================================================================
// TRANSPORT REPOSITORY
// =============================================================================

const transportRepo = createRepository<Transport, RawTransport>({
    entityKey: 'transports',
    getDemoItems: () => (getDemoData() as any).transports ?? [],
    hydrate: (raw, id) => hydrateEntity<Transport, RawTransport>(raw, id, {
        name: 'Untitled Transport',
        text: '',
        actionStaminaConsumptionReductionMultiplier: 1,
        actionStaminaRegenerationRateMultiplier: 1,
        maximumEnergy: 100,
        energyConsumptionPerKilometer: 1,
        capacity: 4,
        ownerIdBindings: [],
        energyRegenerationRate: 0,
        useBase64Encoding: false,
    }),
});

export const loadRawTransportManifest = transportRepo.loadManifest;
export const loadRawTransport = transportRepo.loadRaw;
export const loadAllRawTransports = transportRepo.loadAll;
export const saveRawTransport = transportRepo.save;
export const deleteRawTransport = transportRepo.remove;

// =============================================================================
// EVENT REPOSITORY
// =============================================================================

const eventRepo = createRepository<Event, RawEvent>({
    entityKey: 'events',
    getDemoItems: () => (getDemoData() as any).events ?? [],
    hydrate: (raw, id) => hydrateEntity<Event, RawEvent>(raw, id, {
        name: 'Untitled Event',
        text: '',
        eventIdBindings: [],
        locationIdBindings: [],
        transportIdBindings: [],
        characterIdBindings: [],
        inventoryChange: {},
        toolChange: {},
        physicalKeyChange: {},
        remoteKeyChange: {},
        useBase64Encoding: false,
    }),
});

export const loadRawEventManifest = eventRepo.loadManifest;
export const loadRawEvent = eventRepo.loadRaw;
export const loadAllRawEvents = eventRepo.loadAll;
export const saveRawEvent = eventRepo.save;
export const deleteRawEvent = eventRepo.remove;

// =============================================================================
// PROMPT BLOCK REPOSITORY
// =============================================================================

const promptBlockRepo = createRepository<PromptBlock, RawPromptBlock>({
    entityKey: 'promptBlocks',
    getDemoItems: () => getDemoData().promptBlocks,
    hydrate: (raw, id) => hydrateEntity<PromptBlock, RawPromptBlock>(raw, id, {
        name: 'Untitled Prompt Block',
        text: '',
        images: [],
        characterIdBindings: [],
        contextIdBindings: [],
        locationIdBindings: [],
        transportIdBindings: [],
        eventIdBindings: [],
        useBase64Encoding: false,
    }),
});

export const loadRawPromptBlockManifest = promptBlockRepo.loadManifest;
export const loadRawPromptBlock = promptBlockRepo.loadRaw;
export const loadAllRawPromptBlocks = promptBlockRepo.loadAll;
export const saveRawPromptBlock = promptBlockRepo.save;
export const deleteRawPromptBlock = promptBlockRepo.remove;

// =============================================================================
// LANGUAGE MODEL REPOSITORY
// =============================================================================

const modelRepo = createRepository<LanguageModel, RawLanguageModel>({
    entityKey: 'languageModels',
    hydrate: (raw, id) => hydrateEntity<LanguageModel, RawLanguageModel>(raw, id, {
        name: 'Unknown Model',
        backend: 'Other',
        contextLength: 4096,
    }),
});

export const loadRawModelManifest = modelRepo.loadManifest;
export const loadRawLanguageModel = modelRepo.loadRaw;
export const loadAllRawModels = modelRepo.loadAll;
export const saveRawLanguageModel = modelRepo.save;
export const deleteRawModel = modelRepo.remove;

// =============================================================================
// TEXT TO SPEECH MODEL REPOSITORY
// =============================================================================

const textToSpeechModelRepo = createRepository<TextToSpeechModel, RawTextToSpeechModel>({
    entityKey: 'textToSpeechModels',
    hydrate: (raw, id) => hydrateEntity<TextToSpeechModel, RawTextToSpeechModel>(raw, id, {
        name: 'Unknown Text to Speech Model',
        backend: 'Llama.cpp',
    }),
});

export const loadRawTextToSpeechModelManifest = textToSpeechModelRepo.loadManifest;
export const loadRawTextToSpeechModel = textToSpeechModelRepo.loadRaw;
export const loadAllRawTextToSpeechModels = textToSpeechModelRepo.loadAll;
export const saveRawTextToSpeechModel = textToSpeechModelRepo.save;
export const deleteRawTextToSpeechModel = textToSpeechModelRepo.remove;

// =============================================================================
// SPEECH TO TEXT MODEL REPOSITORY
// =============================================================================

const speechToTextModelRepo = createRepository<SpeechToTextModel, RawSpeechToTextModel>({
    entityKey: 'speechToTextModels',
    hydrate: (raw, id) => hydrateEntity<SpeechToTextModel, RawSpeechToTextModel>(raw, id, {
        name: 'Unknown Speech to Text Model',
        backend: 'Transformers',
    }),
});

export const loadRawSpeechToTextModelManifest = speechToTextModelRepo.loadManifest;
export const loadRawSpeechToTextModel = speechToTextModelRepo.loadRaw;
export const loadAllRawSpeechToTextModels = speechToTextModelRepo.loadAll;
export const saveRawSpeechToTextModel = speechToTextModelRepo.save;
export const deleteRawSpeechToTextModel = speechToTextModelRepo.remove;

// =============================================================================
// IMAGE GENERATION MODEL REPOSITORY
// =============================================================================

const imageGenerationModelRepo = createRepository<ImageGenerationModel, RawImageGenerationModel>({
    entityKey: 'imageGenerationModels',
    hydrate: (raw, id) => hydrateEntity<ImageGenerationModel, RawImageGenerationModel>(raw, id, {
        name: 'Unknown Model',
        backend: 'stable-diffusion.cpp',
    }),
});

export const loadRawImageGenerationModelManifest = imageGenerationModelRepo.loadManifest;
export const loadRawImageGenerationModel = imageGenerationModelRepo.loadRaw;
export const loadAllRawImageGenerationModels = imageGenerationModelRepo.loadAll;
export const saveRawImageGenerationModel = imageGenerationModelRepo.save;
export const deleteRawImageGenerationModel = imageGenerationModelRepo.remove;

// =============================================================================
// VIDEO GENERATION MODEL REPOSITORY
// =============================================================================

const videoGenerationModelRepo = createRepository<VideoGenerationModel, RawVideoGenerationModel>({
    entityKey: 'videoGenerationModels',
    hydrate: (raw, id) => hydrateEntity<VideoGenerationModel, RawVideoGenerationModel>(raw, id, {
        name: 'Unknown Video Model',
        backend: 'OpenAI',
    }),
});

export const loadRawVideoGenerationModelManifest = videoGenerationModelRepo.loadManifest;
export const loadRawVideoGenerationModel = videoGenerationModelRepo.loadRaw;
export const loadAllRawVideoGenerationModels = videoGenerationModelRepo.loadAll;
export const saveRawVideoGenerationModel = videoGenerationModelRepo.save;
export const deleteRawVideoGenerationModel = videoGenerationModelRepo.remove;

// =============================================================================
// DECISION MODEL REPOSITORY
// =============================================================================

const decisionModelRepo = createRepository<DecisionModel, RawDecisionModel>({
    entityKey: 'decisionModels',
    hydrate: (raw, id) => hydrateEntity<DecisionModel, RawDecisionModel>(raw, id, {
        name: 'Unknown Decision Model',
        backend: 'OpenAI',
        contextLength: 4096,
        temperature: 1,
    }),
});

export const loadRawDecisionModelManifest = decisionModelRepo.loadManifest;
export const loadRawDecisionModel = decisionModelRepo.loadRaw;
export const loadAllRawDecisionModels = decisionModelRepo.loadAll;
export const saveRawDecisionModel = decisionModelRepo.save;
export const deleteRawDecisionModel = decisionModelRepo.remove;

// =============================================================================
// LANGUAGE MODEL STRATEGY REPOSITORY
// =============================================================================

const languageModelStrategyRepo = createRepository<LanguageModelStrategy, RawLanguageModelStrategy>({
    entityKey: 'languageModelStrategies',
    hydrate: (raw, id) => hydrateEntity<LanguageModelStrategy, RawLanguageModelStrategy>(raw, id, {
        name: 'Unknown Strategy',
        languageModelIds: [],
        languageModelCostTiers: {},
        languageModelLatencyMsPerTokenTiers: {},
        languageModelTimeToFirstTokenTiers: {},
        languageModelQualityTiers: {},
        languageModelActivationContextSize: {},
        languageModelDeactivationContextSize: {},
        maximumBudget: 10,
    }),
});

export const loadRawLanguageModelStrategyManifest = languageModelStrategyRepo.loadManifest;
export const loadRawLanguageModelStrategy = languageModelStrategyRepo.loadRaw;
export const loadAllRawLanguageModelStrategies = languageModelStrategyRepo.loadAll;
export const saveRawLanguageModelStrategy = languageModelStrategyRepo.save;
export const deleteRawLanguageModelStrategy = languageModelStrategyRepo.remove;

// =============================================================================
// TEXT TO SPEECH MODEL STRATEGY REPOSITORY
// =============================================================================

const textToSpeechModelStrategyRepo = createRepository<TextToSpeechModelStrategy, RawTextToSpeechModelStrategy>({
    entityKey: 'textToSpeechModelStrategies',
    hydrate: (raw, id) => hydrateEntity<TextToSpeechModelStrategy, RawTextToSpeechModelStrategy>(raw, id, {
        name: 'Unknown Text to Speech Model Strategy',
        textToSpeechModelIds: [],
        textToSpeechModelCostTiers: {},
        textToSpeechModelLatencyMsTiers: {},
        textToSpeechModelQualityTiers: {},
        maximumBudget: 10,
    }),
});

export const loadRawTextToSpeechModelStrategyManifest = textToSpeechModelStrategyRepo.loadManifest;
export const loadRawTextToSpeechModelStrategy = textToSpeechModelStrategyRepo.loadRaw;
export const loadAllRawTextToSpeechModelStrategies = textToSpeechModelStrategyRepo.loadAll;
export const saveRawTextToSpeechModelStrategy = textToSpeechModelStrategyRepo.save;
export const deleteRawTextToSpeechModelStrategy = textToSpeechModelStrategyRepo.remove;

// =============================================================================
// SPEECH TO TEXT MODEL STRATEGY REPOSITORY
// =============================================================================

const speechToTextModelStrategyRepo = createRepository<SpeechToTextModelStrategy, RawSpeechToTextModelStrategy>({
    entityKey: 'speechToTextModelStrategies',
    hydrate: (raw, id) => hydrateEntity<SpeechToTextModelStrategy, RawSpeechToTextModelStrategy>(raw, id, {
        name: 'Unknown Speech to Text Model Strategy',
        speechToTextModelIds: [],
        speechToTextModelCostTiers: {},
        speechToTextModelLatencyMsTiers: {},
        speechToTextModelQualityTiers: {},
        maximumBudget: 10,
    }),
});

export const loadRawSpeechToTextModelStrategyManifest = speechToTextModelStrategyRepo.loadManifest;
export const loadRawSpeechToTextModelStrategy = speechToTextModelStrategyRepo.loadRaw;
export const loadAllRawSpeechToTextModelStrategies = speechToTextModelStrategyRepo.loadAll;
export const saveRawSpeechToTextModelStrategy = speechToTextModelStrategyRepo.save;
export const deleteRawSpeechToTextModelStrategy = speechToTextModelStrategyRepo.remove;

// =============================================================================
// IMAGE GENERATION MODEL STRATEGY REPOSITORY
// =============================================================================

const imageGenerationModelStrategyRepo = createRepository<ImageGenerationModelStrategy, RawImageGenerationModelStrategy>({
    entityKey: 'imageGenerationModelStrategies',
    hydrate: (raw, id) => hydrateEntity<ImageGenerationModelStrategy, RawImageGenerationModelStrategy>(raw, id, {
        name: 'Unknown Image Generation Model Strategy',
        imageGenerationModelIds: [],
        imageGenerationModelCostTiers: {},
        imageGenerationModelLatencyMsTiers: {},
        imageGenerationModelQualityTiers: {},
        maximumBudget: 10,
    }),
});

export const loadRawImageGenerationModelStrategyManifest = imageGenerationModelStrategyRepo.loadManifest;
export const loadRawImageGenerationModelStrategy = imageGenerationModelStrategyRepo.loadRaw;
export const loadAllRawImageGenerationModelStrategies = imageGenerationModelStrategyRepo.loadAll;
export const saveRawImageGenerationModelStrategy = imageGenerationModelStrategyRepo.save;
export const deleteRawImageGenerationModelStrategy = imageGenerationModelStrategyRepo.remove;

// =============================================================================
// VIDEO GENERATION MODEL STRATEGY REPOSITORY
// =============================================================================

const videoGenerationModelStrategyRepo = createRepository<VideoGenerationModelStrategy, RawVideoGenerationModelStrategy>({
    entityKey: 'videoGenerationModelStrategies',
    hydrate: (raw, id) => hydrateEntity<VideoGenerationModelStrategy, RawVideoGenerationModelStrategy>(raw, id, {
        name: 'Unknown Video Generation Model Strategy',
        videoGenerationModelIds: [],
        videoGenerationModelCostTiers: {},
        videoGenerationModelLatencyMsTiers: {},
        videoGenerationModelQualityTiers: {},
        maximumBudget: 10,
    }),
});

export const loadRawVideoGenerationModelStrategyManifest = videoGenerationModelStrategyRepo.loadManifest;
export const loadRawVideoGenerationModelStrategy = videoGenerationModelStrategyRepo.loadRaw;
export const loadAllRawVideoGenerationModelStrategies = videoGenerationModelStrategyRepo.loadAll;
export const saveRawVideoGenerationModelStrategy = videoGenerationModelStrategyRepo.save;
export const deleteRawVideoGenerationModelStrategy = videoGenerationModelStrategyRepo.remove;

// =============================================================================
// DECISION MODEL STRATEGY REPOSITORY
// =============================================================================

const decisionModelStrategyRepo = createRepository<DecisionModelStrategy, RawDecisionModelStrategy>({
    entityKey: 'decisionModelStrategies',
    hydrate: (raw, id) => hydrateEntity<DecisionModelStrategy, RawDecisionModelStrategy>(raw, id, {
        name: 'Unknown Decision Model Strategy',
        decisionModelIds: [],
        decisionModelCostTiers: {},
        decisionModelLatencyMsPerTokenTiers: {},
        decisionModelTimeToFirstTokenTiers: {},
        decisionModelQualityTiers: {},
        decisionModelActivationContextSize: {},
        decisionModelDeactivationContextSize: {},
        maximumBudget: 10,
    }),
});

export const loadRawDecisionModelStrategyManifest = decisionModelStrategyRepo.loadManifest;
export const loadRawDecisionModelStrategy = decisionModelStrategyRepo.loadRaw;
export const loadAllRawDecisionModelStrategies = decisionModelStrategyRepo.loadAll;
export const saveRawDecisionModelStrategy = decisionModelStrategyRepo.save;
export const deleteRawDecisionModelStrategy = decisionModelStrategyRepo.remove;

// =============================================================================
// PROFILE REPOSITORY
// =============================================================================

const profileRepo = createRepository<Profile, RawProfile>({
    entityKey: 'profiles',
    getDemoItems: () => getDemoData().profiles,
    hydrate: async (raw, id) => {
        const summarizerIds = raw.summarizerIds || [];
        const summarizersResults = await Promise.all(summarizerIds.map(sid => loadRawSummarizer(sid)));
        const summarizers = summarizersResults.filter((s): s is Summarizer => s !== null);

        let characterLanguageModelTokenSampler: TokenSampler | undefined = undefined;
        let characterTextToSpeechModelTokenSampler: TokenSampler | undefined = undefined;
        let webpageSummarizationTokenSampler: TokenSampler | undefined = undefined;
        let interactionDataSummarizationTokenSampler: TokenSampler | undefined = undefined;

        if (raw.characterLanguageModelTokenSamplerId) {
            characterLanguageModelTokenSampler = (await loadRawTokenSampler(raw.characterLanguageModelTokenSamplerId)) ?? undefined;
        }
        if (raw.characterTextToSpeechModelTokenSamplerId) {
            characterTextToSpeechModelTokenSampler = (await loadRawTokenSampler(raw.characterTextToSpeechModelTokenSamplerId)) ?? undefined;
        }
        if (raw.webpageSummarizationTokenSamplerId) {
            webpageSummarizationTokenSampler = (await loadRawTokenSampler(raw.webpageSummarizationTokenSamplerId)) ?? undefined;
        }
        if (raw.interactionDataSummarizationTokenSamplerId) {
            interactionDataSummarizationTokenSampler = (await loadRawTokenSampler(raw.interactionDataSummarizationTokenSamplerId)) ?? undefined;
        }

        let characterStopPattern: StopPattern | undefined = undefined;
        let webpageSummarizationStopPattern: StopPattern | undefined = undefined;
        let interactionDataSummarizationStopPattern: StopPattern | undefined = undefined;

        if (raw.characterStopPatternId) {
            characterStopPattern = (await loadRawStopPattern(raw.characterStopPatternId)) ?? undefined;
        }
        if (raw.webpageSummarizationStopPatternId) {
            webpageSummarizationStopPattern = (await loadRawStopPattern(raw.webpageSummarizationStopPatternId)) ?? undefined;
        }
        if (raw.interactionDataSummarizationStopPatternId) {
            interactionDataSummarizationStopPattern = (await loadRawStopPattern(raw.interactionDataSummarizationStopPatternId)) ?? undefined;
        }

        let dialogueRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.characterDialogueRetrievalConfigurationId) {
            dialogueRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.characterDialogueRetrievalConfigurationId)) ?? undefined;
        }
        let starterPromptRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.characterStarterPromptRetrievalConfigurationId) {
            starterPromptRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.characterStarterPromptRetrievalConfigurationId)) ?? undefined;
        }
        let knowledgeRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.characterKnowledgeRetrievalConfigurationId) {
            knowledgeRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.characterKnowledgeRetrievalConfigurationId)) ?? undefined;
        }
        let memoryRetrievalConfiguration: RetrievalConfiguration | undefined = undefined;
        if (raw.characterMemoryRetrievalConfigurationId) {
            memoryRetrievalConfiguration = (await loadRawRetrievalConfiguration(raw.characterMemoryRetrievalConfigurationId)) ?? undefined;
        }

        return hydrateEntity<Profile, RawProfile>(raw, id, {
            name: 'Unknown profile',
            autonomousMode: false,
            autonomousInteractionIntervalMs: 100,
            realTimeMode: false,
            realTimeInteractionIntervalMs: 1000,
            enableVisualPerception: false,
            enableScreenPerception: false,
            enableAudioPerception: false,
            volume: 1,
            forceNameReveal: false,
            enableAmbientNarration: false,
            nonProtagonistToolUsageDisplayMode: 'icon',
            nonProtagonistToolUsageDisplayPlacementMode: 'before sentence',
            nonSelfProtagonistToolUsageDisplayMode: 'icon',
            nonSelfProtagonistToolUsageDisplayPlacementMode: 'before sentence',
            selfProtagonistToolUsageDisplayMode: 'detailed',
            selfProtagonistToolUsageDisplayPlacementMode: 'before sentence',
            enableCharacterExpression: false,
            enableAutoSpeechDetection: false,
            speechVolumeActivationThreshold: 18,
            speechSilenceVolumeActivationThreshold: 8,
            speechSilenceThresholdMs: 2000,
            voiceActivityProbabilityThreshold: 0.5,
            randomizeTextCharacterInjection: false,
            randomizeTextCharacterInjectionOnRetry: true,
            maximumNumberOfTextCharacterRandomizationPerModel: 1,
            useFrontCameraImage: 0,
            numberOfMessagesToDisableThinkPrompt: -1,
            numberOfMessagesToDisableMetaThinkInstructions: -1,
            numberOfMessagesToDisableDialoguePrompt: -1,
            numberOfMessagesToDisableStarterPrompt: -1,
            forceEqualInitiative: false,
            chatProbability: -1,
            maximumChatStamina: -1,
            chatStaminaRegenerationRate: -1,
            nameSensitivity: -1,
            chatImpatienceSensitivity: -1,
            visualSensitivity: -1,
            audioSensitivity: -1,
            skipProbability: -1,
            memoryRetentionWeight: -1,
            contextSensitivity: -1,
            maximumActionStamina: -1,
            actionStaminaRegenerationRate: -1,
            participantScopeModes: { 'Character Name': 'coLocated', 'System Prompt': 'coLocated', 'Think Prompt': 'coLocated' } as Record<cacheConfigurationType, participantScopeMode>,
            participantInsertionModes: { 'Character Name': 'dynamic', 'System Prompt': 'dynamic', 'Think Prompt': 'dynamic' } as Record<cacheConfigurationType, participantInsertionMode>,
            participantsKnownNamesLimits: { 'Character Name': -1, 'System Prompt': -1, 'Think Prompt': -1 } as Record<cacheConfigurationType, number>,
            minimalVolatileCacheMode: false,
            doNotInjectDefaultStopTokens: false,
            textGenerationBehaviourOnNarration: 'wait',
            narrateTexts: { ...defaultNarrateTexts },
            narrateTextCharacterIds: { ...DEFAULT_NARRATE_TEXT_CHARACTER_IDS },
            tools: {} as Record<tool, tristateInteger>,
            inputStrategy: [...defaultInputStrategy],
            promptFormatMode: 'none',
            entityImageTypes: [],
            summarizers: [],
            scenePositivePrompt: '',
            sceneNegativePrompt: '',
            sceneImageWidth: 1280,
            sceneImageHeight: 720,
            sceneImageInstructions: '',
            sceneVideoWidth: 854,
            sceneVideoHeight: 480,
            sceneVideoMaximumDurationMs: 10000,
            sceneVideoMinimumDurationMs: 1000,
            sceneVideoInstructions: '',
            enableSpeculativeMarkov: false,
            visualPerceptionDeviceType: 'auto',
            audioPerceptionDeviceType: 'auto',
            sentimentalAnalysisDeviceType: 'auto',
            voiceActivityDetectionDeviceType: 'auto',
            embeddingDeviceType: 'auto',
            autoResumeSignals: [],
        }, {
            summarizers: () => summarizers,
            characterLanguageModelTokenSampler: () => characterLanguageModelTokenSampler,
            characterTextToSpeechModelTokenSampler: () => characterTextToSpeechModelTokenSampler,
            webpageSummarizationTokenSampler: () => webpageSummarizationTokenSampler,
            interactionDataSummarizationTokenSampler: () => interactionDataSummarizationTokenSampler,
            characterStopPattern: () => characterStopPattern,
            webpageSummarizationStopPattern: () => webpageSummarizationStopPattern,
            interactionDataSummarizationStopPattern: () => interactionDataSummarizationStopPattern,
            characterDialogueRetrievalConfiguration: () => dialogueRetrievalConfiguration,
            characterStarterPromptRetrievalConfiguration: () => starterPromptRetrievalConfiguration,
            characterKnowledgeRetrievalConfiguration: () => knowledgeRetrievalConfiguration,
            characterMemoryRetrievalConfiguration: () => memoryRetrievalConfiguration,
        });
    },
    serialize: (profile) => {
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
            lastUpdatedTimestamp: Date.now(),
        } as RawProfile;
    },
});

export const loadRawProfileManifest = profileRepo.loadManifest;
export const loadRawProfile = profileRepo.loadRaw;
export const loadAllRawProfiles = profileRepo.loadAll;
export const saveRawProfile = profileRepo.save;
export const deleteRawProfile = profileRepo.remove;

// =============================================================================
// WEBPAGE REPOSITORY
// =============================================================================

const webpageRepo = createRepository<Webpage, RawWebpage>({
    entityKey: 'webpages',
    hydrate: (raw, id) => hydrateEntity<Webpage, RawWebpage>(raw, id, {
        name: 'Untitled Webpage',
        url: '',
        text: '',
    }),
});

export const loadRawWebpageManifest = webpageRepo.loadManifest;
export const loadRawWebpage = webpageRepo.loadRaw;
export const loadAllRawWebpages = webpageRepo.loadAll;
export const saveRawWebpage = webpageRepo.save;
export const deleteRawWebpage = webpageRepo.remove;

export async function findWebpageByUrl(url: string): Promise<Webpage | null> {
    const all = await loadAllRawWebpages();
    return all.find(w => w.url === url) || null;
}

// =============================================================================
// WORLD REPOSITORY
// =============================================================================

const worldRepo = createRepository<World, World>({
    entityKey: 'worlds',
    getDemoItems: () => getDemoData().worlds,
    hydrate: (raw, id) => hydrateEntity<World, World>(raw, id, {
        name: 'Untitled World',
        characterIds: [],
        contextIds: [],
        locationIds: [],
        audioTrackIds: [],
        transportIds: [],
        eventIds: [],
    }),
});

export const loadRawWorldManifest = worldRepo.loadManifest;
export const loadRawWorld = worldRepo.loadRaw;
export const loadAllRawWorlds = worldRepo.loadAll;
export const saveRawWorld = worldRepo.save;
export const deleteRawWorld = worldRepo.remove;

// =============================================================================
// ACCOUNT REPOSITORY
// =============================================================================

const accountRepo = createRepository<Account, RawAccount>({
    entityKey: 'accounts',
    hydrate: (raw, id) => hydrateEntity<Account, RawAccount>(raw, id, {
        name: raw.name || raw.username || 'Untitled Account',
        username: '',
        password: '',
        sharedCharacterIds: [],
        sharedLanguageModelIds: [],
    }),
});

export const loadRawAccountManifest = accountRepo.loadManifest;
export const loadRawAccount = accountRepo.loadRaw;
export const loadAllRawAccounts = accountRepo.loadAll;
export const saveRawAccount = accountRepo.save;
export const deleteRawAccount = accountRepo.remove;

// =============================================================================
// MULTIPLAYER DATA REPOSITORY
// =============================================================================

const multiplayerDataRepo = createRepository<MultiplayerData, RawMultiplayerData>({
    entityKey: 'multiplayerData',
    hydrate: (raw, id) => hydrateEntity<MultiplayerData, RawMultiplayerData>(raw, id, {
        name: 'Untitled Multiplayer Session',
        password: '',
        canUseJoinerCharacterIds: false,
        joinerCharacterIdsRequiresHosterApproval: false,
        sharedHosterCharacterIds: [],
        hosterCharacterIdsRequiresHosterApproval: false,
        useJoinerLanguageModel: 0,
        interactionDataIds: [],
        multiplayerDataAccountConfigurations: {},
        pendingAccountIds: [],
    }),
});

export const loadRawMultiplayerDataManifest = multiplayerDataRepo.loadManifest;
export const loadRawMultiplayerData = multiplayerDataRepo.loadRaw;
export const loadAllRawMultiplayerData = multiplayerDataRepo.loadAll;
export const saveRawMultiplayerData = multiplayerDataRepo.save;
export const deleteRawMultiplayerData = multiplayerDataRepo.remove;

// =============================================================================
// CHAT MESSAGE, LOCATION MESSAGE, TRANSPORT MESSAGE & FILE MESSAGE REPOSITORIES
// =============================================================================

export async function deleteRawMessage(id: string): Promise<void> {
    await deleteResource(`${PATHS.interactionMessages}/${id}.json`);
}

export async function loadRawLocationMessage(id: string): Promise<LocationMessage | null> {
    const rawLm = await fetchJson<Omit<RawLocationMessage, 'id'>>(`${PATHS.locationMessages}/${id}.json`);
    if (!rawLm) return null;
    const now = Date.now();
    return {
        ...rawLm,
        id,
        isLocked: rawLm.isLocked ?? false,
        ...(rawLm.physicallockIds !== undefined ? { physicallockIds: rawLm.physicallockIds } : {}),
        ...(rawLm.remotelockIds !== undefined ? { remotelockIds: rawLm.remotelockIds } : {}),
        firstCreatedTimestamp: rawLm.firstCreatedTimestamp || now,
        lastUpdatedTimestamp: rawLm.lastUpdatedTimestamp || now,
    };
}

export async function saveRawLocationMessage(message: LocationMessage): Promise<void> {
    const now = Date.now();
    const id = message.id || uuidv4();
    const { id: _id, ...rest } = message;
    await putJson(`${PATHS.locationMessages}/${id}.json`, {
        ...rest,
        firstCreatedTimestamp: message.firstCreatedTimestamp || now,
        lastUpdatedTimestamp: now,
    });
}

export async function deleteRawLocationMessage(id: string): Promise<void> {
    await deleteResource(`${PATHS.locationMessages}/${id}.json`);
}

export async function loadRawTransportMessage(id: string): Promise<TransportMessage | null> {
    const rawTm = await fetchJson<Omit<RawTransportMessage, 'id'>>(`${PATHS.transportMessages}/${id}.json`);
    if (!rawTm) return null;
    const now = Date.now();
    return {
        ...rawTm,
        id,
        isLocked: rawTm.isLocked ?? false,
        ...(rawTm.physicallockIds !== undefined ? { physicallockIds: rawLm.physicallockIds } : {}),
        ...(rawTm.remotelockIds !== undefined ? { remotelockIds: rawLm.remotelockIds } : {}),
        attachedTransportIds: rawTm.attachedTransportIds ?? [],
        firstCreatedTimestamp: rawTm.firstCreatedTimestamp || now,
        lastUpdatedTimestamp: rawTm.lastUpdatedTimestamp || now,
    };
}

export async function saveRawTransportMessage(message: TransportMessage): Promise<void> {
    const now = Date.now();
    const id = message.id || uuidv4();
    const { id: _id, ...rest } = message;
    await putJson(`${PATHS.transportMessages}/${id}.json`, {
        ...rest,
        attachedTransportIds: message.attachedTransportIds ?? [],
        firstCreatedTimestamp: message.firstCreatedTimestamp || now,
        lastUpdatedTimestamp: now,
    });
}

export async function deleteRawTransportMessage(id: string): Promise<void> {
    await deleteResource(`${PATHS.transportMessages}/${id}.json`);
}

// =============================================================================
// FILE MESSAGE REPOSITORY (DECOUPLED CONTENT — STRICT ON-DEMAND LAZY LOADING)
// =============================================================================

export async function loadRawFileMessage(id: string): Promise<FileMessage | null> {
    const rawFm = await fetchJson<Omit<RawFileMessage, 'id'>>(`${PATHS.fileMessages}/${id}.json`);
    if (!rawFm) return null;
    const now = Date.now();
    return {
        id,
        path: rawFm.path,
        byteSize: rawFm.byteSize ?? 0,
        mimeType: rawFm.mimeType ?? (inferMimeTypeFromPath(rawFm.path || '') || 'application/octet-stream'),
        firstCreatedTimestamp: rawFm.firstCreatedTimestamp || now,
        lastUpdatedTimestamp: rawFm.lastUpdatedTimestamp || now,
    };
}

export async function saveRawFileMessage(message: FileMessage, content?: string): Promise<void> {
    const now = Date.now();
    const id = message.id || uuidv4();
    const byteSize =
        typeof message.byteSize === 'number' && message.byteSize > 0
            ? message.byteSize
            : typeof content === 'string'
              ? new TextEncoder().encode(content).length
              : 0;
    const mimeType = message.mimeType || inferMimeTypeFromPath(message.path || '') || 'application/octet-stream';

    // 1. Save metadata to file_messages/<id>.json
    await putJson(`${PATHS.fileMessages}/${id}.json`, {
        path: message.path,
        byteSize,
        mimeType,
        firstCreatedTimestamp: message.firstCreatedTimestamp || now,
        lastUpdatedTimestamp: now,
    });

    // 2. Save decoupled content to files/<id>.json when provided
    if (content !== undefined) {
        await putJson(`${PATHS.files}/${id}.json`, { content });
    }
}

export async function deleteRawFileMessage(id: string): Promise<void> {
    await deleteResource(`${PATHS.fileMessages}/${id}.json`);
    await deleteResource(`${PATHS.files}/${id}.json`);
}

export async function loadRawFileContent(id: string): Promise<string | null> {
    if (!id) return null;
    const rawContent = await fetchJson<{ content: string }>(`${PATHS.files}/${id}.json`);
    if (!rawContent || typeof rawContent.content !== 'string') return null;
    return rawContent.content;
}

// =============================================================================
// INTERACTION DATA REPOSITORY
// =============================================================================

function interactionDataToRawShell(d: InteractionData): RawInteractionData {
    return {
        id: d.id,
        name: d.name,
        description: d.description,
        protagonistIds: d.protagonistIds || [],
        participantIds: (d.participants || []).map(p => p.id),
        contextIds: (d.contexts || []).map(c => c.id),
        locationIds: (d.locations || []).map(l => l.id),
        audioTrackIds: (d.audioTracks || []).map(a => a.id),
        transportIds: (d.transports || []).map(t => t.id),
        eventIds: (d.events || []).map(e => e.id),
        interactionHistories: Object.fromEntries(
            Object.entries(d.interactionHistories || {}).map(([locId, msgs]) => [locId, msgs.map(m => m.id)])
        ),
        locationHistories: Object.fromEntries(
            Object.entries(d.locationHistories || {}).map(([locId, lms]) => [
                locId,
                lms.map(lm => {
                    if (!lm.id) lm.id = uuidv4();
                    return lm.id;
                }),
            ])
        ),
        transportHistories: Object.fromEntries(
            Object.entries(d.transportHistories || {}).map(([transId, tms]) => [
                transId,
                tms.map(tm => {
                    if (!tm.id) tm.id = uuidv4();
                    return tm.id;
                }),
            ])
        ),
        fileHistories: Object.fromEntries(
            Object.entries(d.fileHistories || {}).map(([fileKey, fms]) => [
                fileKey,
                fms.map(fm => {
                    if (!fm.id) fm.id = uuidv4();
                    return fm.id;
                }),
            ])
        ),
        scenes: d.scenes || {},
        parentInteractionDataId: d.parentInteractionDataId ?? null,
        parentMessageId: d.parentMessageId ?? null,
        profileId: d.profile?.id,
        worldIds: d.worldIds ?? [],
        firstCreatedTimestamp: d.firstCreatedTimestamp,
        lastUpdatedTimestamp: d.lastUpdatedTimestamp,
    };
}

export async function loadRawChatManifest(): Promise<string[]> {
    const storedIds = await ensureManifest('interactionData');
    if (storedIds.length === 0) {
        return getDemoData().interactionData
            .map(d => d.id)
            .filter(id => !deletedDemoIds.has(id));
    }
    return storedIds;
}

async function buildInteractionDataShell(
    id: string,
    rawInteractionData: RawInteractionData,
    charMap: Map<string, Character>,
    contextMap: Map<string, Context>,
    locationMap: Map<string, Location>,
    profileMap: Map<string, Profile>,
    audioTrackMap?: Map<string, AudioTrack>,
    transportMap?: Map<string, Transport>,
    eventMap?: Map<string, Event>,
): Promise<InteractionData | null> {
    const protagonistIds = rawInteractionData.protagonistIds || [];
    const participants = (rawInteractionData.participantIds || [])
        .map(pid => charMap.get(pid) ?? createDeletedCharacterStub(pid));

    for (const pid of protagonistIds) {
        if (!participants.find(p => p.id === pid)) {
            participants.push(charMap.get(pid) ?? createDeletedCharacterStub(pid));
        }
    }

    const contexts = (rawInteractionData.contextIds || [])
        .map(iid => contextMap.get(iid))
        .filter((i): i is Context => i !== undefined);

    const locations = (rawInteractionData.locationIds || [])
        .map(lid => locationMap.get(lid))
        .filter((l): l is Location => l !== undefined);

    const audioTracks = audioTrackMap
        ? (rawInteractionData.audioTrackIds || [])
            .map(tid => audioTrackMap.get(tid))
            .filter((t): t is AudioTrack => t !== undefined)
        : [];

    const transports = transportMap
        ? (rawInteractionData.transportIds || [])
            .map(tid => transportMap.get(tid))
            .filter((t): t is Transport => t !== undefined)
        : [];

    const events = eventMap
        ? (rawInteractionData.eventIds || [])
            .map(eid => eventMap.get(eid))
            .filter((e): e is Event => e !== undefined)
        : [];

    const profile = rawInteractionData.profileId ? profileMap.get(rawInteractionData.profileId) : undefined;

    const totalMessages = rawInteractionData.interactionHistories
        ? Object.values(rawInteractionData.interactionHistories).reduce((sum, arr) => sum + arr.length, 0)
        : 0;

    return {
        id,
        name: rawInteractionData.name || 'Untitled Session',
        description: rawInteractionData.description,
        protagonistIds,
        participants,
        contexts,
        locations,
        audioTracks,
        transports,
        events,
        interactionHistories: {},
        locationHistories: {},
        transportHistories: {},
        fileHistories: {},
        scenes: rawInteractionData.scenes || {},
        numberOfMessages: totalMessages,
        firstCreatedTimestamp: rawInteractionData.firstCreatedTimestamp || Date.now(),
        lastUpdatedTimestamp: rawInteractionData.lastUpdatedTimestamp || Date.now(),
        parentInteractionDataId: rawInteractionData.parentInteractionDataId || null,
        parentMessageId: rawInteractionData.parentMessageId || null,
        profile,
        worldIds: rawInteractionData.worldIds || [],
    };
}

export async function loadInteractionMessages(interactionData: InteractionData): Promise<InteractionData> {
    const hasMessages = Object.values(interactionData.interactionHistories).some(arr => arr.length > 0);
    if (hasMessages) return interactionData;

    const rawInteractionData = await fetchJson<RawInteractionData>(`${PATHS.interactionData}/${interactionData.id}.json`);
    if (!rawInteractionData) {
        return interactionData;
    }

    const charMap = new Map<string, Character>();
    for (const p of interactionData.participants) {
        charMap.set(p.id, p);
    }

    const appearanceCharPromises = new Map<string, Promise<Character | null>>();
    const resolveAppearanceCharacter = (appearanceId: string): Promise<Character | null> => {
        const existing = charMap.get(appearanceId);
        if (existing) return Promise.resolve(existing);
        let pending = appearanceCharPromises.get(appearanceId);
        if (!pending) {
            pending = (async () => {
                let shell = await loadCharacterShell(appearanceId);
                if (!shell) shell = await loadRawMultiplayerCharacter(appearanceId);
                if (shell) charMap.set(appearanceId, shell);
                return shell;
            })();
            appearanceCharPromises.set(appearanceId, pending);
        }
        return pending;
    };

    const interactionHistories: Record<string, HistoryMessage[]> = {};
    const allPromises: Promise<void>[] = [];

    if (rawInteractionData.interactionHistories) {
        for (const [locationId, messageIds] of Object.entries(rawInteractionData.interactionHistories)) {
            interactionHistories[locationId] = new Array(messageIds.length);
            messageIds.forEach((messageId, index) => {
                allPromises.push((async () => {
                    const rawMessage = await fetchJson<RawHistoryMessage | (RawHistoryMessage & { messageType: 'tool' })>(
                        `${PATHS.interactionMessages}/${messageId}.json`
                    );
                    if (!rawMessage) {
                        interactionHistories[locationId][index] = null as any;
                        return;
                    }
                    const character = charMap.get(rawMessage.characterId);
                    const { characterId, characterAppearanceId, wakeReason, ...messageWithoutCharId } = rawMessage;
                    const characterAppearance = characterAppearanceId
                        ? (await resolveAppearanceCharacter(characterAppearanceId)) ?? undefined
                        : undefined;
                    interactionHistories[locationId][index] = {
                        id: messageId,
                        ...messageWithoutCharId,
                        ...(wakeReason !== undefined ? { wakeReason } : {}),
                        ...(characterAppearance ? { characterAppearance } : {}),
                        character: character || createDeletedCharacterStub(characterId),
                    } as HistoryMessage;
                })());
            });
        }
    }

    const locationHistoriesResults: Record<string, (LocationMessage | null)[]> = {};
    if (rawInteractionData.locationHistories) {
        for (const [locationId, lmIds] of Object.entries(rawInteractionData.locationHistories)) {
            locationHistoriesResults[locationId] = new Array(lmIds.length).fill(null);
            lmIds.forEach((lmId, index) => {
                allPromises.push((async () => {
                    const loadedLm = await loadRawLocationMessage(lmId);
                    if (loadedLm) {
                        locationHistoriesResults[locationId][index] = loadedLm;
                    }
                })());
            });
        }
    }

    const transportHistoriesResults: Record<string, (TransportMessage | null)[]> = {};
    if (rawInteractionData.transportHistories) {
        for (const [transportId, tmIds] of Object.entries(rawInteractionData.transportHistories)) {
            transportHistoriesResults[transportId] = new Array(tmIds.length).fill(null);
            tmIds.forEach((tmId, index) => {
                allPromises.push((async () => {
                    const loadedTm = await loadRawTransportMessage(tmId);
                    if (loadedTm) {
                        transportHistoriesResults[transportId][index] = loadedTm;
                    }
                })());
            });
        }
    }

    const fileHistoriesResults: Record<string, (FileMessage | null)[]> = {};
    if (rawInteractionData.fileHistories) {
        for (const [fileKey, fileMessageIds] of Object.entries(rawInteractionData.fileHistories)) {
            fileHistoriesResults[fileKey] = new Array(fileMessageIds.length).fill(null);
            fileMessageIds.forEach((fmId, index) => {
                allPromises.push((async () => {
                    const loadedFm = await loadRawFileMessage(fmId);
                    if (loadedFm) {
                        fileHistoriesResults[fileKey][index] = loadedFm;
                    }
                })());
            });
        }
    }

    await Promise.all(allPromises);

    for (const locId of Object.keys(interactionHistories)) {
        interactionHistories[locId] = interactionHistories[locId].filter(m => m !== null);
    }

    const locationHistories: Record<string, LocationMessage[]> = {};
    for (const [locId, arr] of Object.entries(locationHistoriesResults)) {
        locationHistories[locId] = arr.filter((lm): lm is LocationMessage => lm !== null);
    }

    const transportHistories: Record<string, TransportMessage[]> = {};
    for (const [transId, arr] of Object.entries(transportHistoriesResults)) {
        transportHistories[transId] = arr.filter((tm): tm is TransportMessage => tm !== null);
    }

    const fileHistories: Record<string, FileMessage[]> = {};
    for (const [fileKey, arr] of Object.entries(fileHistoriesResults)) {
        fileHistories[fileKey] = arr.filter((fm): fm is FileMessage => fm !== null);
    }

    const totalMessages = Object.values(interactionHistories).reduce((sum, arr) => sum + arr.length, 0);

    return {
        ...interactionData,
        interactionHistories,
        locationHistories,
        transportHistories,
        fileHistories,
        numberOfMessages: totalMessages,
    };
}

export async function loadRawInteractionData(
    id: string,
    existingCharShells?: Character[]
): Promise<InteractionData | null> {
    const rawInteractionData = await fetchJson<RawInteractionData>(`${PATHS.interactionData}/${id}.json`);
    if (!rawInteractionData) {
        if (!deletedDemoIds.has(id)) {
            const demoInteraction = getDemoData().interactionData.find(d => d.id === id);
            if (demoInteraction) return structuredClone(demoInteraction);
        }
        return null;
    }

    const charMap = new Map<string, Character>();
    if (existingCharShells && existingCharShells.length > 0) {
        for (const c of existingCharShells) charMap.set(c.id, c);
    } else {
        const neededIds = [...new Set([
            ...(rawInteractionData.protagonistIds || []),
            ...(rawInteractionData.participantIds || []),
        ])];
        const shells = await Promise.all(neededIds.map(async (cid) => {
            let shell = await loadCharacterShell(cid);
            if (!shell) shell = await loadRawMultiplayerCharacter(cid);
            return shell;
        }));
        for (const s of shells) {
            if (s) charMap.set(s.id, s);
        }
    }

    const contextMap = new Map<string, Context>();
    if (rawInteractionData.contextIds?.length) {
        const ctxResults = await Promise.all(
            rawInteractionData.contextIds.map(cid => loadRawContext(cid).catch(() => null))
        );
        for (const c of ctxResults) {
            if (c) contextMap.set(c.id, c);
        }
    }

    const locationMap = new Map<string, Location>();
    if (rawInteractionData.locationIds?.length) {
        const locResults = await Promise.all(
            rawInteractionData.locationIds.map(lid => loadRawLocation(lid).catch(() => null))
        );
        for (const l of locResults) {
            if (l) locationMap.set(l.id, l);
        }
    }

    const audioTrackMap = new Map<string, AudioTrack>();
    if (rawInteractionData.audioTrackIds?.length) {
        const trackResults = await Promise.all(
            rawInteractionData.audioTrackIds.map(tid => loadRawAudioTrack(tid).catch(() => null))
        );
        for (const t of trackResults) {
            if (t) audioTrackMap.set(t.id, t);
        }
    }

    const transportMap = new Map<string, Transport>();
    if (rawInteractionData.transportIds?.length) {
        const transportResults = await Promise.all(
            rawInteractionData.transportIds.map(tid => loadRawTransport(tid).catch(() => null))
        );
        for (const t of transportResults) {
            if (t) transportMap.set(t.id, t);
        }
    }

    const eventMap = new Map<string, Event>();
    if (rawInteractionData.eventIds?.length) {
        const eventResults = await Promise.all(
            rawInteractionData.eventIds.map(eid => loadRawEvent(eid).catch(() => null))
        );
        for (const e of eventResults) {
            if (e) eventMap.set(e.id, e);
        }
    }

    const profileMap = new Map<string, Profile>();
    if (rawInteractionData.profileId) {
        const p = await loadRawProfile(rawInteractionData.profileId);
        if (p) profileMap.set(p.id, p);
    }

    const shell = await buildInteractionDataShell(
        id,
        rawInteractionData,
        charMap,
        contextMap,
        locationMap,
        profileMap,
        audioTrackMap,
        transportMap,
        eventMap
    );
    if (!shell) return null;
    return loadInteractionMessages(shell);
}

export async function loadAllRawInteractionDataShells(): Promise<RawInteractionData[]> {
    const storedIds = await ensureManifest('interactionData');
    const isEmpty = storedIds.length === 0;
    const ids = isEmpty
        ? getDemoData().interactionData.map(d => d.id).filter(id => !deletedDemoIds.has(id))
        : storedIds;
    if (ids.length === 0) return [];

    const results: (RawInteractionData | null)[] = [];
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        const batchIds = ids.slice(i, i + BATCH_SIZE);
        const batchPromises = batchIds.map(async (id): Promise<RawInteractionData | null> => {
            const raw = await fetchJson<RawInteractionData>(`${PATHS.interactionData}/${id}.json`);
            if (!raw) {
                if (!deletedDemoIds.has(id)) {
                    const demoChat = getDemoData().interactionData.find(d => d.id === id);
                    if (demoChat) return interactionDataToRawShell(demoChat);
                }
                return null;
            }
            raw.id = id;
            raw.audioTrackIds = raw.audioTrackIds || [];
            raw.transportIds = raw.transportIds || [];
            raw.eventIds = raw.eventIds || [];
            raw.locationHistories = raw.locationHistories || {};
            raw.transportHistories = raw.transportHistories || {};
            raw.fileHistories = raw.fileHistories || {};
            raw.scenes = raw.scenes || {};
            return raw;
        });
        const batchResults = await Promise.all(batchPromises);
        results.push(...batchResults);
        if (i + BATCH_SIZE < ids.length) {
            await new Promise(resolve => setTimeout(resolve, BATCH_DELAY_MS / 2));
        }
    }
    return results.filter((r): r is RawInteractionData => r !== null);
}

export async function saveRawInteractionData(interactionData: InteractionData): Promise<void> {
    deletedDemoIds.delete(interactionData.id);
    const now = Date.now();
    const allMessages = Object.values(interactionData.interactionHistories || {}).flat();

    const saveMessagePromises = allMessages.map(message => {
        const { id, character, characterAppearance, wakeReason, ...rawMsg } = message;
        const payload = {
            ...rawMsg,
            characterId: character.id,
            ...(characterAppearance ? { characterAppearanceId: characterAppearance.id } : {}),
            ...(wakeReason !== undefined ? { wakeReason } : {}),
            lastUpdatedTimestamp: now,
        };
        return putJson(`${PATHS.interactionMessages}/${id}.json`, payload);
    });

    for (let i = 0; i < saveMessagePromises.length; i += BATCH_SIZE) {
        await Promise.all(saveMessagePromises.slice(i, i + BATCH_SIZE));
    }

    const rawLocationHistories: Record<string, string[]> = {};
    const saveLocationMessagePromises: Promise<void>[] = [];
    for (const [locationId, locationMessages] of Object.entries(interactionData.locationHistories || {})) {
        rawLocationHistories[locationId] = [];
        for (const lm of locationMessages || []) {
            if (!lm.id) lm.id = uuidv4();
            rawLocationHistories[locationId].push(lm.id);
            const payload: Omit<RawLocationMessage, 'id'> = {
                isLocked: lm.isLocked,
                ...(lm.physicallockIds !== undefined ? { physicallockIds: lm.physicallockIds } : {}),
                ...(lm.remotelockIds !== undefined ? { remotelockIds: lm.remotelockIds } : {}),
                ...(lm.inventory !== undefined ? { inventory: lm.inventory } : {}),
                ...(lm.physicalKeyIds !== undefined ? { physicalKeyIds: lm.physicalKeyIds } : {}),
                ...(lm.remoteKeyIds !== undefined ? { remoteKeyIds: lm.remoteKeyIds } : {}),
                timelineId: lm.timelineId,
                firstCreatedTimestamp: lm.firstCreatedTimestamp || now,
                lastUpdatedTimestamp: now,
            };
            saveLocationMessagePromises.push(putJson(`${PATHS.locationMessages}/${lm.id}.json`, payload));
        }
    }

    for (let i = 0; i < saveLocationMessagePromises.length; i += BATCH_SIZE) {
        await Promise.all(saveLocationMessagePromises.slice(i, i + BATCH_SIZE));
    }

    const rawTransportHistories: Record<string, string[]> = {};
    const saveTransportMessagePromises: Promise<void>[] = [];
    for (const [transportId, transportMessages] of Object.entries(interactionData.transportHistories || {})) {
        rawTransportHistories[transportId] = [];
        for (const tm of transportMessages || []) {
            if (!tm.id) tm.id = uuidv4();
            rawTransportHistories[transportId].push(tm.id);
            const payload: Omit<RawTransportMessage, 'id'> = {
                locationId: tm.locationId,
                currentEnergy: tm.currentEnergy,
                isLocked: tm.isLocked,
                ...(tm.physicallockIds !== undefined ? { physicallockIds: tm.physicallockIds } : {}),
                ...(tm.remotelockIds !== undefined ? { remotelockIds: tm.remotelockIds } : {}),
                ...(tm.inventory !== undefined ? { inventory: tm.inventory } : {}),
                ...(tm.physicalKeyIds !== undefined ? { physicalKeyIds: tm.physicalKeyIds } : {}),
                ...(tm.remoteKeyIds !== undefined ? { remoteKeyIds: tm.remoteKeyIds } : {}),
                attachedTransportIds: tm.attachedTransportIds ?? [],
                timelineId: tm.timelineId,
                firstCreatedTimestamp: tm.firstCreatedTimestamp || now,
                lastUpdatedTimestamp: now,
            };
            saveTransportMessagePromises.push(putJson(`${PATHS.transportMessages}/${tm.id}.json`, payload));
        }
    }

    for (let i = 0; i < saveTransportMessagePromises.length; i += BATCH_SIZE) {
        await Promise.all(saveTransportMessagePromises.slice(i, i + BATCH_SIZE));
    }

    const rawFileHistories: Record<string, string[]> = {};
    const saveFileMessagePromises: Promise<void>[] = [];
    for (const [fileKey, fileMessages] of Object.entries(interactionData.fileHistories || {})) {
        rawFileHistories[fileKey] = [];
        for (const fm of fileMessages || []) {
            if (!fm.id) fm.id = uuidv4();
            rawFileHistories[fileKey].push(fm.id);
            const metadataPayload: Omit<RawFileMessage, 'id'> = {
                path: fm.path,
                byteSize: fm.byteSize ?? 0,
                mimeType: fm.mimeType || inferMimeTypeFromPath(fm.path || '') || 'application/octet-stream',
                firstCreatedTimestamp: fm.firstCreatedTimestamp || now,
                lastUpdatedTimestamp: now,
            };
            saveFileMessagePromises.push(putJson(`${PATHS.fileMessages}/${fm.id}.json`, metadataPayload));
        }
    }

    for (let i = 0; i < saveFileMessagePromises.length; i += BATCH_SIZE) {
        await Promise.all(saveFileMessagePromises.slice(i, i + BATCH_SIZE));
    }

    const {
        id,
        protagonistIds,
        participants,
        contexts,
        locations,
        audioTracks,
        transports,
        events,
        interactionHistories,
        locationHistories: _locationHistories,
        transportHistories: _transportHistories,
        fileHistories: _fileHistories,
        numberOfMessages: _numberOfMessages,
        scenes,
        parentInteractionDataId,
        parentMessageId,
        profile,
        ...rawInteractionData
    } = interactionData;

    const rawHistories: Record<string, string[]> = {};
    for (const [locId, messages] of Object.entries(interactionHistories || {})) {
        rawHistories[locId] = messages.map(m => m.id);
    }

    const payload: RawInteractionData = {
        ...rawInteractionData,
        protagonistIds: protagonistIds || [],
        participantIds: (participants || []).map(p => p.id),
        contextIds: (contexts || []).map(i => i.id),
        locationIds: (locations || []).map(l => l.id),
        audioTrackIds: (audioTracks || []).map(t => t.id),
        transportIds: (transports || []).map(t => t.id),
        eventIds: (events || []).map(e => e.id),
        interactionHistories: rawHistories,
        locationHistories: rawLocationHistories,
        transportHistories: rawTransportHistories,
        fileHistories: rawFileHistories,
        scenes: scenes || {},
        parentInteractionDataId: parentInteractionDataId || null,
        parentMessageId: parentMessageId || null,
        profileId: profile?.id,
        worldIds: interactionData.worldIds || [],
        lastUpdatedTimestamp: now,
    };

    await putJson(`${PATHS.interactionData}/${id}.json`, payload);
    await updateManifest('interactionData', id, 'add');
}

export async function deleteRawInteractionData(id: string): Promise<void> {
    deletedDemoIds.add(id);
    try {
        await deleteResource(`${PATHS.kvCaches}/${id}`);
    } catch (e) {
        console.warn('KV cache cleanup failed', e);
    }
    await deleteResource(`${PATHS.interactionData}/${id}.json`);
    await updateManifest('interactionData', id, 'remove');
}

// =============================================================================
// ENTITY FOLDER REPOSITORY (UNIFIED)
// =============================================================================

const entityFolderRepo = createRepository<EntityFolder, RawEntityFolder>({
    entityKey: 'entityFolders',
    getDemoItems: () => getDemoData().entityFolders,
    hydrate: (raw, id) => hydrateEntity<EntityFolder, RawEntityFolder>(raw, id, {
        name: 'Untitled Folder',
        entityType: 'character',
        itemIds: [],
    }),
});

export const loadRawEntityFolderManifest = entityFolderRepo.loadManifest;
export const loadRawEntityFolder = entityFolderRepo.loadRaw;
export const loadAllRawEntityFolders = entityFolderRepo.loadAll;
export const saveRawEntityFolder = entityFolderRepo.save;
export const deleteRawEntityFolder = entityFolderRepo.remove;

// =============================================================================
// SINGLETON REPOSITORIES
// =============================================================================

export async function loadInterjectableActions(): Promise<InterjectableActions> {
    const actions = await fetchJson<InterjectableActions>(ACTIONS_PATH);
    return actions && Object.keys(actions).length > 0 ? actions : defaultActions;
}

export async function saveInterjectableActions(actions: InterjectableActions): Promise<void> {
    await putJson(ACTIONS_PATH, actions);
}

export async function loadRawModelUsageData(): Promise<ModelUsageData | null> {
    const raw = await fetchJson<RawModelUsageData>(MODEL_USAGE_DATA_PATH);
    if (!raw) return null;
    try {
        const languageModelStrategy = raw.languageModelStrategyId
            ? await loadRawLanguageModelStrategy(raw.languageModelStrategyId)
            : null;
        if (!languageModelStrategy) return null;

        const textToSpeechModelStrategy = raw.textToSpeechModelStrategyId
            ? (await loadRawTextToSpeechModelStrategy(raw.textToSpeechModelStrategyId)) ?? undefined
            : undefined;
        const speechToTextModelStrategy = raw.speechToTextModelStrategyId
            ? (await loadRawSpeechToTextModelStrategy(raw.speechToTextModelStrategyId)) ?? undefined
            : undefined;
        const imageGenerationModelStrategy = raw.imageGenerationModelStrategyId
            ? (await loadRawImageGenerationModelStrategy(raw.imageGenerationModelStrategyId)) ?? undefined
            : undefined;
        const videoGenerationModelStrategy = raw.videoGenerationModelStrategyId
            ? (await loadRawVideoGenerationModelStrategy(raw.videoGenerationModelStrategyId)) ?? undefined
            : undefined;
        const decisionModelStrategy = raw.decisionModelStrategyId
            ? (await loadRawDecisionModelStrategy(raw.decisionModelStrategyId)) ?? undefined
            : undefined;

        const {
            languageModelStrategyId: _lmStrategyId,
            textToSpeechModelStrategyId: _ttsStrategyId,
            speechToTextModelStrategyId: _sttStrategyId,
            imageGenerationModelStrategyId: _imgStrategyId,
            videoGenerationModelStrategyId: _vidStrategyId,
            decisionModelStrategyId: _decStrategyId,
            ...rawFields
        } = raw;

        return hydrateEntity<ModelUsageData, typeof rawFields>(rawFields as any, raw.id || 'global-model-usage-data', {
            name: 'Global Model Usage Data',
            description: 'Persistent runtime model usage tracking',
            resetDuration: 0,
            lastResetTimestamp: Date.now(),
            averageLatencyMsExponentialMovingAverageSmoothing: 0.2,
            averageLatencyMsPerTokenExponentialMovingAverageSmoothing: 0.2,
            averageTimeToFirstTokenExponentialMovingAverageSmoothing: 0.2,
            totalLanguageModelBudgetSpent: 0,
            languageModelLastUsedTimestamps: {},
            languageModelLastQuotaHitTimeStamps: {},
            languageModelLastErrorHitTimeStamps: {},
            languageModelUsedCount: {},
            languageModelRegenerationCount: {},
            languageModelCensorshipHitCount: {},
            languageModelBrokenCount: {},
            languageModelQuotaHitCount: {},
            languageModelErrorHitCount: {},
            languageModelBudgetSpent: {},
            languageModelAverageLatencyMsPerToken: {},
            languageModelAverageTimeToFirstToken: {},
            languageModelTotalSessionDuration: {},
            totalTextToSpeechModelBudgetSpent: 0,
            textToSpeechModelLastUsedTimestamps: {},
            textToSpeechModelLastQuotaHitTimeStamps: {},
            textToSpeechModelLastErrorHitTimeStamps: {},
            textToSpeechModelUsedCount: {},
            textToSpeechModelRegenerationCount: {},
            textToSpeechModelCensorshipHitCount: {},
            textToSpeechModelBrokenCount: {},
            textToSpeechModelQuotaHitCount: {},
            textToSpeechModelErrorHitCount: {},
            textToSpeechModelBudgetSpent: {},
            textToSpeechModelAverageLatencyMs: {},
            textToSpeechModelTotalSessionDuration: {},
            totalSpeechToTextModelBudgetSpent: 0,
            speechToTextModelLastUsedTimestamps: {},
            speechToTextModelLastQuotaHitTimeStamps: {},
            speechToTextModelLastErrorHitTimeStamps: {},
            speechToTextModelUsedCount: {},
            speechToTextModelRegenerationCount: {},
            speechToTextModelCensorshipHitCount: {},
            speechToTextModelBrokenCount: {},
            speechToTextModelQuotaHitCount: {},
            speechToTextModelErrorHitCount: {},
            speechToTextModelBudgetSpent: {},
            speechToTextModelAverageLatencyMs: {},
            speechToTextModelTotalSessionDuration: {},
            totalImageGenerationModelBudgetSpent: 0,
            imageGenerationModelLastUsedTimestamps: {},
            imageGenerationModelLastQuotaHitTimeStamps: {},
            imageGenerationModelLastErrorHitTimeStamps: {},
            imageGenerationModelUsedCount: {},
            imageGenerationModelRegenerationCount: {},
            imageGenerationModelCensorshipHitCount: {},
            imageGenerationModelBrokenCount: {},
            imageGenerationModelQuotaHitCount: {},
            imageGenerationModelErrorHitCount: {},
            imageGenerationModelBudgetSpent: {},
            imageGenerationModelAverageLatencyMs: {},
            imageGenerationModelTotalSessionDuration: {},
            totalVideoGenerationModelBudgetSpent: 0,
            videoGenerationModelLastUsedTimestamps: {},
            videoGenerationModelLastQuotaHitTimeStamps: {},
            videoGenerationModelLastErrorHitTimeStamps: {},
            videoGenerationModelUsedCount: {},
            videoGenerationModelRegenerationCount: {},
            videoGenerationModelCensorshipHitCount: {},
            videoGenerationModelBrokenCount: {},
            videoGenerationModelQuotaHitCount: {},
            videoGenerationModelErrorHitCount: {},
            videoGenerationModelBudgetSpent: {},
            videoGenerationModelAverageLatencyMs: {},
            videoGenerationModelTotalSessionDuration: {},
            totalDecisionModelBudgetSpent: 0,
            decisionModelLastUsedTimestamps: {},
            decisionModelLastQuotaHitTimeStamps: {},
            decisionModelLastErrorHitTimeStamps: {},
            decisionModelUsedCount: {},
            decisionModelRegenerationCount: {},
            decisionModelCensorshipHitCount: {},
            decisionModelBrokenCount: {},
            decisionModelQuotaHitCount: {},
            decisionModelErrorHitCount: {},
            decisionModelBudgetSpent: {},
            decisionModelAverageLatencyMsPerToken: {},
            decisionModelAverageTimeToFirstToken: {},
            decisionModelTotalSessionDuration: {},
        }, {
            languageModelStrategy: () => languageModelStrategy,
            textToSpeechModelStrategy: () => textToSpeechModelStrategy,
            speechToTextModelStrategy: () => speechToTextModelStrategy,
            imageGenerationModelStrategy: () => imageGenerationModelStrategy,
            videoGenerationModelStrategy: () => videoGenerationModelStrategy,
            decisionModelStrategy: () => decisionModelStrategy,
            totalLanguageModelBudgetSpent: (r) => r.totalLanguageModelBudgetSpent ?? 0,
            languageModelLastUsedTimestamps: (r) => r.languageModelLastUsedTimestamps ?? {},
            languageModelLastQuotaHitTimeStamps: (r) => r.languageModelLastQuotaHitTimeStamps ?? {},
            languageModelLastErrorHitTimeStamps: (r) => r.languageModelLastErrorHitTimeStamps ?? {},
            languageModelUsedCount: (r) => r.languageModelUsedCount ?? {},
            languageModelRegenerationCount: (r) => r.languageModelRegenerationCount ?? {},
            languageModelCensorshipHitCount: (r) => r.languageModelCensorshipHitCount ?? {},
            languageModelBrokenCount: (r) => r.languageModelBrokenCount ?? {},
            languageModelQuotaHitCount: (r) => r.languageModelQuotaHitCount ?? {},
            languageModelErrorHitCount: (r) => r.languageModelErrorHitCount ?? {},
            languageModelBudgetSpent: (r) => r.languageModelBudgetSpent ?? {},
            languageModelAverageLatencyMsPerToken: (r) => r.languageModelAverageLatencyMsPerToken ?? {},
            languageModelAverageTimeToFirstToken: (r) => r.languageModelAverageTimeToFirstToken ?? {},
            languageModelTotalSessionDuration: (r) => r.languageModelTotalSessionDuration ?? {},
            totalTextToSpeechModelBudgetSpent: (r) => r.totalTextToSpeechModelBudgetSpent ?? 0,
            textToSpeechModelLastUsedTimestamps: (r) => r.textToSpeechModelLastUsedTimestamps ?? {},
            textToSpeechModelLastQuotaHitTimeStamps: (r) => r.textToSpeechModelLastQuotaHitTimeStamps ?? {},
            textToSpeechModelLastErrorHitTimeStamps: (r) => r.textToSpeechModelLastErrorHitTimeStamps ?? {},
            textToSpeechModelUsedCount: (r) => r.textToSpeechModelUsedCount ?? {},
            textToSpeechModelRegenerationCount: (r) => r.textToSpeechModelRegenerationCount ?? {},
            textToSpeechModelCensorshipHitCount: (r) => r.textToSpeechModelCensorshipHitCount ?? {},
            textToSpeechModelBrokenCount: (r) => r.textToSpeechModelBrokenCount ?? {},
            textToSpeechModelQuotaHitCount: (r) => r.textToSpeechModelQuotaHitCount ?? {},
            textToSpeechModelErrorHitCount: (r) => r.textToSpeechModelErrorHitCount ?? {},
            textToSpeechModelBudgetSpent: (r) => r.textToSpeechModelBudgetSpent ?? {},
            textToSpeechModelAverageLatencyMs: (r) => r.textToSpeechModelAverageLatencyMs ?? {},
            textToSpeechModelTotalSessionDuration: (r) => r.textToSpeechModelTotalSessionDuration ?? {},
            totalSpeechToTextModelBudgetSpent: (r) => r.totalSpeechToTextModelBudgetSpent ?? 0,
            speechToTextModelLastUsedTimestamps: (r) => r.speechToTextModelLastUsedTimestamps ?? {},
            speechToTextModelLastQuotaHitTimeStamps: (r) => r.speechToTextModelLastQuotaHitTimeStamps ?? {},
            speechToTextModelLastErrorHitTimeStamps: (r) => r.speechToTextModelLastErrorHitTimeStamps ?? {},
            speechToTextModelUsedCount: (r) => r.speechToTextModelUsedCount ?? {},
            speechToTextModelRegenerationCount: (r) => r.speechToTextModelRegenerationCount ?? {},
            speechToTextModelCensorshipHitCount: (r) => r.speechToTextModelCensorshipHitCount ?? {},
            speechToTextModelBrokenCount: (r) => r.speechToTextModelBrokenCount ?? {},
            speechToTextModelQuotaHitCount: (r) => r.speechToTextModelQuotaHitCount ?? {},
            speechToTextModelErrorHitCount: (r) => r.speechToTextModelErrorHitCount ?? {},
            speechToTextModelBudgetSpent: (r) => r.speechToTextModelBudgetSpent ?? {},
            speechToTextModelAverageLatencyMs: (r) => r.speechToTextModelAverageLatencyMs ?? {},
            speechToTextModelTotalSessionDuration: (r) => r.speechToTextModelTotalSessionDuration ?? {},
            totalImageGenerationModelBudgetSpent: (r) => r.totalImageGenerationModelBudgetSpent ?? 0,
            imageGenerationModelLastUsedTimestamps: (r) => r.imageGenerationModelLastUsedTimestamps ?? {},
            imageGenerationModelLastQuotaHitTimeStamps: (r) => r.imageGenerationModelLastQuotaHitTimeStamps ?? {},
            imageGenerationModelLastErrorHitTimeStamps: (r) => r.imageGenerationModelLastErrorHitTimeStamps ?? {},
            imageGenerationModelUsedCount: (r) => r.imageGenerationModelUsedCount ?? {},
            imageGenerationModelRegenerationCount: (r) => r.imageGenerationModelRegenerationCount ?? {},
            imageGenerationModelCensorshipHitCount: (r) => r.imageGenerationModelCensorshipHitCount ?? {},
            imageGenerationModelBrokenCount: (r) => r.imageGenerationModelBrokenCount ?? {},
            imageGenerationModelQuotaHitCount: (r) => r.imageGenerationModelQuotaHitCount ?? {},
            imageGenerationModelErrorHitCount: (r) => r.imageGenerationModelErrorHitCount ?? {},
            imageGenerationModelBudgetSpent: (r) => r.imageGenerationModelBudgetSpent ?? {},
            imageGenerationModelAverageLatencyMs: (r) => r.imageGenerationModelAverageLatencyMs ?? {},
            imageGenerationModelTotalSessionDuration: (r) => r.imageGenerationModelTotalSessionDuration ?? {},
            totalVideoGenerationModelBudgetSpent: (r) => r.totalVideoGenerationModelBudgetSpent ?? 0,
            videoGenerationModelLastUsedTimestamps: (r) => r.videoGenerationModelLastUsedTimestamps ?? {},
            videoGenerationModelLastQuotaHitTimeStamps: (r) => r.videoGenerationModelLastQuotaHitTimeStamps ?? {},
            videoGenerationModelLastErrorHitTimeStamps: (r) => r.videoGenerationModelLastErrorHitTimeStamps ?? {},
            videoGenerationModelUsedCount: (r) => r.videoGenerationModelUsedCount ?? {},
            videoGenerationModelRegenerationCount: (r) => r.videoGenerationModelRegenerationCount ?? {},
            videoGenerationModelCensorshipHitCount: (r) => r.videoGenerationModelCensorshipHitCount ?? {},
            videoGenerationModelBrokenCount: (r) => r.videoGenerationModelBrokenCount ?? {},
            videoGenerationModelQuotaHitCount: (r) => r.videoGenerationModelQuotaHitCount ?? {},
            videoGenerationModelErrorHitCount: (r) => r.videoGenerationModelErrorHitCount ?? {},
            videoGenerationModelBudgetSpent: (r) => r.videoGenerationModelBudgetSpent ?? {},
            videoGenerationModelAverageLatencyMs: (r) => r.videoGenerationModelAverageLatencyMs ?? {},
            videoGenerationModelTotalSessionDuration: (r) => r.videoGenerationModelTotalSessionDuration ?? {},
            totalDecisionModelBudgetSpent: (r) => r.totalDecisionModelBudgetSpent ?? 0,
            decisionModelLastUsedTimestamps: (r) => r.decisionModelLastUsedTimestamps ?? {},
            decisionModelLastQuotaHitTimeStamps: (r) => r.decisionModelLastQuotaHitTimeStamps ?? {},
            decisionModelLastErrorHitTimeStamps: (r) => r.decisionModelLastErrorHitTimeStamps ?? {},
            decisionModelUsedCount: (r) => r.decisionModelUsedCount ?? {},
            decisionModelRegenerationCount: (r) => r.decisionModelRegenerationCount ?? {},
            decisionModelCensorshipHitCount: (r) => r.decisionModelCensorshipHitCount ?? {},
            decisionModelBrokenCount: (r) => r.decisionModelBrokenCount ?? {},
            decisionModelQuotaHitCount: (r) => r.decisionModelQuotaHitCount ?? {},
            decisionModelErrorHitCount: (r) => r.decisionModelErrorHitCount ?? {},
            decisionModelBudgetSpent: (r) => r.decisionModelBudgetSpent ?? {},
            decisionModelAverageLatencyMsPerToken: (r) => r.decisionModelAverageLatencyMsPerToken ?? {},
            decisionModelAverageTimeToFirstToken: (r) => r.decisionModelAverageTimeToFirstToken ?? {},
            decisionModelTotalSessionDuration: (r) => r.decisionModelTotalSessionDuration ?? {},
        });
    } catch (e) {
        console.warn('Failed to load model usage data:', e);
        return null;
    }
}

export async function saveRawModelUsageData(data: ModelUsageData): Promise<void> {
    const payload: RawModelUsageData = {
        id: data.id,
        name: data.name,
        description: data.description,
        resetDuration: data.resetDuration,
        lastResetTimestamp: data.lastResetTimestamp,
        averageLatencyMsExponentialMovingAverageSmoothing: data.averageLatencyMsExponentialMovingAverageSmoothing,
        averageLatencyMsPerTokenExponentialMovingAverageSmoothing: data.averageLatencyMsPerTokenExponentialMovingAverageSmoothing,
        averageTimeToFirstTokenExponentialMovingAverageSmoothing: data.averageTimeToFirstTokenExponentialMovingAverageSmoothing,
        totalLanguageModelBudgetSpent: data.totalLanguageModelBudgetSpent,
        languageModelStrategyId: data.languageModelStrategy.id,
        languageModelLastUsedTimestamps: data.languageModelLastUsedTimestamps,
        languageModelLastQuotaHitTimeStamps: data.languageModelLastQuotaHitTimeStamps,
        languageModelLastErrorHitTimeStamps: data.languageModelLastErrorHitTimeStamps,
        languageModelUsedCount: data.languageModelUsedCount,
        languageModelRegenerationCount: data.languageModelRegenerationCount,
        languageModelCensorshipHitCount: data.languageModelCensorshipHitCount,
        languageModelBrokenCount: data.languageModelBrokenCount,
        languageModelQuotaHitCount: data.languageModelQuotaHitCount,
        languageModelErrorHitCount: data.languageModelErrorHitCount,
        languageModelBudgetSpent: data.languageModelBudgetSpent,
        languageModelAverageLatencyMsPerToken: data.languageModelAverageLatencyMsPerToken,
        languageModelAverageTimeToFirstToken: data.languageModelAverageTimeToFirstToken,
        languageModelTotalSessionDuration: data.languageModelTotalSessionDuration,
        totalTextToSpeechModelBudgetSpent: data.totalTextToSpeechModelBudgetSpent,
        textToSpeechModelStrategyId: data.textToSpeechModelStrategy?.id,
        textToSpeechModelLastUsedTimestamps: data.textToSpeechModelLastUsedTimestamps,
        textToSpeechModelLastQuotaHitTimeStamps: data.textToSpeechModelLastQuotaHitTimeStamps,
        textToSpeechModelLastErrorHitTimeStamps: data.textToSpeechModelLastErrorHitTimeStamps,
        textToSpeechModelUsedCount: data.textToSpeechModelUsedCount,
        textToSpeechModelRegenerationCount: data.textToSpeechModelRegenerationCount,
        textToSpeechModelCensorshipHitCount: data.textToSpeechModelCensorshipHitCount,
        textToSpeechModelBrokenCount: data.textToSpeechModelBrokenCount,
        textToSpeechModelQuotaHitCount: data.textToSpeechModelQuotaHitCount,
        textToSpeechModelErrorHitCount: data.textToSpeechModelErrorHitCount,
        textToSpeechModelBudgetSpent: data.textToSpeechModelBudgetSpent,
        textToSpeechModelAverageLatencyMs: data.textToSpeechModelAverageLatencyMs,
        textToSpeechModelTotalSessionDuration: data.textToSpeechModelTotalSessionDuration,
        totalSpeechToTextModelBudgetSpent: data.totalSpeechToTextModelBudgetSpent,
        speechToTextModelStrategyId: data.speechToTextModelStrategy?.id,
        speechToTextModelLastUsedTimestamps: data.speechToTextModelLastUsedTimestamps,
        speechToTextModelLastQuotaHitTimeStamps: data.speechToTextModelLastQuotaHitTimeStamps,
        speechToTextModelLastErrorHitTimeStamps: data.speechToTextModelLastErrorHitTimeStamps,
        speechToTextModelUsedCount: data.speechToTextModelUsedCount,
        speechToTextModelRegenerationCount: data.speechToTextModelRegenerationCount,
        speechToTextModelCensorshipHitCount: data.speechToTextModelCensorshipHitCount,
        speechToTextModelBrokenCount: data.speechToTextModelBrokenCount,
        speechToTextModelQuotaHitCount: data.speechToTextModelQuotaHitCount,
        speechToTextModelErrorHitCount: data.speechToTextModelErrorHitCount,
        speechToTextModelBudgetSpent: data.speechToTextModelBudgetSpent,
        speechToTextModelAverageLatencyMs: data.speechToTextModelAverageLatencyMs,
        speechToTextModelTotalSessionDuration: data.speechToTextModelTotalSessionDuration,
        totalImageGenerationModelBudgetSpent: data.totalImageGenerationModelBudgetSpent,
        imageGenerationModelStrategyId: data.imageGenerationModelStrategy?.id,
        imageGenerationModelLastUsedTimestamps: data.imageGenerationModelLastUsedTimestamps,
        imageGenerationModelLastQuotaHitTimeStamps: data.imageGenerationModelLastQuotaHitTimeStamps,
        imageGenerationModelLastErrorHitTimeStamps: data.imageGenerationModelLastErrorHitTimeStamps,
        imageGenerationModelUsedCount: data.imageGenerationModelUsedCount,
        imageGenerationModelRegenerationCount: data.imageGenerationModelRegenerationCount,
        imageGenerationModelCensorshipHitCount: data.imageGenerationModelCensorshipHitCount,
        imageGenerationModelBrokenCount: data.imageGenerationModelBrokenCount,
        imageGenerationModelQuotaHitCount: data.imageGenerationModelQuotaHitCount,
        imageGenerationModelErrorHitCount: data.imageGenerationModelErrorHitCount,
        imageGenerationModelBudgetSpent: data.imageGenerationModelBudgetSpent,
        imageGenerationModelAverageLatencyMs: data.imageGenerationModelAverageLatencyMs,
        imageGenerationModelTotalSessionDuration: data.imageGenerationModelTotalSessionDuration,
        totalVideoGenerationModelBudgetSpent: data.totalVideoGenerationModelBudgetSpent,
        videoGenerationModelStrategyId: data.videoGenerationModelStrategy?.id,
        videoGenerationModelLastUsedTimestamps: data.videoGenerationModelLastUsedTimestamps,
        videoGenerationModelLastQuotaHitTimeStamps: data.videoGenerationModelLastQuotaHitTimeStamps,
        videoGenerationModelLastErrorHitTimeStamps: data.videoGenerationModelLastErrorHitTimeStamps,
        videoGenerationModelUsedCount: data.videoGenerationModelUsedCount,
        videoGenerationModelRegenerationCount: data.videoGenerationModelRegenerationCount,
        videoGenerationModelCensorshipHitCount: data.videoGenerationModelCensorshipHitCount,
        videoGenerationModelBrokenCount: data.videoGenerationModelBrokenCount,
        videoGenerationModelQuotaHitCount: data.videoGenerationModelQuotaHitCount,
        videoGenerationModelErrorHitCount: data.videoGenerationModelErrorHitCount,
        videoGenerationModelBudgetSpent: data.videoGenerationModelBudgetSpent,
        videoGenerationModelAverageLatencyMs: data.videoGenerationModelAverageLatencyMs,
        videoGenerationModelTotalSessionDuration: data.videoGenerationModelTotalSessionDuration,
        totalDecisionModelBudgetSpent: data.totalDecisionModelBudgetSpent,
        decisionModelStrategyId: data.decisionModelStrategy?.id,
        decisionModelLastUsedTimestamps: data.decisionModelLastUsedTimestamps,
        decisionModelLastQuotaHitTimeStamps: data.decisionModelLastQuotaHitTimeStamps,
        decisionModelLastErrorHitTimeStamps: data.decisionModelLastErrorHitTimeStamps,
        decisionModelUsedCount: data.decisionModelUsedCount,
        decisionModelRegenerationCount: data.decisionModelRegenerationCount,
        decisionModelCensorshipHitCount: data.decisionModelCensorshipHitCount,
        decisionModelBrokenCount: data.decisionModelBrokenCount,
        decisionModelQuotaHitCount: data.decisionModelQuotaHitCount,
        decisionModelErrorHitCount: data.decisionModelErrorHitCount,
        decisionModelBudgetSpent: data.decisionModelBudgetSpent,
        decisionModelAverageLatencyMsPerToken: data.decisionModelAverageLatencyMsPerToken,
        decisionModelAverageTimeToFirstToken: data.decisionModelAverageTimeToFirstToken,
        decisionModelTotalSessionDuration: data.decisionModelTotalSessionDuration,
        firstCreatedTimestamp: data.firstCreatedTimestamp,
        lastUpdatedTimestamp: Date.now(),
    };
    await putJson(MODEL_USAGE_DATA_PATH, payload);
}

// =============================================================================
// IMAGE & VOICE HELPERS
// =============================================================================

export function getCharacterImageUrl(characterId: string, characterExpression: string): string | null {
    return getURL('characterImages', characterId, characterExpression);
}

export async function getCharacterImageUrlWithFallBack(characterId: string, characterExpression?: string): Promise<string | null> {
    const effectiveExpression = characterExpression || 'neutral';
    const characterImageUrl = getCharacterImageUrl(characterId, effectiveExpression);
    if (characterImageUrl) {
        if (characterImageUrl.startsWith('data:')) return characterImageUrl;
        try {
            const response = await fetch(characterImageUrl, { method: 'HEAD' });
            if (response.ok) return characterImageUrl;
        } catch {
            // File doesn't exist or network error
        }
    }
    if (effectiveExpression !== 'neutral') {
        const neutralUrl = getCharacterImageUrl(characterId, 'neutral');
        if (neutralUrl) {
            if (neutralUrl.startsWith('data:')) return neutralUrl;
            try {
                const response = await fetch(neutralUrl, { method: 'HEAD' });
                if (response.ok) return neutralUrl;
            } catch {
                // Neutral doesn't exist either
            }
        }
    }
    return null;
}

export async function uploadCharacterImage(characterId: string, file: File): Promise<string> {
    return upload('characterImages', characterId, file);
}

export async function cloneCharacterImage(sourceCharacterId: string, targetCharacterId: string, characterExpression: string): Promise<string | null> {
    const sourceImageUrl = getCharacterImageUrl(sourceCharacterId, characterExpression);
    if (!sourceImageUrl) return null;
    const filename = characterExpression
        ? (characterExpression.includes('.') ? characterExpression : `${characterExpression}.png`)
        : `clone-${targetCharacterId}.png`;
    const file = await urlToFile(sourceImageUrl, filename);
    if (!file) return null;
    return uploadCharacterImage(targetCharacterId, file);
}

export function getCharacterVoiceURL(characterId: string, voiceId: string | undefined): string | null {
    if (!voiceId) return null;
    return getURL('characterVoices', characterId, voiceId);
}

export async function uploadCharacterVoice(characterId: string, file: File, voiceId?: string): Promise<string> {
    const targetFilename = resolveVoiceFilename(file, voiceId);
    return upload('characterVoices', characterId, file, targetFilename);
}

export async function cloneCharacterVoice(
    sourceCharacterId: string,
    targetCharacterId: string,
    voiceId: string,
    targetVoiceId?: string,
): Promise<string | null> {
    const sourceVoiceUrl = getCharacterVoiceURL(sourceCharacterId, voiceId);
    if (!sourceVoiceUrl) return null;
    const filename = targetVoiceId || voiceId || `voice-${targetCharacterId}.wav`;
    const file = await urlToFile(sourceVoiceUrl, filename);
    if (!file) return null;
    return uploadCharacterVoice(targetCharacterId, file, targetVoiceId || voiceId);
}

export async function deleteCharacterVoice(characterId: string, voiceId: string): Promise<void> {
    if (!characterId || !voiceId) return;
    await deleteResource(`${PATHS.characterVoices}/${characterId}/${voiceId}`);
}

export function getContextImageUrl(contextId: string, imageFilename: string | undefined): string | null {
    if (!imageFilename) return null;
    return getURL('contextImages', contextId, imageFilename);
}

export async function uploadContextImage(contextId: string, file: File): Promise<string> {
    return upload('contextImages', contextId, file);
}

export async function cloneContextImage(sourceContextId: string, targetContextId: string, imageFilename: string): Promise<string | null> {
    const sourceImageUrl = getContextImageUrl(sourceContextId, imageFilename);
    if (!sourceImageUrl) return null;
    const filename = imageFilename || `${targetContextId}.png`;
    const file = await urlToFile(sourceImageUrl, filename);
    if (!file) return null;
    return uploadContextImage(targetContextId, file);
}

export function getLocationImageUrl(locationId: string, imageFilename: string | undefined): string | null {
    if (!imageFilename) return null;
    return getURL('locationImages', locationId, imageFilename);
}

export async function uploadLocationImage(locationId: string, file: File): Promise<string> {
    return upload('locationImages', locationId, file);
}

export async function cloneLocationImage(sourceLocationId: string, targetLocationId: string, imageFilename: string): Promise<string | null> {
    const sourceImageUrl = getLocationImageUrl(sourceLocationId, imageFilename);
    if (!sourceImageUrl) return null;
    const filename = imageFilename || `${targetLocationId}.png`;
    const file = await urlToFile(sourceImageUrl, filename);
    if (!file) return null;
    return uploadLocationImage(targetLocationId, file);
}

export function getAudioTrackUrl(audioTrackId: string, audioFilename: string | undefined): string | null {
    if (!audioFilename) return null;
    return getURL('audioTrackAudios', audioTrackId, audioFilename);
}

export async function uploadAudioTrack(audioTrackId: string, file: File): Promise<string> {
    return upload('audioTrackAudios', audioTrackId, file);
}

export async function cloneAudioTrack(sourceAudioTrackId: string, targetAudioTrackId: string, audioFilename: string): Promise<string | null> {
    const sourceAudioUrl = getAudioTrackUrl(sourceAudioTrackId, audioFilename);
    if (!sourceAudioUrl) return null;
    const filename = audioFilename || `${targetAudioTrackId}.mp3`;
    const file = await urlToFile(sourceAudioUrl, filename);
    if (!file) return null;
    return uploadAudioTrack(targetAudioTrackId, file);
}

export function getTransportImageUrl(transportId: string, imageFilename: string | undefined): string | null {
    if (!imageFilename) return null;
    return getURL('transportImages', transportId, imageFilename);
}

export async function uploadTransportImage(transportId: string, file: File): Promise<string> {
    return upload('transportImages', transportId, file);
}

export async function cloneTransportImage(sourceTransportId: string, targetTransportId: string, imageFilename: string): Promise<string | null> {
    const sourceImageUrl = getTransportImageUrl(sourceTransportId, imageFilename);
    if (!sourceImageUrl) return null;
    const filename = imageFilename || `${targetTransportId}.png`;
    const file = await urlToFile(sourceImageUrl, filename);
    if (!file) return null;
    return uploadTransportImage(targetTransportId, file);
}

export function getEventImageUrl(eventId: string, imageFilename: string | undefined): string | null {
    if (!imageFilename) return null;
    return getURL('eventImages', eventId, imageFilename);
}

export async function uploadEventImage(eventId: string, file: File): Promise<string> {
    return upload('eventImages', eventId, file);
}

export async function cloneEventImage(sourceEventId: string, targetEventId: string, imageFilename: string): Promise<string | null> {
    const sourceImageUrl = getEventImageUrl(sourceEventId, imageFilename);
    if (!sourceImageUrl) return null;
    const filename = imageFilename || `${targetEventId}.png`;
    const file = await urlToFile(sourceImageUrl, filename);
    if (!file) return null;
    return uploadEventImage(targetEventId, file);
}

export function getPromptBlockImageUrl(promptBlockId: string, imageFilename: string | undefined): string | null {
    if (!imageFilename) return null;
    return getURL('promptBlockImages', promptBlockId, imageFilename);
}

export async function uploadPromptBlockImage(promptBlockId: string, file: File): Promise<string> {
    return upload('promptBlockImages', promptBlockId, file);
}

export async function clonePromptBlockImage(sourcePromptBlockId: string, targetPromptBlockId: string, imageFilename: string): Promise<string | null> {
    const sourceImageUrl = getPromptBlockImageUrl(sourcePromptBlockId, imageFilename);
    if (!sourceImageUrl) return null;
    const filename = imageFilename || `prompt-${targetPromptBlockId}.png`;
    const file = await urlToFile(sourceImageUrl, filename);
    if (!file) return null;
    return uploadPromptBlockImage(targetPromptBlockId, file);
}

// --- Scene Files ---

export function getSceneFileUrl(fileName: string): string {
    return getURL('sceneFiles', fileName) || '';
}

export async function uploadSceneFile(file: File): Promise<string> {
    return upload('sceneFiles', undefined, file);
}

export async function deleteSceneFile(fileName: string): Promise<void> {
    await deleteResource(`${PATHS.sceneFiles}/${fileName}`);
}

// --- Isolated Multiplayer Character Assets ---

export function getMultiplayerCharacterImageUrl(characterId: string, characterExpression?: string): string | null {
    return getURL('multiplayerCharacterImages', characterId, characterExpression || 'neutral');
}

export async function uploadMultiplayerCharacterImage(characterId: string, file: File): Promise<string> {
    return upload('multiplayerCharacterImages', characterId, file);
}

export async function cloneMultiplayerCharacterImage(sourceCharacterId: string, targetCharacterId: string, characterExpression: string): Promise<string | null> {
    const sourceImageUrl = getMultiplayerCharacterImageUrl(sourceCharacterId, characterExpression);
    if (!sourceImageUrl) return null;
    const filename = characterExpression
        ? (characterExpression.includes('.') ? characterExpression : `${characterExpression}.png`)
        : `clone-${targetCharacterId}.png`;
    const file = await urlToFile(sourceImageUrl, filename);
    if (!file) return null;
    return uploadMultiplayerCharacterImage(targetCharacterId, file);
}

export function getMultiplayerCharacterVoiceUrl(characterId: string, voiceId: string | undefined): string | null {
    if (!voiceId) return null;
    return getURL('multiplayerCharacterVoices', characterId, voiceId);
}

export async function uploadMultiplayerCharacterVoice(characterId: string, file: File, voiceId?: string): Promise<string> {
    const targetFilename = resolveVoiceFilename(file, voiceId);
    return upload('multiplayerCharacterVoices', characterId, file, targetFilename);
}

export async function cloneMultiplayerCharacterVoice(
    sourceCharacterId: string,
    targetCharacterId: string,
    voiceId: string,
    targetVoiceId?: string,
): Promise<string | null> {
    const sourceVoiceUrl = getMultiplayerCharacterVoiceUrl(sourceCharacterId, voiceId);
    if (!sourceVoiceUrl) return null;
    const filename = targetVoiceId || voiceId || `voice-${targetCharacterId}.wav`;
    const file = await urlToFile(sourceVoiceUrl, filename);
    if (!file) return null;
    return uploadMultiplayerCharacterVoice(targetCharacterId, file, targetVoiceId || voiceId);
}

export async function deleteMultiplayerCharacterVoice(characterId: string, voiceId: string): Promise<void> {
    if (!characterId || !voiceId) return;
    await deleteResource(`${PATHS.multiplayerCharacterVoices}/${characterId}/${voiceId}`);
}

export async function loadRawFactorizationMachine(name: string): Promise<FMSerialized | null> {
    return await fetchJson<FMSerialized>(`${PATHS.factorizationMachines}/${name}.json`);
}

export async function saveRawFactorizationMachine(name: string, data: FMSerialized): Promise<void> {
    await putJson(`${PATHS.factorizationMachines}/${name}.json`, data);
}

export async function deleteRawFactorizationMachine(name: string): Promise<void> {
    await deleteResource(`${PATHS.factorizationMachines}/${name}.json`);
}

// =============================================================================
// IN-MEMORY CACHE & DEBOUNCED SAVE QUEUE
// =============================================================================

class PreferencesCache {
    private cache = new Map<string, unknown>();

    get<T>(key: string): T | null {
        const entry = this.cache.get(key);
        if (entry === undefined) return null;
        return entry as T;
    }

    set<T>(key: string, data: T): void {
        this.cache.set(key, data);
    }

    delete(key: string): void {
        this.cache.delete(key);
    }

    clear(): void {
        this.cache.clear();
    }
}

const preferencesCache = new PreferencesCache();

class SaveQueue {
    private pendingSaves = new Map<
        string,
        { data: unknown; timer: ReturnType<typeof setTimeout> | null; saveFn: (data: unknown) => Promise<void> }
    >();
    private readonly DEBOUNCE_MS = 500;

    enqueue(key: string, data: unknown, saveFn: (data: unknown) => Promise<void>): void {
        const existing = this.pendingSaves.get(key);
        if (existing?.timer) {
            clearTimeout(existing.timer);
        }
        const timer = setTimeout(async () => {
            const pending = this.pendingSaves.get(key);
            if (pending) {
                this.pendingSaves.delete(key);
                try {
                    await pending.saveFn(pending.data);
                } catch (error) {
                    console.error(`Failed to save ${key}:`, error);
                }
            }
        }, this.DEBOUNCE_MS);
        this.pendingSaves.set(key, { data, timer, saveFn });
    }

    cancel(key: string): void {
        const existing = this.pendingSaves.get(key);
        if (existing?.timer) {
            clearTimeout(existing.timer);
        }
        this.pendingSaves.delete(key);
    }

    clear(): void {
        for (const [, pending] of this.pendingSaves) {
            if (pending.timer) clearTimeout(pending.timer);
        }
        this.pendingSaves.clear();
    }

    async flush(): Promise<void> {
        const promises: Promise<void>[] = [];
        for (const [, pending] of this.pendingSaves) {
            if (pending.timer) {
                clearTimeout(pending.timer);
                promises.push(pending.saveFn(pending.data));
            }
        }
        this.pendingSaves.clear();
        await Promise.all(promises);
    }
}

const saveQueue = new SaveQueue();

// =============================================================================
// PREFERENCES API HELPERS (Unified with Browser/IndexedDB Fallback)
// =============================================================================

async function fetchPreferences<T>(endpoint: string): Promise<T | null> {
    return await fetchJson<T>(`/user_data/${endpoint}.json`);
}

async function savePreferences<T>(endpoint: string, data: T): Promise<void> {
    await putJson(`/user_data/${endpoint}.json`, data);
}

async function deletePreferences(endpoint: string): Promise<void> {
    await deleteResource(`/user_data/${endpoint}.json`);
}

// =============================================================================
// SESSION PREFERENCES STORAGE (merges partial updates)
// =============================================================================

const SESSION_KEY = 'session_data';

export async function loadRawSessionData(): Promise<SessionData> {
    const cached = preferencesCache.get<SessionData>(SESSION_KEY);
    if (cached) return cached;
    const data = await fetchPreferences<SessionData>(SESSION_KEY);
    if (data) {
        preferencesCache.set(SESSION_KEY, data);
    }
    return data || {};
}

export async function saveRawSessionData(data: Partial<SessionData>): Promise<void> {
    const existing = preferencesCache.get<SessionData>(SESSION_KEY) ?? (await loadRawSessionData());
    const merged: SessionData = { ...existing, ...data };
    preferencesCache.set(SESSION_KEY, merged);
    saveQueue.enqueue(SESSION_KEY, merged, async (saveData) => {
        await savePreferences(SESSION_KEY, saveData as SessionData);
    });
}

export async function deleteSessionData(): Promise<void> {
    saveQueue.cancel(SESSION_KEY);
    preferencesCache.delete(SESSION_KEY);
    try {
        await deletePreferences(SESSION_KEY);
    } catch (error) {
        console.error('Failed to delete session data:', error);
    }
}

// =============================================================================
// MULTIPLAYER JOIN DATA STORAGE
// =============================================================================

const MULTIPLAYER_JOIN_KEY = 'multiplayer_join_data';

export async function loadRawMultiplayerJoinData(): Promise<MultiplayerJoinData> {
    const cached = preferencesCache.get<MultiplayerJoinData>(MULTIPLAYER_JOIN_KEY);
    if (cached) return cached;
    const data = await fetchPreferences<MultiplayerJoinData>(MULTIPLAYER_JOIN_KEY);
    if (data) {
        preferencesCache.set(MULTIPLAYER_JOIN_KEY, data);
    }
    return data || {};
}

export async function saveRawMultiplayerJoinData(data: MultiplayerJoinData): Promise<void> {
    preferencesCache.set(MULTIPLAYER_JOIN_KEY, data);
    saveQueue.enqueue(MULTIPLAYER_JOIN_KEY, data, async (saveData) => {
        await savePreferences(MULTIPLAYER_JOIN_KEY, saveData as MultiplayerJoinData);
    });
}

export async function deleteMultiplayerJoinData(): Promise<void> {
    saveQueue.cancel(MULTIPLAYER_JOIN_KEY);
    preferencesCache.delete(MULTIPLAYER_JOIN_KEY);
    try {
        await deletePreferences(MULTIPLAYER_JOIN_KEY);
    } catch (error) {
        console.error('Failed to delete multiplayer join data:', error);
    }
}

// =============================================================================
// ACTION FORMAT DATA STORAGE
// =============================================================================

const ACTION_FORMAT_KEY = 'action_format_data';

export async function loadActionFormatData(): Promise<ActionFormatData> {
    const cached = preferencesCache.get<ActionFormatData>(ACTION_FORMAT_KEY);
    if (cached) return cached;
    const data = await fetchPreferences<ActionFormatData>(ACTION_FORMAT_KEY);
    if (data) {
        preferencesCache.set(ACTION_FORMAT_KEY, data);
    }
    return data || {};
}

export async function saveActionFormatData(data: ActionFormatData): Promise<void> {
    preferencesCache.set(ACTION_FORMAT_KEY, data);
    saveQueue.enqueue(ACTION_FORMAT_KEY, data, async (saveData) => {
        await savePreferences(ACTION_FORMAT_KEY, saveData as ActionFormatData);
    });
}

export async function deleteActionFormatData(): Promise<void> {
    saveQueue.cancel(ACTION_FORMAT_KEY);
    preferencesCache.delete(ACTION_FORMAT_KEY);
    try {
        await deletePreferences(ACTION_FORMAT_KEY);
    } catch (error) {
        console.error('Failed to delete action format data:', error);
    }
}

// =============================================================================
// FORMAT PREFERENCES STORAGE (Bayesian Learning Data)
// =============================================================================

const FORMAT_PREFERENCES_KEY = 'format_preferences';

export async function loadRawFormatPreferences(): Promise<FormatPreferenceData | null> {
    const cached = preferencesCache.get<FormatPreferenceData>(FORMAT_PREFERENCES_KEY);
    if (cached) return cached;
    const data = await fetchPreferences<FormatPreferenceData>(FORMAT_PREFERENCES_KEY);
    if (data) {
        preferencesCache.set(FORMAT_PREFERENCES_KEY, data);
    }
    return data || null;
}

export async function saveRawFormatPreferences(data: FormatPreferenceData): Promise<void> {
    preferencesCache.set(FORMAT_PREFERENCES_KEY, data);
    saveQueue.enqueue(FORMAT_PREFERENCES_KEY, data, async (saveData) => {
        await savePreferences(FORMAT_PREFERENCES_KEY, saveData as FormatPreferenceData);
    });
}

export async function deleteFormatPreferences(): Promise<void> {
    saveQueue.cancel(FORMAT_PREFERENCES_KEY);
    preferencesCache.delete(FORMAT_PREFERENCES_KEY);
    try {
        await deletePreferences(FORMAT_PREFERENCES_KEY);
    } catch (error) {
        console.error('Failed to delete format preferences:', error);
    }
}

// =============================================================================
// TOOL PERMISSIONS STORAGE (User-Side Whitelist & Blacklist)
// =============================================================================

const TOOL_PERMISSIONS_KEY = 'tool_permissions';

export async function loadRawToolPermissions(): Promise<ToolPermissions> {
    const cached = preferencesCache.get<ToolPermissions>(TOOL_PERMISSIONS_KEY);
    if (cached) return cached;
    const data = await fetchPreferences<ToolPermissions>(TOOL_PERMISSIONS_KEY);
    if (data) {
        preferencesCache.set(TOOL_PERMISSIONS_KEY, data);
    }
    return data || {};
}

export async function saveRawToolPermissions(data: ToolPermissions): Promise<void> {
    preferencesCache.set(TOOL_PERMISSIONS_KEY, data);
    saveQueue.enqueue(TOOL_PERMISSIONS_KEY, data, async (saveData) => {
        await savePreferences(TOOL_PERMISSIONS_KEY, saveData as ToolPermissions);
    });
}

export async function deleteToolPermissions(): Promise<void> {
    saveQueue.cancel(TOOL_PERMISSIONS_KEY);
    preferencesCache.delete(TOOL_PERMISSIONS_KEY);
    try {
        await deletePreferences(TOOL_PERMISSIONS_KEY);
    } catch (error) {
        console.error('Failed to delete tool permissions:', error);
    }
}

// =============================================================================
// EXPORTED CACHE UTILITIES
// =============================================================================

export function clearPreferencesCache(): void {
    preferencesCache.clear();
}

export function clearSaveQueue(): void {
    saveQueue.clear();
}

export async function flushSaveQueue(): Promise<void> {
    await saveQueue.flush();
}