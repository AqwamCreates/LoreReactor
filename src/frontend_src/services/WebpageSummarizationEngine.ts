// src/frontend_src/services/WebpageSummarizationEngine.ts
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { getLanguageModelStrategyEngine } from './LanguageModelStrategyEngine';
import { getLanguageModelEngine } from './LanguageModelEngine';
import { getModelTemplate } from '../dictionaries/modelTemplates';
import { buildGenericCompletionBody } from '../utilities/genericRequestBuilderLogic';
import type { TokenSampler, StopPattern } from '../types';
import { deriveDelimiters } from '../utilities/promptSyntax';
import { stripLeadingThinking } from '../utilities/thinkingLogic';

const WEBPAGE_SUMMARIZE_PROMPT = "You are a concise summarizer for web content used as roleplay context. Given raw webpage text and associated images, produce a dense summary that preserves: key facts, names, dates, locations, relationships, definitions, visual details from images, and any lore-relevant details. Eliminate navigation text, ads, boilerplate, and redundancy. Write in third person, present tense. Output ONLY the summary with no preamble, no markdown, no quotes.";

const WEBPAGE_SUMMARIZE_TEXT_ONLY_PROMPT = "You are a concise summarizer for web content used as roleplay context. Given raw webpage text, produce a dense summary that preserves: key facts, names, dates, locations, relationships, definitions, and any lore-relevant details. Eliminate navigation text, ads, boilerplate, and redundancy. Write in third person, present tense. Output ONLY the summary with no preamble, no markdown, no quotes.";

const MULTI_PAGE_MERGE_PROMPT = "You are a context merger for roleplay lore. Given multiple webpage summaries from related sources, merge them into a single coherent reference document. Preserve all unique facts, resolve contradictions by noting both perspectives, eliminate redundancy, and maintain clear organization. Write in third person, present tense. Output ONLY the merged document with no preamble, no markdown, no quotes.";

export interface WebpageImageInfo {
    url: string;
    base64?: string;
    mimeType?: string;
}

async function runWebpageCompletion(
    request: Record<string, unknown>,
    signal?: AbortSignal,
): Promise<string> {
    if (signal?.aborted) return '';
    const state = useRuntimeStore.getState();
    const entitiesState = useRuntimeStore.getState();
    // Background call: reasoning would eat the output budget and can end up in the summary.
    const requestBody = { ...request, thinking_level: 0 };

    if (state.activeLanguageModelStrategy) {
        const lmse = getLanguageModelStrategyEngine();
        const { text } = await lmse.generateCompletion(requestBody, signal);
        return stripLeadingThinking(text || '');
    }

    if (state.selectedLanguageModel) {
        const engine = getLanguageModelEngine();
        engine.setRunningModels(entitiesState.runningLanguageModels || state.runningLanguageModels);
        engine.setContext(state.selectedLanguageModel);
        const { text } = await engine.generateCompletion(requestBody, signal);
        return stripLeadingThinking(text || '');
    }

    const lmse = getLanguageModelStrategyEngine();
    const { text } = await lmse.generateCompletion(requestBody, signal);
    return stripLeadingThinking(text || '');
}

/**
 * Derive model-specific and profile-specific stop tokens for webpage summarization.
 */
function getWebpageStopTokens(stopPattern?: StopPattern): string[] {
    const activeModel = getLanguageModelEngine().getContext();
    const effectiveChatTemplateKey = activeModel?.chatTemplate;
    const resolvedChatTemplate = effectiveChatTemplateKey ? getModelTemplate(effectiveChatTemplateKey) : undefined;
    const delimiters = deriveDelimiters(resolvedChatTemplate);

    const templateStops = resolvedChatTemplate?.stopPatterns || [];
    const profileStops = stopPattern?.pattern ? [stopPattern.pattern] : [];

    const stops = [
        ...templateStops,
        ...profileStops,
        '\n\n\n',
        '```',
        '\nSource:',
        delimiters.turnEnd,
    ].filter(s => s.length > 0);

    return [...new Set(stops)];
}

/**
 * Summarizes a single webpage's extracted text content using the strategy or direct engine.
 * Respects the active model's chat template stop tokens, the profile's stop pattern, and the provided tokenSampler.
 */
export async function summarizeWebpageContent(
    content: string,
    sourceUrl: string,
    images?: WebpageImageInfo[],
    tokenSampler?: TokenSampler,
    stopPattern?: StopPattern,
    signal?: AbortSignal,
): Promise<string | null> {
    if (!content || signal?.aborted) return null;

    const hasImages = images && images.length > 0;
    const basePrompt = hasImages ? WEBPAGE_SUMMARIZE_PROMPT : WEBPAGE_SUMMARIZE_TEXT_ONLY_PROMPT;

    const stops = getWebpageStopTokens(stopPattern);
    const prompt = `${basePrompt}\n\nSource: ${sourceUrl}\n\nWebpage content:\n${content}\n\nSummary:`;

    const requestBody = buildGenericCompletionBody(prompt, 1024, tokenSampler, stops);

    // Inject image data into the request body if images are present
    if (hasImages) {
        const imageData: { data: string; id: number }[] = [];
        let imageIdCounter = 100;
        for (const img of images!) {
            if (img.base64) {
                imageData.push({ data: img.base64, id: imageIdCounter++ });
            }
        }
        if (imageData.length > 0) {
            (requestBody as Record<string, unknown>).image_data = imageData;
        }
    }

    const text = await runWebpageCompletion(requestBody, signal);
    return text || null;
}

/**
 * Merges multiple webpage summaries into a single coherent reference.
 * Respects the active model's chat template stop tokens, the profile's stop pattern, and the provided tokenSampler.
 */
export async function mergeWebpageSummaries(
    summaries: { url: string; summary: string }[],
    tokenSampler?: TokenSampler,
    stopPattern?: StopPattern,
    signal?: AbortSignal,
): Promise<string | null> {
    if (summaries.length === 0 || signal?.aborted) return null;
    if (summaries.length === 1) return summaries[0].summary;

    const formatted = summaries.map((s, i) =>
        `Source ${i + 1} (${s.url}):\n${s.summary}`
    ).join('\n\n---\n\n');

    const stops = getWebpageStopTokens(stopPattern);
    const prompt = `${MULTI_PAGE_MERGE_PROMPT}\n\nSources to merge:\n${formatted}\n\nMerged document:`;

    const requestBody = buildGenericCompletionBody(prompt, 2048, tokenSampler, stops);

    const text = await runWebpageCompletion(requestBody, signal);
    return text || null;
}