import type { InteractionData, ChatMessage, Character, PromptBlock, TextMessage } from '../types';
import { 
    checkTriggerThreshold, 
    generateMissingSummaries, 
    generatePeriodicCompression, 
    generateRecursiveSummary, 
    generateEntropyPruningSummaries 
} from './TextMessageSummarizationEngine';
import { getLanguageModelEngine } from './LanguageModelEngine';
import { getPerspectiveMessageHistory } from '../utilities/timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

export function applySummariesToInteractionData(
    data: InteractionData,
    summaries: Map<string, string>,
    modelId: string
): InteractionData {
    if (summaries.size === 0) return data;
    const newHistories = { ...data.interactionHistories };
    for (const [locId, msgs] of Object.entries(newHistories)) {
        newHistories[locId] = msgs.map(m => {
            const summary = summaries.get(m.id);
            if (summary && m.messageType === 'chat') {
                return {
                    ...m,
                    modelTextSummaries: {
                        ...(m as ChatMessage).modelTextSummaries,
                        [modelId]: summary,
                    },
                } as ChatMessage;
            }
            return m;
        });
    }
    return { ...data, interactionHistories: newHistories, lastUpdatedTimestamp: Date.now() };
}

interface RunSummarizationOptions {
    data: InteractionData;
    character: Character;
    promptBlocks: PromptBlock[];
    setInteractionData: (data: InteractionData) => void;
    addToast: (msg: string, type: 'success' | 'error' | 'info') => void;
    signal?: AbortSignal;
}

export async function runSummarization({ data, character, promptBlocks, setInteractionData, addToast, signal }: RunSummarizationOptions): Promise<void> {
    const engine = getLanguageModelEngine();
    const activeModel = engine.getContext();
    const contextLength = activeModel?.contextLength ?? 4096;
    const modelId = activeModel?.id ?? 'default';

    const history = getPerspectiveMessageHistory(data, character, characterExternalTextMessageTypes) as TextMessage[];
    let currentTokens = 0;
    for (const m of history) currentTokens += await engine.countTokens(m.text);

    const triggeredSteps = checkTriggerThreshold(data, currentTokens, contextLength);
    if (triggeredSteps.length === 0) return;

    let updated = data;

    for (const step of triggeredSteps) {
        if (signal?.aborted) break;
        addToast(`Running ${step.strategyType}...`, 'info');
        let ns = 0;
        let nc = 0;

        if (step.strategyType === 'Sliding Window Replace' && step.slidingWindowSize) {
            const summaries = await generateMissingSummaries(updated, character, promptBlocks, step.slidingWindowSize, modelId, 256, undefined, signal);
            updated = applySummariesToInteractionData(updated, summaries, modelId);
            ns = summaries.size;
        } else if (step.strategyType === 'Periodic Compression' && step.periodicCompressionInterval && step.periodicCompressionChunkSize) {
            const newContexts = await generatePeriodicCompression(updated, character, promptBlocks, step.periodicCompressionInterval, step.periodicCompressionChunkSize, 512, undefined, signal);
            if (newContexts.length > 0) {
                updated = { ...updated, contexts: [...(updated.contexts || []), ...newContexts], lastUpdatedTimestamp: Date.now() };
                nc = newContexts.length;
            }
        } else if (step.strategyType === 'Recursive Summary' && step.recursiveSummaryChunkSize && step.recursiveSummaryMaximumDepth) {
            const newContexts = await generateRecursiveSummary(updated, character, promptBlocks, step.recursiveSummaryChunkSize, step.recursiveSummaryMaximumDepth, 1024, undefined, signal);
            if (newContexts.length > 0) {
                updated = { ...updated, contexts: [...(updated.contexts || []), ...newContexts], lastUpdatedTimestamp: Date.now() };
                nc = newContexts.length;
            }
        } else if (step.strategyType === 'Entropy Pruning') {
            const summaries = await generateEntropyPruningSummaries(
                updated, character, promptBlocks, modelId, 256,
                step.entropyPruningChunkSize, step.entropyPruningThreshold, step.entropyPruningTokenBudget,
                undefined, signal
            );
            updated = applySummariesToInteractionData(updated, summaries, modelId);
            ns = summaries.size;
        }

        // Keep what finished before a cancel, but don't report the cancelled step as complete.
        if (signal?.aborted && ns === 0 && nc === 0) break;

        if (ns > 0) {
            addToast(`Summarized ${ns} message${ns !== 1 ? 's' : ''} (${step.strategyType})`, 'success');
        } else if (nc > 0) {
            addToast(`Generated ${nc} context${nc !== 1 ? 's' : ''} (${step.strategyType})`, 'success');
        } else {
            addToast(`${step.strategyType} complete`, 'info');
        }
    }

    if (updated !== data) setInteractionData(updated);
}