// src/frontend_src/utilities/dataConverters.ts

import type {
    Character, Context, Location, AudioTrack, Transport, Event,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    PromptBlock, TokenSampler, StopPattern, Summarizer, SummarizationStrategyType,
    RetrievalConfiguration, ApplicationProgrammingInterfaceKeyContainer, ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterface, ApplicationProgrammingInterfaceKey,
    Profile, LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    EntityFolder, entityType,
    Clothing, TextCharacterInjection, DialoguePrompt, KnowledgePrompt, StarterPrompt, Voice,
    tool, toolUsageDisplayMode, toolUsageDisplayPlacementMode,
    RegularExpressionTrigger, regularExpressionContext, regularExpressionTarget,
    tristateInteger, cacheConfigurationType,
    AutoResumeSignal, deviceType,
    textType, entityImageType,
    textGenerationBehaviourOnNarration, promptFormatMode,
    participantScopeMode, participantInsertionMode,
} from '../types';

import { v4 as uuidv4 } from 'uuid';
import { UUID_REGEX } from './dataTypes';
import type { GeneratedOutput } from './dataTypes';
import { defaultCharacterTools, defaultProfileTools, defaultNarrateTexts, defaultInputStrategy, defaultEntityImageTypes } from '../dictionaries/defaults';
import { emotions } from '../dictionaries/characterPresets';
import { parseJsonLenient, repairInvalidIds, isPlainObject } from './importNormalization';

function ensureId(obj: Record<string, unknown>): string {
    return (typeof obj.id === 'string' && obj.id.length > 0) ? obj.id : uuidv4();
}

function parseToolsRecord(raw: unknown, defaults: Record<tool, boolean>): Record<tool, boolean>;
function parseToolsRecord(raw: unknown, defaults: Record<tool, number>): Record<tool, number>;
function parseToolsRecord(raw: unknown, defaults: Record<string, boolean | number>): Record<string, boolean | number> {
    if (!raw || typeof raw !== 'object') return { ...defaults };
    const result = { ...defaults };
    for (const key of Object.keys(defaults)) {
        if (key in (raw as Record<string, unknown>)) {
            (result as Record<string, unknown>)[key] = (raw as Record<string, unknown>)[key];
        }
    }
    return result;
}

function parseRegexTriggers(
    raw: unknown,
    fallbackContext: regularExpressionContext = 'global',
    fallbackTarget: regularExpressionTarget = 'everyone',
): RegularExpressionTrigger[] | undefined {
    if (!raw) return undefined;
    if (Array.isArray(raw)) {
        const triggers: RegularExpressionTrigger[] = [];
        for (const item of raw) {
            if (!item || typeof item !== 'object') continue;
            const entry = item as Record<string, unknown>;
            const trigger = entry.trigger;
            if (typeof trigger !== 'string' || !trigger) continue;
            triggers.push({
                trigger: trigger,
                context: (entry.context as regularExpressionContext) || fallbackContext,
                target: (entry.target as regularExpressionTarget) || fallbackTarget,
            });
        }
        return triggers.length > 0 ? triggers : undefined;
    }
    return undefined;
}

function filterValidUuids(refs: string[] | undefined): string[] {
    if (!refs) return [];
    return refs.filter((id): id is string => typeof id === 'string' && UUID_REGEX.test(id));
}

function filterRecordKeysByUuid<T>(record: Record<string, T> | undefined): Record<string, T> {
    if (!record) return {};
    const result: Record<string, T> = {};
    for (const [key, value] of Object.entries(record)) {
        if (UUID_REGEX.test(key)) result[key] = value;
    }
    return result;
}

function filterRecordKeysByNumber<T>(record: Record<string, T> | Record<number, T> | undefined): Record<number, T> {
    if (!record) return {};
    const result: Record<number, T> = {};
    for (const [key, value] of Object.entries(record)) {
        const numKey = Number(key);
        if (Number.isFinite(numKey) && numKey >= 0 && String(numKey) === key) {
            result[numKey] = value;
        }
    }
    return result;
}

function parseStarterPrompts(raw: unknown): StarterPrompt[] | undefined {
    if (!raw) return undefined;
    const now = Date.now();
    if (Array.isArray(raw)) {
        const result: StarterPrompt[] = [];
        for (const item of raw) {
            if (item && typeof item === 'object') {
                const entry = item as Record<string, unknown>;
                result.push({
                    id: ensureId(entry),
                    name: (entry.name as string) || '',
                    description: (entry.description as string) || undefined,
                    text: (entry.text as string) || (entry.content as string) || '',
                    weight: (entry.weight as number) ?? 1,
                    skipProbability: (entry.skipProbability as number) ?? 0,
                    regularExpressionActivationTriggers: parseRegexTriggers(entry.regularExpressionActivationTriggers),
                    regularExpressionDeactivationTriggers: parseRegexTriggers(entry.regularExpressionDeactivationTriggers),
                    regularExpressionExclusionActivationTriggers: parseRegexTriggers(entry.regularExpressionExclusionActivationTriggers),
                    regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(entry.regularExpressionExclusionDeactivationTriggers),
                    embedding: Array.isArray(entry.embedding) ? entry.embedding as number[] : undefined,
                    firstCreatedTimestamp: (entry.firstCreatedTimestamp as number) || now,
                    lastUpdatedTimestamp: (entry.lastUpdatedTimestamp as number) || now,
                });
            }
        }
        return result.length > 0 ? result : undefined;
    }
    if (typeof raw === 'object') {
        const result: StarterPrompt[] = [];
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
            if (typeof key === 'string' && typeof value === 'number') {
                result.push({
                    id: uuidv4(),
                    name: '',
                    description: undefined,
                    text: key,
                    weight: value,
                    skipProbability: 0,
                    firstCreatedTimestamp: now,
                    lastUpdatedTimestamp: now,
                });
            }
        }
        return result.length > 0 ? result : undefined;
    }
    return undefined;
}

function parseMemoryPrompts(raw: unknown): Record<string, string> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const result: Record<string, string> = {};
    const allowedEmotions = new Set(emotions);
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (allowedEmotions.has(key as any) && typeof value === 'string') {
            result[key] = value;
        }
    }
    return Object.keys(result).length > 0 ? result : undefined;
}

function parseKnownCharacterNames(raw: unknown): Record<string, string[]> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const result: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!UUID_REGEX.test(key)) continue;
        if (Array.isArray(value)) {
            const names = value.filter((n): n is string => typeof n === 'string' && n.length > 0);
            if (names.length > 0) result[key] = names;
        }
    }
    return result;
}

function parseAliases(raw: unknown): string[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const aliases = raw.filter((a): a is string => typeof a === 'string' && a.length > 0);
    return aliases.length > 0 ? aliases : undefined;
}

function parseVoices(raw: unknown): Voice[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const voices: Voice[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const id = typeof entry.id === 'string' ? entry.id.trim() : '';
        if (!id) continue;
        voices.push({
            id,
            ...(typeof entry.text === 'string' && entry.text ? { text: entry.text } : {}),
            ...(typeof entry.language === 'string' && entry.language ? { language: entry.language } : {}),
            ...(typeof entry.expression === 'string' && entry.expression ? { expression: entry.expression } : {}),
        });
    }
    return voices.length > 0 ? voices : undefined;
}

const VALID_TOOL_USAGE_DISPLAY_MODES: toolUsageDisplayMode[] = ['none', 'icon', 'simple', 'detailed', 'full', 'raw'];

function parseToolUsageDisplayMode(raw: unknown, fallback: toolUsageDisplayMode): toolUsageDisplayMode {
    if (typeof raw === 'string' && VALID_TOOL_USAGE_DISPLAY_MODES.includes(raw as toolUsageDisplayMode)) {
        return raw as toolUsageDisplayMode;
    }
    return fallback;
}

const VALID_TOOL_USAGE_DISPLAY_PLACEMENT_MODES: toolUsageDisplayPlacementMode[] = [
    'top',
    'before paragraph',
    'before sentence',
    'inline',
    'after sentence',
    'after paragraph',
    'bottom',
];

function parseToolUsageDisplayPlacementMode(
    raw: unknown,
    fallback: toolUsageDisplayPlacementMode = 'before sentence'
): toolUsageDisplayPlacementMode {
    if (typeof raw === 'string' && VALID_TOOL_USAGE_DISPLAY_PLACEMENT_MODES.includes(raw as toolUsageDisplayPlacementMode)) {
        return raw as toolUsageDisplayPlacementMode;
    }
    return fallback;
}

const VALID_PROMPT_FORMAT_MODES: promptFormatMode[] = ['none', 'instruction', 'chat', 'chat-instruction'];

function parsePromptFormatMode(raw: unknown): promptFormatMode {
    if (typeof raw === 'string' && VALID_PROMPT_FORMAT_MODES.includes(raw as promptFormatMode)) {
        return raw as promptFormatMode;
    }
    return 'none';
}

const VALID_ENTITY_TYPES: entityType[] = [
    'character', 'context', 'location', 'audioTrack', 'transport', 'event', 'world',
    'languageModel', 'textToSpeechModel', 'speechToTextModel',
    'imageGenerationModel', 'videoGenerationModel', 'decisionModel',
    'promptBlock', 'tokenSampler', 'stopPattern', 'summarizer', 'retrievalConfiguration', 'applicationProgrammingInterfaceKeyContainer',
    'profile',
    'languageModelStrategy', 'textToSpeechModelStrategy', 'speechToTextModelStrategy',
    'imageGenerationModelStrategy', 'videoGenerationModelStrategy', 'decisionModelStrategy',
    'account', 'multiplayerData', 'entityFolder', 'interactionData',
];

function parseEntityType(raw: unknown): entityType {
    if (typeof raw === 'string') {
        if (VALID_ENTITY_TYPES.includes(raw as entityType)) {
            return raw as entityType;
        }
        const lower = raw.toLowerCase();
        const matched = VALID_ENTITY_TYPES.find(t => t.toLowerCase() === lower);
        if (matched) return matched;
    }
    return 'character';

}

const VALID_DEVICE_TYPES: deviceType[] = ['auto', 'cpu', 'gpu'];

function parseDeviceType(raw: unknown): deviceType {
    if (typeof raw === 'string' && VALID_DEVICE_TYPES.includes(raw as deviceType)) {
        return raw as deviceType;
    }
    return 'auto';
}

