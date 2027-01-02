// src/frontend_src/utilities/thinkingLogic.ts
//
// Translates `thinkingLevel` into each backend's request parameters.
//
//   undefined -> the request is left exactly as it was (provider default).
//   0         -> thinking off, or the lowest effort on models that cannot turn it off.
//   1 to 5+   -> low, medium, high, xhigh, max, clamped to what the model accepts. Fractions are rounded.
//
// Model support is matched on the model name, so a new model family needs an entry here.

import { getModelThinkTokenPairs } from '../dictionaries/modelTemplates';
import type { backend } from '../types';

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
type SentEffort = Effort | 'none' | 'minimal';

const EFFORT_LADDER: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

// Providers count reasoning tokens against the output limit, so this is added on top of the reply budget.
const REASONING_HEADROOM_TOKENS: Record<Effort, number> = {
    low: 1024,
    medium: 4096,
    high: 8192,
    xhigh: 16384,
    max: 24576,
};

const MAXIMUM_HEADROOM_CONTEXT_FRACTION = 0.25;
const MINIMUM_ANTHROPIC_BUDGET_TOKENS = 1024;

const THINK_PAIRS = getModelThinkTokenPairs();
const THINK_TOKENS = new Set(THINK_PAIRS.flatMap(({ start, end }) => [start, end]));

export interface ThinkingTarget {
    backend: backend;
    model: string;
    contextLength?: number;
    thinkTags?: { start: string; end: string }; // Only Llama.cpp's raw /completion needs these.
}

interface ThinkingPlan {
    params: Record<string, unknown>;
    reasoning: Effort | null; // null -> no reasoning tokens expected, so no headroom.
    dropTemperature?: boolean;
    dropTopP?: boolean;
    useMaxCompletionTokens?: boolean;
    foldPrefill?: boolean; // The model rejects (or silently stops thinking on) a trailing assistant message.
}

// ─── Helpers ───────────────────────────────────────────────────────

function toEffort(level: number): Effort | null {
    const step = Math.round(level);
    if (step <= 0) return null;
    return EFFORT_LADDER[Math.min(step, EFFORT_LADDER.length) - 1];
}

function capEffort(effort: Effort, maximum: Effort): Effort {
    return EFFORT_LADDER.indexOf(effort) > EFFORT_LADDER.indexOf(maximum) ? maximum : effort;
}

/** For APIs that only accept low / high / max. */
function toThreeStepEffort(effort: Effort): Effort {
    if (effort === 'low' || effort === 'max') return effort;
    return 'high';
}

function headroomFor(effort: Effort, contextLength?: number): number {
    const headroom = REASONING_HEADROOM_TOKENS[effort];
    if (!contextLength || contextLength <= 0) return headroom;
    return Math.min(headroom, Math.floor(contextLength * MAXIMUM_HEADROOM_CONTEXT_FRACTION));
}

/** `reasoning_effort` style providers where 'none' and 'minimal' mean no headroom is needed. */
function effortPlan(sent: SentEffort, extra: Partial<ThinkingPlan> = {}): ThinkingPlan {
    return {
        ...extra,
        params: { reasoning_effort: sent, ...extra.params },
        reasoning: sent === 'none' || sent === 'minimal' ? null : sent,
    };
}

/** Providers with an on / off switch and no depth control. */
function togglePlan(effort: Effort | null, params: Record<string, unknown>): ThinkingPlan {
    return { params, reasoning: effort };
}

function thinkingType(effort: Effort | null): { type: 'enabled' | 'disabled' } {
    return { type: effort ? 'enabled' : 'disabled' };
}

// ─── Anthropic ─────────────────────────────────────────────────────

interface ClaudeModel {
    family: string;
    version: number;
}

function parseClaudeModel(model: string): ClaudeModel | null {
    if (model.includes('mythos-preview')) return { family: 'mythos', version: 4.6 };
    const match = model.match(/claude-(opus|sonnet|haiku|fable|mythos)-(\d)(?:[-.](\d{1,2})(?!\d))?/);
    if (match) return { family: match[1], version: Number(`${match[2]}.${match[3] ?? 0}`) };
    if (/claude-3[-.]7/.test(model)) return { family: 'sonnet', version: 3.7 };
    return null;
}

