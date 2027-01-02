// src/frontend_src/types.ts

import type { BackgroundCheckCategory } from './dictionaries/jobParsingPatterns';
import type { CategorizedCompetencies } from './dictionaries/jobCompetencyTaxonomy';

export type tristateInteger = -1 | 0 | 1

export type regularExpressionContext = 'global' | 'local' | 'previous';

export type regularExpressionTarget = 'everyone' | 'listener' | 'self' | 'protagonist' | 'non-protagonist' | 'narrator';
export interface RegularExpressionTrigger {
  trigger: string
  context: regularExpressionContext
  target: regularExpressionTarget
}
export interface ObjectData {
  id: string;
  name: string;
  description?: string;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface RawData {
  id?: string;
  name: string;
  description?: string;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}
export interface PromptBlock extends ObjectData {
  text: string
  images?: string[]
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  characterIdBindings?: string[]
  contextIdBindings?: string[]
  locationIdBindings?: string[]
  transportIdBindings?: string[]
  eventIdBindings?: string[]
  useBase64Encoding?: boolean;
}

export interface RawPromptBlock extends RawData {
  text: string
  images?: string[]
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  characterIdBindings?: string[]
  contextIdBindings?: string[]
  locationIdBindings?: string[]
  transportIdBindings?: string[]
  eventIdBindings?: string[]
  useBase64Encoding?: boolean;
}
export interface TokenSampler extends ObjectData {
  parameters?: Record<string, unknown>;
  stopPatterns: StopPattern[];
  maximumNumberOfTokens?: number;
}

export interface RawTokenSampler extends RawData {
  parameters?: Record<string, unknown>;
  stopPatternIds: string[];
  maximumNumberOfTokens?: number;
}

export interface StopPattern extends ObjectData {
  pattern: string;
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
}

export interface RawStopPattern extends RawData {
  pattern: string;
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
}

export type retrievalStrategy = 'dense' | 'sparse' | 'hybrid' | 'maximal marginal relevance'

export type retrievalSortOrder = 'highest' | 'lowest' | 'chronological' | 'reverse_chronological';

export interface RetrievalConfiguration extends ObjectData {
  retrievalStrategy: retrievalStrategy
  topK: number,
  similarityThreshold: number,
  tokenBudget: number,
  sortOrderFromTop: retrievalSortOrder
}

export type SummarizationStrategyType =
  | 'Sliding Window Replace'
  | 'Periodic Compression'
  | 'Recursive Summary'
  | 'Observation Masking'
  | 'Entropy Pruning';

export interface Summarizer extends ObjectData {
  strategyType: SummarizationStrategyType;
  slidingWindowSize?: number;
  periodicCompressionInterval?: number;
  periodicCompressionChunkSize?: number;
  recursiveSummaryChunkSize?: number;
  recursiveSummaryMaximumDepth?: number;
  maskingRelevanceThreshold?: number;
  maskingKeywordWeight?: number;
  summaryTokenBudget?: number;
  summaryModelId?: string;
  triggerTokenThreshold?: number;
  entropyPruningChunkSize?: number;        // Messages per chunk (default: 3)
  entropyPruningThreshold?: number;        // Below this = fluff (default: 0.35)
  entropyPruningTokenBudget?: number;      // Max tokens to keep raw (default: 2000)
}

export interface RawSummarizer extends RawData {
  strategyType: SummarizationStrategyType;
  slidingWindowSize?: number;
  periodicCompressionInterval?: number;
  periodicCompressionChunkSize?: number;
  recursiveSummaryChunkSize?: number;
  recursiveSummaryMaximumDepth?: number;
  maskingRelevanceThreshold?: number;
  maskingKeywordWeight?: number;
  summaryTokenBudget?: number;
  summaryModelId?: string;
  triggerTokenThreshold?: number;
  entropyPruningChunkSize?: number;        // Messages per chunk (default: 3)
  entropyPruningThreshold?: number;        // Below this = fluff (default: 0.35)
  entropyPruningTokenBudget?: number;      // Max tokens to keep raw (default: 2000)
}
export interface RawRetrievalConfiguration extends RawData {
  retrievalStrategy: retrievalStrategy
  topK: number,
  similarityThreshold: number,
  tokenBudget: number,
  sortOrderFromTop: retrievalSortOrder
}

export type ApplicationProgrammingInterfaceOrganization = "Open-Meteo" | "OpenWeb Ninja" | "SerpApi"

export type ApplicationProgrammingInterface = 

  "Weather Forecast" // Open-Meteo

  | "JSearch"  // OpenWeb Ninja

  | "Google Jobs" | "LinkedIn Jobs" | "Indeed Jobs" | "Glassdoor Jobs"

export interface ApplicationProgrammingInterfaceKey {

  applicationProgrammingInterface: ApplicationProgrammingInterface
  key: string

}

export interface ApplicationProgrammingInterfaceKeyContainer extends ObjectData{

  applicationProgrammingInterfaceKeys: Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterfaceKey[]>

}

export interface RawApplicationProgrammingInterfaceKeyContainer extends RawData{

