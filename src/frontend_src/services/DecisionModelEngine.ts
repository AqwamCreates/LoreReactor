// src/frontend_src/services/DecisionModelEngine.ts

import { localAddress, localURL } from '../../configurations';
import {
  decisionCloudEndpoints,
  getDecisionCapabilities,
  type DecisionAuthType,
  type DecisionBackendCapabilities,
  type DecisionProtocol,
} from '../dictionaries/decisionModelInformation';
import {
  cloudBackends,
  cloudEndpoints,
  cloudTokenizeEndpoints,
  openAiCompatibleLocalBackends,
  requireCorsBypass,
} from '../dictionaries/languageModelInformation';
import type { cloudBackend, DecisionModel } from '../types';

// ─── Unified Public Types ────────────────────────────────────────────

export type DecisionQuestionType = 'noul' | 'choice' | 'score';

export interface NoulQuestion {
  type: 'noul';
  instructions: string;
  trueDescription?: string;
  falseDescription?: string;
}

export interface ChoiceQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string | null> | string[];
}

export interface ScoreLevelSpec {
  label: string;
  description?: string;
}

export interface ScoreQuestion {
  type: 'score';
  instructions: string;
  criteria: Array<string | ScoreLevelSpec>;
}

export type DecisionQuestion = NoulQuestion | ChoiceQuestion | ScoreQuestion;

export interface DecisionImageInput {
  dataUrl: string;
  mimeType?: string;
}

export interface DecisionRequest {
  state: string | Record<string, unknown> | unknown[];
  questions: Record<string, DecisionQuestion>;
  images?: DecisionImageInput[];
  temperature?: number;
  signal?: AbortSignal;
}

export interface DecisionExecutionOptions {
  bypassStrategy?: boolean;
  metadata?: {
    numberOfImages?: number;
    numberOfMessages?: number;
    numberOfRequestsDuringTheLastHour?: number;
  };
}

export interface NoulDecisionAnswer {
  type: 'noul';
  noul: number;
  confidence: number;
  actProbability?: number;
  labelMass?: number;
}

export interface ChoiceDecisionAnswer {
  type: 'choice';
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
  actProbability?: number;
  labelMass?: number;
}

export interface ScoreDecisionAnswer {
  type: 'score';
  score: number;
  normalizedScore: number;
  probabilities: Record<string, number>;
  legend: Record<string, string>;
  confidence: number;
  actProbability?: number;
  labelMass?: number;
}

export interface RefusalDecisionAnswer {
  type: 'refusal';
  reason: string;
}

export type NormalizedDecisionAnswer =
  | NoulDecisionAnswer
  | ChoiceDecisionAnswer
  | ScoreDecisionAnswer
  | RefusalDecisionAnswer;

export interface DecisionResponse {
  model: string;
  protocol: DecisionProtocol;
  answers: Record<string, NormalizedDecisionAnswer>;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
    cost?: number;
  };
  stateTruncated?: boolean;
  latencyMs: number;
}

export interface DecisionStrategyRouter {
  isActive: () => boolean;
  getStrategyId: () => string | null;
  getMaxChoiceOptions?: () => number;
  decide: (
    request: DecisionRequest,
    metadata?: DecisionExecutionOptions['metadata']
  ) => Promise<(DecisionResponse & { modelId: string }) | undefined>;
}

// ─── Tokenization Types & Constants ──────────────────────────────────

const NO_TOKENIZE_DECISION_BACKENDS = new Set(['OpenRouter', 'Ollaya', 'Laya', 'Flide']);

interface TokenCacheEntry {
  count: number;
  timestamp: number;
}

const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;
const TOKEN_CACHE_MAX_SIZE = 500;

interface TokenizeResponse {
  tokens?: unknown[];
}

interface GoogleTokenizeResponse {
  totalTokens?: number;
}

interface AnthropicTokenizeResponse {
  input_tokens?: number;
}

interface MinimaxTokenizeResponse {
  input_tokens?: number;
}

interface KimiTokenizeResponse {
  data?: { total_tokens?: number };
  total_tokens?: number;
}

interface GLMTokenizeResponse {
  usage?: { tokens?: number };
  tokens?: number;
}

interface CohereTokenizeResponse {
  tokens?: unknown[];
  token_count?: number;
}

interface AI21TokenizeResponse {
  tokens?: unknown[];
  count?: number;
}

interface NovelAITokenizeResponse {
  tokens?: unknown[];
  count?: number;
}

// ─── Normalization Helpers ───────────────────────────────────────────

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function serializeStateText(state: string | Record<string, unknown> | unknown[]): string {
  return typeof state === 'string' ? state : JSON.stringify(state);
}

export function extractDecisionRequestTextForTokenCount(request: DecisionRequest): string {
  const stateText = serializeStateText(request.state);
  const questionParts = Object.values(request.questions).map((q) => {
    if (q.type === 'noul') {
      const extra = [q.trueDescription, q.falseDescription].filter(Boolean).join('\n');
      return extra ? `${q.instructions}\n${extra}` : q.instructions;
    }
    return `${q.instructions}\n${JSON.stringify(q.criteria)}`;
  });

  return questionParts.length > 0 ? `${stateText}\n${questionParts.join('\n')}` : stateText;
}

export function doesRequestExceedBackendLimits(
  request: DecisionRequest,
  caps: DecisionBackendCapabilities
): boolean {
  for (const q of Object.values(request.questions)) {
    if (q.type === 'choice') {
      const optionCount = Array.isArray(q.criteria) ? q.criteria.length : Object.keys(q.criteria).length;
      if (caps.maxChoiceOptions > 0 && optionCount > caps.maxChoiceOptions) return true;
    } else if (q.type === 'score') {
      if (caps.maxScoreLevels > 0 && q.criteria.length > caps.maxScoreLevels) return true;
    }
  }
  return false;
}

function ensureDataUrl(img: DecisionImageInput): string {
  if (img.dataUrl.startsWith('data:') || img.dataUrl.startsWith('http://') || img.dataUrl.startsWith('https://')) {
    return img.dataUrl;
  }
  const mime = img.mimeType || 'image/png';
  return `data:${mime};base64,${img.dataUrl}`;
}

function stripDataUrlPrefix(img: DecisionImageInput): { base64: string; mimeType: string } {
  const raw = img.dataUrl;
  if (raw.startsWith('data:')) {
    const commaIdx = raw.indexOf(',');
    const header = raw.slice(5, commaIdx);
    const mime = header.split(';')[0] || img.mimeType || 'image/png';
    return { base64: commaIdx !== -1 ? raw.slice(commaIdx + 1) : raw, mimeType: mime };
  }
  return { base64: raw, mimeType: img.mimeType || 'image/png' };
}

function normalizeChoiceMap(criteria: Record<string, string | null> | string[], emptyDescValue: string | null = null): Record<string, string | null> {
  if (Array.isArray(criteria)) {
    const out: Record<string, string | null> = {};
    for (const key of criteria) {
      out[key] = emptyDescValue;
    }
    return out;
  }
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(criteria)) {
    out[k] = v ?? emptyDescValue;
  }
  return out;
}

function normalizeScoreSpecs(criteria: Array<string | ScoreLevelSpec>): ScoreLevelSpec[] {
  return criteria.map((item) => {
    if (typeof item === 'string') return { label: item };
    return { label: item.label, ...(item.description ? { description: item.description } : {}) };
  });
}

function normalizeScoreStrings(criteria: Array<string | ScoreLevelSpec>): string[] {
  return criteria.map((item) => {
    if (typeof item === 'string') return item;
    return item.description ? `${item.label}: ${item.description}` : item.label;
  });
}

function computeConcentrationConfidence(probabilities: Record<string, number>): number {
  const vals = Object.values(probabilities).filter((v) => Number.isFinite(v));
  const n = vals.length;
  if (n <= 1) return vals[0] ?? 0;
  const maxP = Math.max(...vals);
  return clamp01((n * maxP - 1) / (n - 1));
}

