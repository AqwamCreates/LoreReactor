// src/frontend_src/utilities/importNormalization.ts
//
// Pure helpers that make hand-written / AI-generated JSON importable.
// They only act on data that did not come out of an export (invented IDs, entities embedded inside a
// world, prose or code fences around the JSON), so real exports and .lorepack archives pass through unchanged.

import { v4 as uuidv4 } from 'uuid';
import { UUID_REGEX } from './dataTypes';

type AnyRecord = Record<string, unknown>;

export function isPlainObject(value: unknown): value is AnyRecord {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Every top-level array an export file may contain. */
export const EXPORT_ARRAY_KEYS = [
    'chats', 'characters', 'contexts', 'locations', 'audioTracks', 'transports', 'events', 'worlds',
    'languageModels', 'textToSpeechModels', 'speechToTextModels', 'imageGenerationModels',
    'videoGenerationModels', 'decisionModels',
    'promptBlocks', 'tokenSamplers', 'stopPatterns', 'summarizers', 'retrievalConfigurations',
    'applicationProgrammingInterfaceKeyContainers',
    'profiles', 'languageModelStrategies', 'textToSpeechModelStrategies', 'speechToTextModelStrategies',
    'imageGenerationModelStrategies', 'videoGenerationModelStrategies', 'decisionModelStrategies',
    'accounts', 'multiplayerData', 'entityFolders', 'memories',
] as const;

// The schema wrapper ships unfilled slots as a comment-like string, e.g. "/* see _entitySchema */".
// An AI that leaves one untouched has not provided that entity type, so treat it as "no data".
export function isSchemaPlaceholder(value: unknown): boolean {
    return typeof value === 'string' && /^\s*\/\*[\s\S]*\*\/\s*$/.test(value);
}

/**
 * JSON.parse that tolerates what chat UIs add around JSON: a BOM, a ```json fence, or a sentence
 * before/after the object. Throws the most informative parse error if nothing parses.
 */
export function parseJsonLenient(text: string): unknown {
    const source = text.replace(/^\uFEFF/, '').trim();
    const candidates: string[] = [source];

    const fencedGreedy = source.match(/```(?:json)?\s*([\s\S]*)```/i);
    if (fencedGreedy) candidates.push(fencedGreedy[1].trim());
    const fencedFirst = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fencedFirst) candidates.push(fencedFirst[1].trim());

    const first = source.indexOf('{');
    const last = source.lastIndexOf('}');
    if (first !== -1 && last > first) candidates.push(source.slice(first, last + 1));

    let lastError: unknown;
    for (const candidate of candidates) {
        try {
            return JSON.parse(candidate);
        } catch (e) {
            lastError = e;
        }
    }
    throw lastError;
}

// ---------------------------------------------------------------------------------------------
// Worlds: the schema tab describes a *nested* world ({ world: { characters: [...], ... } }) but the
// importer stores flat arrays plus World records that only hold id lists. Convert nested -> flat.
// ---------------------------------------------------------------------------------------------

// [key inside the world, top-level array it belongs in, World id-list key (if World has one)]
const WORLD_EMBEDDED: Array<[string, string, string | undefined]> = [
    ['characters', 'characters', 'characterIds'],
    ['contexts', 'contexts', 'contextIds'],
    ['locations', 'locations', 'locationIds'],
    ['audioTracks', 'audioTracks', 'audioTrackIds'],
    ['transports', 'transports', 'transportIds'],
    ['events', 'events', 'eventIds'],
    ['promptBlocks', 'promptBlocks', undefined], // World has no promptBlockIds
    ['languageModelStrategies', 'languageModelStrategies', undefined],
];

function pushUniqueById(target: unknown[], item: AnyRecord): void {
    if (!target.some(existing => isPlainObject(existing) && existing.id === item.id)) target.push(item);
}

function promoteEmbeddedEntities(root: AnyRecord, world: AnyRecord): void {
    for (const [embeddedKey, topKey, idsKey] of WORLD_EMBEDDED) {
        const embedded = world[embeddedKey];
        if (!Array.isArray(embedded)) continue;
        if (!Array.isArray(root[topKey])) root[topKey] = [];
        const target = root[topKey] as unknown[];
        const linked: string[] = idsKey && Array.isArray(world[idsKey]) ? [...(world[idsKey] as string[])] : [];
        for (const item of embedded) {
            if (!isPlainObject(item)) continue;
            if (typeof item.id !== 'string' || !item.id) item.id = uuidv4();
            const id = item.id as string;
            pushUniqueById(target, item);
            if (idsKey && !linked.includes(id)) linked.push(id);
        }
        if (idsKey) world[idsKey] = linked;
        delete world[embeddedKey];
    }

    if (isPlainObject(world.profile)) {
        const profile = world.profile;
        if (typeof profile.id !== 'string' || !profile.id) profile.id = uuidv4();
        if (!Array.isArray(root.profiles)) root.profiles = [];
        pushUniqueById(root.profiles as unknown[], profile);
        if (typeof world.profileId !== 'string' || !world.profileId) world.profileId = profile.id;
        delete world.profile;
    }
}