  applicationProgrammingInterfaceKeys: Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterfaceKey[]>
  
}

export type searchEngine = "Google" | "Bing" | "DuckDuckGo" | "Yandex" | "Baidu";

export type linkFetchMode = 'full' | 'summary' | 'extract'

export interface Context extends ObjectData {
  text?: string;
  images?: string[];
  searchTerms?: string[];
  searchEngine?: searchEngine;
  urls?: string[];
  includeLinkImages?: boolean;
  maximumLinkDepth?: number;
  linkFetchMode?: linkFetchMode;
  limitLinksToSubdirectory: boolean;
  fetchCacheTimeToLiveMs?: number;
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  tokenBudget?: number;
  maximumRecursionDepth?: number;
  insertionDepth?: number;
  characterIdBindings?: string[];
  locationIdBindings?: string[]
  transportIdBindings?: string[]
  eventIdBindings?: string[]
  useBase64Encoding?: boolean;
  isAutoGenerated?: boolean;
}

export interface RawContext extends RawData {
  text?: string;
  images?: string[];
  searchTerms?: string[];
  searchEngine?: searchEngine;
  urls?: string[];
  includeLinkImages?: boolean;
  maximumLinkDepth?: number;
  linkFetchMode?: linkFetchMode;
  limitLinksToSubdirectory: boolean;
  fetchCacheTimeToLiveMs?: number;
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  tokenBudget?: number;
  maximumRecursionDepth?: number;
  insertionDepth?: number;
  characterIdBindings?: string[];
  locationIdBindings?: string[]
  transportIdBindings?: string[]
  eventIdBindings?: string[]
  useBase64Encoding?: boolean;
  isAutoGenerated?: boolean;
}

export interface Location extends ObjectData {
  text?: string;
  images?: string[];
  hasSkyView?: boolean;
  hasWeather?: boolean;
  chatStaminaRegenerationRateMultiplier: number // Default is 1.
  actionStaminaRegenerationRateMultiplier: number // Default is 1.
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  backgroundImageRegularExpressionActivationTriggers?: Record<number, string>
  backgroundImageWeights?: Record<number, number>
  playAudioTrackOnEnterWeights?: Record<string, number>;
  locationIdBindings?: string[]; // Accessible to target X from current location Y.
  locationIdBindingRegularExpressionTriggers?: Record<string, string>
  characterIdBindings?: string[];
  globalWeight?: number;
  characterWeights?: Record<string, number>;
  ownerIdBindings?: string[]
  latitude?: number;
  longitude?: number;
  locationIdDistances?: Record<string, number>;
  transportIdEnergyRegenerationRate?: Record<string, number>;
  transportIdEnergyRegenerationRateMultiplier?: Record<string, number>;
  messageFilterNonCoLocatedParticipants?: boolean;
  messageFilterRegularExpressionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  useBase64Encoding?: boolean;
}

export interface RawLocation extends RawData {
  text?: string;
  images?: string[];
  hasSkyView?: boolean;
  hasWeather?: boolean;
  chatStaminaRegenerationRateMultiplier: number // Default is 1.
  actionStaminaRegenerationRateMultiplier: number // Default is 1.
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  backgroundImageRegularExpressionActivationTriggers?: Record<number, string>
  backgroundImageWeights?: Record<number, number>
  playAudioTrackOnEnterWeights?: Record<string, number>;
  locationIdBindings?: string[]; // Accessible to target X from current location Y.
  locationIdBindingRegularExpressionTriggers?: Record<string, string>
  characterIdBindings?: string[];
  globalWeight?: number;
  characterWeights?: Record<string, number>;
  ownerIdBindings?: string[]
  latitude?: number;
  longitude?: number;
  locationIdDistances?: Record<string, number>;
  transportIdEnergyRegenerationRate?: Record<string, number>;
  transportIdEnergyRegenerationRateMultiplier?: Record<string, number>;
  messageFilterNonCoLocatedParticipants?: boolean;
  messageFilterRegularExpressionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  useBase64Encoding?: boolean;
}

export type audioCategory = 'ambient' | 'music' | 'sound effect'

export interface AudioTrack extends ObjectData {
    filename: string;
    loop: boolean;
    volume: number;
    audioCategory: audioCategory;
    playableByParticipants: boolean;
    startFadeDurationMs: number;
    endFadeDurationMs: number;
    regularExpressionActivationTriggers?: RegularExpressionTrigger[];
    regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
    regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
    regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
    locationIdBindings?: string[];
    eventIdBindings?: string[];
    transportIdBindings?: string[]
    contextIdBindings?: string[]
    characterIdBindings?: string[];
    priority: number;
}

export interface RawAudioTrack extends RawData {
    filename: string;
    loop: boolean;
    volume: number;
    audioCategory: audioCategory;
    playableByParticipants: boolean;
    startFadeDurationMs: number;
    endFadeDurationMs: number;
    regularExpressionActivationTriggers?: RegularExpressionTrigger[];
    regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
    regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
    regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
    locationIdBindings?: string[];
    eventIdBindings?: string[];
    transportIdBindings?: string[]
    contextIdBindings?: string[]
    characterIdBindings?: string[];
    priority: number; 
}

export interface Transport extends ObjectData {
  text: string
  images?: string[];
  actionStaminaConsumptionReductionMultiplier: number // Mainly for the person who is driving / steering / controlling the transport.
  actionStaminaRegenerationRateMultiplier: number // Mainly for people who aren't driving / steering / controlling the transport.
  maximumEnergy: number // An agnostic name for fuel since this can be for horses as well.
  energyConsumptionPerKilometer: number
  capacity: number // Making this agnostic so that it can refer either a person of items.
  ownerIdBindings?: string[] // This allows the vehicle to be locked or unlocked so that the others can drive in it.
  energyRegenerationRate?: number;
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  useBase64Encoding?: boolean;
}

export interface RawTransport extends RawData {
  text: string
  images?: string[];
  actionStaminaConsumptionReductionMultiplier: number
  actionStaminaRegenerationRateMultiplier: number
  maximumEnergy: number
  energyConsumptionPerKilometer: number
  capacity: number
  ownerIdBindings?: string[]
  energyRegenerationRate?: number;
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  useBase64Encoding?: boolean;
}

export interface Event extends ObjectData {
  text?: string; // Informs the character whats going on when this event is triggered.
  images?: string[];
  eventIdBindings?: string[]
  locationIdBindings?: string[]
  transportIdBindings?: string[]
  characterIdBindings?: string[]
  inventoryChange: Inventory
  toolChange: Record<string, boolean> // If the tool set to true, then the character must enable the tool. If the tool set to false, then the character must disable the tool. If tool not given a boolean, then keep the current status.
  physicalKeyChange: Record<string, number> // If set to true, grants the physicalKeyId to the character. If set to false, removes the physicalKeyId.
  remoteKeyChange: Record<string, number> // If set to true, grants the remoteKeyId to the character. If set to false, removes the remoteKeyId.
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  useBase64Encoding?: boolean
}

export interface RawEvent extends RawData {
  text?: string; // Informs the character whats going on when this event is triggered.
  images?: string[];
  eventIdBindings?: string[]
  locationIdBindings?: string[]
  transportIdBindings?: string[]
  characterIdBindings?: string[]
  inventoryChange: Inventory
  toolChange: Record<string, boolean>
  physicalKeyChange: Record<string, number>
  remoteKeyChange: Record<string, number>
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  useBase64Encoding?: boolean;
}

export type localBackend =
  | 'Llama.cpp' | 'Transformers' | 'ExLlamaV3' | 'ExLlamaV3 HF'
  | 'ExLlamaV2' | 'Ollama'
  | 'vLLM' | 'SGLang' | 'LocalAI' | 'mistral.rs' | 'stable-diffusion.cpp'
  | 'Ollaya' | 'Flide' | 'Laya'
  | 'whisper.cpp' | 'onnx-audio';

export type cloudBackend =
  | 'DeepSeek' | 'Qwen' | 'Kimi' | 'GLM' | 'MiMo' | 'Minimax' | 'Google'
  | 'OpenAI' | 'Anthropic' | 'Mistral' | 'Grok' | 'Groq' | 'YandexGPT'
  | 'OpenRouter' | 'NVIDIA' | 'Inworld' | 'Cohere' | 'AI21' | 'Perplexity'
  | 'NovelAI' | 'Other';

export type backend = localBackend | cloudBackend;

export interface LanguageModel extends ObjectData {
  backend: backend;
  contextLength: number;
  model?: string;
  mmproj?: string;
  lora?: string;
  apiKey?: string;
  parameters?: Record<string, unknown>;
  instructionTemplate?: string;
  chatTemplate?: string;
  inputCacheHitCostPerOneMillionOfTokens?: number;
  inputCacheMissCostPerOneMillionOfTokens?: number;
  outputCostPerOneMillionOfTokens?: number;
}

export interface RawLanguageModel extends RawData {
  backend: backend;
  contextLength: number;
  model?: string;
  mmproj?: string;
  lora?: string;
  apiKey?: string;
  parameters?: Record<string, unknown>;
  instructionTemplate?: string;
  chatTemplate?: string;
  inputCacheHitCostPerOneMillionOfTokens?: number;
  inputCacheMissCostPerOneMillionOfTokens?: number;
  outputCostPerOneMillionOfTokens?: number;
}

export interface TextToSpeechModel extends ObjectData {
  backend: backend; // 'Groq' | 'OpenAI' | 'Transformers' | 'Llama.cpp' | 'LocalAI' | 'vLLM' | 'onnx-audio' | 'Inworld' | 'Other'
  model?: string;   // e.g., 'tts-1', 'onnx-community/Kokoro-82M-v1.0-ONNX', or '/path/to/model.gguf'
  mmproj?: string;  // Optional multimodal projector / speech tokenizer GGUF for Llama.cpp TTS
  apiKey?: string;
  language?: string; // Optional ISO-639-1 hint (e.g., 'en')
  parameters?: Record<string, unknown>;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerSecond?: number;
}

export interface RawTextToSpeechModel extends RawData {
  backend: backend; // 'Groq' | 'OpenAI' | 'Transformers' | 'Llama.cpp' | 'LocalAI' | 'vLLM' | 'onnx-audio' | 'Inworld' | 'Other'
  model?: string;   // e.g., 'tts-1', 'onnx-community/Kokoro-82M-v1.0-ONNX', or '/path/to/model.gguf'
  mmproj?: string;  // Optional multimodal projector / speech tokenizer GGUF for Llama.cpp TTS
  apiKey?: string;
  language?: string; // Optional ISO-639-1 hint (e.g., 'en')
  parameters?: Record<string, unknown>;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerSecond?: number;
}

export interface SpeechToTextModel extends ObjectData {
  backend: backend; // 'Groq' | 'OpenAI' | 'Transformers' | 'whisper.cpp' | 'onnx-audio' | 'LocalAI' | 'vLLM' | 'Ollama' | 'Other'
  model?: string;   // e.g., 'whisper-large-v3-turbo' or 'Xenova/whisper-tiny' or '/path/to/ggml-base.bin'
  apiKey?: string;
  language?: string; // Optional ISO-639-1 hint (e.g., 'en')
  parameters?: Record<string, unknown>;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerSecond?: number;
}

export interface RawSpeechToTextModel extends RawData {
  backend: backend; // 'Groq' | 'OpenAI' | 'Transformers' | 'whisper.cpp' | 'onnx-audio' | 'LocalAI' | 'vLLM' | 'Ollama' | 'Other'
  model?: string;   // e.g., 'whisper-large-v3-turbo' or 'Xenova/whisper-tiny' or '/path/to/ggml-base.bin'
  apiKey?: string;
  language?: string; // Optional ISO-639-1 hint (e.g., 'en')
  parameters?: Record<string, unknown>;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerSecond?: number;
}

export type DiffusionSampler = 
  | 'euler' | 'euler_a' | 'heun' | 'dpm2' 
  | 'dpm++_2m' | 'dpm++_2m_v2' | 'dpm++_2s_a' 
  | 'lcm' | 'flow_match';

export type DiffusionScheduler = 
  | 'normal' | 'karras' | 'exponential' | 'sgm_uniform' | 'ays';

export interface ImageGenerationDefaults {
  samplingMethod?: DiffusionSampler;
  noiseSchedule?: DiffusionScheduler;
  steps?: number;
  cfgScale?: number;
  width?: number;
  height?: number;
  clipSkip?: number;
  rng?: 'cuda' | 'cpu';
}

export interface ImageGenerationModel extends ObjectData {
  backend: backend; 
  model?: string;
  vae?: string;
  clipL?: string;
  t5xxl?: string;
  languageModel?: string;
  taesd?: string;
  controlNet?: string;
  loraDir?: string;
  upscaleModel?: string;
  defaults?: ImageGenerationDefaults;
  apiKey?: string;
  parameters?: Record<string, unknown>;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerImage?: number;
  costPerMegapixel?: number;
  costPerOperation?: number;
}

export interface RawImageGenerationModel extends RawData {
  backend: backend; 
  model?: string;
  vae?: string;
  clipL?: string;
  t5xxl?: string;
  languageModel?: string;
  taesd?: string;
  controlNet?: string;
  loraDir?: string;
  upscaleModel?: string;
  defaults?: ImageGenerationDefaults;
  apiKey?: string;
  parameters?: Record<string, unknown>;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerImage?: number;
  costPerMegapixel?: number;
  costPerOperation?: number;
}

export interface VideoGenerationModel extends ObjectData {
  backend: backend;
  model?: string;
  apiKey?: string;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerSecond?: number;
  costPerMegapixelSecond?: number;
}

export interface RawVideoGenerationModel extends RawData {
  backend: backend; 
  model?: string;
  apiKey?: string;
  inputCostPerOneMillionTokens?: number;
  outputCostPerOneMillionTokens?: number;
  costPerSecond?: number;
  costPerMegapixelSecond?: number;
}

export interface DecisionModel extends ObjectData {
  backend: backend;
  contextLength: number;
  model?: string;
  apiKey?: string;
  temperature: number; // Default is 1.
  inputCostPerOneMillionTokens?: number;
}

export interface RawDecisionModel extends RawData {
  backend: backend;
  contextLength: number;
  model?: string;
  apiKey?: string;
  temperature: number; // Default is 1.
  inputCostPerOneMillionTokens?: number;
}

export interface Voice {
  id: string; // Will be used as filename for the audio as well.
  text?: string;
  language?: string;
  expression?: string;
}

export interface Memory extends ObjectData {
  text: string;
  interactionDataId: string;
  embedding?: number[],
}

export interface RawMemory extends RawData {
  text: string;
  interactionDataId: string;
  embedding?: number[],
}

export type tool = "file_search" | "whisper" | "think" | "pick" | "sky_view" | "clock" | "calendar" | "coin" | "dice" | "random_number" | "rng_table" | "move" | "transport" | "sleep_surface" | "timer" | "stopwatch" | "schedule" | "calculator" | "web" | "lookup" | "map" | "audio" | "note" | "inventory" | "trade" | "invite" | "kick" | "mind_reader" | "knowledge_suppression" | "memory_suppression" | "history_suppression" | "identity_suppression" | "oracle" | "teleport" | "key" | "dialogue" | "knowledge" | "memory" | "clothing" | "stretcher" | "sedative" | "transfigure" | "mind_control" | "past_time_travel" | "future_time_travel" | "summon" | "unsummon" | "narrate" | "substrate" | "inspect" | "administrator" | "creator" | "destroyer" | 'schedule_response' | 'text_to_speech' | 'gpu' | 'system_info' | 'notify' | 'volume_control' | 'focus_window' | 'lock_screen' | 'sleep' | 'shutdown' | 'restart' | 'clipboard' | 'front_camera' | 'screenshot' | 'network_scanner' | 'file_watcher' | 'window_monitor' | 'process_monitor' | 'trash' | 'browser' | 'read_file' | 'write_file' | 'shell' | 'virtual_hearing' | 'virtual_vision' | 'virtual_input' | 'virtual_controller' | 'hardware_control'

export type characterSuppressionType = "knowledge" | "memory" | "history" | "identity"
export interface DialoguePrompt extends ObjectData {
  text: string;
  dialoguePromptBindings: string[]; // IDs of dialogue prompts this can chain to.
  weight: number // This dialogue prompt weight when being a part of the dialogue prompt or the start of it. Default is 1.
  breakProbability: number; // The higher the value, the higher the probability that the dialogue prompt will break before it can go to next node. Default is 0.
  skipProbability: number // The higher the value, the higher the likelihood of skipping choosing the dialogue from this node. Default is 0.
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  embedding?: number[],
}

export interface KnowledgePrompt extends ObjectData {
  text: string;
  knowledgePromptBindings: string[]; // IDs of other KnowledgePrompts this links to.
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  embedding?: number[],
}

export interface StarterPrompt extends ObjectData {
  text: string;
  weight: number // This dialogue prompt weight when being a part of the dialogue prompt or the start of it. Default is 1.
  skipProbability: number // The higher the value, the higher the likelihood of skipping choosing the dialogue from this node. Default is 0.
  regularExpressionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  regularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
  embedding?: number[],
} 

export interface Clothing extends ObjectData {
    regularExpressionActivationTriggers?: RegularExpressionTrigger[];
    regularExpressionDeactivationTriggers?: RegularExpressionTrigger[];
    initialWearingProbability: number // Higher the number, the more likely it is being worn when this character becomes a participant of chat session. Default is 1.
    clothingIdBindings: string[] // IDs of clothing items this one hides when worn.
}

export interface TextCharacterInjection extends ObjectData {
  textCharacters: string[];
  textCharacterWeights: Record<number, number>; // Positional index -> weight value.
  textCharacterInjectionBindings: string[]; // Next IDs to go to once this text is generated.
  textCharacterInjectionWeight: number // This text character injection weight when being a part of next injection or the start of it. Default is 1.
  textCharacterBreakProbability: number; // The higher the value, the higher the probability that the character will break before it can go to next weights. Default is 0.
  textCharacterSkipProbability: number // The higher the value, the higher the likelihood of skipping choosing a text from this node. Default is 0.
}

export type memorySearchSpace = 'self' | 'listener' | 'co-located protagonists' | 'non-co-located protagonists' | 'co-located non-protagonists' | 'non-co-located non-protagonists' 

export type characterStatistic =
  | 'initiativeWeight'
  | 'chatProbability'
  | 'thinkingLevel' // Character: 0 -> Disabled, >= 0 correlates to reasoning effort. Profile: -1 -> Per-character settings.
  | 'maximumChatStamina'
  | 'chatStaminaRegenerationRate' // Stamina per second. Default is 0.3 stamina per second.
  | 'nameSensitivity'
  | 'chatImpatienceSensitivity'
  | 'visualSensitivity'
  | 'audioSensitivity'
  | 'skipProbability'
  | 'memoryRetentionWeight'
  | 'contextSensitivity'
  | 'maximumActionStamina'
  | 'actionStaminaRegenerationRate'; // Stamina per second. Default is 0.03 stamina per second.

export interface Character extends ObjectData {
  aliases?: string[],
  images?: Record<string, string>;
  voices?: Voice[];
  voicePrompt?: string;
  useFrontCameraImage?: boolean; // Default is false.
  systemPrompt?: string;
  thinkPrompt?: string;
  appearancePrompt?: string;
  dialoguePrompts?: DialoguePrompt[];
  knowledgePrompts?: KnowledgePrompt[];
  starterPrompts?: StarterPrompt[];
  memoryPrompts?: Record<string, string>; // Expression -> string. If the string for this expression is not found, then use neutral. If no neutral string, then use system default. Used for creation of memories.
  characterStatistics: Record<characterStatistic, number>;
  mindControlPrompts?: Record<string, string[]>; // Character Id -> An array of commands created by that character.
  characterSuppressions?: Partial<Record<characterSuppressionType, number>>;
  languageModelTokenSampler?: TokenSampler | undefined;
  textToSpeechModelTokenSampler?: TokenSampler | undefined;
  stopPatterns?: StopPattern[];
  dialogueRetrievalConfiguration?: RetrievalConfiguration
  starterPromptRetrievalConfiguration?: RetrievalConfiguration
  knowledgeRetrievalConfiguration?: RetrievalConfiguration
  memoryRetrievalConfiguration?: RetrievalConfiguration
  useEmbeddingModelForDialoguePrompts?: boolean,
  useEmbeddingModelForStarterPrompts?: boolean,
  useEmbeddingModelForKnowledgePrompts?: boolean,
  useEmbeddingModelForMemories?: boolean,
  memorySearchSpaces?: memorySearchSpace[],
  doNotInjectCharacterImage?: boolean;
  numberOfMessagesToDisableThinkPrompt: number;
  numberOfMessagesToDisableMetaThinkInstructions: number;
  numberOfMessagesToDisableDialoguePrompt: number;
  numberOfMessagesToDisableStarterPrompt: number;
  tools: Record<tool, boolean>
  clothings: Clothing[];
  knownCharacterNames: Record<string, string[]> // Character Ids -> character names + aliases known by this character.
  textCharacterInjections: TextCharacterInjection[],
  memories: Record<string, Memory[]>;
}

export interface RawCharacter extends RawData {
  aliases?: string[],
  images?: Record<string, string>;
  voices?: Voice[];
  voicePrompt?: string;
  useFrontCameraImage?: boolean; // Default is false.
  systemPrompt?: string;
  thinkPrompt?: string;
  appearancePrompt?: string;
  dialoguePrompts?: DialoguePrompt[];
  knowledgePrompts?: KnowledgePrompt[];
  starterPrompts?: StarterPrompt[]; // Text -> Weight value for that text during the sampling.
  memoryPrompts?: Record<string, string>; // Expression -> string. If the string for this expression is not found, then use neutral. If no neutral string, then use system default. Used for creation of memories.
  characterStatistics: Record<characterStatistic, number>;
  mindControlPrompts?: Record<string, string[]>; // Character Id -> An array of commands created by that character.
  characterSuppressions?: Partial<Record<characterSuppressionType, number>>;
  languageModelTokenSamplerId?: string | undefined;
  textToSpeechModelTokenSamplerId?: string | undefined;
  stopPatternIds?: string[];
  dialogueRetrievalConfigurationId?: string
  starterPromptRetrievalConfigurationId?: string
  knowledgeRetrievalConfigurationId?: string
  memoryRetrievalConfigurationId?: string
  useEmbeddingModelForDialoguePrompts?: boolean,
  useEmbeddingModelForStarterPrompts?: boolean,
  useEmbeddingModelForKnowledgePrompts?: boolean,
  useEmbeddingModelForMemories?: boolean,
  memorySearchSpaces?: memorySearchSpace[],
  doNotInjectCharacterImage?: boolean;
  numberOfMessagesToDisableThinkPrompt: number;
  numberOfMessagesToDisableMetaThinkInstructions: number;
  numberOfMessagesToDisableDialoguePrompt: number;
  numberOfMessagesToDisableStarterPrompt: number;
  tools: Record<tool, boolean>
  clothings: Clothing[];
  knownCharacterNames: Record<string, string[]> // Character Ids -> character names + aliases known by this character.
  textCharacterInjections: TextCharacterInjection[],
  memories: Record<string, string[]>;
}

export type inventoryInfo = string | number

export type Inventory = Record<string, inventoryInfo>

export interface ToolExecutionResult {
    rawMatch: string;  // The exact <<tool: ...>> invocation
    toolType: string;
    args: string;
    text: string;
    displayReplacement: string;
}

export interface TimerEntry {
  name: string;
  targetTimestamp: number;
}

export interface StopwatchEntry {
  name: string;
  startTimestamp: number;
  pausedElapsedMs?: number;
}

export interface ScheduleEntry {
  name: string;
  triggerTimestamp: number;
  action: string;
  repeatIntervalMs?: number;
}

export interface ScheduledResponseEntry {
  characterId: string;
  characterName: string;
  durationMs: number;
  thought?: string;
  createdAt: number;
}

export interface TradeOffer {
    id: string;
    fromCharacterId: string;
    toCharacterId: string;
    giveItems: Record<string, number>;
    takeItems: Record<string, number>;
    timestamp: number;
}

export interface ActiveToolActions {
    timers?: TimerEntry[];
    stopwatches?: StopwatchEntry[];
    schedules?: ScheduleEntry[];
    scheduledResponses?: ScheduledResponseEntry[];
    notes?: Record<string, string>;
    tradeOffers?: TradeOffer[];
}

export type pendingToolActionType =
  'whisper'| 'move' | 'transport' | 'teleport' | 'kick' | 'invite' | 'clothing'
  | 'stretcher' | 'sedative' | 'transfigure' | 'mind_control' | 'suppression'
  | 'past_time_travel' | 'future_time_travel'
  | 'summon' | 'unsummon' 
  | 'creator' | 'destroyer'
  | 'administrator_switch_model' | 'administrator_toggle_account' 
  | 'administrator_join_session' | 'administrator_leave_session' 
  | 'administrator_accept_join' | 'administrator_reject_join'
  | 'administrator_add_to_entity_folder' | 'administrator_remove_from_entity_folder'
  | 'administrator_edit_entity'
  | 'lock_location' | 'unlock_location'
  | 'lock_transport' | 'unlock_transport';

export interface PendingToolAction {
  type: pendingToolActionType;
  payload: Record<string, string>;
}

export type wakeReason = 'natural' | 'rested' | 'disturbed' | 'forced'
export interface BaseMessage {
  id: string;
  character: Character;
  remainingChatStamina?: number;
  remainingActionStamina?: number;
  knownCharacterNames?: Record<string, Record<string, boolean>>; // Character Ids -> Character name + aliases -> The character name + aliases that is known by the message holder.
  characterAppearance?: Character; // The outer appearance that the character takes without influencing the internal prompt instructions.
  characterExpression?: string;
  characterNotSafeForWorkAction?: string;
  inventory?: Inventory,
  physicalKeyIds?: string[]; // Physical Key Ids currently held by the character at this message node.
  remoteKeyIds?: string[]; // Remote Key Ids currently held by the character at this message node.
  characterClothingWearingStatuses?: Record<string, boolean>
  mindControlPrompts?: Record<string, string[]>; // Controller character Ids -> An array of commands from the controller.
  characterSuppressions?: Partial<Record<characterSuppressionType, number>>; // Convert zero to undefined to reduce wasting of space.
  unconsciousDuration?: number; // The number of turns for the character to be unconscious (unable to participate in conversation and action turns). Undefined (Do not use zero) -> The character is conscious.
  wakeReason?: wakeReason
  isPresent?: boolean;
  isConverged?: boolean; // Because when traversing the messages in reverse at convergence, it would take the wrong path as it does not see it made that jump.
  currentTools: Record<string, boolean> // When the tool is set to true, then the character can use that tool from this point on.
  activeToolActions?: ActiveToolActions,
  pendingToolActions?: PendingToolAction[];
  timelineId?: number
  parentMessageId?: string | null;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface InteractionMessage extends BaseMessage {
  messageType: 'interaction';
}

export interface ChatMessage extends BaseMessage {
  messageType: 'chat';
  text: string;
  toolExecutionResults?: ToolExecutionResult[];
  frontCameraImage?: string;
  doNotRespond?: boolean;
  modelTextSummaries: Record<string, string>;
  modelInteractionTextSummaries: Record<string, string>;
  kvCacheTextPaths: Record<string, string>;
  kvCacheTextSummaryPaths: Record<string, string>;
  kvCacheInteractionTextSummaries: Record<string, string>;
}

export interface WhisperMessage extends BaseMessage {
  messageType: 'whisper';
  text: string;
  toolExecutionResults?: ToolExecutionResult[];
  targetCharacterIds: string[];
  frontCameraImage?: string;
  doNotRespond?: boolean;
  modelTextSummaries: Record<string, string>;
  modelInteractionTextSummaries: Record<string, string>;
  kvCacheTextPaths: Record<string, string>;
  kvCacheTextSummaryPaths: Record<string, string>;
  kvCacheInteractionTextSummaries: Record<string, string>;
}

export interface ToolMessage extends BaseMessage { // Acts like a scratch pad for the characters and wouldn't place this message type to the UI.
  messageType: 'tool';
  text: string;
  toolExecutionResults?: ToolExecutionResult[];
  frontCameraImage?: string;
}

export interface NarrationMessage extends BaseMessage { // Giving a character is optional. By default, it uses the default narrator.
  messageType: 'narration'
  text: string;
}

export interface ApplicationProgrammingInterfaceMessage extends BaseMessage {
  messageType: 'applicationProgrammingInterface'
  applicationProgrammingInterfaceOrganization: ApplicationProgrammingInterfaceOrganization
  applicationProgrammingInterface: ApplicationProgrammingInterface
  text?: string;
  query: string;
}

export type messageType = 'interaction' | 'chat' | 'whisper' | 'tool' | 'narration' | 'applicationProgrammingInterface'

export type TextMessage = ChatMessage | WhisperMessage

export type HistoryMessage = InteractionMessage | TextMessage | ToolMessage | NarrationMessage | ApplicationProgrammingInterfaceMessage;

export interface RawBaseMessage {
  characterId: string;
  remainingChatStamina?: number;
  remainingActionStamina?: number;
  knownCharacterNames?: Record<string, Record<string, boolean>>; // Character Ids -> Character name + aliases -> The character name + aliases that is known by the message holder.
  characterAppearanceId?: string;
  characterExpression?: string;
  characterNotSafeForWorkAction?: string;
  inventory?: Inventory,
  physicalKeyIds?: string[]; // Physical Key Ids currently held by the character at this message node.
  remoteKeyIds?: string[]; // Remote Key Ids currently held by the character at this message node.
  characterClothingWearingStatuses?: Record<string, boolean>
  mindControlPrompts?: Record<string, string[]>; // Controller character Ids -> An array of commands from the controller.
  characterSuppressions?: Partial<Record<characterSuppressionType, number>>; // Convert zero to undefined to reduce wasting of space.
  unconsciousDuration?: number; // The number of turns for the character to be unconscious (unable to participate in conversation and action turns). Value of zero -> Triggers a message that the character just woke up and allow the character to interact with the world again. Undefined (the undefined value must be set on the next turn by the time character encounter zero) -> The character is conscious.
  wakeReason?: wakeReason
  isPresent?: boolean;
  isConverged?: boolean; // Because when traversing the messages in reverse at convergence, it would take the wrong path as it does not see it made that jump.
  activeToolActions?: ActiveToolActions,
  pendingToolActions?: PendingToolAction[];
  currentTools: Record<string, boolean> // When the tool is set to true, then the character can use that tool from this point on.
  timelineId?: number // Increment by one whenever time traveling.
  parentMessageId?: string | null;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface RawInteractionMessage extends RawBaseMessage {
  messageType: 'interaction';
}

export interface RawChatMessage extends RawBaseMessage {
  messageType: 'chat';
  text: string;
  toolExecutionResults?: ToolExecutionResult[];
  frontCameraImage?: string;
  doNotRespond?: boolean;
  modelTextSummaries: Record<string, string>;
  modelInteractionTextSummaries: Record<string, string>;
  kvCacheTextPaths: Record<string, string>;
  kvCacheTextSummaryPaths: Record<string, string>;
  kvCacheInteractionTextSummaries: Record<string, string>;
}

export interface RawWhisperMessage extends RawBaseMessage {
  messageType: 'whisper';
  text: string;
  toolExecutionResults?: ToolExecutionResult[];
  targetCharacterIds: string[];
  frontCameraImage?: string;
  doNotRespond?: boolean;
  modelTextSummaries: Record<string, string>;
  modelInteractionTextSummaries: Record<string, string>;
  kvCacheTextPaths: Record<string, string>;
  kvCacheTextSummaryPaths: Record<string, string>;
  kvCacheInteractionTextSummaries: Record<string, string>;
}

export interface RawNarrationMessage extends RawBaseMessage { // Giving a character is optional. By default, it uses the default narrator.
  messageType: 'narration'
  text: string;
}

export interface RawApplicationProgrammingInterfaceMessage extends RawBaseMessage {
  messageType: 'applicationProgrammingInterface'
  applicationProgrammingInterfaceOrganization: ApplicationProgrammingInterfaceOrganization
  applicationProgrammingInterface: ApplicationProgrammingInterface
  text?: string;
  query: string;
}

export type RawHistoryMessage = RawInteractionMessage | RawChatMessage | RawWhisperMessage | RawNarrationMessage | RawApplicationProgrammingInterfaceMessage;

export interface LocationMessage {
  id: string;
  isLocked: boolean
  physicallockIds?: string[] // Any physicalKeyId matching at least one physicalLockId here can lock/unlock this location when nearby.
  remotelockIds?: string[] // Any remoteKeyId matching at least one remoteLockId here can lock/unlock this location remotely.
  inventory?: Inventory;
  physicalKeyIds?: string[];
  remoteKeyIds?: string[];
  timelineId?: number // Increment by one whenever time traveling.
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface RawLocationMessage {
  id: string;
  isLocked: boolean
  physicallockIds?: string[]
  remotelockIds?: string[]
  inventory?: Inventory;
  physicalKeyIds?: string[];
  remoteKeyIds?: string[];
  timelineId?: number // Increment by one whenever time traveling.
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface TransportMessage {
  id: string;
  locationId: string
  currentEnergy: number
  isLocked: boolean
  physicallockIds?: string[] // Any physicalKeyId matching at least one physicalLockId here can lock/unlock this transport when co-located.
  remotelockIds?: string[] // Any remoteKeyId matching at least one remoteLockId here can lock/unlock this transport remotely.
  attachedTransportIds: string[] // For things like trains, pickup trucks and others. The first attached transport in the list gets moved first if the pulling transport moves.
  inventory?: Inventory;
  physicalKeyIds?: string[];
  remoteKeyIds?: string[];
  timelineId?: number // Increment by one whenever time traveling.
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface RawTransportMessage {
  id: string;
  locationId: string
  currentEnergy: number
  isLocked: boolean
  physicallockIds?: string[]
  remotelockIds?: string[]
  attachedTransportIds: string[]
  inventory?: Inventory;
  physicalKeyIds?: string[];
  remoteKeyIds?: string[];
  timelineId?: number // Increment by one whenever time traveling.
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface FileMessage {
  id: string;
  path: string;
  byteSize: number;
  mimeType: string;
  content?: string;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface RawFileMessage {
  id: string;
  path: string;
  byteSize: number;
  mimeType: string;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export interface Account extends ObjectData {
  username: string
  password: string
  url?: string
  sharedCharacterIds: string[];
  sharedLanguageModelIds: string[];
}

export interface RawAccount extends RawData {
  username: string
  password: string
  url?: string
  sharedCharacterIds: string[];
  sharedLanguageModelIds: string[];
}

export interface MultiplayerDataAccountConfiguration {
  isWhitelisted: boolean; // If not whitelisted, it must go through the pendingAccountIds for joining again.
  isBlacklisted: boolean;
  isAdministrator: boolean;
  canUseJoinerCharacterIds: boolean;
  joinerCharacterIdsRequiresHosterApproval: boolean;
  sharedHosterCharacterIds: string[];
  hosterCharacterIdsRequiresHosterApproval: boolean;
  whitelistedCharacterIds: string[];
  blacklistedCharacterIds: string[];
  pendingCharacterIds: string[];
  protagonistCharacterId?: string; // Current protagonist id that is chosen by the joiner.
}

export interface MultiplayerData extends ObjectData {
  password: string // Password - invite only. No password - accessible for all.
  canUseJoinerCharacterIds: boolean;
  joinerCharacterIdsRequiresHosterApproval: boolean;
  sharedHosterCharacterIds: string[];
  hosterCharacterIdsRequiresHosterApproval: boolean;
  useJoinerLanguageModel: tristateInteger; // -1 - Disabled, use hoster's language model only. 0 - Use joiner's when given. 1 - Mandatory for the joiner to give access for the language model or they cannot join.
  interactionDataIds: string[]
  multiplayerDataAccountConfigurations: Record<string, MultiplayerDataAccountConfiguration> // Account Id -> MultiplayerDataAccountConfiguration
  pendingAccountIds: string[] // Received the join request, and is waiting for the hoster's decision.
}

export interface RawMultiplayerData extends RawData {
  password: string // Password - invite only. No password - accessible for all.
  canUseJoinerCharacterIds: boolean;
  joinerCharacterIdsRequiresHosterApproval: boolean;
  sharedHosterCharacterIds: string[];
  hosterCharacterIdsRequiresHosterApproval: boolean;
  useJoinerLanguageModel: tristateInteger; // -1 - Disabled, use hoster's language model only. 0 - Use joiner's when given. 1 - Mandatory for the joiner to give access for the language model or they cannot join.
  interactionDataIds: string[]
  multiplayerDataAccountConfigurations: Record<string, MultiplayerDataAccountConfiguration> // Account Id -> MultiplayerDataAccountConfiguration
  pendingAccountIds: string[] // Received the join request, and is waiting for the hoster's decision.
}

export interface Scene {
  text: string // A text version of the scene to be used for the scene file generation.
  startMessageId: string;
  file: string; // The file name is randomly generated using UUID.
  type: 'video' | 'image';
}

/** A jump to the future that has left but not landed. Saved with the chat, so closing the app cannot lose anyone. */
export interface PendingFutureArrival {
  departureMessageId: string;
  passengerDepartureMessageIds: string[];
  transportId?: string;
  quietLeave: boolean;
  quietEnter: boolean;
}

export interface InteractionData extends ObjectData {
  protagonistIds: string[];
  participants: Character[];
  contexts: Context[];
  locations: Location[];
  audioTracks: AudioTrack[];
  transports: Transport[];
  events: Event[];
  interactionHistories: Record<string, HistoryMessage[]>; // Location Id -> InteractionHistory at that location.
  locationHistories: Record<string, LocationMessage[]> // Location Id -> Lock status, physicallockIds?, and remotelockIds? at that location at that time.
  transportHistories: Record<string, TransportMessage[]> // Transport Id + location Id -> The transport parked at that location at that time.
  fileHistories: Record<string, FileMessage[]>;
  scenes: Record<string, Scene>; // Message Id -> Scene object for that scene. 
  numberOfMessages?: number;
  parentInteractionDataId?: string | null;
  parentMessageId?: string | null;
  profile?: Profile;
  worldIds?: string[];
  pendingFutureArrivals?: PendingFutureArrival[];
}

export interface RawInteractionData extends RawData {
  protagonistIds: string[];
  participantIds: string[];
  contextIds: string[];
  locationIds: string[];
  audioTrackIds: string[];
  transportIds: string[]
  eventIds: string[];
  interactionHistories: Record<string, string[]>; // Location Id -> InteractionHistory at that location.
  locationHistories: Record<string, string[]>;
  transportHistories: Record<string, string[]>
  fileHistories: Record<string, string[]>;
  scenes: Record<string, Scene>; // Message Id -> Scene object for that scene.
  parentInteractionDataId?: string | null;
  parentMessageId?: string | null;
  profileId?: string;
  worldIds?: string[];
  pendingFutureArrivals?: PendingFutureArrival[];
}

export interface EntityFolder extends ObjectData {
    entityType: entityType;
    itemIds: string[];
}

export interface RawEntityFolder extends RawData {
    entityType: entityType;
    itemIds: string[];
}

export type ExtensionType = 'Image Generation API' | 'Accessibility' | 'Extra';

export interface Extension extends ObjectData {
  extensionType: ExtensionType;
  priority: number,
}

export interface LanguageModelStrategy extends ObjectData {
  languageModelIds: string[];
  languageModelCostTiers: Record<string, number>;
  languageModelLatencyMsPerTokenTiers: Record<string, number>;
  languageModelTimeToFirstTokenTiers: Record<string, number>;
  languageModelQualityTiers: Record<string, number>;
  languageModelActivationContextSize: Record<string, number>; // Language Model Id -> The number of tokens to enable the language model.
  languageModelDeactivationContextSize: Record<string, number>; // Language Model Id -> The number of tokens to disable the language model.
  maximumBudget: number;
}

export interface RawLanguageModelStrategy extends RawData {
  languageModelIds: string[];
  languageModelCostTiers: Record<string, number>;
  languageModelLatencyMsPerTokenTiers: Record<string, number>;
  languageModelTimeToFirstTokenTiers: Record<string, number>;
  languageModelQualityTiers: Record<string, number>;
  languageModelActivationContextSize: Record<string, number>; // Language Model Id -> The number of tokens to enable the language model.
  languageModelDeactivationContextSize: Record<string, number>; // Language Model Id -> The number of tokens to disable the language model.
  maximumBudget: number;
}

export interface TextToSpeechModelStrategy extends ObjectData {
  textToSpeechModelIds: string[];
  textToSpeechModelCostTiers: Record<string, number>;
  textToSpeechModelLatencyMsTiers: Record<string, number>;
  textToSpeechModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface RawTextToSpeechModelStrategy extends RawData {
  textToSpeechModelIds: string[];
  textToSpeechModelCostTiers: Record<string, number>;
  textToSpeechModelLatencyMsTiers: Record<string, number>;
  textToSpeechModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface SpeechToTextModelStrategy extends ObjectData {
  speechToTextModelIds: string[];
  speechToTextModelCostTiers: Record<string, number>;
  speechToTextModelLatencyMsTiers: Record<string, number>;
  speechToTextModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface RawSpeechToTextModelStrategy extends RawData {
  speechToTextModelIds: string[];
  speechToTextModelCostTiers: Record<string, number>;
  speechToTextModelLatencyMsTiers: Record<string, number>;
  speechToTextModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface ImageGenerationModelStrategy extends ObjectData {
  imageGenerationModelIds: string[];
  imageGenerationModelCostTiers: Record<string, number>;
  imageGenerationModelLatencyMsTiers: Record<string, number>;
  imageGenerationModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface RawImageGenerationModelStrategy extends RawData {
  imageGenerationModelIds: string[];
  imageGenerationModelCostTiers: Record<string, number>;
  imageGenerationModelLatencyMsTiers: Record<string, number>;
  imageGenerationModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface VideoGenerationModelStrategy extends ObjectData {
  videoGenerationModelIds: string[];
  videoGenerationModelCostTiers: Record<string, number>;
  videoGenerationModelLatencyMsTiers: Record<string, number>;
  videoGenerationModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface RawVideoGenerationModelStrategy extends RawData {
  videoGenerationModelIds: string[];
  videoGenerationModelCostTiers: Record<string, number>;
  videoGenerationModelLatencyMsTiers: Record<string, number>;
  videoGenerationModelQualityTiers: Record<string, number>;
  maximumBudget: number;
}

export interface DecisionModelStrategy extends ObjectData {
  decisionModelIds: string[];
  decisionModelCostTiers: Record<string, number>;
  decisionModelLatencyMsPerTokenTiers: Record<string, number>;
  decisionModelTimeToFirstTokenTiers: Record<string, number>;
  decisionModelQualityTiers: Record<string, number>;
  decisionModelActivationContextSize: Record<string, number>; // Decision Model Id -> The number of tokens to enable the decision model.
  decisionModelDeactivationContextSize: Record<string, number>; // Decision Model Id -> The number of tokens to disable the decision model.
  maximumBudget: number;
}

export interface RawDecisionModelStrategy extends RawData {
  decisionModelIds: string[];
  decisionModelCostTiers: Record<string, number>;
  decisionModelLatencyMsPerTokenTiers: Record<string, number>;
  decisionModelTimeToFirstTokenTiers: Record<string, number>;
  decisionModelQualityTiers: Record<string, number>;
  decisionModelActivationContextSize: Record<string, number>; // Decision Model Id -> The number of tokens to enable the decision model.
  decisionModelDeactivationContextSize: Record<string, number>; // Decision Model Id -> The number of tokens to disable the decision model.
  maximumBudget: number;
}

export interface ModelUsageData extends ObjectData {
  resetDuration: number;
  lastResetTimestamp: number;
  averageLatencyMsExponentialMovingAverageSmoothing: number;
  averageLatencyMsPerTokenExponentialMovingAverageSmoothing: number;
  averageTimeToFirstTokenExponentialMovingAverageSmoothing: number;
  totalLanguageModelBudgetSpent: number;
  languageModelStrategy: LanguageModelStrategy;
  languageModelLastUsedTimestamps: Record<string, number>;
  languageModelLastQuotaHitTimeStamps: Record<string, number>;
  languageModelLastErrorHitTimeStamps: Record<string, number>;
  languageModelUsedCount: Record<string, number>;
  languageModelRegenerationCount: Record<string, number>;
  languageModelCensorshipHitCount: Record<string, number>;
  languageModelBrokenCount: Record<string, number>;
  languageModelQuotaHitCount: Record<string, number>;
  languageModelErrorHitCount: Record<string, number>;
  languageModelBudgetSpent: Record<string, number>;
  languageModelAverageLatencyMsPerToken: Record<string, number>;
  languageModelAverageTimeToFirstToken: Record<string, number>;
  languageModelTotalSessionDuration: Record<string, number>;
  totalTextToSpeechModelBudgetSpent: number;
  textToSpeechModelStrategy?: TextToSpeechModelStrategy;
  textToSpeechModelLastUsedTimestamps: Record<string, number>;
  textToSpeechModelLastQuotaHitTimeStamps: Record<string, number>;
  textToSpeechModelLastErrorHitTimeStamps: Record<string, number>;
  textToSpeechModelUsedCount: Record<string, number>;
  textToSpeechModelRegenerationCount: Record<string, number>;
  textToSpeechModelCensorshipHitCount: Record<string, number>;
  textToSpeechModelBrokenCount: Record<string, number>;
  textToSpeechModelQuotaHitCount: Record<string, number>;
  textToSpeechModelErrorHitCount: Record<string, number>;
  textToSpeechModelBudgetSpent: Record<string, number>;
  textToSpeechModelAverageLatencyMs: Record<string, number>;
  textToSpeechModelTotalSessionDuration: Record<string, number>;
  totalSpeechToTextModelBudgetSpent: number;
  speechToTextModelStrategy?: SpeechToTextModelStrategy;
  speechToTextModelLastUsedTimestamps: Record<string, number>;
  speechToTextModelLastQuotaHitTimeStamps: Record<string, number>;
  speechToTextModelLastErrorHitTimeStamps: Record<string, number>;
  speechToTextModelUsedCount: Record<string, number>;
  speechToTextModelRegenerationCount: Record<string, number>;
  speechToTextModelCensorshipHitCount: Record<string, number>;
  speechToTextModelBrokenCount: Record<string, number>;
  speechToTextModelQuotaHitCount: Record<string, number>;
  speechToTextModelErrorHitCount: Record<string, number>;
  speechToTextModelBudgetSpent: Record<string, number>;
  speechToTextModelAverageLatencyMs: Record<string, number>;
  speechToTextModelTotalSessionDuration: Record<string, number>;
  totalImageGenerationModelBudgetSpent: number;
  imageGenerationModelStrategy?: ImageGenerationModelStrategy;
  imageGenerationModelLastUsedTimestamps: Record<string, number>;
  imageGenerationModelLastQuotaHitTimeStamps: Record<string, number>;
  imageGenerationModelLastErrorHitTimeStamps: Record<string, number>;
  imageGenerationModelUsedCount: Record<string, number>;
  imageGenerationModelRegenerationCount: Record<string, number>;
  imageGenerationModelCensorshipHitCount: Record<string, number>;
  imageGenerationModelBrokenCount: Record<string, number>;
  imageGenerationModelQuotaHitCount: Record<string, number>;
  imageGenerationModelErrorHitCount: Record<string, number>;
  imageGenerationModelBudgetSpent: Record<string, number>;
  imageGenerationModelAverageLatencyMs: Record<string, number>;
  imageGenerationModelTotalSessionDuration: Record<string, number>;
  totalVideoGenerationModelBudgetSpent: number;
  videoGenerationModelStrategy?: VideoGenerationModelStrategy;
  videoGenerationModelLastUsedTimestamps: Record<string, number>;
  videoGenerationModelLastQuotaHitTimeStamps: Record<string, number>;
  videoGenerationModelLastErrorHitTimeStamps: Record<string, number>;
  videoGenerationModelUsedCount: Record<string, number>;
  videoGenerationModelRegenerationCount: Record<string, number>;
  videoGenerationModelCensorshipHitCount: Record<string, number>;
  videoGenerationModelBrokenCount: Record<string, number>;
  videoGenerationModelQuotaHitCount: Record<string, number>;
  videoGenerationModelErrorHitCount: Record<string, number>;
  videoGenerationModelBudgetSpent: Record<string, number>;
  videoGenerationModelAverageLatencyMs: Record<string, number>;
  videoGenerationModelTotalSessionDuration: Record<string, number>;
  totalDecisionModelBudgetSpent: number;
  decisionModelStrategy?: DecisionModelStrategy;
  decisionModelLastUsedTimestamps: Record<string, number>;
  decisionModelLastQuotaHitTimeStamps: Record<string, number>;
  decisionModelLastErrorHitTimeStamps: Record<string, number>;
  decisionModelUsedCount: Record<string, number>;
  decisionModelRegenerationCount: Record<string, number>;
  decisionModelCensorshipHitCount: Record<string, number>;
  decisionModelBrokenCount: Record<string, number>;
  decisionModelQuotaHitCount: Record<string, number>;
  decisionModelErrorHitCount: Record<string, number>;
  decisionModelBudgetSpent: Record<string, number>;
  decisionModelAverageLatencyMsPerToken: Record<string, number>;
  decisionModelAverageTimeToFirstToken: Record<string, number>;
  decisionModelTotalSessionDuration: Record<string, number>;
}

export interface RawModelUsageData extends RawData {
  resetDuration: number;
  lastResetTimestamp: number;
  averageLatencyMsExponentialMovingAverageSmoothing: number;
  averageLatencyMsPerTokenExponentialMovingAverageSmoothing: number;
  averageTimeToFirstTokenExponentialMovingAverageSmoothing: number;
  totalLanguageModelBudgetSpent: number;
  languageModelStrategyId: string;
  languageModelLastUsedTimestamps: Record<string, number>;
  languageModelLastQuotaHitTimeStamps: Record<string, number>;
  languageModelLastErrorHitTimeStamps: Record<string, number>;
  languageModelUsedCount: Record<string, number>;
  languageModelRegenerationCount: Record<string, number>;
  languageModelCensorshipHitCount: Record<string, number>;
  languageModelBrokenCount: Record<string, number>;
  languageModelQuotaHitCount: Record<string, number>;
  languageModelErrorHitCount: Record<string, number>;
  languageModelBudgetSpent: Record<string, number>;
  languageModelAverageLatencyMsPerToken: Record<string, number>;
  languageModelAverageTimeToFirstToken: Record<string, number>;
  languageModelTotalSessionDuration: Record<string, number>;
  totalTextToSpeechModelBudgetSpent: number;
  textToSpeechModelStrategyId?: string;
  textToSpeechModelLastUsedTimestamps: Record<string, number>;
  textToSpeechModelLastQuotaHitTimeStamps: Record<string, number>;
  textToSpeechModelLastErrorHitTimeStamps: Record<string, number>;
  textToSpeechModelUsedCount: Record<string, number>;
  textToSpeechModelRegenerationCount: Record<string, number>;
  textToSpeechModelCensorshipHitCount: Record<string, number>;
  textToSpeechModelBrokenCount: Record<string, number>;
  textToSpeechModelQuotaHitCount: Record<string, number>;
  textToSpeechModelErrorHitCount: Record<string, number>;
  textToSpeechModelBudgetSpent: Record<string, number>;
  textToSpeechModelAverageLatencyMs: Record<string, number>;
  textToSpeechModelTotalSessionDuration: Record<string, number>;
  totalSpeechToTextModelBudgetSpent: number;
  speechToTextModelStrategyId?: string;
  speechToTextModelLastUsedTimestamps: Record<string, number>;
  speechToTextModelLastQuotaHitTimeStamps: Record<string, number>;
  speechToTextModelLastErrorHitTimeStamps: Record<string, number>;
  speechToTextModelUsedCount: Record<string, number>;
  speechToTextModelRegenerationCount: Record<string, number>;
  speechToTextModelCensorshipHitCount: Record<string, number>;
  speechToTextModelBrokenCount: Record<string, number>;
  speechToTextModelQuotaHitCount: Record<string, number>;
  speechToTextModelErrorHitCount: Record<string, number>;
  speechToTextModelBudgetSpent: Record<string, number>;
  speechToTextModelAverageLatencyMs: Record<string, number>;
  speechToTextModelTotalSessionDuration: Record<string, number>;
  totalImageGenerationModelBudgetSpent: number;
  imageGenerationModelStrategyId?: string;
  imageGenerationModelLastUsedTimestamps: Record<string, number>;
  imageGenerationModelLastQuotaHitTimeStamps: Record<string, number>;
  imageGenerationModelLastErrorHitTimeStamps: Record<string, number>;
  imageGenerationModelUsedCount: Record<string, number>;
  imageGenerationModelRegenerationCount: Record<string, number>;
  imageGenerationModelCensorshipHitCount: Record<string, number>;
  imageGenerationModelBrokenCount: Record<string, number>;
  imageGenerationModelQuotaHitCount: Record<string, number>;
  imageGenerationModelErrorHitCount: Record<string, number>;
  imageGenerationModelBudgetSpent: Record<string, number>;
  imageGenerationModelAverageLatencyMs: Record<string, number>;
  imageGenerationModelTotalSessionDuration: Record<string, number>;
  totalVideoGenerationModelBudgetSpent: number;
  videoGenerationModelStrategyId?: string;
  videoGenerationModelLastUsedTimestamps: Record<string, number>;
  videoGenerationModelLastQuotaHitTimeStamps: Record<string, number>;
  videoGenerationModelLastErrorHitTimeStamps: Record<string, number>;
  videoGenerationModelUsedCount: Record<string, number>;
  videoGenerationModelRegenerationCount: Record<string, number>;
  videoGenerationModelCensorshipHitCount: Record<string, number>;
  videoGenerationModelBrokenCount: Record<string, number>;
  videoGenerationModelQuotaHitCount: Record<string, number>;
  videoGenerationModelErrorHitCount: Record<string, number>;
  videoGenerationModelBudgetSpent: Record<string, number>;
  videoGenerationModelAverageLatencyMs: Record<string, number>;
  videoGenerationModelTotalSessionDuration: Record<string, number>;
  totalDecisionModelBudgetSpent: number;
  decisionModelStrategyId?: string;
  decisionModelLastUsedTimestamps: Record<string, number>;
  decisionModelLastQuotaHitTimeStamps: Record<string, number>;
  decisionModelLastErrorHitTimeStamps: Record<string, number>;
  decisionModelUsedCount: Record<string, number>;
  decisionModelRegenerationCount: Record<string, number>;
  decisionModelCensorshipHitCount: Record<string, number>;
  decisionModelBrokenCount: Record<string, number>;
  decisionModelQuotaHitCount: Record<string, number>;
  decisionModelErrorHitCount: Record<string, number>;
  decisionModelBudgetSpent: Record<string, number>;
  decisionModelAverageLatencyMsPerToken: Record<string, number>;
  decisionModelAverageTimeToFirstToken: Record<string, number>;
  decisionModelTotalSessionDuration: Record<string, number>;
}

export type promptBlockType =
  | 'System Prompt'
  | 'Think Prompt'
  | 'Meta Think Instructions'
  | 'Think Instructions'
  | 'Character Tags'
  | 'Character Tags With Descriptions'
  | 'Chat History'
  | 'Chat History With Timestamps'
  | 'Appearance Prompt'
  | 'Context'
  | 'Current Location'
  | 'Current Location With Description'
  | 'Reachable Locations'
  | 'Reachable Locations With Descriptions'
  | 'Transports'
  | 'Sky View'
  | 'Weather'
  | 'Inventory'
  | 'Fatigue'
  | 'Paragraph Count Instructions'
  | 'Date'
  | 'Time'
  | 'Time Elapsed'
  | 'Tool Instructions'
  | 'Tool Message Instructions'
  | 'Character Image Instructions'
  | 'Prompt Block Image Instructions'
  | 'Context Image Instructions'
  | 'Transport Image Instructions'
  | 'Event Image Instructions'
  | 'Location Image Instructions'
  | 'Screenshot Image Instructions'
  | 'Pattern Removal'
  | 'Repetition Removal'
  | 'Anti-Repetition Nudge'
  | 'Dialogue Prompt'
  | 'Knowledge Prompt'
  | 'Memory Prompt'
  | 'Starter Prompt'
  | 'Events'
  | 'View-Specific Instructions'
  | 'Mind Control Prompts'
  | 'Wake Up Nudge'
  | 'Text Injection'

export type promptFormatMode = 'none' | 'instruction' | 'chat' | 'chat-instruction';

export type textType = 
  | "normal" 
  | "quote" 
  | "bold" 
  | "italic" 
  | "underline" 
  | "parenthesis" 
  | "bracket" 
  | "brace" 
  | "strikethrough"
  | "code_difference"
  | "code"
  | "code_block"
  | "block_quote"
  | "header"
  | "hide"
  | "invisible"
  | "silent"
  | "imperceptible"
  | "draft"
  | "interrupt"
  | "think_block"

export type toolUsageDisplayMode = "none" | "icon" | "simple" | "detailed" | "full" | "raw" // Default is none.

export type toolUsageDisplayPlacementMode = "top" | "before paragraph" | "before sentence" | "inline" | "after sentence" |"after paragraph" | "bottom" // Default is before sentence.

export type participantScopeMode = 'current' | 'coLocated' | 'all'; // Default is colocated.

export type participantInsertionMode = 'dynamic' | 'static' // Default is dynamic.

export type cacheConfigurationType = 'Character Name' | 'System Prompt' | 'Think Prompt' // 0 -> No optimization, 1 -> Limited to co-located participants, 2 -> All participants

export interface AutoResumeSignal {
  regularExpressionActivationTrigger?: string; // If not empty, this activates the auto-resume.
  regularExpressionDeactivationTrigger?: string; // If not empty, this deactivates the auto-resume.
  stopPattern: string; // This will append this to the existing stop patterns in the tokenSampler if the activation signal is met. If the activation signal is empty, then a partial text would activate the actions instead.
  minimumLength: string; // Default is 0. Measured based on individual text characters after the activation trigger. If empty, check the overall message length instead. Once the generated partial text exceeds this length, it would allow deactivationTrigger to take place.
  maximumNumberOfAutoResumes: number // At 0, no auto-resume. Default is 10.
}

export type deviceType = 'auto' | 'cpu' | 'gpu'

export type entityImageType = 'promptBlock' | 'context' | 'location' | 'character' | 'transport' | 'event' | 'screenshot'

export type textGenerationBehaviourOnNarration = 'wait' | 'continue' | 'interrupt' // Wait (default) -> The text generation waits for the voice narration to complete. Cascade -> Allows the text generation to continue despite the existing voice narration currently running. Interrupt -> Stops previous voice narration and immediately perform the next voice narration upon the next text being generated.

export interface Profile extends ObjectData {
  autonomousMode: boolean;
  autonomousInteractionIntervalMs: number;
  proactiveMode: boolean;
  enableTimedResponse: boolean; // Default is false. Replies wait for their own timers; needs a decision model.
  realTimeMode: boolean; // Default is false.
  realTimeInteractionIntervalMs: number; // Default is 1000.
  enableVisualPerception: boolean;
  enableScreenPerception: boolean;
  enableAudioPerception: boolean;
  volume: number;
  forceNameReveal: boolean;
  enableAmbientNarration: boolean; // Default is false.
  nonProtagonistToolUsageDisplayMode: toolUsageDisplayMode;
  nonProtagonistToolUsageDisplayPlacementMode: toolUsageDisplayPlacementMode;
  nonSelfProtagonistToolUsageDisplayMode: toolUsageDisplayMode;
  nonSelfProtagonistToolUsageDisplayPlacementMode: toolUsageDisplayPlacementMode
  selfProtagonistToolUsageDisplayMode: toolUsageDisplayMode
  selfProtagonistToolUsageDisplayPlacementMode: toolUsageDisplayPlacementMode
  enableCharacterExpression: boolean;
  enableAutoSpeechDetection?: boolean;
  speechVolumeActivationThreshold?: number; // Volume Gate: 1 to 100 (Default: 18)
  speechSilenceVolumeActivationThreshold?: number; // Volume Gate: 1 to 100 (Default: 8)
  speechSilenceThresholdMs?: number; // Default ~1400ms of silence to trigger send
  voiceActivityProbabilityThreshold?: number; // Probability Gate: 0 to 1 (Default: 0.5)
  randomizeTextCharacterInjection: boolean; 
  randomizeTextCharacterInjectionOnRetry: boolean; // Only randomize if the initial randomization fails. Default is true. This setting get revealed when randomizeTextCharacterInjection is true.
  maximumNumberOfTextCharacterRandomizationPerModel: number; // Number of retries to get the text generated per model. Default is 1. This setting get revealed when randomizeTextCharacterInjection is true.
  useFrontCameraImage: tristateInteger; // -1 -> Disabled for all character, 0 -> Per-Character (Default), 1 -> Enabled for all character.
  numberOfMessagesToDisableThinkPrompt: number;
  numberOfMessagesToDisableMetaThinkInstructions: number;
  numberOfMessagesToDisableDialoguePrompt: number;
  numberOfMessagesToDisableStarterPrompt: number;
  forceEqualInitiative: boolean;
  characterStatistics: Record<characterStatistic, number>;
  participantScopeModes: Record<cacheConfigurationType, participantScopeMode>;
  participantInsertionModes: Record<cacheConfigurationType, participantInsertionMode>;
  participantsKnownNamesLimits: Record<cacheConfigurationType, number>;
  minimalVolatileCacheMode: boolean // A switch that forces the input strategy to be locked to specific configuration to maximize cache efficiency.
  doNotInjectDefaultStopTokens: boolean;
  textGenerationBehaviourOnNarration: textGenerationBehaviourOnNarration,
  narrateTexts: Partial<Record<textType, boolean>>;
  narrateTextCharacterIds: Partial<Record<textType, string>>; // Text type -> character Id that will narrate this text type.
  tools: Record<tool, tristateInteger>;
  inputStrategy: (promptBlockType | string)[];
  promptFormatMode: promptFormatMode;
  entityImageTypes: entityImageType[];
  summarizers: Summarizer[];
  scenePositivePrompt?: string; // If empty, then use in-built default.
  sceneNegativePrompt?: string; // If empty, then use in-built default.
  sceneImageWidth?: number // Default is 1280.
  sceneImageHeight?: number // Default is 720.
  sceneImageInstructions?: string
  sceneVideoWidth?: number; // Default is 854. (AI-generated videos are ridiculously expensive. Hence, separate properties for images and videos.)
  sceneVideoHeight?: number; // Default is 480.
  sceneVideoMaximumDurationMs?: number; // Default is 10000ms.
  sceneVideoMinimumDurationMs?: number; // Default is 1000ms.
  sceneVideoInstructions?: string
  enableSpeculativeMarkov: boolean;
  visualPerceptionDeviceType: deviceType; // Default is auto.
  audioPerceptionDeviceType: deviceType; // Default is auto.
  sentimentalAnalysisDeviceType: deviceType; // Default is auto.
  voiceActivityDetectionDeviceType: deviceType; // Default is auto.
  embeddingDeviceType: deviceType ; // Default is auto.
  autoResumeSignals: AutoResumeSignal[]; // When empty, the models will determine the natural stop. Otherwise, if the partially-generated text does not end with these signals, it will auto-resume until this signal is hit.
  characterLanguageModelTokenSampler?: TokenSampler;
  characterTextToSpeechModelTokenSampler?: TokenSampler;
  webpageSummarizationTokenSampler?: TokenSampler;
  interactionDataSummarizationTokenSampler?: TokenSampler;
  characterStopPattern?: StopPattern;
  webpageSummarizationStopPattern?: StopPattern;
  interactionDataSummarizationStopPattern?: StopPattern;
  characterDialogueRetrievalConfiguration?: RetrievalConfiguration
  characterStarterPromptRetrievalConfiguration?: RetrievalConfiguration
  characterKnowledgeRetrievalConfiguration?: RetrievalConfiguration
  characterMemoryRetrievalConfiguration?: RetrievalConfiguration
}

export interface RawProfile extends RawData {
  autonomousMode: boolean;
  autonomousInteractionIntervalMs: number;
  proactiveMode: boolean;
  enableTimedResponse: boolean; // Default is false. Replies wait for their own timers; needs a decision model.
  realTimeMode: boolean; // Default is false.
  realTimeInteractionIntervalMs: number; // Default is 1000.
  enableVisualPerception: boolean;
  enableScreenPerception: boolean;
  enableAudioPerception: boolean;
  volume: number;
  forceNameReveal: boolean;
  enableAmbientNarration: boolean; // Default is false.
  nonProtagonistToolUsageDisplayMode: toolUsageDisplayMode;
  nonProtagonistToolUsageDisplayPlacementMode: toolUsageDisplayPlacementMode;
  nonSelfProtagonistToolUsageDisplayMode: toolUsageDisplayMode;
  nonSelfProtagonistToolUsageDisplayPlacementMode: toolUsageDisplayPlacementMode
  selfProtagonistToolUsageDisplayMode: toolUsageDisplayMode
  selfProtagonistToolUsageDisplayPlacementMode: toolUsageDisplayPlacementMode
  enableCharacterExpression: boolean;
  enableAutoSpeechDetection?: boolean;
  speechVolumeActivationThreshold?: number; // Volume Gate: 1 to 100 (Default: 18)
  speechSilenceVolumeActivationThreshold?: number; // Volume Gate: 1 to 100 (Default: 8)
  speechSilenceThresholdMs?: number; // Default ~1400ms of silence to trigger send
  voiceActivityProbabilityThreshold?: number; // Probability Gate: 0 to 1 (Default: 0.5)
  randomizeTextCharacterInjection: boolean;
  randomizeTextCharacterInjectionOnRetry: boolean; // Only randomize if the initial randomization fails. Default is true. This setting get revealed when randomizeTextCharacterInjection is true.
  maximumNumberOfTextCharacterRandomizationPerModel: number; // Number of retries to get the text generated per model. Default is 1. This setting get revealed when randomizeTextCharacterInjection is true.
  useFrontCameraImage: tristateInteger; // -1 -> Disabled for all character, 0 -> Per-Character (Default), 1 -> Enabled for all character.
  numberOfMessagesToDisableThinkPrompt: number;
  numberOfMessagesToDisableMetaThinkInstructions: number;
  numberOfMessagesToDisableDialoguePrompt: number;
  numberOfMessagesToDisableStarterPrompt: number;
  forceEqualInitiative: boolean;
  characterStatistics: Record<characterStatistic, number>;
  participantScopeModes: Record<cacheConfigurationType, participantScopeMode>;
  participantInsertionModes: Record<cacheConfigurationType, participantInsertionMode>;
  participantsKnownNamesLimits: Record<cacheConfigurationType, number>;
  minimalVolatileCacheMode: boolean // A switch that forces the input strategy to be locked to specific configuration to maximize cache efficiency.
  doNotInjectDefaultStopTokens: boolean;
  textGenerationBehaviourOnNarration: textGenerationBehaviourOnNarration,
  narrateTexts: Partial<Record<textType, boolean>>;
  narrateTextCharacterIds: Partial<Record<textType, string>>; // Text type -> character Id that will narrate this text type.
  tools: Record<tool, tristateInteger>;
  inputStrategy: (promptBlockType | string)[];
  promptFormatMode: promptFormatMode;
  entityImageTypes: entityImageType[];
  summarizerIds: string[];
  scenePositivePrompt?: string; // If empty, then use in-built default.
  sceneNegativePrompt?: string; // If empty, then use in-built default.
  sceneImageWidth?: number // Default is 1280.
  sceneImageHeight?: number // Default is 720.
  sceneImageInstructions?: string
  sceneVideoWidth?: number; // Default is 854. (AI-generated videos are ridiculously expensive. Hence, separate properties for images and videos.)
  sceneVideoHeight?: number; // Default is 480.
  sceneVideoMaximumDurationMs?: number; // Default is 10000ms.
  sceneVideoMinimumDurationMs?: number; // Default is 1000ms.
  sceneVideoInstructions?: string
  enableSpeculativeMarkov: boolean;
  visualPerceptionDeviceType: deviceType; // Default is auto.
  audioPerceptionDeviceType: deviceType; // Default is auto.
  sentimentalAnalysisDeviceType: deviceType; // Default is auto.
  voiceActivityDetectionDeviceType: deviceType; // Default is auto.
  embeddingDeviceType: deviceType ; // Default is auto.
  autoResumeSignals: AutoResumeSignal[]; // When empty, the models will determine the natural stop. Otherwise, if the partially-generated text does not end with these signals and has visited the activating, it will auto-resume until this signal is hit.
  characterLanguageModelTokenSamplerId?: string;
  characterTextToSpeechModelTokenSamplerId?: string;
  webpageSummarizationTokenSamplerId?: string;
  interactionDataSummarizationTokenSamplerId?: string;
  characterStopPatternId?: string;
  webpageSummarizationStopPatternId?: string;
  interactionDataSummarizationStopPatternId?: string;
  characterDialogueRetrievalConfigurationId?: string
  characterStarterPromptRetrievalConfigurationId?: string
  characterKnowledgeRetrievalConfigurationId?: string
  characterMemoryRetrievalConfigurationId?: string
}

export type InterjectableActions = Record<string, number>;

export interface World extends ObjectData {
    characterIds: string[];
    contextIds: string[];
    locationIds: string[];
    audioTrackIds: string[];
    transportIds: string[];
    eventIds: string[];
    profileId?: string;
}

export interface ParsedCharacterCard {
  name: string;
  description: string;
  firstMes: string;
  personality?: string;
  scenario?: string;
  mesExample?: string;
  creatorNotes?: string;
  systemPrompt?: string;
  starterPrompt?: string;
  alternateGreetings?: string[];
  tags?: string[];
  creator?: string;
  characterVersion?: string;
}

export interface Webpage extends ObjectData {
  url: string;
  text: string;
}

export interface RawWebpage extends RawData {
  url: string;
  text: string;
}

export type viewMode = 'messaging application' | 'cinematic' | 'visual novel' | 'card' | 'video chat' | 'interactive' | 'code editor' | 'job browser' | 'canvas' | 'web browser';

export interface SessionData {
    selectedCharacterId?: string | null;
    selectedApplicationProgrammingInterfaceKeyContainerId?: string | null;
    selectedLanguageModelId?: string | null;
    selectedTextToSpeechModelId?: string | null;
    selectedSpeechToTextModelId?: string | null;
    selectedImageGenerationModelId?: string | null;
    selectedVideoGenerationModelId?: string | null;
    selectedDecisionModelId?: string | null;
    selectedProfileId?: string | null;
    selectedLanguageModelStrategyId?: string | null;
    selectedTextToSpeechModelStrategyId?: string | null;
    selectedSpeechToTextModelStrategyId?: string | null;
    selectedImageGenerationModelStrategyId?: string | null;
    selectedVideoGenerationModelStrategyId?: string | null;
    selectedDecisionModelStrategyId?: string | null;
    activeChatId?: string | null;
    currentAccountId?: string | null;
    activeExtensionIds?: string[];
    viewMode?: viewMode;
    lastUpdatedTimestamp?: number;
    firstCreatedTimestamp?: number;
}

export interface MultiplayerJoinData {
    joinSessionId?: string | null;
    joinPassword?: string | null;
    joinProtagonist?: Character | null;
    joinRequestedCharacterId?: string | null;
    joinRequestedCharacterData?: Character | null;
}

export interface ActionFormatData {
    actionWrap?: '*' | '()' | 'none';
    actionCase?: 'first' | 'pascal' | 'lower';
    actionPunctuation?: '.' | '-' | 'none';
    isAutoFormat?: boolean;
    matrix?: Record<string, Record<string, number>>;
}

export type toolSecurityTier = 'in_world_readonly' | 'in_world_mutating' | 'ambient' | 'entity_admin' | 'os_privileged';

export interface ToolPermissionInformation {
    startTimestamp: number;
    expirationTimestamp?: number; // If not given, the entry does not expire.
    isBlacklisted?: boolean; // If not given, the tool is whitelisted.
}

export type ToolPermissions = Record<string, Partial<Record<tool, ToolPermissionInformation>>>;

export type Entity = 
  | Character 
  | Context 
  | Location 
  | AudioTrack
  | Transport
  | Event
  | World 
  | InteractionData
  | LanguageModel
  | TextToSpeechModel
  | SpeechToTextModel
  | ImageGenerationModel
  | VideoGenerationModel
  | DecisionModel
  | PromptBlock 
  | TokenSampler
  | StopPattern
  | Summarizer
  | RetrievalConfiguration
  | ApplicationProgrammingInterfaceKeyContainer
  | Profile 
  | LanguageModelStrategy
  | TextToSpeechModelStrategy
  | SpeechToTextModelStrategy
  | ImageGenerationModelStrategy
  | VideoGenerationModelStrategy
  | DecisionModelStrategy
  | Account 
  | MultiplayerData
  | EntityFolder

export type entityType = 
  | 'character' 
  | 'context' 
  | 'location' 
  | 'audioTrack'
  | 'transport'
  | 'event'
  | 'world'
  | 'interactionData' 
  | 'promptBlock' 
  | 'languageModel'
  | 'textToSpeechModel'
  | 'speechToTextModel'
  | 'imageGenerationModel'
  | 'videoGenerationModel'
  | 'decisionModel'
  | 'tokenSampler' 
  | 'stopPattern'
  | 'summarizer'
  | 'retrievalConfiguration'
  | 'applicationProgrammingInterfaceKeyContainer'
  | 'languageModelStrategy'
  | 'textToSpeechModelStrategy' 
  | 'speechToTextModelStrategy'
  | 'imageGenerationModelStrategy'
  | 'videoGenerationModelStrategy'
  | 'decisionModelStrategy'
  | 'profile' 
  | 'account' 
  | 'multiplayerData'
 | 'entityFolder';

/** The concrete entity behind each `entityType`. */
export interface EntityByType {
  character: Character;
  context: Context;
  location: Location;
  audioTrack: AudioTrack;
  transport: Transport;
  event: Event;
  world: World;
  interactionData: InteractionData;
  promptBlock: PromptBlock;
  languageModel: LanguageModel;
  textToSpeechModel: TextToSpeechModel;
  speechToTextModel: SpeechToTextModel;
  imageGenerationModel: ImageGenerationModel;
  videoGenerationModel: VideoGenerationModel;
  decisionModel: DecisionModel;
  tokenSampler: TokenSampler;
  stopPattern: StopPattern;
  summarizer: Summarizer;
  retrievalConfiguration: RetrievalConfiguration;
  applicationProgrammingInterfaceKeyContainer: ApplicationProgrammingInterfaceKeyContainer;
  languageModelStrategy: LanguageModelStrategy;
  textToSpeechModelStrategy: TextToSpeechModelStrategy;
  speechToTextModelStrategy: SpeechToTextModelStrategy;
  imageGenerationModelStrategy: ImageGenerationModelStrategy;
  videoGenerationModelStrategy: VideoGenerationModelStrategy;
  decisionModelStrategy: DecisionModelStrategy;
  profile: Profile;
  account: Account;
  multiplayerData: MultiplayerData;
  entityFolder: EntityFolder;
}

/** What type-agnostic entity code reads: the shared fields, plus ones only some kinds have. */
export type EntitySummary = ObjectData & {
  username?: string;
  entityType?: entityType;
  itemIds?: string[];
  backend?: string;
  characterIds?: string[];
};

export interface HandleServerResponseResult {
    interactionData: InteractionData;
    isCompleted: boolean;
    promptText?: string;
    rawText?: string;
    displayText?: string;
}

export type BoundaryWrapMode = 'span' | 'sentence';

export interface BoundaryModeCounts {
    span: number;
    sentence: number;
}

export interface FormatPreferenceData {
    globalTransitions: Record<textType, Record<textType, number>>;
    featureCounts: Record<string, number>;
    featureTargetCounts: Record<string, Record<textType, number>>;
    boundaryModeCounts: Record<textType, BoundaryModeCounts>;
    lastUpdatedTimestamp: number;
}

// ─── Perception ───

export type GazeMode = 'eye_contact' | 'looking_down' | 'looking_away' | 'neutral' | 'unknown';

export type VisualShutterType =
    | 'dozing_off'
    | 'looming_freeze'
    | 'gaze_away'
    | 'eye_contact'
    | 'wrist_stretch'
    | 'head_nod'
    | 'head_shake'
    | 'lean_in'
    | 'open_palm'
    | 'closed_fist'
    | 'pointing_up'
    | 'thumbs_up'
    | 'thumbs_down'
    | 'peace_sign'
    | 'ok_sign'
    | 'love_you'
    | 'hand_wave'
    | 'finger_movement';

export type ScreenShutterType = 'screen_scene_change' | 'screen_activity_settle';

// ─── Prompt building ───

export type CombinationCache = Record<string, Record<string, { characterIdArray: string[]; textArray: string[] }>>;

export interface PromptDelimiters {
  blockStart: (role: string) => string;
  blockEnd: string;
  turnStart: (role: string) => string;
  turnEnd: string;
  thinkStart: string;
  thinkEnd: string;
}

export type PromptHistoryMessage = TextMessage | ToolMessage | ApplicationProgrammingInterfaceMessage;

export interface PromptBuildContext {
  interactionData: InteractionData;
  character: Character;
  timelineId: number | undefined;
  knownNames: Record<string, Record<string, boolean>>;
  modelId: string;
  allPromptBlocks: PromptBlock[];
  existingCharacterText: string;
  localHistory: HistoryMessage[];
  participants: Character[];
  coLocatedProtagonists: Character[];
  coLocatedParticipants: Character[];
  protagonistIds: Set<string>;
  characterId: string;
  characterParticipantId: number;
  characterParticipantTag: string;
  characterHandle: string;
  characterName: string;
  profile: Profile | undefined;
  tools: string[];
  participantScopeModes: Record<cacheConfigurationType, participantScopeMode>;
  participantInsertionModes: Record<cacheConfigurationType, participantInsertionMode>;
  participantsKnownNamesLimits: Record<cacheConfigurationType, number>;
  minimalVolatileCacheMode: boolean;
  currentLocation: Location | undefined;
  currentLocationId: string | undefined;
  characterIdArray: string[];
  textArray: string[];
  locationIdArray: (string | undefined)[];
  transportIdArray: (string[] | undefined)[];
  combinationCache: CombinationCache;
  numberOfMessagesByParticipant: number;
  delimiters: PromptDelimiters;
  allRawInteractionDataShells?: RawInteractionData[];
  /** Active suppression probabilities (0–1) read from the character's latest message. */
  characterSuppressions?: Partial<Record<characterSuppressionType, number>>;
}

export interface TemplateContext {
  characterParticipantTag: string;
  characterName: string;
  protagonistDisplayString: string;
  protagonists: string[];
  characters: string[];
  characterTurnStart: string;
  characterTurnEnd: string;
  chatHistory: string[];
  chatHistoryWithTimestamps: string[];
  appearancePrompt: string;
  reachableLocations: string[];
  reachableLocationsWithDescriptions: string[];
  transports: string[];
  characterTags: string[];
  characterTagsWithDescriptions: string[];
  systemPrompt: string;
  thinkPrompt: string;
  metaThinkInstructions: string;
  thinkInstructions: string;
  dialoguePrompt: string;
  knowledgePrompt: string;
  memoryPrompt: string;
  starterPrompt: string;
  events: string;
  context: string[];
  currentLocation: string;
  currentLocationWithDescription: string;
  inventory: string;
  skyView: string;
  weather: string;
  date: string;
  time: string;
  timeElapsed: string;
  currentChatStamina: string;
  maximumChatStamina: string;
  chatStaminaRatio: string;
  currentActionStamina: string;
  maximumActionStamina: string;
  actionStaminaRatio: string;
  currentTotalStamina: string;
  maximumTotalStamina: string;
  totalStaminaRatio: string;
  fatigueInformation: string;
  paragraphCountInstructions: string;
  toolInstructions: string;
  toolMessageInstructions: string;
  viewSpecificInstructions: string;
  tools: string[];
  antiRepetitionNudge: string;
  antiRealWorldAlwaysAgree: string;
  mindControlPrompts: string;
  wakeUpNudge: string;
  textInjection: string;
  characterImageInstructions: string;
  promptBlockImageInstructions: string;
  contextImageInstructions: string;
  locationImageInstructions: string;
  transportImageInstructions: string;
  eventImageInstructions: string;
  screenshotImageInstructions: string;
  text: string;
  promptBuildContext?: PromptBuildContext;
  wearingStatus?: Record<string, boolean>;
}

// ─── Jobs ───

export type JobTab = 'scouted' | 'suggested' | 'applied';
export type WorkArrangement = 'remote' | 'hybrid' | 'on-site';
export type JobTenureType = 'permanent' | 'contract';
export type JobScheduleType = 'full-time' | 'part-time';
export type JobSeniorityLevel = 'junior' | 'mid' | 'senior';
export type JobApiSource =
  | 'JSearch'
  | 'Google Jobs'
  | 'LinkedIn Jobs'
  | 'Indeed Jobs'
  | 'Glassdoor Jobs';
export type JobSearchProvider = 'auto' | JobApiSource;
export type JobBackgroundChecks = Record<BackgroundCheckCategory, tristateInteger>;

export interface JobApplyOption {
  label: string;
  url: string;
  isDirect?: boolean;
}

export interface JobItem {
  id: string;
  title: string;
  organization: string;
  location: string;
  workArrangement: WorkArrangement;
  tenureType: JobTenureType;
  scheduleType: JobScheduleType;
  seniorityLevel: JobSeniorityLevel;
  experienceYears: number;
  experienceMonths: number;
  compensationAmount?: string;
  compensationCurrency?: string;
  workAmount?: string;
  workMetric?: string;
  postedAt?: string;
  applyUrl: string;
  applyOptions?: JobApplyOption[];
  organizationUrl?: string;
  googleJobsUrl?: string;
  description: string;
  organizationInfo?: string;
  source: JobApiSource | 'Manual' | 'Demo';
  status: JobTab;
  backgroundChecks: JobBackgroundChecks;
  isAiRecommended?: boolean;
  characterVerdicts?: Record<string, string>;
  matchScore?: number;
  matchedCompetencies?: CategorizedCompetencies;
  missingCompetencies?: CategorizedCompetencies;
  analyzedAt?: number;
  mockInterviewCleared?: boolean;
  mockQuestionsPracticed?: number;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}


export interface AuthStatus { isHost: boolean; isPaired: boolean; address: string }
export interface PairedDevice { id: string; name: string; createdAt: number }
export interface PairingTicket { token: string; expiresAt: number }
/** `lastUpdatedTimestamp` is set while a local edit waits for the host; `lastSyncedTimestamp` is the host version last seen. */
export interface SyncMeta { lastUpdatedTimestamp?: number; lastSyncedTimestamp?: number }
export interface ReplicaIndex { hostId: string; now: number; files: Record<string, number> }
export interface ReplicaPushResult { applied: boolean; mtime: number | null }