function applyTemperatureToBinaryProbability(p: number, temperature?: number): number {
  const clamped = clamp01(p);
  if (temperature === undefined || !Number.isFinite(temperature) || temperature <= 0 || temperature === 1) {
    return clamped;
  }
  const logTrue = Math.log(Math.max(1e-12, clamped)) / temperature;
  const logFalse = Math.log(Math.max(1e-12, 1 - clamped)) / temperature;
  const maxLog = Math.max(logTrue, logFalse);
  const expTrue = Math.exp(logTrue - maxLog);
  const expFalse = Math.exp(logFalse - maxLog);
  return clamp01(expTrue / (expTrue + expFalse));
}

// Shapes of the decision endpoints' replies. Every field is optional because the protocols differ.
interface RawProbabilityItem {
  value?: string | number;
  probability?: number | string;
  label?: string;
}

interface RawDecisionAnswer {
  type?: string;
  name?: string;
  refusal?: string;
  action?: { act_probability?: number };
  laya?: { act_probability?: number; confidence?: number };
  x_label_mass?: number;
  label_mass?: number;
  noul?: number;
  probability?: number;
  confidence?: number;
  choice?: string | number;
  score?: number;
  legend?: Record<string, string>;
  // A label -> probability map, or a list of items, depending on the protocol.
  probabilities?: Record<string, number> | RawProbabilityItem[];
}

interface RawDecisionPayload {
  answers?: Record<string, RawDecisionAnswer> | RawDecisionAnswer[];
  model?: string;
  state_truncated?: boolean;
  usage?: {
    total_input_tokens?: number;
    totalInputTokens?: number;
    total_output_tokens?: number;
    input_tokens?: number;
    output_tokens?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
    prompt_tokens_details?: { cached_tokens?: number };
    cost?: number;
  };
  choices?: Array<{ message?: { content?: unknown } }>;
  content?: string | Array<{ type?: string; text?: string } | null>;
}

function normalizeProbMap(
  probs: Record<string, number>,
  fallbackKeys: string[],
  temperature?: number
): Record<string, number> {
  const out: Record<string, number> = {};
  let sum = 0;

  const keysToProcess = fallbackKeys.length > 0 ? fallbackKeys : Object.keys(probs);
  for (const k of keysToProcess) {
    const num = Math.max(0, Number(probs[k]) || 0);
    out[k] = num;
    sum += num;
  }

  for (const [k, v] of Object.entries(probs)) {
    if (!(k in out)) {
      const num = Math.max(0, Number(v) || 0);
      out[k] = num;
      sum += num;
    }
  }

  if (sum > 0) {
    for (const k of Object.keys(out)) out[k] = out[k] / sum;
  } else if (fallbackKeys.length > 0) {
    const uniform = 1 / fallbackKeys.length;
    for (const k of fallbackKeys) out[k] = uniform;
    return out;
  } else {
    return out;
  }

  // Apply softmax temperature modification: softmax(log(p_i) / T)
  if (temperature !== undefined && Number.isFinite(temperature) && temperature > 0 && temperature !== 1) {
    const entries = Object.entries(out);
    if (entries.length > 1) {
      const logits = entries.map(([k, p]) => [k, Math.log(Math.max(1e-12, p)) / temperature] as const);
      const maxLogit = Math.max(...logits.map(([, l]) => l));
      let expSum = 0;
      const scaled: Record<string, number> = {};
      for (const [k, l] of logits) {
        const e = Math.exp(l - maxLogit);
        scaled[k] = e;
        expSum += e;
      }
      if (expSum > 0) {
        for (const k of Object.keys(scaled)) {
          out[k] = scaled[k] / expSum;
        }
      }
    }
  }

  return out;
}

function pickMaxKey(probs: Record<string, number>, fallback = ''): string {
  let bestKey = fallback;
  let bestVal = -1;
  for (const [k, v] of Object.entries(probs)) {
    if (v > bestVal) {
      bestVal = v;
      bestKey = k;
    }
  }
  return bestKey;
}

function buildLegendFromCriteria(criteria: Array<string | ScoreLevelSpec>): Record<string, string> {
  const legend: Record<string, string> = {};
  normalizeScoreStrings(criteria).forEach((txt, idx) => {
    legend[String(idx)] = txt;
  });
  return legend;
}

function parseJsonFromText(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (error) {
    console.debug('[DecisionModelEngine] Using the fallback in parseJsonFromText() after an error:', error);
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch (error) {
        console.debug('[DecisionModelEngine] Using the fallback in parseJsonFromText() after an error:', error);
        return null;
      }
    }
    return null;
  }
}

class HttpEndpointError extends Error {
  status: number;
  bodyText: string;

  constructor(status: number, statusText: string, bodyText: string) {
    super(`Decision API Error ${status}${statusText ? ` (${statusText})` : ''}: ${bodyText}`);
    this.status = status;
    this.bodyText = bodyText;
  }
}

function buildAuthHeaders(authType: DecisionAuthType, apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!apiKey) return headers;

  switch (authType) {
    case 'x-goog-api-key':
      headers['x-goog-api-key'] = apiKey;
      break;
    case 'x-api-key':
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
      break;
    case 'basic':
      headers.Authorization = `Basic ${apiKey}`;
      break;
    case 'bearer':
      headers.Authorization = `Bearer ${apiKey}`;
      break;
    case 'none':
    default:
      break;
  }
  return headers;
}

function parseCustomEndpointSpec(rawModelField?: string): { url: string; modelName?: string; protocol: DecisionProtocol } {
  const value = rawModelField?.trim() || '';
  if (!value) {
    throw new Error("Custom URL is required in 'Model' field for 'Other' Decision backend (e.g. https://api.typesafe.ai/v1/systemone or custom-model@https://api.typesafe.ai/v1/systemone).");
  }

  let modelName: string | undefined;
  let url = value;

  const atHttpIdx = value.indexOf('@http');
  if (atHttpIdx > 0) {
    modelName = value.slice(0, atHttpIdx).trim();
    url = value.slice(atHttpIdx + 1).trim();
  }

  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = `https://${url}`;
  }

  const lowerUrl = url.toLowerCase();
  let protocol: DecisionProtocol = 'systemone';

  if (lowerUrl.includes('generativelanguage.googleapis.com') || lowerUrl.endsWith('/v1beta/decisions')) {
    protocol = 'gemini-decisions';
  } else if (lowerUrl.includes('api.perplexity.ai')) {
    protocol = 'perplexity-systemone';
  } else if (lowerUrl.includes('openrouter.ai') && lowerUrl.includes('/alpha/decisions')) {
    protocol = 'openrouter-decisions';
  } else if (lowerUrl.endsWith('/api/decide')) {
    protocol = 'ollaya-native';
  } else if (lowerUrl.endsWith('/v1/decisions') || lowerUrl.endsWith('/openai/v1/decisions')) {
    protocol = 'openai-decisions';
  } else if (lowerUrl.endsWith('/v1/chat/completions') || lowerUrl.endsWith('/v1/messages')) {
    protocol = 'chat-fallback';
  } else if (!lowerUrl.endsWith('/v1/systemone')) {
    url = `${url.replace(/\/+$/, '')}/v1/systemone`;
  }

  return { url, modelName, protocol };
}

// ─── Engine Implementation ───────────────────────────────────────────

export class DecisionModelEngine {
  private model: DecisionModel | null = null;
  private runtimePort: number | undefined = undefined;
  private runningDecisionModels: Record<string, { isRunning: boolean; port?: number; status?: string; isIdle?: boolean }> = {};
  private nonNativeSystemOneIds: Set<string> = new Set();
  private strategyRouter: DecisionStrategyRouter | null = null;
  private activeAbortControllers = new Set<AbortController>();

  // ─── Decision Model Token Count Cache ─────────────────────────────
  private tokenCache: Map<string, TokenCacheEntry> = new Map();
  private failedTokenizeBackends: Set<string> = new Set();
  private inFlightTokenize: Map<string, Promise<number>> = new Map();

  public abortAllInFlight(): void {
    for (const ctrl of this.activeAbortControllers) {
      try { ctrl.abort(); } catch (error) { console.debug('[DecisionModelEngine] Failed to abort request:', error); }
    }
    this.activeAbortControllers.clear();
  }

  setStrategyRouter(router: DecisionStrategyRouter | null): void {
    this.strategyRouter = router;
  }

  setContext(model: DecisionModel | null): void {
    this.model = model;
    this.syncRuntimePort();
  }

  getContext(): DecisionModel | null {
    return this.model;
  }

  getSelectedModelId(): string | null {
    return this.model?.id ?? null;
  }