export function fillEntityFolderDefaults(f: Record<string, unknown>): EntityFolder {
    const now = Date.now();
    return {
        id: ensureId(f),
        name: (f.name as string) || 'Unnamed Folder',
        description: (f.description as string) || undefined,
        entityType: parseEntityType(f.entityType),
        itemIds: filterValidUuids(f.itemIds as string[] | undefined),
        firstCreatedTimestamp: (f.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (f.lastUpdatedTimestamp as number) || now,
    };
}

function fillDialoguePromptDefaults(d: Record<string, unknown>): DialoguePrompt {
    const now = Date.now();
    return {
        id: ensureId(d),
        name: (d.name as string) || 'Unnamed Dialogue',
        description: (d.description as string) || undefined,
        text: (d.text as string) || (d.content as string) || '',
        dialoguePromptBindings: filterValidUuids(d.dialoguePromptBindings as string[] | undefined),
        weight: (d.weight as number) ?? (d.dialoguePromptWeight as number) ?? 1,
        breakProbability: (d.breakProbability as number) ?? (d.dialoguePromptBreakProbability as number) ?? 0,
        skipProbability: (d.skipProbability as number) ?? (d.dialoguePromptSkipProbability as number) ?? 0,
        regularExpressionActivationTriggers: parseRegexTriggers(d.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(d.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(d.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(d.regularExpressionExclusionDeactivationTriggers),
        embedding: Array.isArray(d.embedding) ? d.embedding as number[] : undefined,
        firstCreatedTimestamp: (d.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (d.lastUpdatedTimestamp as number) || now,
    };
}

function fillKnowledgePromptDefaults(k: Record<string, unknown>): KnowledgePrompt {
    const now = Date.now();
    return {
        id: ensureId(k),
        name: (k.name as string) || 'Unnamed Knowledge',
        description: (k.description as string) || undefined,
        text: (k.text as string) || (k.content as string) || '',
        knowledgePromptBindings: filterValidUuids(k.knowledgePromptBindings as string[] | undefined),
        regularExpressionActivationTriggers: parseRegexTriggers(k.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(k.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(k.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(k.regularExpressionExclusionDeactivationTriggers),
        embedding: Array.isArray(k.embedding) ? k.embedding as number[] : undefined,
        firstCreatedTimestamp: (k.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (k.lastUpdatedTimestamp as number) || now,
    };
}

function fillTextCharacterInjectionDefaults(t: Record<string, unknown>): TextCharacterInjection {
    const now = Date.now();
    return {
        id: ensureId(t),
        name: (t.name as string) || 'Unnamed Injection',
        description: (t.description as string) || '',
        textCharacters: Array.isArray(t.textCharacters) ? (t.textCharacters as string[]).filter(c => typeof c === 'string') : [],
        textCharacterWeights: filterRecordKeysByNumber(t.textCharacterWeights as Record<string, number> | undefined),
        textCharacterInjectionBindings: filterValidUuids(t.textCharacterInjectionBindings as string[] | undefined),
        textCharacterInjectionWeight: (t.textCharacterInjectionWeight as number) ?? 1,
        textCharacterBreakProbability: (t.textCharacterBreakProbability as number) ?? 0,
        textCharacterSkipProbability: (t.textCharacterSkipProbability as number) ?? 0,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function fillClothingDefaults(c: Record<string, unknown>): Clothing {
    const now = Date.now();
    return {
        id: ensureId(c),
        name: (c.name as string) || 'Unnamed Clothing',
        description: (c.description as string) || '',
        initialWearingProbability: (c.initialWearingProbability as number) ?? 1,
        regularExpressionActivationTriggers: parseRegexTriggers(c.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(c.regularExpressionDeactivationTriggers),
        clothingIdBindings: filterValidUuids(c.clothingIdBindings as string[] | undefined),
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function fillStopPatternDefaults(sp: Record<string, unknown>): StopPattern {
    const now = Date.now();
    return {
        id: ensureId(sp),
        name: (sp.name as string) || 'Unnamed Stop Pattern',
        description: (sp.description as string) || undefined,
        pattern: (sp.pattern as string) || '',
        regularExpressionActivationTriggers: parseRegexTriggers(sp.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(sp.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(sp.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(sp.regularExpressionExclusionDeactivationTriggers),
        firstCreatedTimestamp: (sp.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (sp.lastUpdatedTimestamp as number) || now,
    };
}

function fillTokenSamplerDefaults(s: Record<string, unknown>): TokenSampler {
    const now = Date.now();
    const rawStopPatterns = Array.isArray(s.stopPatterns) ? s.stopPatterns as Record<string, unknown>[] : [];
    return {
        id: ensureId(s),
        name: (s.name as string) || 'Unnamed TokenSampler',
        description: (s.description as string) || undefined,
        parameters: (s.parameters && typeof s.parameters === 'object' && !Array.isArray(s.parameters)) ? s.parameters as Record<string, unknown> : undefined,
        stopPatterns: rawStopPatterns.map(item => fillStopPatternDefaults(item)),
        maximumNumberOfTokens: typeof s.maximumNumberOfTokens === 'number' ? s.maximumNumberOfTokens : undefined,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

function fillLanguageModelDefaults(m: Record<string, unknown>): LanguageModel {
    const now = Date.now();
    return {
        id: ensureId(m),
        name: (m.name as string) || 'Unnamed Language Model',
        description: (m.description as string) || undefined,
        backend: (m.backend as LanguageModel['backend']) || 'Other',
        contextLength: typeof m.contextLength === 'number' ? m.contextLength : 4096,
        model: (m.model as string) || undefined,
        mmproj: (m.mmproj as string) || undefined,
        lora: (m.lora as string) || undefined,
        apiKey: (m.apiKey as string) || undefined,
        parameters: (m.parameters && typeof m.parameters === 'object' && !Array.isArray(m.parameters)) ? m.parameters as Record<string, unknown> : undefined,
        instructionTemplate: (m.instructionTemplate as string) || undefined,
        chatTemplate: (m.chatTemplate as string) || undefined,
        inputCacheHitCostPerOneMillionOfTokens: typeof m.inputCacheHitCostPerOneMillionOfTokens === 'number' ? m.inputCacheHitCostPerOneMillionOfTokens : undefined,
        inputCacheMissCostPerOneMillionOfTokens: typeof m.inputCacheMissCostPerOneMillionOfTokens === 'number' ? m.inputCacheMissCostPerOneMillionOfTokens : undefined,
        outputCostPerOneMillionOfTokens: typeof m.outputCostPerOneMillionOfTokens === 'number' ? m.outputCostPerOneMillionOfTokens : undefined,
        firstCreatedTimestamp: (m.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (m.lastUpdatedTimestamp as number) || now,
    };
}

function fillTextToSpeechModelDefaults(m: Record<string, unknown>): TextToSpeechModel {
    const now = Date.now();
    return {
        id: ensureId(m),
        name: (m.name as string) || 'Unnamed TTS Model',
        description: (m.description as string) || undefined,
        backend: (m.backend as TextToSpeechModel['backend']) || 'Transformers',
        model: (m.model as string) || undefined,
        mmproj: (m.mmproj as string) || undefined,
        apiKey: (m.apiKey as string) || undefined,
        language: (m.language as string) || undefined,
        parameters: (m.parameters && typeof m.parameters === 'object' && !Array.isArray(m.parameters)) ? m.parameters as Record<string, unknown> : undefined,
        inputCostPerOneMillionTokens: typeof m.inputCostPerOneMillionTokens === 'number' ? m.inputCostPerOneMillionTokens : undefined,
        outputCostPerOneMillionTokens: typeof m.outputCostPerOneMillionTokens === 'number' ? m.outputCostPerOneMillionTokens : undefined,
        costPerSecond: typeof m.costPerSecond === 'number' ? m.costPerSecond : undefined,
        firstCreatedTimestamp: (m.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (m.lastUpdatedTimestamp as number) || now,
    };
}

function fillSpeechToTextModelDefaults(m: Record<string, unknown>): SpeechToTextModel {
    const now = Date.now();
    return {
        id: ensureId(m),
        name: (m.name as string) || 'Unnamed STT Model',
        description: (m.description as string) || undefined,
        backend: (m.backend as SpeechToTextModel['backend']) || 'Transformers',
        model: (m.model as string) || undefined,
        apiKey: (m.apiKey as string) || undefined,
        language: (m.language as string) || undefined,
        parameters: (m.parameters && typeof m.parameters === 'object' && !Array.isArray(m.parameters)) ? m.parameters as Record<string, unknown> : undefined,
        inputCostPerOneMillionTokens: typeof m.inputCostPerOneMillionTokens === 'number' ? m.inputCostPerOneMillionTokens : undefined,
        outputCostPerOneMillionTokens: typeof m.outputCostPerOneMillionTokens === 'number' ? m.outputCostPerOneMillionTokens : undefined,
        costPerSecond: typeof m.costPerSecond === 'number' ? m.costPerSecond : undefined,
        firstCreatedTimestamp: (m.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (m.lastUpdatedTimestamp as number) || now,
    };
}

function fillImageGenerationModelDefaults(m: Record<string, unknown>): ImageGenerationModel {
    const now = Date.now();
    return {
        id: ensureId(m),
        name: (m.name as string) || 'Unnamed Image Model',
        description: (m.description as string) || undefined,
        backend: (m.backend as ImageGenerationModel['backend']) || 'stable-diffusion.cpp',
        model: (m.model as string) || undefined,
        vae: (m.vae as string) || undefined,
        clipL: (m.clipL as string) || undefined,
        t5xxl: (m.t5xxl as string) || undefined,
        languageModel: (m.languageModel as string) || undefined,
        taesd: (m.taesd as string) || undefined,
        controlNet: (m.controlNet as string) || undefined,
        loraDir: (m.loraDir as string) || undefined,
        upscaleModel: (m.upscaleModel as string) || undefined,
        defaults: m.defaults && typeof m.defaults === 'object' ? m.defaults as ImageGenerationModel['defaults'] : undefined,
        apiKey: (m.apiKey as string) || undefined,
        parameters: (m.parameters && typeof m.parameters === 'object' && !Array.isArray(m.parameters)) ? m.parameters as Record<string, unknown> : undefined,
        inputCostPerOneMillionTokens: typeof m.inputCostPerOneMillionTokens === 'number' ? m.inputCostPerOneMillionTokens : undefined,
        outputCostPerOneMillionTokens: typeof m.outputCostPerOneMillionTokens === 'number' ? m.outputCostPerOneMillionTokens : undefined,
        costPerImage: typeof m.costPerImage === 'number' ? m.costPerImage : undefined,
        costPerMegapixel: typeof m.costPerMegapixel === 'number' ? m.costPerMegapixel : undefined,
        costPerOperation: typeof m.costPerOperation === 'number' ? m.costPerOperation : undefined,
        firstCreatedTimestamp: (m.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (m.lastUpdatedTimestamp as number) || now,
    };
}

function fillVideoGenerationModelDefaults(v: Record<string, unknown>): VideoGenerationModel {
    const now = Date.now();
    return {
        id: ensureId(v),
        name: (v.name as string) || 'Unnamed Video Model',
        description: (v.description as string) || undefined,
        backend: (v.backend as VideoGenerationModel['backend']) || 'OpenAI',
        model: (v.model as string) || undefined,
        apiKey: (v.apiKey as string) || undefined,
        inputCostPerOneMillionTokens: typeof v.inputCostPerOneMillionTokens === 'number' ? v.inputCostPerOneMillionTokens : undefined,
        outputCostPerOneMillionTokens: typeof v.outputCostPerOneMillionTokens === 'number' ? v.outputCostPerOneMillionTokens : undefined,
        costPerSecond: typeof v.costPerSecond === 'number' ? v.costPerSecond : undefined,
        costPerMegapixelSecond: typeof v.costPerMegapixelSecond === 'number' ? v.costPerMegapixelSecond : undefined,
        firstCreatedTimestamp: (v.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (v.lastUpdatedTimestamp as number) || now,
    };
}

function fillDecisionModelDefaults(d: Record<string, unknown>): DecisionModel {
    const now = Date.now();
    return {
        id: ensureId(d),
        name: (d.name as string) || 'Unnamed Decision Model',
        description: (d.description as string) || undefined,
        backend: (d.backend as DecisionModel['backend']) || 'OpenAI',
        contextLength: typeof d.contextLength === 'number' ? d.contextLength : 4096,
        model: (d.model as string) || undefined,
        apiKey: (d.apiKey as string) || undefined,
        temperature: typeof d.temperature === 'number' ? d.temperature : 1,
        inputCostPerOneMillionTokens: typeof d.inputCostPerOneMillionTokens === 'number' ? d.inputCostPerOneMillionTokens : undefined,
        firstCreatedTimestamp: (d.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (d.lastUpdatedTimestamp as number) || now,
    };
}

function fillLanguageModelStrategyDefaults(s: Record<string, unknown>): LanguageModelStrategy {
    const now = Date.now();
    return {
        id: ensureId(s),
        name: (s.name as string) || 'Unnamed Language Model Strategy',
        description: (s.description as string) || undefined,
        languageModelIds: filterValidUuids(s.languageModelIds as string[] | undefined),
        languageModelCostTiers: (s.languageModelCostTiers as Record<string, number>) || {},
        languageModelLatencyMsPerTokenTiers: (s.languageModelLatencyMsPerTokenTiers as Record<string, number>) || {},
        languageModelTimeToFirstTokenTiers: (s.languageModelTimeToFirstTokenTiers as Record<string, number>) || {},
        languageModelQualityTiers: (s.languageModelQualityTiers as Record<string, number>) || {},
        languageModelActivationContextSize: (s.languageModelActivationContextSize as Record<string, number>) || {},
        languageModelDeactivationContextSize: (s.languageModelDeactivationContextSize as Record<string, number>) || {},
        maximumBudget: typeof s.maximumBudget === 'number' ? s.maximumBudget : 10,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

function fillTextToSpeechModelStrategyDefaults(s: Record<string, unknown>): TextToSpeechModelStrategy {
    const now = Date.now();
    return {
        id: ensureId(s),
        name: (s.name as string) || 'Unnamed TTS Strategy',
        description: (s.description as string) || undefined,
        textToSpeechModelIds: filterValidUuids(s.textToSpeechModelIds as string[] | undefined),
        textToSpeechModelCostTiers: (s.textToSpeechModelCostTiers as Record<string, number>) || {},
        textToSpeechModelLatencyMsTiers: (s.textToSpeechModelLatencyMsTiers as Record<string, number>) || {},
        textToSpeechModelQualityTiers: (s.textToSpeechModelQualityTiers as Record<string, number>) || {},
        maximumBudget: typeof s.maximumBudget === 'number' ? s.maximumBudget : 10,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

function fillSpeechToTextModelStrategyDefaults(s: Record<string, unknown>): SpeechToTextModelStrategy {
    const now = Date.now();
    return {
        id: ensureId(s),
        name: (s.name as string) || 'Unnamed STT Strategy',
        description: (s.description as string) || undefined,
        speechToTextModelIds: filterValidUuids(s.speechToTextModelIds as string[] | undefined),
        speechToTextModelCostTiers: (s.speechToTextModelCostTiers as Record<string, number>) || {},
        speechToTextModelLatencyMsTiers: (s.speechToTextModelLatencyMsTiers as Record<string, number>) || {},
        speechToTextModelQualityTiers: (s.speechToTextModelQualityTiers as Record<string, number>) || {},
        maximumBudget: typeof s.maximumBudget === 'number' ? s.maximumBudget : 10,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

function fillImageGenerationModelStrategyDefaults(s: Record<string, unknown>): ImageGenerationModelStrategy {
    const now = Date.now();
    return {
        id: ensureId(s),
        name: (s.name as string) || 'Unnamed Image Generation Strategy',
        description: (s.description as string) || undefined,
        imageGenerationModelIds: filterValidUuids(s.imageGenerationModelIds as string[] | undefined),
        imageGenerationModelCostTiers: (s.imageGenerationModelCostTiers as Record<string, number>) || {},
        imageGenerationModelLatencyMsTiers: (s.imageGenerationModelLatencyMsTiers as Record<string, number>) || {},
        imageGenerationModelQualityTiers: (s.imageGenerationModelQualityTiers as Record<string, number>) || {},
        maximumBudget: typeof s.maximumBudget === 'number' ? s.maximumBudget : 10,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

function fillVideoGenerationModelStrategyDefaults(s: Record<string, unknown>): VideoGenerationModelStrategy {
    const now = Date.now();
    return {
        id: ensureId(s),
        name: (s.name as string) || 'Unnamed Video Generation Strategy',
        description: (s.description as string) || undefined,
        videoGenerationModelIds: filterValidUuids(s.videoGenerationModelIds as string[] | undefined),
        videoGenerationModelCostTiers: (s.videoGenerationModelCostTiers as Record<string, number>) || {},
        videoGenerationModelLatencyMsTiers: (s.videoGenerationModelLatencyMsTiers as Record<string, number>) || {},
        videoGenerationModelQualityTiers: (s.videoGenerationModelQualityTiers as Record<string, number>) || {},
        maximumBudget: typeof s.maximumBudget === 'number' ? s.maximumBudget : 10,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

function fillDecisionModelStrategyDefaults(s: Record<string, unknown>): DecisionModelStrategy {
    const now = Date.now();
    return {
        id: ensureId(s),
        name: (s.name as string) || 'Unnamed Decision Strategy',
        description: (s.description as string) || undefined,
        decisionModelIds: filterValidUuids(s.decisionModelIds as string[] | undefined),
        decisionModelCostTiers: (s.decisionModelCostTiers as Record<string, number>) || {},
        decisionModelLatencyMsPerTokenTiers: (s.decisionModelLatencyMsPerTokenTiers as Record<string, number>) || {},
        decisionModelTimeToFirstTokenTiers: (s.decisionModelTimeToFirstTokenTiers as Record<string, number>) || {},
        decisionModelQualityTiers: (s.decisionModelQualityTiers as Record<string, number>) || {},
        decisionModelActivationContextSize: (s.decisionModelActivationContextSize as Record<string, number>) || {},
        decisionModelDeactivationContextSize: (s.decisionModelDeactivationContextSize as Record<string, number>) || {},
        maximumBudget: typeof s.maximumBudget === 'number' ? s.maximumBudget : 10,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

const VALID_SUMMARIZATION_STRATEGY_TYPES: SummarizationStrategyType[] = [
    'Sliding Window Replace',
    'Periodic Compression',
    'Recursive Summary',
    'Observation Masking',
    'Entropy Pruning',
];

function fillSummarizerDefaults(s: Record<string, unknown>): Summarizer {
    const now = Date.now();
    const strategyType: SummarizationStrategyType = (
        typeof s.strategyType === 'string' &&
        VALID_SUMMARIZATION_STRATEGY_TYPES.includes(s.strategyType as SummarizationStrategyType)
    )
        ? s.strategyType as SummarizationStrategyType
        : 'Sliding Window Replace';

    return {
        id: ensureId(s),
        name: (s.name as string) || strategyType || 'Unnamed Summarizer',
        description: (s.description as string) || undefined,
        strategyType,
        slidingWindowSize: s.slidingWindowSize as number | undefined,
        periodicCompressionInterval: s.periodicCompressionInterval as number | undefined,
        periodicCompressionChunkSize: s.periodicCompressionChunkSize as number | undefined,
        recursiveSummaryChunkSize: s.recursiveSummaryChunkSize as number | undefined,
        recursiveSummaryMaximumDepth: s.recursiveSummaryMaximumDepth as number | undefined,
        maskingRelevanceThreshold: s.maskingRelevanceThreshold as number | undefined,
        maskingKeywordWeight: s.maskingKeywordWeight as number | undefined,
        summaryTokenBudget: s.summaryTokenBudget as number | undefined,
        summaryModelId: (s.summaryModelId as string) || undefined,
        triggerTokenThreshold: s.triggerTokenThreshold as number | undefined,
        entropyPruningChunkSize: s.entropyPruningChunkSize as number | undefined,
        entropyPruningThreshold: s.entropyPruningThreshold as number | undefined,
        entropyPruningTokenBudget: s.entropyPruningTokenBudget as number | undefined,
        firstCreatedTimestamp: (s.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (s.lastUpdatedTimestamp as number) || now,
    };
}

function fillRetrievalConfigurationDefaults(raw: unknown): RetrievalConfiguration | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const r = raw as Record<string, unknown>;
    const now = Date.now();
    const validStrategies = ['dense', 'sparse', 'hybrid', 'maximal marginal relevance'];
    const strategy = (typeof r.retrievalStrategy === 'string' && validStrategies.includes(r.retrievalStrategy))
        ? r.retrievalStrategy as RetrievalConfiguration['retrievalStrategy']
        : 'dense';
    const validSortOrders = ['highest', 'lowest', 'chronological', 'reverse_chronological'];
    const sortOrder = (typeof r.sortOrderFromTop === 'string' && validSortOrders.includes(r.sortOrderFromTop))
        ? r.sortOrderFromTop as RetrievalConfiguration['sortOrderFromTop']
        : 'highest';

    return {
        id: ensureId(r),
        name: (r.name as string) || 'Unnamed Retrieval Config',
        description: (r.description as string) || undefined,
        retrievalStrategy: strategy,
        topK: (r.topK as number) ?? 3,
        similarityThreshold: (r.similarityThreshold as number) ?? 0.5,
        tokenBudget: (r.tokenBudget as number) ?? 512,
        sortOrderFromTop: sortOrder,
        firstCreatedTimestamp: (r.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (r.lastUpdatedTimestamp as number) || now,
    };
}

const VALID_API_ORGANIZATIONS: ApplicationProgrammingInterfaceOrganization[] = [
    'Open-Meteo',
    'OpenWeb Ninja',
    'SerpApi',
];

const VALID_APIS: ApplicationProgrammingInterface[] = [
    'Weather Forecast',
    'JSearch',
    'Google Jobs',
];

function parseApiKeyList(
    raw: unknown,
    defaultApi: ApplicationProgrammingInterface,
): ApplicationProgrammingInterfaceKey[] {
    if (!Array.isArray(raw)) return [];
    const result: ApplicationProgrammingInterfaceKey[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const key = typeof entry.key === 'string' ? entry.key : '';
        const apiRaw = entry.applicationProgrammingInterface;
        const applicationProgrammingInterface: ApplicationProgrammingInterface =
            typeof apiRaw === 'string' && VALID_APIS.includes(apiRaw as ApplicationProgrammingInterface)
                ? (apiRaw as ApplicationProgrammingInterface)
                : defaultApi;
        result.push({ applicationProgrammingInterface, key });
    }
    return result;
}

export function fillApplicationProgrammingInterfaceKeyContainerDefaults(
    kc: Record<string, unknown>,
): ApplicationProgrammingInterfaceKeyContainer {
    const now = Date.now();
    const rawKeys =
        kc.applicationProgrammingInterfaceKeys &&
        typeof kc.applicationProgrammingInterfaceKeys === 'object' &&
        !Array.isArray(kc.applicationProgrammingInterfaceKeys)
            ? (kc.applicationProgrammingInterfaceKeys as Record<string, unknown>)
            : {};

    const defaultApiByOrg: Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterface> = {
        'Open-Meteo': 'Weather Forecast',
        'OpenWeb Ninja': 'JSearch',
        SerpApi: 'Google Jobs',
    };

    const applicationProgrammingInterfaceKeys = {} as Record<
        ApplicationProgrammingInterfaceOrganization,
        ApplicationProgrammingInterfaceKey[]
    >;

    for (const org of VALID_API_ORGANIZATIONS) {
        applicationProgrammingInterfaceKeys[org] = parseApiKeyList(rawKeys[org], defaultApiByOrg[org]);
    }

    return {
        id: ensureId(kc),
        name: (kc.name as string) || 'Unnamed API Key Container',
        description: (kc.description as string) || undefined,
        applicationProgrammingInterfaceKeys,
        firstCreatedTimestamp: (kc.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (kc.lastUpdatedTimestamp as number) || now,
    };
}

function fillCharacterDefaults(c: Record<string, unknown>, tokenSamplers: TokenSampler[]): Character {
    const now = Date.now();
    const rawClothings = Array.isArray(c.clothings) ? c.clothings as Record<string, unknown>[] : [];
    const rawTextInjections = Array.isArray(c.textCharacterInjections) ? c.textCharacterInjections as Record<string, unknown>[] : [];
    const rawDialoguePrompts = Array.isArray(c.dialoguePrompts) ? c.dialoguePrompts as Record<string, unknown>[] : [];
    const rawKnowledgePrompts = Array.isArray(c.knowledgePrompts) ? c.knowledgePrompts as Record<string, unknown>[] : [];
    const rawStopPatterns = Array.isArray(c.stopPatterns) ? c.stopPatterns as Record<string, unknown>[] : [];

    const parsedLanguageModelTokenSampler = (c.languageModelTokenSampler && typeof c.languageModelTokenSampler === 'object')
        ? fillTokenSamplerDefaults(c.languageModelTokenSampler as Record<string, unknown>)
        : (tokenSamplers.length > 0 ? tokenSamplers[0] : undefined);

    const parsedTextToSpeechModelTokenSampler = (c.textToSpeechModelTokenSampler && typeof c.textToSpeechModelTokenSampler === 'object')
        ? fillTokenSamplerDefaults(c.textToSpeechModelTokenSampler as Record<string, unknown>)
        : (tokenSamplers.length > 0 ? tokenSamplers[0] : undefined);

    return {
        id: ensureId(c),
        name: (c.name as string) || 'Unnamed',
        description: (c.description as string) || '',
        aliases: parseAliases(c.aliases),
        images: (c.images && typeof c.images === 'object' ? c.images as Record<string, string> : {}) as Record<string, string>,
        voices: parseVoices(c.voices),
        voicePrompt: (c.voicePrompt as string) || undefined,
        useFrontCameraImage: (c.useFrontCameraImage as boolean) ?? false,
        systemPrompt: (c.systemPrompt as string) || '',
        thinkPrompt: (c.thinkPrompt as string) || undefined,
        appearancePrompt: (c.appearancePrompt as string) || undefined,
        dialoguePrompts: rawDialoguePrompts.map(item => fillDialoguePromptDefaults(item)),
        knowledgePrompts: rawKnowledgePrompts.map(item => fillKnowledgePromptDefaults(item)),
        starterPrompts: parseStarterPrompts(c.starterPrompts),
        memoryPrompts: parseMemoryPrompts(c.memoryPrompts),
        languageModelTokenSampler: parsedLanguageModelTokenSampler,
        textToSpeechModelTokenSampler: parsedTextToSpeechModelTokenSampler,
        stopPatterns: rawStopPatterns.length > 0 ? rawStopPatterns.map(item => fillStopPatternDefaults(item)) : undefined,
        useEmbeddingModelForDialoguePrompts: (c.useEmbeddingModelForDialoguePrompts as boolean) ?? false,
        useEmbeddingModelForStarterPrompts: (c.useEmbeddingModelForStarterPrompts as boolean) ?? false,
        useEmbeddingModelForKnowledgePrompts: (c.useEmbeddingModelForKnowledgePrompts as boolean) ?? false,
        useEmbeddingModelForMemories: (c.useEmbeddingModelForMemories as boolean) ?? false,
        dialogueRetrievalConfiguration: fillRetrievalConfigurationDefaults(c.dialogueRetrievalConfiguration),
        starterPromptRetrievalConfiguration: fillRetrievalConfigurationDefaults(c.starterPromptRetrievalConfiguration),
        knowledgeRetrievalConfiguration: fillRetrievalConfigurationDefaults(c.knowledgeRetrievalConfiguration),
        memoryRetrievalConfiguration: fillRetrievalConfigurationDefaults(c.memoryRetrievalConfiguration),
        memorySearchSpaces: Array.isArray(c.memorySearchSpaces) ? c.memorySearchSpaces as Character['memorySearchSpaces'] : undefined,
        // Baselines = the DEFAULT_*_VALUE constants in traitDetection.ts (what the app uses when a character text gives no hint).
        // Keep these, the schema text in dataSchema.ts and traitDetection.ts in step.
        initiativeWeight: (c.initiativeWeight as number) ?? 1.0,
        chatProbability: (c.chatProbability as number) ?? 0.8,
        maximumChatStamina: (c.maximumChatStamina as number) ?? 4,
        chatStaminaRegenerationRate: (c.chatStaminaRegenerationRate as number) ?? 0.3,
        maximumActionStamina: (c.maximumActionStamina as number) ?? 6,
        actionStaminaRegenerationRate: (c.actionStaminaRegenerationRate as number) ?? 0.03,
        nameSensitivity: (c.nameSensitivity as number) ?? 1.0,
        chatImpatienceSensitivity: (c.chatImpatienceSensitivity as number) ?? 1.0,
        visualSensitivity: (c.visualSensitivity as number) ?? 1.0,
        audioSensitivity: (c.audioSensitivity as number) ?? 1.0,
        skipProbability: (c.skipProbability as number) ?? 0.05,
        memoryRetentionWeight: (c.memoryRetentionWeight as number) ?? 1.0,
        contextSensitivity: (c.contextSensitivity as number) ?? 1.0,
        doNotInjectCharacterImage: (c.doNotInjectCharacterImage as boolean) ?? false,
        // -1 = the value a stored character without these keys gets in serverStorage.tsx.
        numberOfMessagesToDisableThinkPrompt: (c.numberOfMessagesToDisableThinkPrompt as number) ?? -1,
        numberOfMessagesToDisableMetaThinkInstructions: (c.numberOfMessagesToDisableMetaThinkInstructions as number) ?? -1,
        numberOfMessagesToDisableDialoguePrompt: (c.numberOfMessagesToDisableDialoguePrompt as number) ?? -1,
        numberOfMessagesToDisableStarterPrompt: (c.numberOfMessagesToDisableStarterPrompt as number) ?? -1,
        tools: parseToolsRecord(c.tools, defaultCharacterTools) as Record<tool, boolean>,
        clothings: rawClothings.map(item => fillClothingDefaults(item)),
        knownCharacterNames: parseKnownCharacterNames(c.knownCharacterNames),
        textCharacterInjections: rawTextInjections.map(item => fillTextCharacterInjectionDefaults(item)),
        memories: {},
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function fillContextDefaults(c: Record<string, unknown>): Context {
    const now = Date.now();
    return {
        id: ensureId(c),
        name: (c.name as string) || 'Unnamed',
        description: (c.description as string) || undefined,
        text: (c.text as string) || '',
        images: (c.images as string[]) || undefined,
        searchTerms: (c.searchTerms as string[]) || undefined,
        searchEngine: (c.searchEngine as Context['searchEngine']) || undefined,
        urls: (c.urls as string[]) || undefined,
        includeLinkImages: (c.includeLinkImages as boolean) ?? false,
        maximumLinkDepth: (c.maximumLinkDepth as number) ?? 1,
        linkFetchMode: (c.linkFetchMode as Context['linkFetchMode']) ?? 'summary',
        limitLinksToSubdirectory: (c.limitLinksToSubdirectory as boolean) ?? false,
        fetchCacheTimeToLiveMs: (c.fetchCacheTimeToLiveMs as number) || undefined,
        regularExpressionActivationTriggers: parseRegexTriggers(c.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(c.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(c.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(c.regularExpressionExclusionDeactivationTriggers),
        messageFilterRegularExpressionActivationTriggers: parseRegexTriggers(c.messageFilterRegularExpressionActivationTriggers),
        messageFilterRegularExpressionDeactivationTriggers: parseRegexTriggers(c.messageFilterRegularExpressionDeactivationTriggers),
        messageFilterRegularExpressionExclusionActivationTriggers: parseRegexTriggers(c.messageFilterRegularExpressionExclusionActivationTriggers),
        messageFilterRegularExpressionExclusionDeactivationTriggers: parseRegexTriggers(c.messageFilterRegularExpressionExclusionDeactivationTriggers),
        tokenBudget: (c.tokenBudget as number) ?? 512,
        maximumRecursionDepth: (c.maximumRecursionDepth as number) ?? 1,
        insertionDepth: (c.insertionDepth as number) ?? 0,
        characterIdBindings: filterValidUuids(c.characterIdBindings as string[] | undefined),
        locationIdBindings: filterValidUuids(c.locationIdBindings as string[] | undefined),
        transportIdBindings: filterValidUuids(c.transportIdBindings as string[] | undefined),
        eventIdBindings: filterValidUuids(c.eventIdBindings as string[] | undefined),
        useBase64Encoding: (c.useBase64Encoding as boolean) ?? false,
        isAutoGenerated: (c.isAutoGenerated as boolean) || undefined,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function fillLocationDefaults(l: Record<string, unknown>): Location {
    const now = Date.now();
    return {
        id: ensureId(l),
        name: (l.name as string) || 'Unnamed',
        description: (l.description as string) || undefined,
        text: (l.text as string) || '',
        images: (l.images as string[]) || [],
        hasSkyView: (l.hasSkyView as boolean) ?? true,
        hasWeather: (l.hasWeather as boolean) ?? true,
        chatStaminaRegenerationRateMultiplier: (l.chatStaminaRegenerationRateMultiplier as number) ?? 1,
        actionStaminaRegenerationRateMultiplier: (l.actionStaminaRegenerationRateMultiplier as number) ?? 1,
        regularExpressionActivationTriggers: parseRegexTriggers(l.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(l.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(l.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(l.regularExpressionExclusionDeactivationTriggers),
        backgroundImageRegularExpressionActivationTriggers: (l.backgroundImageRegularExpressionActivationTriggers as Record<number, string>) || {},
        backgroundImageWeights: (l.backgroundImageWeights as Record<number, number>) || {},
        playAudioTrackOnEnterWeights: (l.playAudioTrackOnEnterWeights as Record<string, number>) || undefined,
        locationIdBindings: filterValidUuids(l.locationIdBindings as string[] | undefined),
        locationIdBindingRegularExpressionTriggers: filterRecordKeysByUuid(l.locationIdBindingRegularExpressionTriggers as Record<string, string> | undefined),
        characterIdBindings: filterValidUuids(l.characterIdBindings as string[] | undefined),
        globalWeight: (l.globalWeight as number) ?? 1,
        characterWeights: filterRecordKeysByUuid(l.characterWeights as Record<string, number> | undefined),
        ownerIdBindings: filterValidUuids(l.ownerIdBindings as string[] | undefined),
        latitude: typeof l.latitude === 'number' ? l.latitude : undefined,
        longitude: typeof l.longitude === 'number' ? l.longitude : undefined,
        locationIdDistances: filterRecordKeysByUuid(l.locationIdDistances as Record<string, number> | undefined),
        transportIdEnergyRegenerationRate: filterRecordKeysByUuid(l.transportIdEnergyRegenerationRate as Record<string, number> | undefined),
        transportIdEnergyRegenerationRateMultiplier: filterRecordKeysByUuid(l.transportIdEnergyRegenerationRateMultiplier as Record<string, number> | undefined),
        messageFilterNonCoLocatedParticipants: (l.messageFilterNonCoLocatedParticipants as boolean) ?? true,
        messageFilterRegularExpressionActivationTriggers: parseRegexTriggers(l.messageFilterRegularExpressionActivationTriggers),
        messageFilterRegularExpressionDeactivationTriggers: parseRegexTriggers(l.messageFilterRegularExpressionDeactivationTriggers),
        messageFilterRegularExpressionExclusionActivationTriggers: parseRegexTriggers(l.messageFilterRegularExpressionExclusionActivationTriggers),
        messageFilterRegularExpressionExclusionDeactivationTriggers: parseRegexTriggers(l.messageFilterRegularExpressionExclusionDeactivationTriggers),
        useBase64Encoding: (l.useBase64Encoding as boolean) ?? false,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function fillAudioTrackDefaults(t: Record<string, unknown>): AudioTrack {
    const now = Date.now();
    return {
        id: ensureId(t),
        name: (t.name as string) || 'Unnamed',
        description: (t.description as string) || undefined,
        filename: (t.filename as string) || '',
        loop: (t.loop as boolean) ?? true,
        volume: (t.volume as number) ?? 1,
        startFadeDurationMs: (t.startFadeDurationMs as number) ?? 1000,
        endFadeDurationMs: (t.endFadeDurationMs as number) ?? 1000,
        audioCategory: (t.audioCategory as AudioTrack['audioCategory']) ?? 'ambient',
        priority: (t.priority as number) ?? 0,
        playableByParticipants: (t.playableByParticipants as boolean) ?? false,
        regularExpressionActivationTriggers: parseRegexTriggers(t.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(t.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(t.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(t.regularExpressionExclusionDeactivationTriggers),
        locationIdBindings: filterValidUuids(t.locationIdBindings as string[] | undefined),
        eventIdBindings: filterValidUuids(t.eventIdBindings as string[] | undefined),
        transportIdBindings: filterValidUuids(t.transportIdBindings as string[] | undefined),
        contextIdBindings: filterValidUuids(t.contextIdBindings as string[] | undefined),
        characterIdBindings: filterValidUuids(t.characterIdBindings as string[] | undefined),
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function fillTransportDefaults(tr: Record<string, unknown>): Transport {
    const now = Date.now();
    return {
        id: ensureId(tr),
        name: (tr.name as string) || 'Unnamed Transport',
        description: (tr.description as string) || undefined,
        text: (tr.text as string) || '',
        images: Array.isArray(tr.images) ? (tr.images as string[]).filter(i => typeof i === 'string') : [],
        actionStaminaConsumptionReductionMultiplier: (tr.actionStaminaConsumptionReductionMultiplier as number) ?? 1,
        actionStaminaRegenerationRateMultiplier: (tr.actionStaminaRegenerationRateMultiplier as number) ?? 1,
        maximumEnergy: (tr.maximumEnergy as number) ?? 100,
        energyConsumptionPerKilometer: (tr.energyConsumptionPerKilometer as number) ?? 1,
        capacity: (tr.capacity as number) ?? 4,
        ownerIdBindings: filterValidUuids(tr.ownerIdBindings as string[] | undefined),
        energyRegenerationRate: (tr.energyRegenerationRate as number) ?? 0,
        regularExpressionActivationTriggers: parseRegexTriggers(tr.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(tr.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(tr.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(tr.regularExpressionExclusionDeactivationTriggers),
        useBase64Encoding: (tr.useBase64Encoding as boolean) ?? false,
        firstCreatedTimestamp: (tr.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (tr.lastUpdatedTimestamp as number) || now,
    };
}

function fillEventDefaults(ev: Record<string, unknown>): Event {
    const now = Date.now();
    return {
        id: ensureId(ev),
        name: (ev.name as string) || 'Unnamed Event',
        description: (ev.description as string) || undefined,
        text: (ev.text as string) || '',
        images: Array.isArray(ev.images) ? (ev.images as string[]).filter(i => typeof i === 'string') : [],
        eventIdBindings: filterValidUuids(ev.eventIdBindings as string[] | undefined),
        locationIdBindings: filterValidUuids(ev.locationIdBindings as string[] | undefined),
        transportIdBindings: filterValidUuids(ev.transportIdBindings as string[] | undefined),
        characterIdBindings: filterValidUuids(ev.characterIdBindings as string[] | undefined),
        inventoryChange: (ev.inventoryChange && typeof ev.inventoryChange === 'object' && !Array.isArray(ev.inventoryChange))
            ? ev.inventoryChange as Record<string, any>
            : {},
        toolChange: (ev.toolChange && typeof ev.toolChange === 'object' && !Array.isArray(ev.toolChange))
            ? ev.toolChange as Record<string, boolean>
            : {},
        physicalKeyChange: (ev.physicalKeyChange && typeof ev.physicalKeyChange === 'object' && !Array.isArray(ev.physicalKeyChange))
            ? ev.physicalKeyChange as Record<string, number>
            : {},
        remoteKeyChange: (ev.remoteKeyChange && typeof ev.remoteKeyChange === 'object' && !Array.isArray(ev.remoteKeyChange))
            ? ev.remoteKeyChange as Record<string, number>
            : {},
        regularExpressionActivationTriggers: parseRegexTriggers(ev.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(ev.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(ev.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(ev.regularExpressionExclusionDeactivationTriggers),
        useBase64Encoding: (ev.useBase64Encoding as boolean) ?? false,
        firstCreatedTimestamp: (ev.firstCreatedTimestamp as number) || now,
        lastUpdatedTimestamp: (ev.lastUpdatedTimestamp as number) || now,
    };
}

function fillPromptBlockDefaults(b: Record<string, unknown>): PromptBlock {
    const now = Date.now();
    return {
        id: ensureId(b),
        name: (b.name as string) || 'Unnamed',
        description: (b.description as string) || undefined,
        text: (b.text as string) || '',
        images: (b.images as string[]) || [],
        regularExpressionActivationTriggers: parseRegexTriggers(b.regularExpressionActivationTriggers),
        regularExpressionDeactivationTriggers: parseRegexTriggers(b.regularExpressionDeactivationTriggers),
        regularExpressionExclusionActivationTriggers: parseRegexTriggers(b.regularExpressionExclusionActivationTriggers),
        regularExpressionExclusionDeactivationTriggers: parseRegexTriggers(b.regularExpressionExclusionDeactivationTriggers),
        messageFilterRegularExpressionActivationTriggers: parseRegexTriggers(b.messageFilterRegularExpressionActivationTriggers),
        messageFilterRegularExpressionDeactivationTriggers: parseRegexTriggers(b.messageFilterRegularExpressionDeactivationTriggers),
        messageFilterRegularExpressionExclusionActivationTriggers: parseRegexTriggers(b.messageFilterRegularExpressionExclusionActivationTriggers),
        messageFilterRegularExpressionExclusionDeactivationTriggers: parseRegexTriggers(b.messageFilterRegularExpressionExclusionDeactivationTriggers),
        characterIdBindings: filterValidUuids(b.characterIdBindings as string[] | undefined),
        contextIdBindings: filterValidUuids(b.contextIdBindings as string[] | undefined),
        locationIdBindings: filterValidUuids(b.locationIdBindings as string[] | undefined),
        transportIdBindings: filterValidUuids(b.transportIdBindings as string[] | undefined),
        eventIdBindings: filterValidUuids(b.eventIdBindings as string[] | undefined),
        useBase64Encoding: (b.useBase64Encoding as boolean) ?? false,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function parseParticipantScopeModes(raw: unknown): Record<cacheConfigurationType, participantScopeMode> {
    const defaults: Record<cacheConfigurationType, participantScopeMode> = { 'Character Name': 'coLocated', 'System Prompt': 'coLocated', 'Think Prompt': 'coLocated' };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
    const obj = raw as Record<string, unknown>;
    const result = { ...defaults };
    const validModes: participantScopeMode[] = ['current', 'coLocated', 'all'];
    for (const key of Object.keys(defaults) as cacheConfigurationType[]) {
        if (key in obj && typeof obj[key] === 'string' && validModes.includes(obj[key] as participantScopeMode)) {
            result[key] = obj[key] as participantScopeMode;
        }
    }
    return result;
}

function parseParticipantInsertionModes(raw: unknown): Record<cacheConfigurationType, participantInsertionMode> {
    const defaults: Record<cacheConfigurationType, participantInsertionMode> = { 'Character Name': 'dynamic', 'System Prompt': 'dynamic', 'Think Prompt': 'dynamic' };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
    const obj = raw as Record<string, unknown>;
    const result = { ...defaults };
    const validModes: participantInsertionMode[] = ['dynamic', 'static'];
    for (const key of Object.keys(defaults) as cacheConfigurationType[]) {
        if (key in obj && typeof obj[key] === 'string' && validModes.includes(obj[key] as participantInsertionMode)) {
            result[key] = obj[key] as participantInsertionMode;
        }
    }
    return result;
}

function parseParticipantsKnownNamesLimits(raw: unknown): Record<cacheConfigurationType, number> {
    const defaults: Record<cacheConfigurationType, number> = { 'Character Name': -1, 'System Prompt': -1, 'Think Prompt': -1 };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
    const obj = raw as Record<string, unknown>;
    const result = { ...defaults };
    for (const key of Object.keys(defaults) as cacheConfigurationType[]) {
        if (key in obj && typeof obj[key] === 'number') {
            const val = Math.round(obj[key] as number);
            result[key] = Math.max(-1, val);
        }
    }
    return result;
}

function parseNarrateTextCharacterIds(raw: unknown): Partial<Record<textType, string>> {
    const defaults: Partial<Record<textType, string>> = {
        normal: '', quote: '', bold: '', italic: '',
        underline: '', parenthesis: '', bracket: '', brace: '',
        strikethrough: '', code: '', block_quote: '', header: '',
        code_block: '', hide: '', invisible: '', think_block: '',
    };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
    const obj = raw as Record<string, unknown>;
    const result = { ...defaults };
    for (const key of Object.keys(defaults) as textType[]) {
        if (key in obj && typeof obj[key] === 'string') {
            const val = obj[key] as string;
            result[key] = UUID_REGEX.test(val) ? val : '';
        }
    }
    return result;
}

function fillProfileDefaults(p: Record<string, unknown>): Profile {
    const now = Date.now();
    const rawNarrateTexts = (p.narrateTexts && typeof p.narrateTexts === 'object') ? p.narrateTexts as Record<string, unknown> : {};

    return {
        id: ensureId(p),
        name: (p.name as string) || 'Unnamed',
        description: (p.description as string) || undefined,
        autonomousMode: (p.autonomousMode as boolean) ?? false,
        autonomousInteractionIntervalMs: (p.autonomousInteractionIntervalMs as number) ?? 10000,
        proactiveMode: typeof p.proactiveMode === 'boolean' ? p.proactiveMode : false,
        realTimeMode: typeof p.realTimeMode === 'boolean' ? p.realTimeMode : false,
        realTimeInteractionIntervalMs: typeof p.realTimeInteractionIntervalMs === 'number' && Number.isFinite(p.realTimeInteractionIntervalMs) ? Math.max(50, p.realTimeInteractionIntervalMs) : 1000,
        enableVisualPerception: typeof p.enableVisualPerception === 'boolean' ? p.enableVisualPerception : false,
        enableScreenPerception: typeof p.enableScreenPerception === 'boolean' ? p.enableScreenPerception : false,
        enableAudioPerception: typeof p.enableAudioPerception === 'boolean' ? p.enableAudioPerception : false,
        enableAutoSpeechDetection: (p.enableAutoSpeechDetection as boolean) ?? false,
        speechVolumeActivationThreshold: (p.speechVolumeActivationThreshold as number) ?? 18,
        speechSilenceVolumeActivationThreshold: (p.speechSilenceVolumeActivationThreshold as number) ?? 8,
        speechSilenceThresholdMs: (p.speechSilenceThresholdMs as number) ?? 2000,
        voiceActivityProbabilityThreshold: (p.voiceActivityProbabilityThreshold as number) ?? 0.5,
        volume: (p.volume as number) ?? -1,
        forceNameReveal: (p.forceNameReveal as boolean) ?? false,
        enableAmbientNarration: (p.enableAmbientNarration as boolean) ?? false,
        nonProtagonistToolUsageDisplayMode: parseToolUsageDisplayMode(p.nonProtagonistToolUsageDisplayMode, 'icon'),
        nonProtagonistToolUsageDisplayPlacementMode: parseToolUsageDisplayPlacementMode(p.nonProtagonistToolUsageDisplayPlacementMode, 'before sentence'),
        nonSelfProtagonistToolUsageDisplayMode: parseToolUsageDisplayMode(p.nonSelfProtagonistToolUsageDisplayMode, 'icon'),
        nonSelfProtagonistToolUsageDisplayPlacementMode: parseToolUsageDisplayPlacementMode(p.nonSelfProtagonistToolUsageDisplayPlacementMode, 'before sentence'),
        selfProtagonistToolUsageDisplayMode: parseToolUsageDisplayMode(p.selfProtagonistToolUsageDisplayMode, 'detailed'),
        selfProtagonistToolUsageDisplayPlacementMode: parseToolUsageDisplayPlacementMode(p.selfProtagonistToolUsageDisplayPlacementMode, 'before sentence'),
        enableCharacterExpression: (p.enableCharacterExpression as boolean) ?? false,
        randomizeTextCharacterInjection: (p.randomizeTextCharacterInjection as boolean) ?? false,
        randomizeTextCharacterInjectionOnRetry: (p.randomizeTextCharacterInjectionOnRetry as boolean) ?? true,
        maximumNumberOfTextCharacterRandomizationPerModel: (p.maximumNumberOfTextCharacterRandomizationPerModel as number) ?? 1,
        useFrontCameraImage: (p.useFrontCameraImage as tristateInteger) ?? 0,
        // Profile tuning values: -1 = "defer to the character's own value" (same as serverStorage.tsx).
        // A profile that sets a real number overrides every character, so an imported profile must not do that by default.
        numberOfMessagesToDisableThinkPrompt: (p.numberOfMessagesToDisableThinkPrompt as number) ?? -1,
        numberOfMessagesToDisableMetaThinkInstructions: (p.numberOfMessagesToDisableMetaThinkInstructions as number) ?? -1,
        numberOfMessagesToDisableDialoguePrompt: (p.numberOfMessagesToDisableDialoguePrompt as number) ?? -1,
        numberOfMessagesToDisableStarterPrompt: (p.numberOfMessagesToDisableStarterPrompt as number) ?? -1,
        forceEqualInitiative: (p.forceEqualInitiative as boolean) ?? false,
        chatProbability: (p.chatProbability as number) ?? -1,
        maximumChatStamina: (p.maximumChatStamina as number) ?? -1,
        chatStaminaRegenerationRate: (p.chatStaminaRegenerationRate as number) ?? -1,
        maximumActionStamina: (p.maximumActionStamina as number) ?? -1,
        actionStaminaRegenerationRate: (p.actionStaminaRegenerationRate as number) ?? -1,
        nameSensitivity: (p.nameSensitivity as number) ?? -1,
        visualSensitivity: (p.visualSensitivity as number) ?? -1,
        audioSensitivity: (p.audioSensitivity as number) ?? -1,
        chatImpatienceSensitivity: (p.chatImpatienceSensitivity as number) ?? -1,
        skipProbability: (p.skipProbability as number) ?? -1,
        memoryRetentionWeight: (p.memoryRetentionWeight as number) ?? -1,
        contextSensitivity: (p.contextSensitivity as number) ?? -1,
        participantScopeModes: parseParticipantScopeModes(p.participantScopeModes),
        participantInsertionModes: parseParticipantInsertionModes(p.participantInsertionModes),
        participantsKnownNamesLimits: parseParticipantsKnownNamesLimits(p.participantsKnownNamesLimits),
        minimalVolatileCacheMode: (p.minimalVolatileCacheMode as boolean) ?? false,
        doNotInjectDefaultStopTokens: (p.doNotInjectDefaultStopTokens as boolean) ?? false,
        enableSpeculativeMarkov: (p.enableSpeculativeMarkov as boolean) ?? false,
        visualPerceptionDeviceType: parseDeviceType(p.visualPerceptionDeviceType),
        audioPerceptionDeviceType: parseDeviceType(p.audioPerceptionDeviceType),
        sentimentalAnalysisDeviceType: parseDeviceType(p.sentimentalAnalysisDeviceType),
        voiceActivityDetectionDeviceType: parseDeviceType(p.voiceActivityDetectionDeviceType),
        embeddingDeviceType: parseDeviceType(p.embeddingDeviceType),
        autoResumeSignals: Array.isArray(p.autoResumeSignals) ? (p.autoResumeSignals as Record<string, unknown>[]).map(a => ({
            regularExpressionActivationTrigger: (a.regularExpressionActivationTrigger as string) || undefined,
            regularExpressionDeactivationTrigger: (a.regularExpressionDeactivationTrigger as string) || undefined,
            stopPattern: (a.stopPattern as string) || '',
            minimumLength: (a.minimumLength as string) || '0',
            maximumNumberOfAutoResumes: (a.maximumNumberOfAutoResumes as number) ?? 10,
        }) as AutoResumeSignal) : [],
        textGenerationBehaviourOnNarration: (p.textGenerationBehaviourOnNarration as textGenerationBehaviourOnNarration) ?? 'wait',
        narrateTexts: {
            normal: (rawNarrateTexts.normal as boolean) ?? defaultNarrateTexts.normal,
            quote: (rawNarrateTexts.quote as boolean) ?? defaultNarrateTexts.quote,
            bold: (rawNarrateTexts.bold as boolean) ?? defaultNarrateTexts.bold,
            underline: (rawNarrateTexts.underline as boolean) ?? defaultNarrateTexts.underline,
            italic: (rawNarrateTexts.italic as boolean) ?? defaultNarrateTexts.italic,
            parenthesis: (rawNarrateTexts.parenthesis as boolean) ?? defaultNarrateTexts.parenthesis,
            bracket: (rawNarrateTexts.bracket as boolean) ?? defaultNarrateTexts.bracket,
            brace: (rawNarrateTexts.brace as boolean) ?? defaultNarrateTexts.brace,
            strikethrough: (rawNarrateTexts.strikethrough as boolean) ?? defaultNarrateTexts.strikethrough,
            code: (rawNarrateTexts.code as boolean) ?? defaultNarrateTexts.code,
            block_quote: (rawNarrateTexts.block_quote as boolean) ?? defaultNarrateTexts.block_quote,
            header: (rawNarrateTexts.header as boolean) ?? defaultNarrateTexts.header,
            code_block: (rawNarrateTexts.code_block as boolean) ?? defaultNarrateTexts.code_block,
            hide: (rawNarrateTexts.hide as boolean) ?? defaultNarrateTexts.hide,
            think_block: (rawNarrateTexts.think_block as boolean) ?? defaultNarrateTexts.think_block,
        },
        narrateTextCharacterIds: parseNarrateTextCharacterIds(p.narrateTextCharacterIds),
        tools: parseToolsRecord(p.tools, defaultProfileTools) as Record<tool, tristateInteger>,
        inputStrategy: (p.inputStrategy as Profile['inputStrategy']) || [...defaultInputStrategy],
        promptFormatMode: parsePromptFormatMode(p.promptFormatMode),
        entityImageTypes: Array.isArray(p.entityImageTypes)
            ? (p.entityImageTypes as string[]).filter((t): t is entityImageType => ['promptBlock', 'context', 'location', 'character', 'transport', 'event', 'screenshot'].includes(t))
            : [...defaultEntityImageTypes],
        summarizers: Array.isArray(p.summarizers)
            ? (p.summarizers as Record<string, unknown>[]).map(item => fillSummarizerDefaults(item))
            : [],
        scenePositivePrompt: (p.scenePositivePrompt as string) || undefined,
        sceneNegativePrompt: (p.sceneNegativePrompt as string) || undefined,
        sceneImageWidth: (p.sceneImageWidth as number) ?? 1280,
        sceneImageHeight: (p.sceneImageHeight as number) ?? 720,
        sceneImageInstructions: (p.sceneImageInstructions as string) || undefined,
        sceneVideoWidth: (p.sceneVideoWidth as number) ?? 854,
        sceneVideoHeight: (p.sceneVideoHeight as number) ?? 480,
        sceneVideoMaximumDurationMs: (p.sceneVideoMaximumDurationMs as number) ?? 10000,
        sceneVideoMinimumDurationMs: (p.sceneVideoMinimumDurationMs as number) ?? 1000,
        sceneVideoInstructions: (p.sceneVideoInstructions as string) || undefined,
        characterLanguageModelTokenSampler: (p.characterLanguageModelTokenSampler && typeof p.characterLanguageModelTokenSampler === 'object') ? fillTokenSamplerDefaults(p.characterLanguageModelTokenSampler as Record<string, unknown>) : undefined,
        characterTextToSpeechModelTokenSampler: (p.characterTextToSpeechModelTokenSampler && typeof p.characterTextToSpeechModelTokenSampler === 'object') ? fillTokenSamplerDefaults(p.characterTextToSpeechModelTokenSampler as Record<string, unknown>) : undefined,
        webpageSummarizationTokenSampler: (p.webpageSummarizationTokenSampler && typeof p.webpageSummarizationTokenSampler === 'object') ? fillTokenSamplerDefaults(p.webpageSummarizationTokenSampler as Record<string, unknown>) : undefined,
        interactionDataSummarizationTokenSampler: (p.interactionDataSummarizationTokenSampler && typeof p.interactionDataSummarizationTokenSampler === 'object') ? fillTokenSamplerDefaults(p.interactionDataSummarizationTokenSampler as Record<string, unknown>) : undefined,
        characterStopPattern: (p.characterStopPattern && typeof p.characterStopPattern === 'object') ? fillStopPatternDefaults(p.characterStopPattern as Record<string, unknown>) : undefined,
        webpageSummarizationStopPattern: (p.webpageSummarizationStopPattern && typeof p.webpageSummarizationStopPattern === 'object') ? fillStopPatternDefaults(p.webpageSummarizationStopPattern as Record<string, unknown>) : undefined,
        interactionDataSummarizationStopPattern: (p.interactionDataSummarizationStopPattern && typeof p.interactionDataSummarizationStopPattern === 'object') ? fillStopPatternDefaults(p.interactionDataSummarizationStopPattern as Record<string, unknown>) : undefined,
        characterDialogueRetrievalConfiguration: fillRetrievalConfigurationDefaults(p.characterDialogueRetrievalConfiguration),
        characterStarterPromptRetrievalConfiguration: fillRetrievalConfigurationDefaults(p.characterStarterPromptRetrievalConfiguration),
        characterKnowledgeRetrievalConfiguration: fillRetrievalConfigurationDefaults(p.characterKnowledgeRetrievalConfiguration),
        characterMemoryRetrievalConfiguration: fillRetrievalConfigurationDefaults(p.characterMemoryRetrievalConfiguration),
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

export function tryParseGeneratedOutput(text: string, tokenSamplers: TokenSampler[]): GeneratedOutput | null {
    try {
        const parsed: any = parseJsonLenient(text);
        if (!parsed || typeof parsed !== 'object') return null;
        // Models invent IDs ("b2g3h4i5-..."). ensureId() keeps them, but filterValidUuids() then silently drops
        // every reference to them, so swap them for real UUIDs (and rewrite the references) before anything else.
        repairInvalidIds(parsed as Record<string, unknown>);
        const result: GeneratedOutput = {};

        if (Array.isArray(parsed.characters)) {
            result.characters = parsed.characters.map((c: Record<string, unknown>) => fillCharacterDefaults(c, tokenSamplers));
        }
        if (Array.isArray(parsed.contexts)) {
            result.contexts = parsed.contexts.map((c: Record<string, unknown>) => fillContextDefaults(c));
        }
        if (Array.isArray(parsed.locations)) {
            result.locations = parsed.locations.map((l: Record<string, unknown>) => fillLocationDefaults(l));
        }
        if (Array.isArray(parsed.audioTracks)) {
            result.audioTracks = parsed.audioTracks.map((t: Record<string, unknown>) => fillAudioTrackDefaults(t));
        }
        if (Array.isArray(parsed.transports)) {
            result.transports = parsed.transports.map((tr: Record<string, unknown>) => fillTransportDefaults(tr));
        }
        if (Array.isArray(parsed.events)) {
            result.events = parsed.events.map((ev: Record<string, unknown>) => fillEventDefaults(ev));
        }
        if (Array.isArray(parsed.languageModels)) {
            result.languageModels = parsed.languageModels.map((m: Record<string, unknown>) => fillLanguageModelDefaults(m));
        }
        if (Array.isArray(parsed.textToSpeechModels)) {
            result.textToSpeechModels = parsed.textToSpeechModels.map((m: Record<string, unknown>) => fillTextToSpeechModelDefaults(m));
        }
        if (Array.isArray(parsed.speechToTextModels)) {
            result.speechToTextModels = parsed.speechToTextModels.map((m: Record<string, unknown>) => fillSpeechToTextModelDefaults(m));
        }
        if (Array.isArray(parsed.imageGenerationModels)) {
            result.imageGenerationModels = parsed.imageGenerationModels.map((m: Record<string, unknown>) => fillImageGenerationModelDefaults(m));
        }
        if (Array.isArray(parsed.videoGenerationModels)) {
            result.videoGenerationModels = parsed.videoGenerationModels.map((v: Record<string, unknown>) => fillVideoGenerationModelDefaults(v));
        }
        if (Array.isArray(parsed.decisionModels)) {
            result.decisionModels = parsed.decisionModels.map((d: Record<string, unknown>) => fillDecisionModelDefaults(d));
        }
        if (Array.isArray(parsed.promptBlocks)) {
            result.promptBlocks = parsed.promptBlocks.map((b: Record<string, unknown>) => fillPromptBlockDefaults(b));
        }
        if (Array.isArray(parsed.summarizers)) {
            result.summarizers = parsed.summarizers.map((s: Record<string, unknown>) => fillSummarizerDefaults(s));
        }
        if (Array.isArray(parsed.retrievalConfigurations)) {
            (result as any).retrievalConfigurations = parsed.retrievalConfigurations
                .map((r: unknown) => fillRetrievalConfigurationDefaults(r))
                .filter((r: RetrievalConfiguration | undefined): r is RetrievalConfiguration => !!r);
        }
        if (Array.isArray(parsed.applicationProgrammingInterfaceKeyContainers)) {
            (result as any).applicationProgrammingInterfaceKeyContainers = parsed.applicationProgrammingInterfaceKeyContainers.map(
                (kc: Record<string, unknown>) => fillApplicationProgrammingInterfaceKeyContainerDefaults(kc)
            );
        }
        if (parsed.profile && typeof parsed.profile === 'object') {
            result.profile = fillProfileDefaults(parsed.profile as Record<string, unknown>);
        }
        if (Array.isArray(parsed.languageModelStrategies)) {
            result.languageModelStrategies = parsed.languageModelStrategies.map((s: Record<string, unknown>) => fillLanguageModelStrategyDefaults(s));
        }
        if (Array.isArray(parsed.textToSpeechModelStrategies)) {
            result.textToSpeechModelStrategies = parsed.textToSpeechModelStrategies.map((s: Record<string, unknown>) => fillTextToSpeechModelStrategyDefaults(s));
        }
        if (Array.isArray(parsed.speechToTextModelStrategies)) {
            result.speechToTextModelStrategies = parsed.speechToTextModelStrategies.map((s: Record<string, unknown>) => fillSpeechToTextModelStrategyDefaults(s));
        }
        if (Array.isArray(parsed.imageGenerationModelStrategies)) {
            result.imageGenerationModelStrategies = parsed.imageGenerationModelStrategies.map((s: Record<string, unknown>) => fillImageGenerationModelStrategyDefaults(s));
        }
        if (Array.isArray(parsed.videoGenerationModelStrategies)) {
            result.videoGenerationModelStrategies = parsed.videoGenerationModelStrategies.map((s: Record<string, unknown>) => fillVideoGenerationModelStrategyDefaults(s));
        }
        if (Array.isArray(parsed.decisionModelStrategies)) {
            result.decisionModelStrategies = parsed.decisionModelStrategies.map((s: Record<string, unknown>) => fillDecisionModelStrategyDefaults(s));
        }
        if (Array.isArray(parsed.entityFolders)) {
            result.entityFolders = parsed.entityFolders.map((f: Record<string, unknown>) => fillEntityFolderDefaults(f));
        }

        if (parsed.world && typeof parsed.world === 'object') {
            const w = parsed.world as Record<string, unknown>;
            result.world = {
                name: (w.name as string) || 'Unnamed World',
                description: (w.description as string) || undefined,
                characters: Array.isArray(w.characters) ? w.characters.map((c: Record<string, unknown>) => fillCharacterDefaults(c, tokenSamplers)) : [],
                contexts: Array.isArray(w.contexts) ? w.contexts.map((c: Record<string, unknown>) => fillContextDefaults(c)) : [],
                locations: Array.isArray(w.locations) ? w.locations.map((l: Record<string, unknown>) => fillLocationDefaults(l)) : [],
                audioTracks: Array.isArray(w.audioTracks) ? w.audioTracks.map((t: Record<string, unknown>) => fillAudioTrackDefaults(t)) : [],
                transports: Array.isArray(w.transports) ? w.transports.map((tr: Record<string, unknown>) => fillTransportDefaults(tr)) : [],
                events: Array.isArray(w.events) ? w.events.map((ev: Record<string, unknown>) => fillEventDefaults(ev)) : [],
                promptBlocks: Array.isArray(w.promptBlocks) ? w.promptBlocks.map((b: Record<string, unknown>) => fillPromptBlockDefaults(b)) : [],
                profile: w.profile && typeof w.profile === 'object' ? fillProfileDefaults(w.profile as Record<string, unknown>) : undefined,
            };
        }

        if (
            !result.characters && !result.contexts && !result.locations &&
            !result.audioTracks && !result.transports && !result.events &&
            !result.world &&
            !result.languageModels && !result.textToSpeechModels && !result.speechToTextModels &&
            !result.imageGenerationModels && !result.videoGenerationModels && !result.decisionModels &&
            !result.promptBlocks && !result.summarizers &&
            !(result as any).retrievalConfigurations && !(result as any).applicationProgrammingInterfaceKeyContainers &&
            !result.profile &&
            !result.languageModelStrategies && !result.textToSpeechModelStrategies && !result.speechToTextModelStrategies &&
            !result.imageGenerationModelStrategies && !result.videoGenerationModelStrategies && !result.decisionModelStrategies &&
            !result.entityFolders
        ) {
            return null;
        }
        return result;
    } catch { return null; }
}

export function deriveHistoryLabel(output: GeneratedOutput): string {
    if (output.world) return `🌍 ${output.world.name}`;
    if (output.characters?.length) return `🎭 ${output.characters[0].name}${output.characters.length > 1 ? ` +${output.characters.length - 1}` : ''}`;
    if (output.contexts?.length) return `📜 ${output.contexts[0].name}${output.contexts.length > 1 ? ` +${output.contexts.length - 1}` : ''}`;
    if (output.locations?.length) return `📍 ${output.locations[0].name}${output.locations.length > 1 ? ` +${output.locations.length - 1}` : ''}`;
    if (output.audioTracks?.length) return `🔊 ${output.audioTracks[0].name}${output.audioTracks.length > 1 ? ` +${output.audioTracks.length - 1}` : ''}`;
    if (output.transports?.length) return `🛞 ${output.transports[0].name}${output.transports.length > 1 ? ` +${output.transports.length - 1}` : ''}`;
    if (output.events?.length) return `📅 ${output.events[0].name}${output.events.length > 1 ? ` +${output.events.length - 1}` : ''}`;
    if (output.promptBlocks?.length) return `🧱 ${output.promptBlocks[0].name}${output.promptBlocks.length > 1 ? ` +${output.promptBlocks.length - 1}` : ''}`;
    if (output.summarizers?.length) return `📝 ${output.summarizers[0].name}${output.summarizers.length > 1 ? ` +${output.summarizers.length - 1}` : ''}`;
    const rcs = (output as any).retrievalConfigurations as RetrievalConfiguration[] | undefined;
    if (rcs?.length) return `🧭 ${rcs[0].name}${rcs.length > 1 ? ` +${rcs.length - 1}` : ''}`;
    const kcs = (output as any).applicationProgrammingInterfaceKeyContainers as ApplicationProgrammingInterfaceKeyContainer[] | undefined;
    if (kcs?.length) return `🗝️ ${kcs[0].name}${kcs.length > 1 ? ` +${kcs.length - 1}` : ''}`;
    if (output.profile) return `👤 ${output.profile.name}`;
    if (output.languageModelStrategies?.length) return `🧠 ${output.languageModelStrategies[0].name}${output.languageModelStrategies.length > 1 ? ` +${output.languageModelStrategies.length - 1}` : ''}`;
    if (output.textToSpeechModelStrategies?.length) return `🗣️ ${output.textToSpeechModelStrategies[0].name}${output.textToSpeechModelStrategies.length > 1 ? ` +${output.textToSpeechModelStrategies.length - 1}` : ''}`;
    if (output.speechToTextModelStrategies?.length) return `🎙️ ${output.speechToTextModelStrategies[0].name}${output.speechToTextModelStrategies.length > 1 ? ` +${output.speechToTextModelStrategies.length - 1}` : ''}`;
    if (output.imageGenerationModelStrategies?.length) return `🎨 ${output.imageGenerationModelStrategies[0].name}${output.imageGenerationModelStrategies.length > 1 ? ` +${output.imageGenerationModelStrategies.length - 1}` : ''}`;
    if (output.videoGenerationModelStrategies?.length) return `🎬 ${output.videoGenerationModelStrategies[0].name}${output.videoGenerationModelStrategies.length > 1 ? ` +${output.videoGenerationModelStrategies.length - 1}` : ''}`;
    if (output.decisionModelStrategies?.length) return `⚖️ ${output.decisionModelStrategies[0].name}${output.decisionModelStrategies.length > 1 ? ` +${output.decisionModelStrategies.length - 1}` : ''}`;
    if (output.entityFolders?.length) return `📁 ${output.entityFolders[0].name}${output.entityFolders.length > 1 ? ` +${output.entityFolders.length - 1}` : ''}`;
    return 'Unknown';
}

export function resolveWorldCrossReferences(
    world: NonNullable<GeneratedOutput['world']>,
    injectLocationImages: boolean,
    allAudioTracks: AudioTrack[],
): {
    characters: Character[];
    contexts: Context[];
    locations: Location[];
    audioTracks: AudioTrack[];
    transports: Transport[];
    events: Event[];
    promptBlocks: PromptBlock[];
    profile?: Profile;
} {
    const characters = world.characters;
    const contexts = world.contexts;
    const locations = world.locations;

    for (const context of contexts) {
        context.characterIdBindings = filterValidUuids(context.characterIdBindings);
        context.locationIdBindings = filterValidUuids(context.locationIdBindings);
        context.transportIdBindings = filterValidUuids(context.transportIdBindings);
        context.eventIdBindings = filterValidUuids(context.eventIdBindings);
    }

    for (const character of characters) {
        for (const clothing of character.clothings) {
            clothing.clothingIdBindings = filterValidUuids(clothing.clothingIdBindings);
        }
        for (const injection of character.textCharacterInjections) {
            injection.textCharacterInjectionBindings = filterValidUuids(injection.textCharacterInjectionBindings);
        }
        if (character.dialoguePrompts) {
            for (const dp of character.dialoguePrompts) {
                dp.dialoguePromptBindings = filterValidUuids(dp.dialoguePromptBindings);
            }
        }
        if (character.knowledgePrompts) {
            for (const kp of character.knowledgePrompts) {
                kp.knowledgePromptBindings = filterValidUuids(kp.knowledgePromptBindings);
            }
        }
    }

    const resolvedLocations: Location[] = locations.map(l => ({
        ...l,
        images: injectLocationImages ? l.images : [],
        locationIdBindings: filterValidUuids(l.locationIdBindings),
        locationIdBindingRegularExpressionTriggers: filterRecordKeysByUuid(l.locationIdBindingRegularExpressionTriggers),
        characterIdBindings: filterValidUuids(l.characterIdBindings),
        characterWeights: filterRecordKeysByUuid(l.characterWeights),
        ownerIdBindings: filterValidUuids(l.ownerIdBindings),
        locationIdDistances: filterRecordKeysByUuid(l.locationIdDistances),
        transportIdEnergyRegenerationRate: filterRecordKeysByUuid(l.transportIdEnergyRegenerationRate),
        transportIdEnergyRegenerationRateMultiplier: filterRecordKeysByUuid(l.transportIdEnergyRegenerationRateMultiplier),
        playAudioTrackOnEnterWeights: filterRecordKeysByUuid(l.playAudioTrackOnEnterWeights),
    }));

    const audioTracks: AudioTrack[] = world.audioTracks.map(t => {
        const existing = allAudioTracks.find(at => at.id === t.id);
        if (existing) return existing;
        return {
            ...t,
            locationIdBindings: filterValidUuids(t.locationIdBindings),
            eventIdBindings: filterValidUuids(t.eventIdBindings),
            transportIdBindings: filterValidUuids(t.transportIdBindings),
            contextIdBindings: filterValidUuids(t.contextIdBindings),
            characterIdBindings: filterValidUuids(t.characterIdBindings),
        };
    });

    const transports: Transport[] = (world.transports || []).map(tr => ({
        ...tr,
        ownerIdBindings: filterValidUuids(tr.ownerIdBindings),
    }));

    const events: Event[] = (world.events || []).map(ev => ({
        ...ev,
        eventIdBindings: filterValidUuids(ev.eventIdBindings),
        locationIdBindings: filterValidUuids(ev.locationIdBindings),
        transportIdBindings: filterValidUuids(ev.transportIdBindings),
        characterIdBindings: filterValidUuids(ev.characterIdBindings),
    }));

    const promptBlocks: PromptBlock[] = world.promptBlocks.map(b => ({
        ...b,
        characterIdBindings: filterValidUuids(b.characterIdBindings),
        contextIdBindings: filterValidUuids(b.contextIdBindings),
        locationIdBindings: filterValidUuids(b.locationIdBindings),
        transportIdBindings: filterValidUuids(b.transportIdBindings),
        eventIdBindings: filterValidUuids(b.eventIdBindings),
    }));

    return {
        characters,
        contexts,
        locations: resolvedLocations,
        audioTracks,
        transports,
        events,
        promptBlocks,
        profile: world.profile,
    };
}

/**
 * Hand-written / AI-generated JSON pasted into the importer carries no timestamps, so entities without
 * them are run through the same default-filling used for generated output (memories, bindings, tools,
 * stamina defaults, ...). Exported entities always carry timestamps and are left exactly as they are.
 */
export function fillAuthoredEntityDefaults(root: Record<string, unknown>): void {
    const fillers: Record<string, (entity: Record<string, unknown>) => unknown> = {
        characters: entity => fillCharacterDefaults(entity, []),
        contexts: fillContextDefaults,
        locations: fillLocationDefaults,
        audioTracks: fillAudioTrackDefaults,
        transports: fillTransportDefaults,
        events: fillEventDefaults,
        promptBlocks: fillPromptBlockDefaults,
        profiles: fillProfileDefaults,
    };
    for (const [key, fill] of Object.entries(fillers)) {
        const list = root[key];
        if (!Array.isArray(list)) continue;
        root[key] = list.map(item =>
            isPlainObject(item) && typeof item.firstCreatedTimestamp !== 'number' ? fill(item) : item,
        );
    }
}

/**
 * Slim exports: keys whose value is empty ("", [] or {}) are left out of exported JSON and put back on import.
 *
 * Whether a key may be left out is NOT hard-coded. It is derived from the default-fillers above, which are the
 * app's own definition of "absent": an empty value is only dropped when running it through the filler gives
 * exactly what an absent key gives. So
 *   - description: ""            -> dropped (absent and "" both fill to ""),
 *   - memorySearchSpaces: []     -> kept    (absent = undefined, [] = "search nowhere"),
 *   - entityImageTypes: []       -> kept    (absent = the default list, [] = "none"),
 *   - name: ""                   -> kept    (absent = "Unnamed"),
 *   - 0 and false               -> never treated as empty,
 *   - keys the filler does not know -> kept,
 *   - array elements and Record contents (memories, images, weights, ...) -> never touched.
 * Only exported entities (numeric firstCreatedTimestamp) are slimmed / restored; hand-written entities go
 * through the fillers instead.
 */
type SlimFiller = (raw: Record<string, unknown>) => unknown;

interface SlimNode {
    id: string;
    fill: SlimFiller;
    children?: Record<string, { node: SlimNode; many: boolean }>;
}

type EmptyKind = 'string' | 'array' | 'object';

const slimStopPattern: SlimNode = { id: 'stopPattern', fill: fillStopPatternDefaults };
const slimTokenSampler: SlimNode = {
    id: 'tokenSampler',
    fill: fillTokenSamplerDefaults,
    children: { stopPatterns: { node: slimStopPattern, many: true } },
};
const slimSummarizer: SlimNode = { id: 'summarizer', fill: fillSummarizerDefaults };
const slimStarterPrompt: SlimNode = { id: 'starterPrompt', fill: raw => parseStarterPrompts([raw])?.[0] };
const slimDialoguePrompt: SlimNode = { id: 'dialoguePrompt', fill: fillDialoguePromptDefaults };
const slimKnowledgePrompt: SlimNode = { id: 'knowledgePrompt', fill: fillKnowledgePromptDefaults };
const slimClothing: SlimNode = { id: 'clothing', fill: fillClothingDefaults };
const slimTextInjection: SlimNode = { id: 'textCharacterInjection', fill: fillTextCharacterInjectionDefaults };

const slimCharacter: SlimNode = {
    id: 'character',
    fill: raw => fillCharacterDefaults(raw, []),
    children: {
        dialoguePrompts: { node: slimDialoguePrompt, many: true },
        knowledgePrompts: { node: slimKnowledgePrompt, many: true },
        starterPrompts: { node: slimStarterPrompt, many: true },
        clothings: { node: slimClothing, many: true },
        textCharacterInjections: { node: slimTextInjection, many: true },
        stopPatterns: { node: slimStopPattern, many: true },
        languageModelTokenSampler: { node: slimTokenSampler, many: false },
        textToSpeechModelTokenSampler: { node: slimTokenSampler, many: false },
    },
};

const slimProfile: SlimNode = {
    id: 'profile',
    fill: fillProfileDefaults,
    children: {
        summarizers: { node: slimSummarizer, many: true },
        characterLanguageModelTokenSampler: { node: slimTokenSampler, many: false },
        characterTextToSpeechModelTokenSampler: { node: slimTokenSampler, many: false },
        webpageSummarizationTokenSampler: { node: slimTokenSampler, many: false },
        interactionDataSummarizationTokenSampler: { node: slimTokenSampler, many: false },
        characterStopPattern: { node: slimStopPattern, many: false },
        webpageSummarizationStopPattern: { node: slimStopPattern, many: false },
        interactionDataSummarizationStopPattern: { node: slimStopPattern, many: false },
    },
};

// Worlds have no filler: they only hold id lists, and the importer needs all six lists to exist.
const WORLD_ID_LIST_KEYS = ['characterIds', 'contextIds', 'locationIds', 'audioTrackIds', 'transportIds', 'eventIds'];
const slimWorld: SlimNode = {
    id: 'world',
    fill: raw => {
        const out: Record<string, unknown> = { ...raw };
        for (const key of WORLD_ID_LIST_KEYS) out[key] = Array.isArray(raw[key]) ? raw[key] : [];
        return out;
    },
};

const SLIM_TOP_LEVEL: Record<string, SlimNode> = {
    characters: slimCharacter,
    contexts: { id: 'context', fill: fillContextDefaults },
    locations: { id: 'location', fill: fillLocationDefaults },
    audioTracks: { id: 'audioTrack', fill: fillAudioTrackDefaults },
    transports: { id: 'transport', fill: fillTransportDefaults },
    events: { id: 'event', fill: fillEventDefaults },
    promptBlocks: { id: 'promptBlock', fill: fillPromptBlockDefaults },
    profiles: slimProfile,
    worlds: slimWorld,
};

function emptyKindOf(value: unknown): EmptyKind | null {
    if (value === '') return 'string';
    if (Array.isArray(value)) return value.length === 0 ? 'array' : null;
    if (isPlainObject(value)) return Object.keys(value).length === 0 ? 'object' : null;
    return null;
}

function makeEmpty(kind: EmptyKind): unknown {
    return kind === 'string' ? '' : kind === 'array' ? [] : {};
}

const slimDefaultsCache = new Map<string, Record<string, unknown>>();
const slimOmittableCache = new Map<string, boolean>();

/** What the filler produces for an entity with nothing set (the app's meaning of "absent"). */
function slimDefaults(node: SlimNode): Record<string, unknown> {
    let defaults = slimDefaultsCache.get(node.id);
    if (!defaults) {
        try {
            const filled = node.fill({});
            defaults = isPlainObject(filled) ? filled : {};
        } catch {
            defaults = {};
        }
        slimDefaultsCache.set(node.id, defaults);
    }
    return defaults;
}

/** True when an empty `kind` value for `field` means exactly the same thing to the filler as an absent key. */
function isOmittable(node: SlimNode, field: string, kind: EmptyKind): boolean {
    const cacheKey = `${node.id}|${field}|${kind}`;
    const cached = slimOmittableCache.get(cacheKey);
    if (cached !== undefined) return cached;

    let omittable = false;
    try {
        const defaults = slimDefaults(node);
        if (Object.prototype.hasOwnProperty.call(defaults, field)) { // keys the filler does not know are kept
            const absent = defaults[field];
            const filled = node.fill({ [field]: makeEmpty(kind) });
            const present = isPlainObject(filled) ? filled[field] : undefined;
            omittable = absent === undefined
                ? present === undefined
                : emptyKindOf(absent) === kind && emptyKindOf(present) === kind;
        }
    } catch {
        omittable = false;
    }
    slimOmittableCache.set(cacheKey, omittable);
    return omittable;
}

function omitEmptyInNode(node: SlimNode, value: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
        const kind = emptyKindOf(item);
        if (kind !== null && isOmittable(node, key, kind)) continue;
        const child = node.children?.[key];
        if (!child) {
            out[key] = item;
        } else if (child.many) {
            out[key] = Array.isArray(item)
                ? item.map(entry => (isPlainObject(entry) ? omitEmptyInNode(child.node, entry) : entry))
                : item;
        } else {
            out[key] = isPlainObject(item) ? omitEmptyInNode(child.node, item) : item;
        }
    }
    return out;
}

function restoreInNode(node: SlimNode, value: Record<string, unknown>): void {
    for (const [key, absent] of Object.entries(slimDefaults(node))) {
        if (key in value) continue;
        const kind = emptyKindOf(absent);
        if (kind !== null && isOmittable(node, key, kind)) value[key] = makeEmpty(kind);
    }
    for (const [key, child] of Object.entries(node.children ?? {})) {
        const item = value[key];
        if (child.many) {
            if (Array.isArray(item)) for (const entry of item) if (isPlainObject(entry)) restoreInNode(child.node, entry);
        } else if (isPlainObject(item)) {
            restoreInNode(child.node, item);
        }
    }
}

const isExportedEntity = (item: unknown): item is Record<string, unknown> =>
    isPlainObject(item) && typeof item.firstCreatedTimestamp === 'number';

/** Returns a copy of an export without the empty-valued keys that are safe to leave out. Does not modify `root`. */
export function omitEmptyFields<T extends object>(root: T): T {
    const source = root as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = { ...source };
    for (const [key, node] of Object.entries(SLIM_TOP_LEVEL)) {
        const list = source[key];
        if (!Array.isArray(list)) continue;
        out[key] = list.map(item => (isExportedEntity(item) ? omitEmptyInNode(node, item) : item));
    }
    return out as unknown as T;
}

/** Inverse of omitEmptyFields: puts the omitted empty values back (exported entities only; modifies `root`). */
export function restoreOmittedFields(root: Record<string, unknown>): void {
    for (const [key, node] of Object.entries(SLIM_TOP_LEVEL)) {
        const list = root[key];
        if (!Array.isArray(list)) continue;
        for (const item of list) if (isExportedEntity(item)) restoreInNode(node, item);
    }
}