function isClaudeAlwaysThinking({ family, version }: ClaudeModel): boolean {
    if (family === 'fable' || family === 'mythos') return true;
    return (family === 'opus' || family === 'sonnet') && version >= 5.5;
}

function anthropicPlan(model: string, effort: Effort | null, contextLength?: number): ThinkingPlan | null {
    const claude = parseClaudeModel(model);
    if (!claude) return null;

    // Claude 4.7+ rejects non-default sampling parameters whether or not it is thinking.
    const strictSampling = claude.version >= 4.7 || isClaudeAlwaysThinking(claude);
    const rejectsPrefill = claude.version >= 4.6 || strictSampling;

    const finish = (params: Record<string, unknown>, reasoning: Effort | null): ThinkingPlan => ({
        params,
        reasoning,
        dropTemperature: strictSampling || reasoning !== null,
        dropTopP: true, // Anthropic refuses temperature and top_p together.
        foldPrefill: rejectsPrefill || reasoning !== null,
    });

    if (claude.version >= 4.6 || isClaudeAlwaysThinking(claude)) {
        const supportsExtraHigh = claude.version >= 4.7 || claude.family === 'fable' || claude.family === 'mythos';
        if (effort) {
            const sent = effort === 'xhigh' && !supportsExtraHigh ? 'high' : effort;
            return finish({ thinking: { type: 'adaptive' }, output_config: { effort: sent } }, sent);
        }
        if (!isClaudeAlwaysThinking(claude)) return finish({ thinking: { type: 'disabled' } }, null);
        if (claude.family === 'sonnet' && claude.version === 5.5) {
            return finish({ thinking: { type: 'between_tools' }, output_config: { effort: 'low' } }, null);
        }
        return finish({ output_config: { effort: 'low' } }, 'low');
    }

    // Claude 3.7 to 4.5: manual token budget.
    if (!effort) return finish({ thinking: { type: 'disabled' } }, null);
    const budget = Math.max(MINIMUM_ANTHROPIC_BUDGET_TOKENS, headroomFor(effort, contextLength));
    return finish({ thinking: { type: 'enabled', budget_tokens: budget } }, effort);
}

// ─── Other cloud providers ─────────────────────────────────────────

function openAiPlan(model: string, effort: Effort | null): ThinkingPlan | null {
    const isOSeries = /(^|\/)o[1-9](-|$)/.test(model);
    const isOpenWeights = model.includes('gpt-oss');
    const gpt = model.match(/gpt-(\d+)(?:\.(\d+))?/);
    const major = gpt ? Number(gpt[1]) : 0;
    const minor = gpt?.[2] !== undefined ? Number(gpt[2]) : undefined;
    if (!isOSeries && !isOpenWeights && (major < 5 || model.includes('chat'))) return null;

    const isPro = /-pro\b/.test(model);
    const cannotDisable = /astra|gpt-6\.[12]-sol/.test(model);

    let sent: SentEffort;
    if (effort) {
        const supportsExtraHigh = !isOSeries && !isOpenWeights && (major > 5 || (minor ?? 0) >= 2);
        sent = capEffort(effort, supportsExtraHigh ? 'xhigh' : 'high');
        if (isPro && sent === 'low') sent = 'medium';
    } else if (isPro) {
        sent = 'medium';
    } else if (isOSeries || isOpenWeights || cannotDisable) {
        sent = 'low';
    } else {
        sent = major === 5 && minor === undefined ? 'minimal' : 'none';
    }

    return effortPlan(sent, {
        useMaxCompletionTokens: true,
        dropTemperature: sent !== 'none',
        dropTopP: sent !== 'none',
    });
}

