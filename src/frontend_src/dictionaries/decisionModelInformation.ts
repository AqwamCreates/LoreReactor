// src/frontend_src/dictionaries/decisionModelInformation.ts

import type { backend, cloudBackend, localBackend } from '../types';
import { cloudEndpoints } from './languageModelInformation';

export type DecisionProtocol =
  | 'systemone'
  | 'ollaya-native'
  | 'perplexity-systemone'
  | 'openrouter-decisions'
  | 'openai-decisions'
  | 'gemini-decisions'
  | 'sglang-decisions'
  | 'chat-fallback';

export type DecisionAuthType = 'none' | 'bearer' | 'x-goog-api-key' | 'x-api-key' | 'basic';

export interface DecisionBackendCapabilities {
  protocol: DecisionProtocol;
  fallbackProtocol?: DecisionProtocol;
  endpointPath: string;
  authType: DecisionAuthType;
  defaultModel?: string;
  maxQuestionsPerRequest: number;
  maxChoiceOptions: number;
  maxScoreLevels: number;
  supportsImages: boolean;
  supportsTemperature: boolean;
  noulHasNativeConfidence: boolean;
}

export const decisionLocalBackends: localBackend[] = [
  'Ollaya',
  'Flide',
  'Laya',
  'Llama.cpp',
  'Transformers',
  'Ollama',
  'vLLM',
  'SGLang',
  'LocalAI',
  'ExLlamaV3',
  'ExLlamaV3 HF',
  'ExLlamaV2',
  'mistral.rs',
];

export const nativeDecisionCloudBackends: cloudBackend[] = [
  'OpenAI',
  'Google',
  'Perplexity',
  'OpenRouter',
  'NVIDIA',
  'Other',
];

export const decisionCloudEndpoints: Record<string, string> = {
  OpenAI: 'https://api.openai.com/v1/decisions',
  Google: 'https://generativelanguage.googleapis.com/v1beta/decisions',
  Perplexity: 'https://api.perplexity.ai/v1/decisions',
  OpenRouter: 'https://openrouter.ai/api/alpha/decisions',
  NVIDIA: 'https://integrate.api.nvidia.com/typesafe/v1/systemone',
  ...Object.fromEntries(
    Object.entries(cloudEndpoints).filter(
      ([k]) => !['OpenAI', 'Google', 'Perplexity', 'OpenRouter', 'NVIDIA'].includes(k)
    )
  ),
};

export const requireCorsBypass = new Set<string>([
    'NVIDIA',
]);