  getCacheScopeId(): string {
    if (this.strategyRouter?.isActive()) {
      const sid = this.strategyRouter.getStrategyId();
      if (sid) return `strategy:${sid}`;
    }
    return this.model?.id || 'default';
  }

  setRunningModels(running: Record<string, { isRunning: boolean; port?: number; status?: string; isIdle?: boolean }>): void {
    this.runningDecisionModels = running;
    this.syncRuntimePort();
  }

  private syncRuntimePort(): void {
    if (!this.model?.id) {
      this.runtimePort = undefined;
      return;
    }
    this.runtimePort = this.runningDecisionModels[this.model.id]?.port;
  }

  // ─── CORS Bypass Helper ───────────────────────────────────────────

  private applyCorsBypassIfNeeded(
    backendName: string | undefined,
    url: string,
    headers: Record<string, string>,
    body: string,
  ): { url: string; headers: Record<string, string>; body: string } {
    if (
      !backendName ||
      !requireCorsBypass.has(backendName) ||
      url.startsWith(localURL) ||
      url.startsWith(localAddress)
    ) {
      return { url, headers, body };
    }

    return {
      url: `${localURL}/api/cloud/proxy`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: url,
        headers,
        body,
      }),
    };
  }

  // ─── Decision Model Token Counting ────────────────────────────────

  private buildTokenCacheKey(text: string): string {
    const ctxPart = `${this.runtimePort ?? ''}:${this.model?.backend ?? ''}:${this.model?.model ?? ''}`;
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = (hash << 5) - hash + text.charCodeAt(i);
      hash |= 0;
    }
    return `${ctxPart}|${text.length}:${hash}`;
  }

  private buildBackendFailureKey(): string | null {
    if (this.runtimePort) return `local:${this.runtimePort}`;
    if (this.model?.backend) return `${this.model.backend}:${this.model.model ?? ''}`;
    return null;
  }

  private getCachedTokenCount(key: string): number | null {
    const entry = this.tokenCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > TOKEN_CACHE_TTL_MS) {
      this.tokenCache.delete(key);
      return null;
    }
    return entry.count;
  }

  private setCachedTokenCount(key: string, count: number): void {
    if (this.tokenCache.size >= TOKEN_CACHE_MAX_SIZE && !this.tokenCache.has(key)) {
      const oldestKey = this.tokenCache.keys().next().value;
      if (oldestKey !== undefined) this.tokenCache.delete(oldestKey);
    }
    this.tokenCache.set(key, { count, timestamp: Date.now() });
  }

  clearTokenCache(): void {
    this.tokenCache.clear();
    this.failedTokenizeBackends.clear();
    this.inFlightTokenize.clear();
  }

  async countTokens(text: string, signal?: AbortSignal): Promise<number> {
    if (!text || text.length === 0) return 0;
    const estimatedTokens = Math.ceil(text.length / 4);

    if (signal?.aborted) return estimatedTokens;

    const cacheKey = this.buildTokenCacheKey(text);
    const cached = this.getCachedTokenCount(cacheKey);
    if (cached !== null) return cached;

    if (this.inFlightTokenize.has(cacheKey)) {
      return this.inFlightTokenize.get(cacheKey)!;
    }

    const failureKey = this.buildBackendFailureKey();
    if (failureKey && this.failedTokenizeBackends.has(failureKey)) {
      this.setCachedTokenCount(cacheKey, estimatedTokens);
      return estimatedTokens;
    }

    const backendName = this.model?.backend;
    if (backendName && NO_TOKENIZE_DECISION_BACKENDS.has(backendName)) {
      this.setCachedTokenCount(cacheKey, estimatedTokens);
      return estimatedTokens;
    }

    const apiKey = this.model?.apiKey;
    if (!apiKey && !this.runtimePort) {
      this.setCachedTokenCount(cacheKey, estimatedTokens);
      return estimatedTokens;
    }

    const modelPath = this.model?.model;

    // Local Decision Model Tokenization
    if (this.runtimePort) {
      const localKey = `local:${this.runtimePort}`;

      const fetchPromise = (async (): Promise<number> => {
        try {
          const response = await fetch(`${localAddress}:${this.runtimePort}/tokenize`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: text }),
            signal,
          });
          if (!response.ok) {
            if (response.status === 404 || response.status >= 500) {
              this.failedTokenizeBackends.add(localKey);
            }
            return estimatedTokens;
          }
          const data = (await response.json()) as TokenizeResponse;
          return data.tokens?.length ?? estimatedTokens;
        } catch (err) {
          if ((err as Error)?.name !== 'AbortError' && !signal?.aborted) {
            this.failedTokenizeBackends.add(localKey);
          }
          return estimatedTokens;
        } finally {
          this.inFlightTokenize.delete(cacheKey);
        }
      })();

      this.inFlightTokenize.set(cacheKey, fetchPromise);
      const count = await fetchPromise;
      if (!signal?.aborted) {
        this.setCachedTokenCount(cacheKey, count);
      }
      return count;
    }

    // Cloud Decision Model Tokenization
    if (backendName && apiKey && cloudTokenizeEndpoints[backendName]) {
      const cloudKey = `${backendName}:${modelPath ?? ''}`;

      const fetchPromise = (async (): Promise<number> => {
        try {
          const templateUrl = cloudTokenizeEndpoints[backendName];
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          let url = templateUrl;
          let body: string;

          switch (backendName) {
            case 'Google': {
              const modelName = modelPath || 'gemini-2.5-flash';
              url = `${templateUrl.replace('{model}', modelName)}?key=${apiKey}`;
              body = JSON.stringify({ contents: [{ parts: [{ text }] }] });
              break;
            }
            case 'Anthropic': {
              headers['x-api-key'] = apiKey;
              headers['anthropic-version'] = '2023-06-01';
              headers['anthropic-dangerous-direct-browser-access'] = 'true';
              body = JSON.stringify({
                model: modelPath || 'claude-3-5-sonnet-20241022',
                messages: [{ role: 'user', content: text }],
              });
              break;
            }
            case 'Minimax': {
              headers.Authorization = `Bearer ${apiKey}`;
              body = JSON.stringify({ model: modelPath || 'MiniMax-M3', input: text });
              break;
            }
            case 'Kimi': {
              headers.Authorization = `Bearer ${apiKey}`;
              body = JSON.stringify({
                model: modelPath || 'moonshot-v1-8k',
                messages: [{ role: 'user', content: text }],
              });
              break;
            }
            case 'GLM': {
              headers.Authorization = `Bearer ${apiKey}`;
              body = JSON.stringify({ model: modelPath || 'glm-4-flash', prompt: text });
              break;
            }
            case 'Cohere': {
              headers.Authorization = `Bearer ${apiKey}`;
              body = JSON.stringify({ text, model: modelPath || 'command-r-plus' });
              break;
            }
            case 'AI21': {
              headers.Authorization = `Bearer ${apiKey}`;
              body = JSON.stringify({ text });
              break;
            }
            case 'NovelAI': {
              headers.Authorization = `Bearer ${apiKey}`;
              body = JSON.stringify({ text, model: modelPath || 'clio-v1' });
              break;
            }
            default:
              return estimatedTokens;
          }

          const resolvedReq = this.applyCorsBypassIfNeeded(backendName, url, headers, body);
          const response = await fetch(resolvedReq.url, {
            method: 'POST',
            headers: resolvedReq.headers,
            body: resolvedReq.body,
            signal,
          });
          if (!response.ok) {
            if (response.status === 404 || response.status >= 500) {
              this.failedTokenizeBackends.add(cloudKey);
            }
            return estimatedTokens;
          }
          const data = await response.json();

          switch (backendName) {
            case 'Google': return (data as GoogleTokenizeResponse).totalTokens ?? estimatedTokens;
            case 'Anthropic': return (data as AnthropicTokenizeResponse).input_tokens ?? estimatedTokens;
            case 'Minimax': return (data as MinimaxTokenizeResponse).input_tokens ?? estimatedTokens;
            case 'Kimi': return (data as KimiTokenizeResponse).data?.total_tokens ?? (data as KimiTokenizeResponse).total_tokens ?? estimatedTokens;
            case 'GLM': return (data as GLMTokenizeResponse).usage?.tokens ?? (data as GLMTokenizeResponse).tokens ?? estimatedTokens;
            case 'Cohere': return (data as CohereTokenizeResponse).tokens?.length ?? (data as CohereTokenizeResponse).token_count ?? estimatedTokens;
            case 'AI21': return (data as AI21TokenizeResponse).tokens?.length ?? (data as AI21TokenizeResponse).count ?? estimatedTokens;
            case 'NovelAI': return (data as NovelAITokenizeResponse).tokens?.length ?? (data as NovelAITokenizeResponse).count ?? estimatedTokens;
            default: return estimatedTokens;
          }
        } catch (err) {
          if ((err as Error)?.name !== 'AbortError' && !signal?.aborted) {
            this.failedTokenizeBackends.add(cloudKey);
          }
          return estimatedTokens;
        } finally {
          this.inFlightTokenize.delete(cacheKey);
        }
      })();

      this.inFlightTokenize.set(cacheKey, fetchPromise);
      const count = await fetchPromise;
      if (!signal?.aborted) {
        this.setCachedTokenCount(cacheKey, count);
      }
      return count;
    }

    this.setCachedTokenCount(cacheKey, estimatedTokens);
    return estimatedTokens;
  }

  // ─── Readiness & Execution ────────────────────────────────────────

  isDirectModelReady(): boolean {
    if (!this.model) return false;
    const isCloud = Boolean(this.model.apiKey && (cloudBackends.includes(this.model.backend as cloudBackend) || this.model.backend === 'Google' || this.model.backend === 'OpenAI'));
    if (isCloud || this.model.backend === 'Other') return true;
    const state = this.runningDecisionModels[this.model.id];
    return Boolean(state?.isRunning && (state.port || state.status === 'ready'));
  }

  isReady(): boolean {
    if (this.strategyRouter?.isActive()) return true;
    return this.isDirectModelReady();
  }

  /**
   * Returns the maximum number of choice options supported by the active decision model or strategy.
   * Defaults to 8 when unbounded (0) so parallel speculative generation stays bounded.
   */
  getMaxChoiceOptions(defaultWhenUnbounded = 8): number {
    if (this.strategyRouter?.isActive() && this.strategyRouter.getMaxChoiceOptions) {
      const stratMax = this.strategyRouter.getMaxChoiceOptions();
      if (stratMax > 0) return stratMax;
    }
    if (this.model) {
      const caps = getDecisionCapabilities(this.model.backend);
      if (caps.maxChoiceOptions > 0) return caps.maxChoiceOptions;
    }
    return defaultWhenUnbounded;
  }

  async askNoul(
    state: DecisionRequest['state'],
    instructions: string,
    options?: {
      trueDescription?: string;
      falseDescription?: string;
      images?: DecisionImageInput[];
      temperature?: number;
      signal?: AbortSignal;
      metadata?: DecisionExecutionOptions['metadata'];
    }
  ): Promise<NoulDecisionAnswer | undefined> {
    const res = await this.decide(
      {
        state,
        images: options?.images,
        temperature: options?.temperature,
        signal: options?.signal,
        questions: {
          q: {
            type: 'noul',
            instructions,
            trueDescription: options?.trueDescription,
            falseDescription: options?.falseDescription,
          },
        },
      },
      { metadata: options?.metadata }
    );
    const ans = res?.answers.q;
    return ans?.type === 'noul' ? ans : undefined;
  }

  async askChoice(
    state: DecisionRequest['state'],
    instructions: string,
    criteria: Record<string, string | null> | string[],
    options?: {
      images?: DecisionImageInput[];
      temperature?: number;
      signal?: AbortSignal;
      metadata?: DecisionExecutionOptions['metadata'];
    }
  ): Promise<ChoiceDecisionAnswer | undefined> {
    const res = await this.decide(
      {
        state,
        images: options?.images,
        temperature: options?.temperature,
        signal: options?.signal,
        questions: {
          q: { type: 'choice', instructions, criteria },
        },
      },
      { metadata: options?.metadata }
    );
    const ans = res?.answers.q;
    return ans?.type === 'choice' ? ans : undefined;
  }

  async askChoiceProbabilities(
    state: DecisionRequest['state'],
    instructions: string,
    criteria: Record<string, string | null> | string[],
    options?: {
      images?: DecisionImageInput[];
      temperature?: number;
      signal?: AbortSignal;
      metadata?: DecisionExecutionOptions['metadata'];
    }
  ): Promise<Record<string, number> | undefined> {
    const ans = await this.askChoice(state, instructions, criteria, options);
    return ans?.probabilities;
  }

  async askScore(
    state: DecisionRequest['state'],
    instructions: string,
    criteria: Array<string | ScoreLevelSpec>,
    options?: {
      images?: DecisionImageInput[];
      temperature?: number;
      signal?: AbortSignal;
      metadata?: DecisionExecutionOptions['metadata'];
    }
  ): Promise<ScoreDecisionAnswer | undefined> {
    const res = await this.decide(
      {
        state,
        images: options?.images,
        temperature: options?.temperature,
        signal: options?.signal,
        questions: {
          q: { type: 'score', instructions, criteria },
        },
      },
      { metadata: options?.metadata }
    );
    const ans = res?.answers.q;
    return ans?.type === 'score' ? ans : undefined;
  }

  async decide(
    request: DecisionRequest,
    options?: DecisionExecutionOptions
  ): Promise<DecisionResponse | undefined> {
    if (request.signal?.aborted) return undefined;

    const reqAbortCtrl = new AbortController();
    const onExternalAbort = () => reqAbortCtrl.abort();
    if (request.signal) {
      request.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    this.activeAbortControllers.add(reqAbortCtrl);

    const effectiveRequest: DecisionRequest = {
      ...request,
      signal: reqAbortCtrl.signal,
    };

    try {
      // 1. Central Strategy Router (when a DecisionModelStrategy is active and not bypassed)
      if (!options?.bypassStrategy && this.strategyRouter?.isActive()) {
        const strategyRes = await this.strategyRouter.decide(effectiveRequest, options?.metadata);
        if (!strategyRes || strategyRes.stateTruncated || reqAbortCtrl.signal.aborted) return undefined;
        return strategyRes;
      }

      // 2. Direct DecisionModel execution
      if (!this.model || !this.isDirectModelReady()) {
        return undefined;
      }

      const questionEntries = Object.entries(effectiveRequest.questions);
      if (questionEntries.length === 0) {
        return { model: this.model.model || '', protocol: 'systemone', answers: {}, latencyMs: 0 };
      }

      const activeModel = this.model;
      const caps = getDecisionCapabilities(activeModel.backend);

      // Guard 1: Check backend option/level limits before activating inference
      if (doesRequestExceedBackendLimits(effectiveRequest, caps)) {
        return undefined;
      }

      // Guard 2: Strict Context-Length Guard using DecisionModelEngine's own countTokens
      if (activeModel.contextLength && activeModel.contextLength > 0) {
        const fullPromptText = extractDecisionRequestTextForTokenCount(effectiveRequest);
        if (fullPromptText.length > 0) {
          const tokenCount = await this.countTokens(fullPromptText, reqAbortCtrl.signal);
          if (reqAbortCtrl.signal.aborted || tokenCount > activeModel.contextLength) {
            return undefined;
          }
        }
      }

      if (reqAbortCtrl.signal.aborted) return undefined;

      let effectiveProtocol: DecisionProtocol = caps.protocol;
      let overrideUrl: string | undefined;
      let overrideModelName: string | undefined;

      if (activeModel.backend === 'Other') {
        const parsed = parseCustomEndpointSpec(activeModel.model);
        overrideUrl = parsed.url;
        overrideModelName = parsed.modelName;
        effectiveProtocol = parsed.protocol;
      } else if (this.nonNativeSystemOneIds.has(activeModel.id) && caps.fallbackProtocol) {
        effectiveProtocol = caps.fallbackProtocol;
      }

      const maxBatch = Math.max(1, caps.maxQuestionsPerRequest);
      const mergedAnswers: Record<string, NormalizedDecisionAnswer> = {};
      const totalUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, cost: 0 };
      let hasUsage = false;
      let anyTruncated = false;
      let resolvedModel = overrideModelName || activeModel.model || caps.defaultModel || 'gemini-decision-1';
      let finalProtocol = effectiveProtocol;

      const startTime = performance.now();

      for (let i = 0; i < questionEntries.length; i += maxBatch) {
        if (reqAbortCtrl.signal.aborted) return undefined;

        const slice = Object.fromEntries(questionEntries.slice(i, i + maxBatch));
        const subRequest: DecisionRequest = { ...effectiveRequest, questions: slice };

        const batchRes = await this.executeSingleBatch(
          activeModel,
          caps,
          effectiveProtocol,
          subRequest,
          overrideUrl,
          overrideModelName
        );

        if (reqAbortCtrl.signal.aborted) return undefined;

        Object.assign(mergedAnswers, batchRes.answers);
        resolvedModel = batchRes.model || resolvedModel;
        finalProtocol = batchRes.protocol;
        if (batchRes.stateTruncated) anyTruncated = true;

        if (batchRes.usage) {
          hasUsage = true;
          totalUsage.inputTokens += batchRes.usage.inputTokens || 0;
          totalUsage.outputTokens += batchRes.usage.outputTokens || 0;
          totalUsage.cachedTokens += batchRes.usage.cachedTokens || 0;
          totalUsage.cost += batchRes.usage.cost || 0;
        }
      }

      return {
        model: resolvedModel,
        protocol: finalProtocol,
        answers: mergedAnswers,
        ...(hasUsage ? { usage: totalUsage } : {}),
        ...(anyTruncated ? { stateTruncated: true } : {}),
        latencyMs: performance.now() - startTime,
      };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || reqAbortCtrl.signal.aborted) {
        return undefined;
      }
      throw err;
    } finally {
      this.activeAbortControllers.delete(reqAbortCtrl);
      if (request.signal) {
        request.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  private async executeSingleBatch(
    model: DecisionModel,
    caps: DecisionBackendCapabilities,
    protocol: DecisionProtocol,
    request: DecisionRequest,
    overrideUrl?: string,
    overrideModelName?: string
  ): Promise<DecisionResponse> {
    try {
      return await this.dispatchProtocol(model, caps, protocol, request, overrideUrl, overrideModelName);
    } catch (err) {
      if (request.signal?.aborted) throw err;

      if (
        request.images &&
        request.images.length > 0 &&
        err instanceof HttpEndpointError &&
        (err.status === 400 || err.status === 422) &&
        /image|multimodal|media|state/i.test(err.bodyText)
      ) {
        return this.dispatchProtocol(
          model,
          caps,
          protocol,
          { ...request, images: undefined },
          overrideUrl,
          overrideModelName
        );
      }

      const isUnsupportedEndpoint =
        err instanceof HttpEndpointError &&
        (err.status === 501 || err.status === 404 || err.status === 405 || (err.status === 400 && /not a decision|unsupported|unknown route/i.test(err.bodyText)));

      if (isUnsupportedEndpoint && caps.fallbackProtocol && protocol !== caps.fallbackProtocol) {
        if (caps.fallbackProtocol === 'chat-fallback') {
          this.nonNativeSystemOneIds.add(model.id);
        }
        return this.dispatchProtocol(model, caps, caps.fallbackProtocol, request, undefined, overrideModelName);
      }

      throw err;
    }
  }

  private resolveTargetUrl(model: DecisionModel, endpointPath: string): string {
    const isCloud = Boolean(model.apiKey && cloudBackends.includes(model.backend as cloudBackend));
    if (isCloud) {
      return decisionCloudEndpoints[model.backend] || cloudEndpoints[model.backend];
    }

    const running = this.runningDecisionModels[model.id];
    const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;

    if (running?.isRunning && localURL) {
      return `${localURL}/proxy/${model.id}${normalizedPath}`;
    }

    if (this.runtimePort) {
      return `${localAddress}:${this.runtimePort}${normalizedPath}`;
    }

    throw new Error(`Local decision model "${model.name}" (${model.backend}) is not running.`);
  }

  private async postJson(
    url: string,
    headers: Record<string, string>,
    bodyObj: Record<string, unknown>,
    signal?: AbortSignal,
    backendName?: string
  ): Promise<RawDecisionPayload> {
    const rawBody = JSON.stringify(bodyObj);
    const resolvedReq = this.applyCorsBypassIfNeeded(
      backendName ?? this.model?.backend,
      url,
      headers,
      rawBody,
    );

    const response = await fetch(resolvedReq.url, {
      method: 'POST',
      headers: resolvedReq.headers,
      body: resolvedReq.body,
      signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error(`[DecisionModelEngine] POST ${url} failed (${response.status} ${response.statusText}):`, errText);
      throw new HttpEndpointError(response.status, response.statusText, errText);
    }

    return response.json();
  }

  private async dispatchProtocol(
    model: DecisionModel,
    caps: DecisionBackendCapabilities,
    protocol: DecisionProtocol,
    request: DecisionRequest,
    overrideUrl?: string,
    overrideModelName?: string
  ): Promise<DecisionResponse> {
    const start = performance.now();
    // Use the exact user-configured model name verbatim without sanitization hacks
    const modelName = overrideModelName ?? (model.model || caps.defaultModel || 'gemini-decision-1');
    const temp = request.temperature ?? model.temperature;

    switch (protocol) {
      case 'ollaya-native': {
        const url = overrideUrl || this.resolveTargetUrl(model, '/api/decide');
        const headers = buildAuthHeaders(caps.authType, model.apiKey);
        const body = this.buildSystemOneBody(modelName, request, {
          includeImagesInState: false,
          includeTemperatureArray: caps.supportsTemperature ? temp : undefined,
          extraImagesField: true,
        });
        const raw = await this.postJson(url, headers, body, request.signal, model.backend);
        return this.normalizeSystemOneResponse(raw, request.questions, protocol, start, caps.supportsTemperature ? undefined : temp);
      }

      case 'systemone':
      case 'perplexity-systemone':
      case 'openrouter-decisions': {
        const path =
          protocol === 'perplexity-systemone'
            ? '/v1/decisions'
            : protocol === 'openrouter-decisions'
              ? '/api/alpha/decisions'
              : caps.endpointPath || '/v1/systemone';
        const url = overrideUrl || this.resolveTargetUrl(model, path);
        const headers = buildAuthHeaders(caps.authType, model.apiKey);
        const supportsNativeTemp = caps.supportsTemperature && protocol === 'systemone' && model.backend !== 'SGLang';
        const body = this.buildSystemOneBody(modelName, request, {
          includeImagesInState: caps.supportsImages,
          includeScalarTemperature: supportsNativeTemp ? temp : undefined,
        });
        const raw = await this.postJson(url, headers, body, request.signal, model.backend);
        return this.normalizeSystemOneResponse(raw, request.questions, protocol, start, supportsNativeTemp ? undefined : temp);
      }

      case 'openai-decisions': {
        const url = overrideUrl || this.resolveTargetUrl(model, '/v1/decisions');
        const headers = buildAuthHeaders(caps.authType, model.apiKey);
        const body = this.buildOpenAIDecisionsBody(modelName, request);
        const raw = await this.postJson(url, headers, body, request.signal, model.backend);
        return this.normalizeOpenAIDecisionsResponse(raw, request.questions, protocol, start, temp);
      }

      case 'gemini-decisions': {
        let url = overrideUrl || this.resolveTargetUrl(model, '/v1beta/decisions');
        if (model.apiKey && !url.includes('key=')) {
          url += (url.includes('?') ? '&' : '?') + `key=${encodeURIComponent(model.apiKey)}`;
        }
        const headers = buildAuthHeaders('x-goog-api-key', model.apiKey);
        const body = this.buildGeminiDecisionsBody(modelName, request);
        const raw = await this.postJson(url, headers, body, request.signal, model.backend);
        return this.normalizeGeminiDecisionsResponse(raw, request.questions, protocol, start, temp);
      }

      case 'sglang-decisions': {
        const url = overrideUrl || this.resolveTargetUrl(model, '/v1/decisions');
        const headers = buildAuthHeaders(caps.authType, model.apiKey);
        const body = this.buildSGLangDecisionsBody(modelName, request, temp);
        const raw = await this.postJson(url, headers, body, request.signal, model.backend);
        return this.normalizeSGLangDecisionsResponse(raw, request.questions, protocol, start);
      }

      case 'chat-fallback':
      default: {
        return this.executeChatFallback(model, caps, request, temp, overrideUrl, overrideModelName, start);
      }
    }
  }

  private buildSystemOneBody(
    modelName: string,
    request: DecisionRequest,
    opts: {
      includeImagesInState?: boolean;
      includeTemperatureArray?: number;
      includeScalarTemperature?: number;
      extraImagesField?: boolean;
    }
  ): Record<string, unknown> {
    let statePayload: unknown = request.state;

    if (opts.includeImagesInState && request.images && request.images.length > 0) {
      statePayload = [
        serializeStateText(request.state),
        ...request.images.map((img) => ({
          type: 'image_url',
          image_url: { url: ensureDataUrl(img) },
        })),
      ];
    }

    const questionsPayload: Record<string, Record<string, unknown>> = {};
    for (const [qId, q] of Object.entries(request.questions)) {
      if (q.type === 'noul') {
        const criteria: Record<string, string> = {};
        if (q.trueDescription) criteria.true = q.trueDescription;
        if (q.falseDescription) criteria.false = q.falseDescription;
        questionsPayload[qId] = {
          type: 'noul',
          instructions: q.instructions,
          ...(Object.keys(criteria).length > 0 ? { criteria } : {}),
        };
      } else if (q.type === 'choice') {
        questionsPayload[qId] = {
          type: 'choice',
          instructions: q.instructions,
          criteria: normalizeChoiceMap(q.criteria, null),
        };
      } else {
        questionsPayload[qId] = {
          type: 'score',
          instructions: q.instructions,
          criteria: normalizeScoreStrings(q.criteria),
        };
      }
    }

    const body: Record<string, unknown> = {
      model: modelName,
      state: statePayload,
      questions: questionsPayload,
    };

    if (opts.extraImagesField && request.images && request.images.length > 0) {
      body.images = request.images.map((img) => stripDataUrlPrefix(img).base64);
    }

    if (opts.includeTemperatureArray !== undefined && Number.isFinite(opts.includeTemperatureArray) && opts.includeTemperatureArray !== 1) {
      const t = Math.max(0.01, opts.includeTemperatureArray);
      body.temperature = [t, t, t];
    } else if (opts.includeScalarTemperature !== undefined && Number.isFinite(opts.includeScalarTemperature) && opts.includeScalarTemperature !== 1) {
      body.temperature = Math.max(0.01, opts.includeScalarTemperature);
    }

    return body;
  }

  private normalizeSystemOneResponse(
    raw: RawDecisionPayload,
    questions: Record<string, DecisionQuestion>,
    protocol: DecisionProtocol,
    startTime: number,
    postSoftmaxTemperature?: number
  ): DecisionResponse {
    const answers: Record<string, NormalizedDecisionAnswer> = {};
    const rawAnswers = (raw?.answers && typeof raw.answers === 'object' ? raw.answers : {}) as Record<string, RawDecisionAnswer | undefined>;

    for (const [qId, q] of Object.entries(questions)) {
      const ans = rawAnswers[qId];
      if (!ans) continue;

      if (ans.type === 'refusal') {
        answers[qId] = { type: 'refusal', reason: String(ans.refusal || 'Refused') };
        continue;
      }

      const actProbability = ans.action?.act_probability ?? ans.laya?.act_probability;
      const labelMass = ans.x_label_mass ?? ans.label_mass;

      if (q.type === 'noul' || ans.type === 'noul') {
        const rawP = clamp01(Number(ans.noul ?? ans.probability ?? 0.5));
        const p = applyTemperatureToBinaryProbability(rawP, postSoftmaxTemperature);
        const conf = (postSoftmaxTemperature !== undefined && postSoftmaxTemperature !== 1)
          ? Math.abs(2 * p - 1)
          : (ans.confidence ?? ans.laya?.confidence ?? Math.abs(2 * p - 1));
        answers[qId] = {
          type: 'noul',
          noul: p,
          confidence: clamp01(Number(conf)),
          ...(actProbability !== undefined ? { actProbability: Number(actProbability) } : {}),
          ...(labelMass !== undefined ? { labelMass: Number(labelMass) } : {}),
        };
      } else if (q.type === 'choice' || ans.type === 'choice') {
        const keys = Array.isArray(q.type === 'choice' ? q.criteria : [])
          ? (q as ChoiceQuestion).criteria as string[]
          : Object.keys((q as ChoiceQuestion).criteria);
        const probabilities = normalizeProbMap((ans.probabilities || {}) as Record<string, number>, keys, postSoftmaxTemperature);
        const choice = (postSoftmaxTemperature !== undefined && postSoftmaxTemperature !== 1)
          ? pickMaxKey(probabilities, keys[0] || '')
          : (ans.choice !== undefined ? String(ans.choice) : pickMaxKey(probabilities, keys[0] || ''));
        const conf = (postSoftmaxTemperature !== undefined && postSoftmaxTemperature !== 1)
          ? computeConcentrationConfidence(probabilities)
          : (ans.confidence ?? ans.laya?.confidence ?? computeConcentrationConfidence(probabilities));

        answers[qId] = {
          type: 'choice',
          choice,
          probabilities,
          confidence: clamp01(Number(conf)),
          ...(actProbability !== undefined ? { actProbability: Number(actProbability) } : {}),
          ...(labelMass !== undefined ? { labelMass: Number(labelMass) } : {}),
        };
      } else {
        const scoreSpec = q as ScoreQuestion;
        const levelCount = Math.max(2, scoreSpec.criteria.length);
        const fallbackKeys = Array.from({ length: levelCount }, (_, idx) => String(idx));
        const probabilities = normalizeProbMap((ans.probabilities || {}) as Record<string, number>, fallbackKeys, postSoftmaxTemperature);
        const rawScore = Number(ans.score);
        const computedScore = (Number.isFinite(rawScore) && (postSoftmaxTemperature === undefined || postSoftmaxTemperature === 1))
          ? rawScore
          : Object.entries(probabilities).reduce((acc, [idx, prob]) => acc + Number(idx) * prob, 0);
        const legend = (ans.legend && typeof ans.legend === 'object') ? ans.legend : buildLegendFromCriteria(scoreSpec.criteria);
        const conf = (postSoftmaxTemperature !== undefined && postSoftmaxTemperature !== 1)
          ? computeConcentrationConfidence(probabilities)
          : (ans.confidence ?? ans.laya?.confidence ?? computeConcentrationConfidence(probabilities));

        answers[qId] = {
          type: 'score',
          score: computedScore,
          normalizedScore: clamp01(computedScore / Math.max(1, levelCount - 1)),
          probabilities,
          legend,
          confidence: clamp01(Number(conf)),
          ...(actProbability !== undefined ? { actProbability: Number(actProbability) } : {}),
          ...(labelMass !== undefined ? { labelMass: Number(labelMass) } : {}),
        };
      }
    }

    const usage = raw?.usage
      ? {
          inputTokens: raw.usage.input_tokens ?? raw.usage.prompt_tokens,
          outputTokens: raw.usage.output_tokens ?? raw.usage.completion_tokens ?? 0,
          cachedTokens: raw.usage.input_tokens_details?.cached_tokens ?? raw.usage.prompt_tokens_details?.cached_tokens,
          cost: raw.usage.cost,
        }
      : undefined;

    return {
      model: String(raw?.model || this.model?.model || ''),
      protocol,
      answers,
      ...(usage ? { usage } : {}),
      ...(typeof raw?.state_truncated === 'boolean' ? { stateTruncated: raw.state_truncated } : {}),
      latencyMs: performance.now() - startTime,
    };
  }

  private buildOpenAIDecisionsBody(modelName: string, request: DecisionRequest): Record<string, unknown> {
    let inputPayload: unknown;
    const textState = serializeStateText(request.state);

    if (request.images && request.images.length > 0) {
      inputPayload = [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: textState },
            ...request.images.map((img) => ({
              type: 'input_image',
              image_url: ensureDataUrl(img),
            })),
          ],
        },
      ];
    } else {
      inputPayload = textState;
    }

    const questionsArray = Object.entries(request.questions).map(([qId, q]) => {
      if (q.type === 'noul') {
        const extra = [
          q.trueDescription ? `Yes when: ${q.trueDescription}` : '',
          q.falseDescription ? `No when: ${q.falseDescription}` : '',
        ].filter(Boolean).join(' ');
        return {
          type: 'predicate',
          name: qId,
          instructions: extra ? `${q.instructions} (${extra})` : q.instructions,
        };
      }
      if (q.type === 'choice') {
        const map = normalizeChoiceMap(q.criteria, null);
        return {
          type: 'choice',
          name: qId,
          instructions: q.instructions,
          choices: Object.entries(map).map(([value, description]) => ({
            value,
            ...(description ? { description } : {}),
          })),
        };
      }
      return {
        type: 'score',
        name: qId,
        instructions: q.instructions,
        levels: normalizeScoreSpecs(q.criteria),
      };
    });

    return {
      model: modelName,
      input: inputPayload,
      questions: questionsArray,
    };
  }

  private normalizeOpenAIDecisionsResponse(
    raw: RawDecisionPayload,
    questions: Record<string, DecisionQuestion>,
    protocol: DecisionProtocol,
    startTime: number,
    temperature?: number
  ): DecisionResponse {
    const answers: Record<string, NormalizedDecisionAnswer> = {};
    const questionEntries = Object.entries(questions);
    const rawAnswersArray = Array.isArray(raw?.answers) ? raw.answers : [];

    rawAnswersArray.forEach((ans, idx) => {
      const qId = (typeof ans?.name === 'string' && ans.name) ? ans.name : questionEntries[idx]?.[0];
      if (!qId) return;
      const q = questions[qId];
      if (!q) return;

      if (ans.type === 'refusal') {
        answers[qId] = { type: 'refusal', reason: String(ans.refusal || 'Refused by model') };
        return;
      }

      if (ans.type === 'predicate' || q.type === 'noul') {
        const rawP = clamp01(Number(ans.probability ?? 0.5));
        const p = applyTemperatureToBinaryProbability(rawP, temperature);
        answers[qId] = {
          type: 'noul',
          noul: p,
          confidence: clamp01(Math.abs(2 * p - 1)),
        };
        return;
      }

      if (ans.type === 'choice' || q.type === 'choice') {
        const keys = Array.isArray((q as ChoiceQuestion).criteria)
          ? (q as ChoiceQuestion).criteria as string[]
          : Object.keys((q as ChoiceQuestion).criteria);

        const rawProbMap: Record<string, number> = {};
        if (Array.isArray(ans.probabilities)) {
          for (const item of ans.probabilities) {
            rawProbMap[String(item.value)] = Number(item.probability) || 0;
          }
        } else if (ans.probabilities && typeof ans.probabilities === 'object') {
          Object.assign(rawProbMap, ans.probabilities);
        }

        const probabilities = normalizeProbMap(rawProbMap, keys, temperature);
        const choice = (temperature !== undefined && temperature !== 1)
          ? pickMaxKey(probabilities, keys[0] || '')
          : (ans.choice !== undefined ? String(ans.choice) : pickMaxKey(probabilities, keys[0] || ''));
        const conf = (temperature !== undefined && temperature !== 1)
          ? computeConcentrationConfidence(probabilities)
          : (ans.confidence ?? computeConcentrationConfidence(probabilities));

        answers[qId] = {
          type: 'choice',
          choice,
          probabilities,
          confidence: clamp01(Number(conf)),
        };
        return;
      }

      const scoreSpec = q as ScoreQuestion;
      const levelCount = Math.max(2, scoreSpec.criteria.length);
      const fallbackKeys = Array.from({ length: levelCount }, (_, i) => String(i));
      const rawProbMap: Record<string, number> = {};
      const legend: Record<string, string> = {};

      if (Array.isArray(ans.probabilities)) {
        ans.probabilities.forEach((item, lvlIdx) => {
          const key = item.value !== undefined ? String(item.value) : String(lvlIdx);
          rawProbMap[key] = Number(item.probability) || 0;
          if (item.label !== undefined) legend[key] = String(item.label);
        });
      }

      const probabilities = normalizeProbMap(rawProbMap, fallbackKeys, temperature);
      const finalLegend = Object.keys(legend).length > 0 ? legend : buildLegendFromCriteria(scoreSpec.criteria);
      const rawScore = Number(ans.score);
      const computedScore = (Number.isFinite(rawScore) && (temperature === undefined || temperature === 1))
        ? rawScore
        : Object.entries(probabilities).reduce((acc, [k, prob]) => acc + Number(k) * prob, 0);
      const conf = (temperature !== undefined && temperature !== 1)
        ? computeConcentrationConfidence(probabilities)
        : (ans.confidence ?? computeConcentrationConfidence(probabilities));

      answers[qId] = {
        type: 'score',
        score: computedScore,
        normalizedScore: clamp01(computedScore / Math.max(1, levelCount - 1)),
        probabilities,
        legend: finalLegend,
        confidence: clamp01(Number(conf)),
      };
    });

    const usage = raw?.usage
      ? {
          inputTokens: raw.usage.input_tokens,
          outputTokens: 0,
          cachedTokens: raw.usage.input_tokens_details?.cached_tokens,
        }
      : undefined;

    return {
      model: String(raw?.model || this.model?.model || 'gpt-6-luna'),
      protocol,
      answers,
      ...(usage ? { usage } : {}),
      latencyMs: performance.now() - startTime,
    };
  }

  private buildGeminiDecisionsBody(modelName: string, request: DecisionRequest): Record<string, unknown> {
    const textState = serializeStateText(request.state);
    let inputPayload: unknown = textState;

    if (request.images && request.images.length > 0) {
      inputPayload = [
        { type: 'text', text: textState },
        ...request.images.map((img) => {
          const { base64, mimeType } = stripDataUrlPrefix(img);
          return { type: 'image', data: base64, mime_type: mimeType };
        }),
      ];
    }

    const questionsPayload: Record<string, Record<string, unknown>> = {};
    for (const [qId, q] of Object.entries(request.questions)) {
      if (q.type === 'noul') {
        const criteria: Record<string, string> = {};
        if (q.trueDescription) criteria.true_description = q.trueDescription;
        if (q.falseDescription) criteria.false_description = q.falseDescription;
        questionsPayload[qId] = {
          type: 'noul',
          instructions: q.instructions,
          ...(Object.keys(criteria).length > 0 ? { criteria } : {}),
        };
      } else if (q.type === 'choice') {
        questionsPayload[qId] = {
          type: 'choice',
          instructions: q.instructions,
          criteria: normalizeChoiceMap(q.criteria, ''),
        };
      } else {
        questionsPayload[qId] = {
          type: 'score',
          instructions: q.instructions,
          criteria: normalizeScoreStrings(q.criteria),
        };
      }
    }

    return {
      model: modelName,
      input: inputPayload,
      questions: questionsPayload,
    };
  }

  private normalizeGeminiDecisionsResponse(
    raw: RawDecisionPayload,
    questions: Record<string, DecisionQuestion>,
    protocol: DecisionProtocol,
    startTime: number,
    temperature?: number
  ): DecisionResponse {
    const res = this.normalizeSystemOneResponse(raw, questions, protocol, startTime, temperature);
    if (raw?.usage) {
      res.usage = {
        inputTokens: raw.usage.total_input_tokens ?? raw.usage.totalInputTokens,
        outputTokens: raw.usage.total_output_tokens ?? 0,
      };
    }
    return res;
  }

  private buildSGLangDecisionsBody(
    modelName: string,
    request: DecisionRequest,
    temperature?: number
  ): Record<string, unknown> {
    const questions = Object.entries(request.questions).map(([qId, q]) => {
      if (q.type === 'noul') {
        return { id: qId, type: 'yes_no', instructions: q.instructions };
      }
      if (q.type === 'choice') {
        const map = normalizeChoiceMap(q.criteria, null);
        return { id: qId, type: 'choice', instructions: q.instructions, options: Object.keys(map) };
      }
      return {
        id: qId,
        type: 'score',
        instructions: q.instructions,
        levels: normalizeScoreStrings(q.criteria),
      };
    });

    return {
      model: modelName,
      input: request.state,
      questions,
      temperature: Number.isFinite(temperature) && (temperature ?? 1) > 0 ? temperature : 1,
      chat_template_kwargs: { enable_thinking: false },
    };
  }

  private normalizeSGLangDecisionsResponse(
    raw: RawDecisionPayload,
    questions: Record<string, DecisionQuestion>,
    protocol: DecisionProtocol,
    startTime: number
  ): DecisionResponse {
    const answers: Record<string, NormalizedDecisionAnswer> = {};
    const rawAnswers = (raw?.answers && typeof raw.answers === 'object' ? raw.answers : {}) as Record<string, RawDecisionAnswer | undefined>;

    for (const [qId, q] of Object.entries(questions)) {
      const ans = rawAnswers[qId];
      if (!ans) continue;

      const labelMass = ans.label_mass;

      if (q.type === 'noul' || ans.type === 'yes_no') {
        const probs = (ans.probabilities || {}) as Record<string, number>;
        const p = clamp01(Number(probs.yes ?? (probs.no !== undefined ? 1 - Number(probs.no) : 0.5)));
        answers[qId] = {
          type: 'noul',
          noul: p,
          confidence: clamp01(Math.abs(2 * p - 1)),
          ...(labelMass !== undefined ? { labelMass: Number(labelMass) } : {}),
        };
      } else if (q.type === 'choice' || ans.type === 'choice') {
        const keys = Array.isArray((q as ChoiceQuestion).criteria)
          ? (q as ChoiceQuestion).criteria as string[]
          : Object.keys((q as ChoiceQuestion).criteria);
        const probabilities = normalizeProbMap((ans.probabilities || {}) as Record<string, number>, keys);
        const choice = ans.choice !== undefined ? String(ans.choice) : pickMaxKey(probabilities, keys[0] || '');
        answers[qId] = {
          type: 'choice',
          choice,
          probabilities,
          confidence: computeConcentrationConfidence(probabilities),
          ...(labelMass !== undefined ? { labelMass: Number(labelMass) } : {}),
        };
      } else {
        const scoreSpec = q as ScoreQuestion;
        const levelCount = Math.max(2, scoreSpec.criteria.length);
        const fallbackKeys = Array.from({ length: levelCount }, (_, idx) => String(idx));
        const probabilities = normalizeProbMap((ans.probabilities || {}) as Record<string, number>, fallbackKeys);
        const rawScore = Number(ans.score);
        const computedScore = Number.isFinite(rawScore)
          ? rawScore
          : Object.entries(probabilities).reduce((acc, [k, prob]) => acc + Number(k) * prob, 0);
        answers[qId] = {
          type: 'score',
          score: computedScore,
          normalizedScore: clamp01(computedScore / Math.max(1, levelCount - 1)),
          probabilities,
          legend: buildLegendFromCriteria(scoreSpec.criteria),
          confidence: computeConcentrationConfidence(probabilities),
          ...(labelMass !== undefined ? { labelMass: Number(labelMass) } : {}),
        };
      }
    }

    return {
      model: String(raw?.model || this.model?.model || ''),
      protocol,
      answers,
      ...(raw?.usage ? {
        usage: {
          inputTokens: raw.usage.prompt_tokens,
          outputTokens: raw.usage.completion_tokens ?? 0,
          cachedTokens: raw.usage.prompt_tokens_details?.cached_tokens,
        },
      } : {}),
      latencyMs: performance.now() - startTime,
    };
  }

  private async executeChatFallback(
    model: DecisionModel,
    caps: DecisionBackendCapabilities,
    request: DecisionRequest,
    temperature: number | undefined,
    overrideUrl: string | undefined,
    overrideModelName: string | undefined,
    startTime: number
  ): Promise<DecisionResponse> {
    const isCloud = Boolean(model.apiKey && cloudBackends.includes(model.backend as cloudBackend));
    const isAnthropic = model.backend === 'Anthropic';
    const isLlamaCppLocal = !isCloud && model.backend === 'Llama.cpp';
    const useOpenAiLocal = !isCloud && (openAiCompatibleLocalBackends.has(model.backend) || model.backend !== 'Llama.cpp');

    let url = overrideUrl;
    if (!url) {
      if (isCloud) {
        url = cloudEndpoints[model.backend];
      } else if (isLlamaCppLocal) {
        url = this.resolveTargetUrl(model, '/v1/chat/completions');
      } else {
        url = this.resolveTargetUrl(model, '/v1/chat/completions');
      }
    }

    const headers = buildAuthHeaders(caps.authType, model.apiKey);
    const modelName = overrideModelName ?? (model.model || 'default');

    const stateText = serializeStateText(request.state);
    const questionPromptSpec: Record<string, unknown> = {};

    for (const [qId, q] of Object.entries(request.questions)) {
      if (q.type === 'noul') {
        questionPromptSpec[qId] = {
          type: 'noul',
          instructions: q.instructions,
          ...(q.trueDescription ? { trueWhen: q.trueDescription } : {}),
          ...(q.falseDescription ? { falseWhen: q.falseDescription } : {}),
          expectedOutput: { noul: 'float 0.0 to 1.0 (probability true)' },
        };
      } else if (q.type === 'choice') {
        questionPromptSpec[qId] = {
          type: 'choice',
          instructions: q.instructions,
          options: normalizeChoiceMap(q.criteria, null),
          expectedOutput: { choice: 'one option key', probabilities: 'object mapping every option key to float summing to 1.0' },
        };
      } else {
        questionPromptSpec[qId] = {
          type: 'score',
          instructions: q.instructions,
          levelsOrderedLowestToHighest: normalizeScoreStrings(q.criteria),
          expectedOutput: { score: 'float 0 to N-1', probabilities: 'object mapping string level indices "0".."N-1" to floats summing to 1.0' },
        };
      }
    }

    const systemInstruction =
      'You are a calibrated System 1 decision classifier. Evaluate the provided STATE against every entry in QUESTIONS. ' +
      'Output ONLY a valid JSON object of the exact form {"answers": {<questionId>: ...}} with no markdown, no code fences, and no commentary.';
    const userMessage = `STATE:\n${stateText}\n\nQUESTIONS:\n${JSON.stringify(questionPromptSpec)}`;

    let bodyObj: Record<string, unknown>;
    if (isAnthropic) {
      bodyObj = {
        model: modelName,
        max_tokens: 1024,
        temperature: 0,
        system: systemInstruction,
        messages: [{ role: 'user', content: userMessage }],
      };
    } else if (useOpenAiLocal || isCloud || isLlamaCppLocal) {
      bodyObj = {
        model: modelName,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userMessage },
        ],
        temperature: 0,
        max_tokens: 1024,
        stream: false,
      };
      if (model.backend !== 'Google' && model.backend !== 'Mistral' && model.backend !== 'Cohere') {
        bodyObj.response_format = { type: 'json_object' };
      }
    } else {
      bodyObj = {
        prompt: `${systemInstruction}\n\n${userMessage}\n\nJSON:`,
        temperature: 0,
        n_predict: 1024,
        stream: false,
      };
    }

    let rawResp: RawDecisionPayload;
    try {
      rawResp = await this.postJson(url, headers, bodyObj, request.signal, model.backend);
    } catch (err) {
      if (err instanceof HttpEndpointError && err.status === 400 && bodyObj.response_format) {
        delete bodyObj.response_format;
        rawResp = await this.postJson(url, headers, bodyObj, request.signal, model.backend);
      } else {
        throw err;
      }
    }

    let textOut = '';
    if (rawResp?.choices?.[0]?.message?.content) {
      textOut = String(rawResp.choices[0].message.content);
    } else if (Array.isArray(rawResp?.content)) {
      textOut = rawResp.content
        .map((c) => (c?.type === 'text' ? c.text : ''))
        .join('');
    } else if (typeof rawResp?.content === 'string') {
      textOut = rawResp.content;
    }

    const parsed = parseJsonFromText(textOut) || {};
    const parsedAnswers = parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : parsed;

    return this.normalizeSystemOneResponse(
      { model: rawResp?.model || modelName, answers: parsedAnswers as Record<string, RawDecisionAnswer>, usage: rawResp?.usage },
      request.questions,
      'chat-fallback',
      startTime,
      temperature
    );
  }
}

let instance: DecisionModelEngine | null = null;

export function getDecisionModelEngine(): DecisionModelEngine {
  if (!instance) instance = new DecisionModelEngine();
  return instance;
}

export function resetDecisionModelEngine(): void {
  if (instance) {
    instance.abortAllInFlight();
    instance.clearTokenCache();
  }
  instance = null;
}