function googlePlan(model: string, effort: Effort | null): ThinkingPlan | null {
    const isHelium = model.includes('helium');
    const match = model.match(/gemini-(\d+(?:\.\d+)?)/);
    const isLatestAlias = /gemini-(flash|pro)(-lite)?-latest/.test(model);
    if (!match && !isHelium && !isLatestAlias) return null;
    const version = match ? Number(match[1]) : 4;
    if (version < 2.5) return null;

    if (version < 3) {
        if (effort) return effortPlan(capEffort(effort, 'high'));
        return effortPlan(model.includes('pro') ? 'low' : 'none');
    }

    if (effort) {
        const supportsExtraHigh = isHelium || /gemini-4-(neon|hydrogen)/.test(model);
        return effortPlan(capEffort(effort, supportsExtraHigh ? 'xhigh' : 'high'));
    }
    const supportsMinimal = isHelium || model.includes('flash-lite') || model.includes('gemini-3-flash');
    return effortPlan(supportsMinimal ? 'minimal' : 'low');
}

/** Used for OpenRouter, where `effort: "none"` is rejected by mandatory-reasoning models. */
function isAlwaysReasoning(model: string): boolean {
    const claude = parseClaudeModel(model);
    if (claude) return isClaudeAlwaysThinking(claude);
    return /gemini-[34]|gemini-2\.5-pro|(^|\/)o[1-9](-|$)|gpt-oss|astra|gpt-6\.[12]-sol|kimi-k3|glm-5\.[34]|minimax-m(2|3\.1|4)|deepseek-r1/.test(model);
}

function openRouterPlan(model: string, effort: Effort | null): ThinkingPlan {
    const sent = effort ?? (isAlwaysReasoning(model) ? 'low' : null);
    return { params: { reasoning: { effort: sent ?? 'none' } }, reasoning: sent };
}

function deepSeekPlan(effort: Effort | null): ThinkingPlan {
    if (!effort) return togglePlan(null, { thinking: thinkingType(null) });
    const sent = toThreeStepEffort(effort);
    return { params: { thinking: thinkingType(sent), reasoning_effort: sent }, reasoning: sent };
}

/** DashScope. `reasoning_effort` and `thinking_budget` must never be sent together. */
function qwenPlan(model: string, effort: Effort | null, contextLength?: number): ThinkingPlan | null {
    if (model.includes('k2.7-code')) return null;

    if (/glm-5\.[34]|kimi-k3\.1/.test(model)) {
        return effortPlan(effort ? toThreeStepEffort(effort) : 'low');
    }
    if (!effort) return togglePlan(null, { enable_thinking: false });

    if (/qwen4|qwen3\.8|qwen3\.6-flash/.test(model)) {
        return togglePlan(effort, { enable_thinking: true, reasoning_effort: effort });
    }
    if (model.includes('deepseek')) {
        const sent = toThreeStepEffort(effort);
        return togglePlan(sent, { enable_thinking: true, reasoning_effort: sent });
    }
    return togglePlan(effort, { enable_thinking: true, thinking_budget: headroomFor(effort, contextLength) });
}

function kimiPlan(model: string, effort: Effort | null): ThinkingPlan | null {
    if (model.includes('kimi-k3.2')) return effortPlan(effort ?? 'low');
    if (model.includes('kimi-k3')) return effortPlan(effort ? toThreeStepEffort(effort) : 'low');
    if (model.includes('k2.7-code')) return null;
    if (/k2\.[56]|k2-thinking/.test(model)) return togglePlan(effort, { thinking: thinkingType(effort) });
    return null;
}