export const decisionBackendCapabilities: Record<string, DecisionBackendCapabilities> = {
  // ─── Dedicated Local Decision Backends ────────────────────────────
  Ollaya: {
    protocol: 'ollaya-native',
    fallbackProtocol: 'systemone',
    endpointPath: '/api/decide',
    authType: 'bearer',
    defaultModel: 'laya',
    maxQuestionsPerRequest: 200,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: true,
    noulHasNativeConfidence: false,
  },
  Laya: {
    protocol: 'systemone',
    endpointPath: '/v1/systemone',
    authType: 'bearer',
    defaultModel: 'english',
    maxQuestionsPerRequest: 200,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: true,
  },
  Flide: {
    protocol: 'systemone',
    endpointPath: '/v1/systemone',
    authType: 'bearer',
    maxQuestionsPerRequest: 200,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },

  // ─── General Local Backends Supporting /v1/systemone ──────────────
  'Llama.cpp': {
    protocol: 'systemone',
    fallbackProtocol: 'chat-fallback',
    endpointPath: '/v1/systemone',
    authType: 'none',
    maxQuestionsPerRequest: 64,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  Transformers: {
    protocol: 'systemone',
    fallbackProtocol: 'chat-fallback',
    endpointPath: '/v1/systemone',
    authType: 'none',
    maxQuestionsPerRequest: 64,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  Ollama: {
    protocol: 'systemone',
    fallbackProtocol: 'chat-fallback',
    endpointPath: '/v1/systemone',
    authType: 'none',
    maxQuestionsPerRequest: 100,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  vLLM: {
    protocol: 'systemone',
    fallbackProtocol: 'chat-fallback',
    endpointPath: '/v1/systemone',
    authType: 'bearer',
    maxQuestionsPerRequest: 100,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  SGLang: {
    protocol: 'systemone',
    fallbackProtocol: 'sglang-decisions',
    endpointPath: '/v1/systemone',
    authType: 'bearer',
    maxQuestionsPerRequest: 100,
    maxChoiceOptions: 26,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: true,
    noulHasNativeConfidence: false,
  },
  LocalAI: {
    protocol: 'systemone',
    fallbackProtocol: 'chat-fallback',
    endpointPath: '/v1/systemone',
    authType: 'bearer',
    maxQuestionsPerRequest: 100,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },

  // ─── Generative-Only Local Backends (Structured Fallback) ─────────
  ExLlamaV3: {
    protocol: 'chat-fallback',
    endpointPath: '/v1/chat/completions',
    authType: 'none',
    maxQuestionsPerRequest: 32,
    maxChoiceOptions: 64,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: true,
    noulHasNativeConfidence: false,
  },
  'ExLlamaV3 HF': {
    protocol: 'chat-fallback',
    endpointPath: '/v1/chat/completions',
    authType: 'none',
    maxQuestionsPerRequest: 32,
    maxChoiceOptions: 64,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: true,
    noulHasNativeConfidence: false,
  },
  ExLlamaV2: {
    protocol: 'chat-fallback',
    endpointPath: '/v1/chat/completions',
    authType: 'none',
    maxQuestionsPerRequest: 32,
    maxChoiceOptions: 64,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: true,
    noulHasNativeConfidence: false,
  },
  'mistral.rs': {
    protocol: 'chat-fallback',
    endpointPath: '/v1/chat/completions',
    authType: 'none',
    maxQuestionsPerRequest: 32,
    maxChoiceOptions: 64,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: true,
    noulHasNativeConfidence: false,
  },

  // ─── Native Cloud Decision Backends ───────────────────────────────
  OpenAI: {
    protocol: 'openai-decisions',
    endpointPath: '/v1/decisions',
    authType: 'bearer',
    defaultModel: 'gpt-6-luna',
    maxQuestionsPerRequest: 400,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  Google: {
    protocol: 'gemini-decisions',
    endpointPath: '/v1beta/decisions',
    authType: 'x-goog-api-key',
    defaultModel: 'gemini-decision-1',
    maxQuestionsPerRequest: 1000,
    maxChoiceOptions: 255,
    maxScoreLevels: 255,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: true,
  },
  Perplexity: {
    protocol: 'perplexity-systemone',
    endpointPath: '/v1/decisions',
    authType: 'bearer',
    defaultModel: 'pplx-decider-latest',
    maxQuestionsPerRequest: 200,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  OpenRouter: {
    protocol: 'openrouter-decisions',
    endpointPath: '/api/alpha/decisions',
    authType: 'bearer',
    defaultModel: 'typesafe/jev-latest',
    maxQuestionsPerRequest: 200,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  NVIDIA: {
    protocol: 'systemone',
    fallbackProtocol: 'chat-fallback',
    endpointPath: '/typesafe/v1/systemone',
    authType: 'bearer',
    maxQuestionsPerRequest: 100,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
  Other: {
    protocol: 'systemone',
    endpointPath: '/v1/systemone',
    authType: 'bearer',
    maxQuestionsPerRequest: 200,
    maxChoiceOptions: 255,
    maxScoreLevels: 10,
    supportsImages: true,
    supportsTemperature: false,
    noulHasNativeConfidence: false,
  },
};

export function getDecisionCapabilities(backendName: backend): DecisionBackendCapabilities {
  if (decisionBackendCapabilities[backendName]) {
    return decisionBackendCapabilities[backendName];
  }

  let authType: DecisionAuthType = 'bearer';
  if (backendName === 'Anthropic') authType = 'x-api-key';
  else if (backendName === 'Inworld') authType = 'basic';

  return {
    protocol: 'chat-fallback',
    endpointPath: '',
    authType,
    maxQuestionsPerRequest: 32,
    maxChoiceOptions: 64,
    maxScoreLevels: 10,
    supportsImages: false,
    supportsTemperature: true,
    noulHasNativeConfidence: false,
  };
}