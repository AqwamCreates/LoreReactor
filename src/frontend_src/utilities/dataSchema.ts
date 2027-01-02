// src/frontend_src/utilities/dataSchema.ts

import { defaultInputStrategy, defaultCharacterTools, defaultProfileTools, defaultNarrateTexts } from '../dictionaries/defaults';
import { emotions } from '../dictionaries/characterPresets';
import type { entityType } from '../types';

const REGEX_TRIGGER_SCHEMA = `[{"trigger": "string (regex without delimiters)", "context": "'global' | 'local' | 'previous'", "target": "'everyone' | 'listener' | 'self' | 'protagonist' | 'non-protagonist' | 'narrator'"}]`;

export function buildJsonSchema(selectedEntities: entityType[]): string {
    const parts: string[] = [];

    const includeCharacter = selectedEntities.includes('character');
    const includeContext = selectedEntities.includes('context');
    const includeLocation = selectedEntities.includes('location');
    const includeAudioTrack = selectedEntities.includes('audioTrack');
    const includeTransport = selectedEntities.includes('transport');
    const includeEvent = selectedEntities.includes('event');
    const hasWorld = selectedEntities.includes('world');

    const includeLanguageModel = selectedEntities.includes('languageModel');
    const includeTextToSpeechModel = selectedEntities.includes('textToSpeechModel');
    const includeSpeechToTextModel = selectedEntities.includes('speechToTextModel');
    const includeImageGenerationModel = selectedEntities.includes('imageGenerationModel');
    const includeVideoGenerationModel = selectedEntities.includes('videoGenerationModel');
    const includeDecisionModel = selectedEntities.includes('decisionModel');

    const includePromptBlock = selectedEntities.includes('promptBlock');
    const includeTokenSampler = selectedEntities.includes('tokenSampler');
    const includeStopPattern = selectedEntities.includes('stopPattern');
    const includeSummarizer = selectedEntities.includes('summarizer');
    const includeRetrievalConfiguration = selectedEntities.includes('retrievalConfiguration');
    const includeApplicationProgrammingInterfaceKeyContainer = selectedEntities.includes('applicationProgrammingInterfaceKeyContainer');

    const includeProfile = selectedEntities.includes('profile');

    const includeLanguageModelStrategy = selectedEntities.includes('languageModelStrategy');
    const includeTextToSpeechModelStrategy = selectedEntities.includes('textToSpeechModelStrategy');
    const includeSpeechToTextModelStrategy = selectedEntities.includes('speechToTextModelStrategy');
    const includeImageGenerationModelStrategy = selectedEntities.includes('imageGenerationModelStrategy');
    const includeVideoGenerationModelStrategy = selectedEntities.includes('videoGenerationModelStrategy');
    const includeDecisionModelStrategy = selectedEntities.includes('decisionModelStrategy');

    const includeEntityFolder = selectedEntities.includes('entityFolder');

    // Automatically generate tool schemas from defaults dictionaries
    const characterToolsSchema = Object.entries(defaultCharacterTools)
        .map(([toolName, defaultValue]) => `      "${toolName}": "boolean (default ${defaultValue})"`)
        .join(',\n');

    const profileToolsSchema = Object.keys(defaultProfileTools)
        .map(toolName => `      "${toolName}": "number (-1, 0, or 1, default 0)"`)
        .join(',\n');

    const narrateTextsSchema = Object.entries(defaultNarrateTexts)
        .map(([key, defaultValue]) => `      "${key}": "boolean (default ${defaultValue})"`)
        .join(',\n');

    const narrateTextCharacterIdsSchema = Object.keys(defaultNarrateTexts)
        .map(key => `      "${key}": "string (Character UUID, optional, assigns a specific character to narrate this text type)"`)
        .join(',\n');

    if (includeCharacter) {
        parts.push(`  "characters": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "aliases": ["string array of alternate names/aliases for this character. Used for name detection priority: [name, ...aliases]. Characters learn these via knownCharacterNames."],
    "images": {"expression name": "image filename string"},
    "useFrontCameraImage": "boolean (default false). When true and profile allows per-character control, replace stored image with live front camera snapshot.",
    "voices": [{"id": "string (voice filename or UUID)", "text": "string (optional reference transcript)", "language": "string (optional ISO-639-1 code)", "expression": "string (optional emotion/expression tag)"}],
    "voicePrompt": "string (optional prompt for the voice model)",
    "systemPrompt": "string",
    "thinkPrompt": "string",
    "appearancePrompt": "string",
    "dialoguePrompts": [{
      "id": "string (UUID)",
      "name": "string (required)",
      "description": "string (display only, describes this dialogue prompt)",
      "text": "string (the dialogue text content)",
      "dialoguePromptBindings": ["string array of DialoguePrompt UUIDs to chain to after this prompt"],
      "weight": "number (≥0, default 1). Weight for being selected as the starting dialogue prompt or as a chained next prompt. Higher = more likely to be picked.",
      "breakProbability": "number (0-1, default 0). Probability that the dialogue prompt chain breaks after this node. Higher = more likely to stop chaining.",
      "skipProbability": "number (0-1, default 0). Probability of skipping this dialogue prompt node entirely. 0 = always use. 1 = always skip.",
      "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA}
    }],
    "knowledgePrompts": [{
      "id": "string (UUID)",
      "name": "string (required)",
      "description": "string (display only, describes this knowledge prompt)",
      "text": "string (the knowledge/factual content)",
      "knowledgePromptBindings": ["string array of KnowledgePrompt UUIDs this links to"],
      "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA}
    }],
    "starterPrompts": [{
      "id": "string (UUID)",
      "name": "string (required)",
      "description": "string (display only, describes this starter prompt)",
      "text": "string (the starter text content)",
      "weight": "number (≥0, default 1). Weight for being selected. Higher = more likely.",
      "skipProbability": "number (0-1, default 0). Probability of skipping this starter prompt. 0 = always use. 1 = always skip.",
      "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA}
    }],
    "memoryPrompts": {${emotions.map(e => `"${e}": "string (memory content for '${e}' expression)"`).join(', ')}},
    "languageModelTokenSampler": "object (TokenSampler, optional). Controls the psychological profile and text generation logic (temperature, top_p, etc.).",
    "textToSpeechModelTokenSampler": "object (TokenSampler, optional). Controls the vocal cords, prosody, pitch, and acoustic expressiveness of the character's voice.",
    "stopPatterns": [{"id": "string (UUID)", "name": "string", "pattern": "string", "description": "string (optional)"}],
    "useEmbeddingModelForDialoguePrompts": "boolean (default false)",
    "useEmbeddingModelForStarterPrompts": "boolean (default false)",
    "useEmbeddingModelForKnowledgePrompts": "boolean (default false)",
    "useEmbeddingModelForMemories": "boolean (default false)",
    "memorySearchSpaces": ["array of 'self' | 'listener' | 'co-located protagonists' | 'non-co-located protagonists' | 'co-located non-protagonists' | 'non-co-located non-protagonists' (optional)"],
    "dialogueRetrievalConfiguration": "object (RetrievalConfiguration, optional). Overrides profile defaults for dialogue semantic search.",
    "starterPromptRetrievalConfiguration": "object (RetrievalConfiguration, optional). Overrides profile defaults for starter prompt semantic search.",
    "knowledgeRetrievalConfiguration": "object (RetrievalConfiguration, optional). Overrides profile defaults for knowledge semantic search.",
    "memoryRetrievalConfiguration": "object (RetrievalConfiguration, optional). Overrides profile defaults for memory semantic search.",
    "characterStatistics": {
      "initiativeWeight": "number (≥0, default 1)",
      "chatProbability": "number (0-1, default 0.8)",
      "thinkingLevel": "integer (0-5, default 0). Reasoning effort of the language model. 0 = off, 1 = low, 2 = medium, 3 = high, 4 = extra high, 5 = max.",
      "maximumChatStamina": "number (≥0, default 4)",
      "chatStaminaRegenerationRate": "number (≥0, default 0.3). Stamina regenerated per second.",
      "nameSensitivity": "number (≥0, default 1)",
      "chatImpatienceSensitivity": "number (≥0, default 1)",
      "visualSensitivity": "number (≥0, default 1). Sensitivity multiplier for user physical head movement and camera presence.",
      "audioSensitivity": "number (≥0, default 1). Sensitivity multiplier for non-verbal acoustic events.",
      "skipProbability": "number (0-1, default 0.05)",
      "memoryRetentionWeight": "number (≥0, default 1)",
      "contextSensitivity": "number (≥0, default 1)",
      "maximumActionStamina": "number (≥0, default 6)",
      "actionStaminaRegenerationRate": "number (≥0, default 0.03). Stamina regenerated per second."
    },
    "doNotInjectCharacterImage": "boolean (default false)",
    "numberOfMessagesToDisableThinkPrompt": "number (-1 or ≥0, default -1)",
    "numberOfMessagesToDisableMetaThinkInstructions": "number (-1 or ≥0, default -1)",
    "numberOfMessagesToDisableDialoguePrompt": "number (-1 or ≥0, default -1)",
    "numberOfMessagesToDisableStarterPrompt": "number (-1 or ≥0, default -1)",
    "tools": {
${characterToolsSchema}
    },
    "clothings": [{
      "id": "string (UUID)",
      "name": "string (required)",
      "description": "string (visual description shown in appearance prompt when worn)",
      "initialWearingProbability": "number (0-1, default 1). Likelihood of being worn when character joins a session. 1 = always worn at start. 0 = never worn at start.",
      "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
      "clothingIdBindings": ["string array of clothing UUIDs this item covers/hides when worn"]
    }],
    "knownCharacterNames": {"character UUID": ["string array of name/alias strings this character knows about that other character. Detected automatically during chat via name reveal patterns. Defines baseline persistent knowledge."]},
    "textCharacterInjections": [{
      "id": "string (UUID)",
      "name": "string (required)",
      "description": "string (display only, describes what this injection does)",
      "textCharacters": ["string array of text strings to randomly select from for prefix injection"],
      "textCharacterWeights": {"positional index (number)": "selection weight (number), higher = more likely to be picked"},
      "textCharacterInjectionBindings": ["string array of TextCharacterInjection UUIDs to chain to after this injection fires"],
      "textCharacterInjectionWeight": "number (≥0, default 1). Weight for being selected as the starting injection or as a chained next injection. Higher = more likely to be picked.",
      "textCharacterBreakProbability": "number (0-1, default 0). Probability that the injection chain breaks after generating this text. Higher = more likely to stop chaining.",
      "textCharacterSkipProbability": "number (0-1, default 0). Probability of skipping text generation for this injection and moving to the next binding. 0 = always generate. 1 = always skip."
    }]
  }]`);
    }

    if (includeContext) {
        parts.push(`  "contexts": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "text": "string",
    "images": ["string array (image filenames)"],
    "searchTerms": ["string array"],
    "searchEngine": "'Google' | 'Bing' | 'DuckDuckGo' | 'Yandex' | 'Baidu' (optional)",
    "urls": ["string array"],
    "includeLinkImages": "boolean (default false)",
    "maximumLinkDepth": "number (default 1)",
    "linkFetchMode": "'full' | 'summary' | 'extract' (default 'summary')",
    "limitLinksToSubdirectory": "boolean (default false)",
    "fetchCacheTimeToLiveMs": "number (optional)",
    "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "tokenBudget": "number (default 512)",
    "maximumRecursionDepth": "number (default 1)",
    "insertionDepth": "number (default 0)",
    "characterIdBindings": ["string array of character UUIDs"],
    "locationIdBindings": ["string array of location UUIDs"],
    "transportIdBindings": ["string array of transport UUIDs"],
    "eventIdBindings": ["string array of event UUIDs"],
    "useBase64Encoding": "boolean (default false)",
    "isAutoGenerated": "boolean (optional)"
  }]`);
    }

    if (includeLocation) {
        parts.push(`  "locations": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "text": "string",
    "images": ["string array (image filenames for location visuals)"],
    "hasSkyView": "boolean (default true). If true, the sky view prompt and tool will be available to characters at this location.",
    "hasWeather": "boolean (default true). If true, the weather prompt and tool will be available to characters at this location.",
    "chatStaminaRegenerationRateMultiplier": "number (≥0, default 1). Multiplies the character's chat stamina regeneration rate while at this location. 1 = normal speed, 2 = twice as fast, 0.5 = half speed.",
    "actionStaminaRegenerationRateMultiplier": "number (≥0, default 1). Multiplies the character's action stamina regeneration rate while at this location. 1 = normal speed, 2 = twice as fast, 0.5 = half speed.",
    "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "backgroundImageRegularExpressionActivationTriggers": {"image index (number)": "regex pattern to switch to this image based on user message"},
    "backgroundImageWeights": {"image index (number)": "sampling weight (number)"},
    "playAudioTrackOnEnterWeights": {"audio track UUID": "sampling weight (number), randomly plays an audio track when entering this location"},
    "locationIdBindings": ["string array of origin location UUIDs. Each entry declares: 'This location is accessible to characters FROM that origin location.' Empty array = accessible from anywhere."],
    "locationIdBindingRegularExpressionTriggers": {"origin location UUID": "regex pattern that must match the character's message for the path from that origin to this location to be open. Omit or leave empty for unconditional access from that origin."},
    "characterIdBindings": ["string array of character UUIDs. Only these characters can enter this location. Empty = all characters can enter."],
    "globalWeight": "number (≥0, default 1). Base likelihood for any character to enter this location.",
    "characterWeights": {"character UUID": "weight (number). Overrides globalWeight for specific characters."},
    "ownerIdBindings": ["string array of character UUIDs who own this location. Owners get exclusivity bonuses, faster stamina regen, reduced speech cost, and always feel at home."],
    "latitude": "number (-90 to 90, optional, real-world latitude for local weather and time)",
    "longitude": "number (-180 to 180, optional, real-world longitude for local weather and time)",
    "locationIdDistances": {"location UUID": "distance in km (number). Manual override for map tool. Empty = auto-calculated from coordinates."},
    "transportIdEnergyRegenerationRate": {"transport UUID": "number (energy regenerated per second when parked at this location)"},
    "transportIdEnergyRegenerationRateMultiplier": {"transport UUID": "number (multiplier for transport energy regeneration rate at this location)"},
    "messageFilterNonCoLocatedParticipants": "boolean (default true). Hide messages from characters not currently at this location.",
    "messageFilterRegularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "useBase64Encoding": "boolean (default false)"
  }]`);
    }

    if (includeAudioTrack) {
        parts.push(`  "audioTracks": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "filename": "string (suggested filename, user will provide actual file)",
    "loop": "boolean (default true)",
    "volume": "number (0-1, default 1)",
    "audioCategory": "'ambient' | 'music' | 'sound effect' (default 'ambient')",
    "playableByParticipants": "boolean (default false)",
    "startFadeDurationMs": "number (default 1000)",
    "endFadeDurationMs": "number (default 1000)",
    "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "locationIdBindings": ["string array of location UUIDs"],
    "eventIdBindings": ["string array of event UUIDs"],
    "transportIdBindings": ["string array of transport UUIDs"],
    "contextIdBindings": ["string array of context UUIDs"],
    "characterIdBindings": ["string array of character UUIDs"],
    "priority": "number (default 0)"
  }]`);
    }

    if (includeTransport) {
        parts.push(`  "transports": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "text": "string",
    "images": ["string array (image filenames for transport visuals)"],
    "actionStaminaConsumptionReductionMultiplier": "number (≥0, default 1). Multiplier reducing action stamina consumption for the driver/operator.",
    "actionStaminaRegenerationRateMultiplier": "number (≥0, default 1). Multiplier for passenger action stamina regeneration rate.",
    "maximumEnergy": "number (≥0, default 100). Agnostic fuel/stamina capacity for the vehicle or mount.",
    "energyConsumptionPerKilometer": "number (≥0, default 1). Energy consumed per kilometer traveled.",
    "capacity": "number (≥1, default 4). Maximum capacity (passengers/items).",
    "ownerIdBindings": ["string array of character UUIDs who own/can unlock this transport"],
    "energyRegenerationRate": "number (≥0, default 0). Passive energy regeneration rate.",
    "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "useBase64Encoding": "boolean (default false)"
  }]`);
    }

    if (includeEvent) {
        parts.push(`  "events": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "text": "string (informs the character what is happening when this event is triggered)",
    "images": ["string array (image filenames for event visuals)"],
    "eventIdBindings": ["string array of chained event UUIDs"],
    "locationIdBindings": ["string array of location UUIDs"],
    "transportIdBindings": ["string array of transport UUIDs"],
    "characterIdBindings": ["string array of character UUIDs"],
    "inventoryChange": {"item name": "number (delta quantity) or string"},
    "toolChange": {"tool name": "boolean (true = enable tool, false = disable tool)"},
    "physicalKeyChange": {"physicalKeyId": "number (positive = grant physical key, negative = revoke physical key)"},
    "remoteKeyChange": {"remoteKeyId": "number (positive = grant remote key, negative = revoke remote key)"},
    "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "useBase64Encoding": "boolean (default false)"
  }]`);
    }

    if (hasWorld) {
        // Must stay valid JSON: the schema tab runs JSON.parse() on this whole string, so no /* comments */
        // and no trailing commas, even when the world contains no other selected entity type.
        const sameAs = (key: string) => `["array of objects using exactly the same schema as the top-level '${key}' items"]`;
        const worldParts: string[] = [
            '"name": "string (required)"',
            '"description": "string (display only, NOT used as AI input)"',
        ];
        if (includeCharacter) worldParts.push(`"characters": ${sameAs('characters')}`);
        if (includeContext) worldParts.push(`"contexts": ${sameAs('contexts')}`);
        if (includeLocation) worldParts.push(`"locations": ${sameAs('locations')}`);
        if (includeAudioTrack) worldParts.push(`"audioTracks": ${sameAs('audioTracks')}`);
        if (includeTransport) worldParts.push(`"transports": ${sameAs('transports')}`);
        if (includeEvent) worldParts.push(`"events": ${sameAs('events')}`);
        if (includePromptBlock) worldParts.push(`"promptBlocks": ${sameAs('promptBlocks')}`);
        if (includeProfile) worldParts.push(`"profile": "object using exactly the same schema as the top-level 'profile' object"`);
        if (includeLanguageModelStrategy) worldParts.push(`"languageModelStrategies": ${sameAs('languageModelStrategies')}`);

        parts.push(`  "world": {\n    ${worldParts.join(',\n    ')}\n  }`);
    }

    if (includeLanguageModel) {
        parts.push(`  "languageModels": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "backend": "string (backend name, e.g. 'Llama.cpp', 'OpenAI', 'Anthropic', 'Google', 'DeepSeek', 'Other')",
    "contextLength": "number (default 4096)",
    "model": "string (optional model path or identifier)",
    "mmproj": "string (optional multimodal projector path)",
    "lora": "string (optional LoRA path)",
    "apiKey": "string (optional)",
    "parameters": "object (optional key-value map)",
    "instructionTemplate": "string (optional)",
    "chatTemplate": "string (optional)",
    "inputCacheHitCostPerOneMillionOfTokens": "number (optional)",
    "inputCacheMissCostPerOneMillionOfTokens": "number (optional)",
    "outputCostPerOneMillionOfTokens": "number (optional)"
  }]`);
    }

    if (includeTextToSpeechModel) {
        parts.push(`  "textToSpeechModels": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "backend": "'Groq' | 'OpenAI' | 'Transformers' | 'Llama.cpp' | 'LocalAI' | 'vLLM' | 'onnx-audio' | 'Inworld' | 'Other'",
    "model": "string (optional model identifier or path)",
    "mmproj": "string (optional multimodal projector GGUF path)",
    "apiKey": "string (optional)",
    "language": "string (optional ISO-639-1 language code)",
    "parameters": "object (optional)",
    "inputCostPerOneMillionTokens": "number (optional)",
    "outputCostPerOneMillionTokens": "number (optional)",
    "costPerSecond": "number (optional)"
  }]`);
    }

    if (includeSpeechToTextModel) {
        parts.push(`  "speechToTextModels": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "backend": "'Groq' | 'OpenAI' | 'Transformers' | 'whisper.cpp' | 'onnx-audio' | 'LocalAI' | 'vLLM' | 'Ollama' | 'Other'",
    "model": "string (optional model identifier or path)",
    "apiKey": "string (optional)",
    "language": "string (optional ISO-639-1 language code)",
    "parameters": "object (optional)",
    "inputCostPerOneMillionTokens": "number (optional)",
    "outputCostPerOneMillionTokens": "number (optional)",
    "costPerSecond": "number (optional)"
  }]`);
    }

    if (includeImageGenerationModel) {
        parts.push(`  "imageGenerationModels": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "backend": "string (e.g. 'stable-diffusion.cpp', 'OpenAI', 'Google', 'Other')",
    "model": "string (optional model path or identifier)",
    "vae": "string (optional)",
    "clipL": "string (optional)",
    "t5xxl": "string (optional)",
    "languageModel": "string (optional)",
    "taesd": "string (optional)",
    "controlNet": "string (optional)",
    "loraDir": "string (optional)",
    "upscaleModel": "string (optional)",
    "defaults": "object (optional ImageGenerationDefaults)",
    "apiKey": "string (optional)",
    "parameters": "object (optional)",
    "inputCostPerOneMillionTokens": "number (optional)",
    "outputCostPerOneMillionTokens": "number (optional)",
    "costPerImage": "number (optional)",
    "costPerMegapixel": "number (optional)",
    "costPerOperation": "number (optional)"
  }]`);
    }

    if (includeVideoGenerationModel) {
        parts.push(`  "videoGenerationModels": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "backend": "string (e.g. 'stable-diffusion.cpp', 'OpenAI', 'Google', 'Other')",
    "model": "string (optional model path or identifier)",
    "apiKey": "string (optional)",
    "inputCostPerOneMillionTokens": "number (optional)",
    "outputCostPerOneMillionTokens": "number (optional)",
    "costPerSecond": "number (optional)",
    "costPerMegapixelSecond": "number (optional)"
  }]`);
    }

    if (includeDecisionModel) {
        parts.push(`  "decisionModels": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "backend": "string (e.g. 'Ollaya', 'Flide', 'Laya', 'Llama.cpp', 'OpenAI', 'Other')",
    "contextLength": "number (default 4096)",
    "model": "string (optional model path or identifier)",
    "apiKey": "string (optional)",
    "temperature": "number (default 1)",
    "inputCostPerOneMillionTokens": "number (optional)"
  }]`);
    }

    if (includePromptBlock) {
        parts.push(`  "promptBlocks": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "text": "string (required)",
    "images": ["string array (image filenames)"],
    "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "messageFilterRegularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "characterIdBindings": ["string array of character UUIDs"],
    "contextIdBindings": ["string array of context UUIDs"],
    "locationIdBindings": ["string array of location UUIDs"],
    "transportIdBindings": ["string array of transport UUIDs"],
    "eventIdBindings": ["string array of event UUIDs"],
    "useBase64Encoding": "boolean (default false)"
  }]`);
    }

    if (includeTokenSampler) {
        parts.push(`  "tokenSamplers": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "parameters": "object (optional sampling parameters such as temperature, top_p, top_k, min_p, repeat_penalty)",
    "stopPatterns": [{"id": "string (UUID)", "name": "string", "pattern": "string", "description": "string (optional)"}],
    "maximumNumberOfTokens": "number (optional)"
  }]`);
    }

    if (includeStopPattern) {
        parts.push(`  "stopPatterns": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "pattern": "string (required)",
    "regularExpressionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionActivationTriggers": ${REGEX_TRIGGER_SCHEMA},
    "regularExpressionExclusionDeactivationTriggers": ${REGEX_TRIGGER_SCHEMA}
  }]`);
    }

    if (includeSummarizer) {
        parts.push(`  "summarizers": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "strategyType": "'Sliding Window Replace' | 'Periodic Compression' | 'Recursive Summary' | 'Observation Masking' | 'Entropy Pruning'",
    "slidingWindowSize": "number (optional)",
    "periodicCompressionInterval": "number (optional)",
    "periodicCompressionChunkSize": "number (optional)",
    "recursiveSummaryChunkSize": "number (optional)",
    "recursiveSummaryMaximumDepth": "number (optional)",
    "maskingRelevanceThreshold": "number (optional)",
    "maskingKeywordWeight": "number (optional)",
    "summaryTokenBudget": "number (optional)",
    "summaryModelId": "string (optional UUID)",
    "triggerTokenThreshold": "number (optional)",
    "entropyPruningChunkSize": "number (optional, default 3). Messages per chunk.",
    "entropyPruningThreshold": "number (optional, default 0.35). Below this = fluff.",
    "entropyPruningTokenBudget": "number (optional, default 2000). Max tokens to keep raw."
  }]`);
    }

    if (includeRetrievalConfiguration) {
        parts.push(`  "retrievalConfigurations": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "retrievalStrategy": "'dense' | 'sparse' | 'hybrid' | 'maximal marginal relevance' (default 'dense')",
    "topK": "number (default 3)",
    "similarityThreshold": "number (0-1, default 0.5)",
    "tokenBudget": "number (default 512)",
    "sortOrderFromTop": "'highest' | 'lowest' | 'chronological' | 'reverse_chronological' (default 'highest')"
  }]`);
    }

    if (includeApplicationProgrammingInterfaceKeyContainer) {
        parts.push(`  "applicationProgrammingInterfaceKeyContainers": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "applicationProgrammingInterfaceKeys": {
      "Open-Meteo": [{"applicationProgrammingInterface": "'Weather Forecast'", "key": "string"}],
      "OpenWeb Ninja": [{"applicationProgrammingInterface": "'JSearch'", "key": "string"}],
      "SerpApi": [{"applicationProgrammingInterface": "'Google Jobs'", "key": "string"}]
    }
  }]`);
    }

    if (includeProfile) {
        parts.push(`  "profile": {
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, NOT used as AI input)",
    "autonomousMode": "boolean (default false)",
    "autonomousInteractionIntervalMs": "number (100-60000, default 10000)",
    "proactiveMode": "boolean (default false). Enables event-driven follow-up check-ups after character text/voice/scene delivery or interrupted voice turns.",
    "enableTimedResponse": "boolean (default false). Characters answer the protagonist after a context-aware pause on their own timers. Needs a decision model.",
    "realTimeMode": "boolean (default false)",
    "realTimeInteractionIntervalMs": "number (100-60000, default 1000)",
    "enableVisualPerception": "boolean (default false). Enables real-time front-camera visual perception (face presence, gaze, head/hand gestures) when realTimeMode is true.",
    "enableScreenPerception": "boolean (default false). Enables real-time desktop screen perception (cortical delta & activity settle shutters) when realTimeMode is true.",
    "enableAudioPerception": "boolean (default false). Enables real-time non-verbal acoustic perception (sighs, gasps, laughter, coughing via YAMNet) when realTimeMode is true.",
    "enableAutoSpeechDetection": "boolean (default false)",
    "speechVolumeActivationThreshold": "number (1-100, default 18)",
    "speechSilenceVolumeActivationThreshold": "number (1-100, default 8)",
    "speechSilenceThresholdMs": "number (default 2000)",
    "voiceActivityProbabilityThreshold": "number (0.1-0.9, default 0.5)",
    "volume": "number (-1 to 1, default -1 means per-track default)",
    "forceNameReveal": "boolean (default false)",
    "enableAmbientNarration": "boolean (default false). When true and no character responds, generates environmental/atmospheric narration to fill silence.",
    "nonProtagonistToolUsageDisplayMode": "'none' | 'icon' | 'simple' | 'detailed' | 'full' | 'raw' (default 'icon'). Controls how non-protagonist NPC tool invocations appear in chat output.",
    "nonProtagonistToolUsageDisplayPlacementMode": "'top' | 'before paragraph' | 'before sentence' | 'inline' | 'after sentence' | 'after paragraph' | 'bottom' (default 'before sentence')",
    "nonSelfProtagonistToolUsageDisplayMode": "'none' | 'icon' | 'simple' | 'detailed' | 'full' | 'raw' (default 'icon'). Controls how non-self protagonist tool invocations appear in chat output.",
    "nonSelfProtagonistToolUsageDisplayPlacementMode": "'top' | 'before paragraph' | 'before sentence' | 'inline' | 'after sentence' | 'after paragraph' | 'bottom' (default 'before sentence')",
    "selfProtagonistToolUsageDisplayMode": "'none' | 'icon' | 'simple' | 'detailed' | 'full' | 'raw' (default 'detailed'). Controls how the active self protagonist's tool invocations appear in chat output.",
    "selfProtagonistToolUsageDisplayPlacementMode": "'top' | 'before paragraph' | 'before sentence' | 'inline' | 'after sentence' | 'after paragraph' | 'bottom' (default 'before sentence')",
    "enableCharacterExpression": "boolean (default false)",
    "randomizeTextCharacterInjection": "boolean (default false, master toggle for text character injection across all characters)",
    "randomizeTextCharacterInjectionOnRetry": "boolean (default true, only randomize if the initial generation fails. Only relevant when randomizeTextCharacterInjection is true)",
    "maximumNumberOfTextCharacterRandomizationPerModel": "number (≥1, default 1, number of retry attempts per model for text character randomization. Only relevant when randomizeTextCharacterInjection is true)",
    "entityImageTypes": ["array of 'promptBlock' | 'context' | 'location' | 'character' | 'transport' | 'event' | 'screenshot' (default all enabled). If an entity type is omitted from this array, its images will be strictly blocked from injection into the prompt."],
    "useFrontCameraImage": "number (-1, 0, or 1, default 0). -1 = force off for all characters. 0 = per-character setting. 1 = force on for all characters. Replaces protagonist stored image with live front camera snapshot. Camera activates on first use and auto-closes after 10 minutes idle.",
    "numberOfMessagesToDisableThinkPrompt": "number (-1 or ≥0, default -1 defers to character)",
    "numberOfMessagesToDisableMetaThinkInstructions": "number (-1 or ≥0, default -1 defers to character)",
    "numberOfMessagesToDisableDialoguePrompt": "number (-1 or ≥0, default -1 defers to character)",
    "numberOfMessagesToDisableStarterPrompt": "number (-1 or ≥0, default -1 defers to character)",
    "forceEqualInitiative": "boolean (default false)",
    "characterStatistics": {
      "initiativeWeight": "number (-1 or ≥0, default -1 defers to character). Ignored when forceEqualInitiative is true.",
      "chatProbability": "number (-1 or 0-1, default -1 defers to character)",
      "thinkingLevel": "integer (-1 or 0-5, default -1 defers to character). Reasoning effort for all characters. 0 = off, 1 = low, 2 = medium, 3 = high, 4 = extra high, 5 = max.",
      "maximumChatStamina": "number (-1 or ≥0, default -1 defers to character)",
      "chatStaminaRegenerationRate": "number (-1 or ≥0, default -1 defers to character). Stamina regenerated per second.",
      "nameSensitivity": "number (-1 or ≥0, default -1 defers to character)",
      "chatImpatienceSensitivity": "number (-1 or ≥0, default -1 defers to character)",
      "visualSensitivity": "number (-1 or ≥0, default -1 defers to character). Sensitivity multiplier for head movement and camera visual awareness.",
      "audioSensitivity": "number (-1 or ≥0, default -1 defers to character). Sensitivity multiplier for non-verbal acoustic events.",
      "skipProbability": "number (-1 or 0-1, default -1 defers to character)",
      "memoryRetentionWeight": "number (-1 or ≥0, default -1 defers to character)",
      "contextSensitivity": "number (-1 or ≥0, default -1 defers to character)",
      "maximumActionStamina": "number (-1 or ≥0, default -1 defers to character)",
      "actionStaminaRegenerationRate": "number (-1 or ≥0, default -1 defers to character). Stamina regenerated per second."
    },
    "participantScopeModes": {
      "Character Name": "'current' | 'coLocated' | 'all' (default 'coLocated'). Controls which characters are included in the prefix.",
      "System Prompt": "'current' | 'coLocated' | 'all' (default 'coLocated').",
      "Think Prompt": "'current' | 'coLocated' | 'all' (default 'coLocated')."
    },
    "participantInsertionModes": {
      "Character Name": "'dynamic' | 'static' (default 'dynamic'). Dynamic = include only after they speak since arrival. Static = always include based on scope. Override in templates with ^ (dynamic) or * (static).",
      "System Prompt": "'dynamic' | 'static' (default 'dynamic').",
      "Think Prompt": "'dynamic' | 'static' (default 'dynamic')."
    },
    "participantsKnownNamesLimits": {
      "Character Name": "number (≥-1, default -1). Limit name reveals to N oldest known characters. -1 = reveal all, 0 = reveal none. Override in templates with ?N (e.g., {{characters?3}}).",
      "System Prompt": "number (≥-1, default -1).",
      "Think Prompt": "number (≥-1, default -1)."
    },
    "minimalVolatileCacheMode": "boolean (default false). When true, volatile sections (date/time, weather, fatigue, inventory, tools, location) are forced to end of prompt regardless of input strategy ordering to maximize cache stability.",
    "doNotInjectDefaultStopTokens": "boolean (default false)",
    "enableSpeculativeMarkov": "boolean (default false). Uses a local Markov chain to predict and append highly confident tokens during streaming, reducing API output costs.",
    "visualPerceptionDeviceType": "'auto' | 'cpu' | 'gpu' (default 'auto')",
    "audioPerceptionDeviceType": "'auto' | 'cpu' | 'gpu' (default 'auto')",
    "sentimentalAnalysisDeviceType": "'auto' | 'cpu' | 'gpu' (default 'auto')",
    "voiceActivityDetectionDeviceType": "'auto' | 'cpu' | 'gpu' (default 'auto')",
    "embeddingDeviceType": "'auto' | 'cpu' | 'gpu' (default 'auto')",
    "textGenerationBehaviourOnNarration": "'wait' | 'continue' | 'interrupt' (default 'wait')",
    "narrateTexts": {
${narrateTextsSchema}
    },
    "narrateTextCharacterIds": {
${narrateTextCharacterIdsSchema}
    },
    "tools": {
${profileToolsSchema}
    },
    "inputStrategy": ["array of promptBlockType strings and/or custom prompt block UUIDs. Built-in types: ${defaultInputStrategy.join(', ')}. Custom prompt blocks are referenced by their UUID string."],
    "promptFormatMode": "'none' | 'instruction' | 'chat' | 'chat-instruction' (default 'none'). Controls how the assembled prompt blocks are structurally wrapped before being sent to the language model API.",
    "summarizers": [{
      "id": "string (UUID)",
      "name": "string (required)",
      "description": "string (display only, optional)",
      "strategyType": "'Sliding Window Replace' | 'Periodic Compression' | 'Recursive Summary' | 'Observation Masking' | 'Entropy Pruning'",
      "slidingWindowSize": "number (optional)",
      "periodicCompressionInterval": "number (optional)",
      "periodicCompressionChunkSize": "number (optional)",
      "recursiveSummaryChunkSize": "number (optional)",
      "recursiveSummaryMaximumDepth": "number (optional)",
      "maskingRelevanceThreshold": "number (optional)",
      "maskingKeywordWeight": "number (optional)",
      "summaryTokenBudget": "number (optional)",
      "summaryModelId": "string (optional UUID)",
      "triggerTokenThreshold": "number (optional)",
      "entropyPruningChunkSize": "number (optional, default 3). Messages per chunk.",
      "entropyPruningThreshold": "number (optional, default 0.35). Below this = fluff.",
      "entropyPruningTokenBudget": "number (optional, default 2000). Max tokens to keep raw."
    }],
    "scenePositivePrompt": "string (optional, positive prompt aesthetic baseline for scene image and video generation)",
    "sceneNegativePrompt": "string (optional, negative prompt for scene image and video generation)",
    "sceneImageWidth": "number (optional, default 1280)",
    "sceneImageHeight": "number (optional, default 720)",
    "sceneImageInstructions": "string (optional, instructions to convert chat history into a static scene image prompt)",
    "sceneVideoWidth": "number (optional, default 854)",
    "sceneVideoHeight": "number (optional, default 480)",
    "sceneVideoMaximumDurationMs": "number (optional, default 10000)",
    "sceneVideoMinimumDurationMs": "number (optional, default 1000)",
    "sceneVideoInstructions": "string (optional, instructions to convert chat history into an animated video scene script)",
    "autoResumeSignals": [{
      "regularExpressionActivationTrigger": "string (optional regex, activates auto-resume if matched)",
      "regularExpressionDeactivationTrigger": "string (optional regex, deactivates auto-resume if matched)",
      "stopPattern": "string (appended to tokenSampler stop patterns when activated)",
      "minimumLength": "string (default '0', min characters after activation before deactivation can trigger)",
      "maximumNumberOfAutoResumes": "number (default 10, max times to auto-resume, 0 = disabled)"
    }],
    "characterLanguageModelTokenSampler": "object (TokenSampler, optional). Controls text generation parameters for characters.",
    "characterTextToSpeechModelTokenSampler": "object (TokenSampler, optional). Controls voice generation parameters for characters.",
    "webpageSummarizationTokenSampler": "object (TokenSampler, optional)",
    "interactionDataSummarizationTokenSampler": "object (TokenSampler, optional)",
    "characterStopPattern": "object (StopPattern, optional)",
    "webpageSummarizationStopPattern": "object (StopPattern, optional)",
    "interactionDataSummarizationStopPattern": "object (StopPattern, optional)",
    "characterDialogueRetrievalConfiguration": "object (RetrievalConfiguration, optional). Default semantic search settings for character dialogue prompts.",
    "characterStarterPromptRetrievalConfiguration": "object (RetrievalConfiguration, optional). Default semantic search settings for character starter prompts.",
    "characterKnowledgeRetrievalConfiguration": "object (RetrievalConfiguration, optional). Default semantic search settings for character knowledge prompts.",
    "characterMemoryRetrievalConfiguration": "object (RetrievalConfiguration, optional). Default semantic search settings for character memories."
  }`);
    }

    if (includeLanguageModelStrategy) {
        parts.push(`  "languageModelStrategies": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "languageModelIds": ["string array of LanguageModel UUIDs"],
    "languageModelCostTiers": {"languageModel UUID": "number (tier)"},
    "languageModelLatencyMsPerTokenTiers": {"languageModel UUID": "number (tier)"},
    "languageModelTimeToFirstTokenTiers": {"languageModel UUID": "number (tier)"},
    "languageModelQualityTiers": {"languageModel UUID": "number (tier)"},
    "languageModelActivationContextSize": {"languageModel UUID": "number (tokens to activate model)"},
    "languageModelDeactivationContextSize": {"languageModel UUID": "number (tokens to deactivate model)"},
    "maximumBudget": "number (default 10)"
  }]`);
    }

    if (includeTextToSpeechModelStrategy) {
        parts.push(`  "textToSpeechModelStrategies": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "textToSpeechModelIds": ["string array of TextToSpeechModel UUIDs"],
    "textToSpeechModelCostTiers": {"textToSpeechModel UUID": "number (tier)"},
    "textToSpeechModelLatencyMsTiers": {"textToSpeechModel UUID": "number (tier)"},
    "textToSpeechModelQualityTiers": {"textToSpeechModel UUID": "number (tier)"},
    "maximumBudget": "number (default 10)"
  }]`);
    }

    if (includeSpeechToTextModelStrategy) {
        parts.push(`  "speechToTextModelStrategies": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "speechToTextModelIds": ["string array of SpeechToTextModel UUIDs"],
    "speechToTextModelCostTiers": {"speechToTextModel UUID": "number (tier)"},
    "speechToTextModelLatencyMsTiers": {"speechToTextModel UUID": "number (tier)"},
    "speechToTextModelQualityTiers": {"speechToTextModel UUID": "number (tier)"},
    "maximumBudget": "number (default 10)"
  }]`);
    }

    if (includeImageGenerationModelStrategy) {
        parts.push(`  "imageGenerationModelStrategies": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "imageGenerationModelIds": ["string array of ImageGenerationModel UUIDs"],
    "imageGenerationModelCostTiers": {"imageGenerationModel UUID": "number (tier)"},
    "imageGenerationModelLatencyMsTiers": {"imageGenerationModel UUID": "number (tier)"},
    "imageGenerationModelQualityTiers": {"imageGenerationModel UUID": "number (tier)"},
    "maximumBudget": "number (default 10)"
  }]`);
    }

    if (includeVideoGenerationModelStrategy) {
        parts.push(`  "videoGenerationModelStrategies": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "videoGenerationModelIds": ["string array of VideoGenerationModel UUIDs"],
    "videoGenerationModelCostTiers": {"videoGenerationModel UUID": "number (tier)"},
    "videoGenerationModelLatencyMsTiers": {"videoGenerationModel UUID": "number (tier)"},
    "videoGenerationModelQualityTiers": {"videoGenerationModel UUID": "number (tier)"},
    "maximumBudget": "number (default 10)"
  }]`);
    }

    if (includeDecisionModelStrategy) {
        parts.push(`  "decisionModelStrategies": [{
    "id": "string (UUID)",
    "name": "string (required)",
    "description": "string (display only, optional)",
    "decisionModelIds": ["string array of DecisionModel UUIDs"],
    "decisionModelCostTiers": {"decisionModel UUID": "number (tier)"},
    "decisionModelLatencyMsPerTokenTiers": {"decisionModel UUID": "number (tier)"},
    "decisionModelTimeToFirstTokenTiers": {"decisionModel UUID": "number (tier)"},
    "decisionModelQualityTiers": {"decisionModel UUID": "number (tier)"},
    "decisionModelActivationContextSize": {"decisionModel UUID": "number (tokens to activate model)"},
    "decisionModelDeactivationContextSize": {"decisionModel UUID": "number (tokens to deactivate model)"},
    "maximumBudget": "number (default 10)"
  }]`);
    }

    if (includeEntityFolder) {
        parts.push(`  "entityFolders": [{
    "id": "string (UUID)",
    "name": "string (required, entity folder name)",
    "description": "string (display only, optional)",
    "entityType": "'character' | 'context' | 'location' | 'audioTrack' | 'transport' | 'event' | 'world' | 'languageModel' | 'textToSpeechModel' | 'speechToTextModel' | 'imageGenerationModel' | 'videoGenerationModel' | 'decisionModel' | 'promptBlock' | 'tokenSampler' | 'stopPattern' | 'summarizer' | 'retrievalConfiguration' | 'applicationProgrammingInterfaceKeyContainer' | 'profile' | 'languageModelStrategy' | 'textToSpeechModelStrategy' | 'speechToTextModelStrategy' | 'imageGenerationModelStrategy' | 'videoGenerationModelStrategy' | 'decisionModelStrategy' | 'account' | 'multiplayerData' | 'entityFolder' | 'interactionData' (required, entity category for this entity folder)",
    "itemIds": ["string array of entity UUIDs belonging to this entity folder"]
  }]`);
    }

    return `{\n${parts.join(',\n')}\n}`;
}