function glmPlan(model: string, effort: Effort | null): ThinkingPlan | null {
    const match = model.match(/glm-(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const version = Number(match[1]);
    if (version < 4.6) return null;

    if (version >= 5.3) {
        const sent = effort ? toThreeStepEffort(effort) : 'low';
        return { params: { thinking: thinkingType(sent), reasoning_effort: sent }, reasoning: sent };
    }
    if (version >= 5.2 && effort) {
        const sent = effort === 'max' ? 'max' : 'high';
        return { params: { thinking: thinkingType(sent), reasoning_effort: sent }, reasoning: sent };
    }
    return togglePlan(effort, { thinking: thinkingType(effort) });
}

function minimaxPlan(model: string, effort: Effort | null): ThinkingPlan | null {
    const name = model.toLowerCase();
    // `reasoning_split` keeps <think> text out of the reply content.
    if (/minimax-m(3\.1|4)/.test(name)) {
        return effortPlan(effort ?? 'low', { params: { reasoning_split: true } });
    }
    if (name.includes('minimax-m3')) {
        return togglePlan(effort, { thinking: { type: effort ? 'adaptive' : 'disabled' }, reasoning_split: true });
    }
    if (name.includes('minimax-m2')) {
        return { params: { reasoning_split: true }, reasoning: effort ?? 'low' };
    }
    return null;
}

/** Note: with reasoning on, Mistral returns `content` as an array of chunks. */
function mistralPlan(model: string, effort: Effort | null): ThinkingPlan | null {
    if (/mistral-large-(4|latest)/.test(model)) {
        return effortPlan(effort ? capEffort(effort, 'high') : 'low');
    }
    if (/mistral-(small-(2603|4|latest)|medium-(3[-.]5|latest))/.test(model)) {
        return effortPlan(effort ? 'high' : 'none');
    }
    return null;
}

function grokPlan(model: string, effort: Effort | null): ThinkingPlan | null {
    if (model.includes('non-reasoning')) return null;
    const match = model.match(/grok-4\.(\d+)/);
    if (!match) return null;
    const minor = Number(match[1]);
    if (minor === 3) return effortPlan(effort ? capEffort(effort, 'high') : 'none');
    if (minor < 5) return null;
    return effortPlan(effort ? capEffort(effort, minor >= 6 ? 'xhigh' : 'high') : 'low');
}

function groqPlan(model: string, effort: Effort | null): ThinkingPlan | null {
    if (model.includes('gpt-oss')) return effortPlan(effort ? capEffort(effort, 'high') : 'low');
    // `parsed` keeps Qwen's <think> text out of the reply content.
    const params = { reasoning_format: 'parsed' };
    if (model.includes('qwen3.8')) {
        return effortPlan(effort ? capEffort(effort, 'high') : 'none', { params });
    }
    if (model.includes('qwen3')) {
        return togglePlan(effort, { ...params, reasoning_effort: effort ? 'default' : 'none' });
    }
    return null;
}

// ─── Local backends ────────────────────────────────────────────────

/** Chat template switches: Qwen reads `enable_thinking`, DeepSeek reads `thinking`. */
function chatTemplatePlan(effort: Effort | null): ThinkingPlan {
    const enabled = effort !== null;
    return togglePlan(effort, {
        chat_template_kwargs: {
            enable_thinking: enabled,
            thinking: enabled,
            ...(effort ? { reasoning_effort: capEffort(effort, 'high') } : {}),
        },
    });
}

/** Raw /completion applies no chat template, so cap the think block with the sampler instead. */
function llamaCppPlan(target: ThinkingTarget, effort: Effort | null): ThinkingPlan | null {
    if (!target.thinkTags) return null;
    return togglePlan(effort, {
        reasoning_budget_tokens: effort ? headroomFor(effort, target.contextLength) : 0,
        reasoning_budget_start_tag: target.thinkTags.start,
        reasoning_budget_end_tag: target.thinkTags.end,
    });
}

function planThinking(target: ThinkingTarget, effort: Effort | null): ThinkingPlan | null {
    const model = target.model;
    switch (target.backend) {
        case 'Anthropic': return anthropicPlan(model, effort, target.contextLength);
        case 'OpenAI': return openAiPlan(model, effort);
        case 'Google': return googlePlan(model, effort);
        case 'OpenRouter': return openRouterPlan(model, effort);
        case 'DeepSeek': return deepSeekPlan(effort);
        case 'Qwen': return qwenPlan(model, effort, target.contextLength);
        case 'Kimi': return kimiPlan(model, effort);
        case 'GLM': return glmPlan(model, effort);
        case 'MiMo': return togglePlan(effort, { thinking: thinkingType(effort) });
        case 'Minimax': return minimaxPlan(model, effort);
        case 'Mistral': return mistralPlan(model, effort);
        case 'Grok': return grokPlan(model, effort);
        case 'Groq': return groqPlan(model, effort);
        case 'Ollama': return effortPlan(effort ? capEffort(effort, 'high') : 'none');
        case 'NVIDIA':
        case 'vLLM':
        case 'SGLang':
        case 'LocalAI':
        case 'mistral.rs':
        case 'ExLlamaV3':
        case 'ExLlamaV3 HF':
        case 'ExLlamaV2': return chatTemplatePlan(effort); // The bundled ExLlama servers pass these to the template.
        case 'Llama.cpp': return llamaCppPlan(target, effort);
        // Unknown endpoint: only send something when thinking was actually asked for.
        case 'Other': return effort ? effortPlan(capEffort(effort, 'high')) : null;
        default: return null;
    }
}

// ─── Stop tokens ───────────────────────────────────────────────────

/** Think tags are default stop tokens, which would end the generation as soon as the model started thinking. */
function removeThinkStopTokens(body: Record<string, unknown>): void {
    for (const key of ['stop', 'stop_sequences']) {
        const stops = body[key];
        if (!Array.isArray(stops)) continue;
        const kept = stops.filter((stop) => !THINK_TOKENS.has(stop as string));
        if (kept.length > 0) body[key] = kept;
        else delete body[key];
    }
}

// ─── Replies ───────────────────────────────────────────────────────

/**
 * Removes reasoning that opens a reply, for models that emit a think block although thinking is off.
 * Only the start of the text is checked, so a tag quoted later in a summary is left alone.
 */
export function stripLeadingThinking(text: string): string {
    let rest = text.trimStart();
    let stripped = false;
    for (;;) {
        const pair = THINK_PAIRS.find(({ start }) => rest.startsWith(start));
        if (!pair) return stripped ? rest.trimEnd() : text;
        const end = rest.indexOf(pair.end, pair.start.length);
        if (end < 0) return ''; // Cut off while still thinking: there is no reply.
        rest = rest.slice(end + pair.end.length).trimStart();
        stripped = true;
    }
}

// ─── Body patching ─────────────────────────────────────────────────

interface BodyMessage {
    role: string;
    content: string | unknown[];
}

function toParts(content: string | unknown[]): unknown[] {
    return Array.isArray(content) ? content : [{ type: 'text', text: content }];
}

/** Moves a trailing assistant prefill into the user turn before it. */
function foldTrailingAssistant(messages: BodyMessage[]): BodyMessage[] {
    const last = messages[messages.length - 1];
    const previous = messages[messages.length - 2];
    if (last?.role !== 'assistant' || previous?.role !== 'user') return messages;
    return [
        ...messages.slice(0, -2),
        { ...previous, content: [...toParts(previous.content), ...toParts(last.content)] },
    ];
}

/** Mutates the outgoing request body. Call after sampling parameters and messages are final. */
export function applyThinkingLevel(
    body: Record<string, unknown>,
    target: ThinkingTarget,
    thinkingLevel: number | undefined,
): void {
    if (thinkingLevel === undefined || !Number.isFinite(thinkingLevel) || thinkingLevel < 0) return;

    const effort = toEffort(thinkingLevel);
    const plan = planThinking(target, effort);
    // With no plan and thinking off, the think stop tokens are the only thing holding it back, so keep them.
    if (effort || plan) removeThinkStopTokens(body);
    if (!plan) return;

    Object.assign(body, plan.params);

    if (plan.reasoning) {
        const headroom = headroomFor(plan.reasoning, target.contextLength);
        for (const key of ['max_tokens', 'n_predict']) {
            const current = body[key];
            if (typeof current === 'number' && current > 0) body[key] = current + headroom;
        }
    }

    if (plan.useMaxCompletionTokens && body.max_tokens !== undefined) {
        body.max_completion_tokens = body.max_tokens;
        delete body.max_tokens;
    }
    if (plan.dropTemperature) delete body.temperature;
    if (plan.dropTopP) delete body.top_p;
    if (plan.foldPrefill && Array.isArray(body.messages)) {
        body.messages = foldTrailingAssistant(body.messages as BodyMessage[]);
    }
}