/**
 * The schema tab describes profiles as one top-level "profile" object, but the importer reads a "profiles"
 * array (so a "profile" object used to be ignored without any message). Accept both. No-op for real exports.
 */
export function promoteSingularProfile(root: AnyRecord): void {
    const single = root.profile;
    const items = isPlainObject(single) ? [single] : Array.isArray(single) ? single : null;
    if (!items) return;
    if (!Array.isArray(root.profiles)) root.profiles = [];
    for (const item of items) {
        if (!isPlainObject(item)) continue;
        if (typeof item.id !== 'string' || !item.id) item.id = uuidv4();
        pushUniqueById(root.profiles as unknown[], item);
    }
    delete root.profile;
}

/** Handles both `{ "world": {...nested...} }` and `{ "worlds": [ {...nested...} ] }`. No-op for real exports. */
export function flattenEmbeddedWorlds(root: AnyRecord): void {
    if (isPlainObject(root.world)) {
        const world = root.world;
        delete root.world;
        if (typeof world.id !== 'string' || !world.id) world.id = uuidv4();
        promoteEmbeddedEntities(root, world);
        if (!Array.isArray(root.worlds)) root.worlds = [];
        (root.worlds as unknown[]).push(world);
    }
    if (Array.isArray(root.worlds)) {
        for (const world of root.worlds) {
            if (!isPlainObject(world)) continue;
            if (typeof world.id !== 'string' || !world.id) world.id = uuidv4();
            promoteEmbeddedEntities(root, world);
        }
    }
}

// ---------------------------------------------------------------------------------------------
// IDs: models invent IDs like "b2g3h4i5-2222-4bbb-9ccc-000000000002" (g/h/i are not hex).
// ---------------------------------------------------------------------------------------------

/** Give every top-level entity that lacks an id a fresh UUID. */
export function ensureEntityIds(root: AnyRecord): void {
    for (const key of EXPORT_ARRAY_KEYS) {
        if (key === 'chats' || !Array.isArray(root[key])) continue;
        for (const item of root[key] as unknown[]) {
            if (isPlainObject(item) && (typeof item.id !== 'string' || !item.id)) item.id = uuidv4();
        }
    }
}

const ID_WALK_KEYS: string[] = [...EXPORT_ARRAY_KEYS.filter(key => key !== 'chats'), 'world', 'profile'];
const ID_WALK_SKIP_KEYS = new Set(['voices']); // Voice.id is a filename, not an entity id

function collectInvalidIds(value: unknown, found: Set<string>): void {
    if (Array.isArray(value)) {
        for (const child of value) collectInvalidIds(child, found);
        return;
    }
    if (!isPlainObject(value)) return;
    // Anything carrying a timestamp came from a real export: never touch its ids, nor anything nested
    // inside it (.lorepack asset folders and saved chats are keyed by those ids).
    if (typeof value.firstCreatedTimestamp === 'number') return;
    if (typeof value.id === 'string' && value.id && !UUID_REGEX.test(value.id)) found.add(value.id);
    for (const [key, child] of Object.entries(value)) {
        if (!ID_WALK_SKIP_KEYS.has(key)) collectInvalidIds(child, found);
    }
}

function rewriteIds(value: unknown, map: Map<string, string>): unknown {
    if (typeof value === 'string') return map.get(value) ?? value;
    if (Array.isArray(value)) return value.map(child => rewriteIds(child, map));
    if (isPlainObject(value)) {
        const out: AnyRecord = {};
        for (const [key, child] of Object.entries(value)) out[map.get(key) ?? key] = rewriteIds(child, map);
        return out;
    }
    return value;
}

/**
 * Replace every entity id that is not a real UUID with a fresh one, and rewrite every reference to it
 * (id arrays, record keys, bindings). Mutates `root`. Returns old -> new for logging/tests.
 */
export function repairInvalidIds(root: AnyRecord): Map<string, string> {
    const invalid = new Set<string>();
    for (const key of ID_WALK_KEYS) collectInvalidIds(root[key], invalid);

    const mapping = new Map<string, string>();
    for (const id of invalid) mapping.set(id, uuidv4());
    if (mapping.size === 0) return mapping;

    for (const key of Object.keys(root)) root[key] = rewriteIds(root[key], mapping);
    return mapping;
}

// ---------------------------------------------------------------------------------------------
// Output side: empty top-level lists are left out of JSON text (the importer reads "omitted" as empty).
// ---------------------------------------------------------------------------------------------

const OMITTABLE_MAP_KEYS = new Set(['interjectableActions', 'fileContents']);
const OMITTABLE_ARRAY_KEYS = new Set<string>(EXPORT_ARRAY_KEYS);

/**
 * Shallow copy of an export envelope without its empty top-level arrays / maps. Never mutates the input
 * and never looks inside entities, so the full in-memory export (summary counts, .lorepack writer) is unaffected.
 */
export function omitEmptyCollections<T extends object>(root: T): Partial<T> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(root)) {
        if (Array.isArray(value) && value.length === 0 && OMITTABLE_ARRAY_KEYS.has(key)) continue;
        if (OMITTABLE_MAP_KEYS.has(key) && isPlainObject(value) && Object.keys(value).length === 0) continue;
        out[key] = value;
    }
    return out as Partial<T>;
}