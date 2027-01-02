// src/frontend_src/utilities/turnRequestLogic.ts

import {
    type PreparedTurnPromptSnapshot,
    type TurnWorkingState,
    compileTurnPrompt,
    prepareTurnPromptSnapshot,
    createInitialTurnWorkingState,
} from './promptLogic';
import type { OpenAIMessage } from '../services/ProviderCacheStrategy';
import { generateInitialCharacterText, getEffectiveCharacterStatistic } from './characterLogic';
import type { InteractionData, Character, PromptBlock, RawInteractionData } from '../types';

// ─── Core Functions ────────────────────────────────────────────────

export function buildTurnRequestBody(
    snapshot: PreparedTurnPromptSnapshot,
    workingState: TurnWorkingState,
    existingCharacterText: string,
): {
    body: Record<string, unknown>;
    knownCharacterNames: Record<string, Record<string, boolean>>;
    fetchErrors: string[];
    characterClothingWearingStatuses: Record<string, boolean>;
} {
    const profile = snapshot.interactionData.profile;
    const {
        messages,
        stops,
        imagePayloads,
        characterClothingWearingStatuses,
        fetchErrors,
    } = compileTurnPrompt(snapshot, workingState, existingCharacterText);

    const languageModelTokenSampler = snapshot.character.languageModelTokenSampler;
    const finalMessages: OpenAIMessage[] = messages;
    const { stop: paramStops, ...otherParams } = languageModelTokenSampler?.parameters || {};

    const finalStops = [...(Array.isArray(paramStops) ? paramStops : []), ...stops];
    const uniqueStops = Array.from(new Set(finalStops)).filter(
        (s) => typeof s === 'string' && s.length > 0,
    );

    const body: Record<string, unknown> = {
        ...otherParams,
        messages: finalMessages,
        n_predict: languageModelTokenSampler?.maximumNumberOfTokens ?? 2048,
        stream: true,
        stop: uniqueStops,
    };

    if (profile?.randomizeTextCharacterInjection) {
        const maxRetries = profile.maximumNumberOfTextCharacterRandomizationPerModel ?? 1;
        const injections: string[] = [];
        for (let i = 0; i < maxRetries; i++) {
            injections.push(generateInitialCharacterText(snapshot.character));
        }
        body._baseMessages = finalMessages.map((m) => ({ ...m }));

        if (!profile.randomizeTextCharacterInjectionOnRetry && injections.length > 0) {
            const firstInjection = injections.shift();
            if (firstInjection !== undefined && finalMessages.length > 0) {
                finalMessages[0] = {
                    ...finalMessages[0],
                    content:
                        firstInjection +
                        (typeof finalMessages[0].content === 'string'
                            ? finalMessages[0].content
                            : ''),
                };
                body.messages = finalMessages;
            }
        }

        if (injections.length > 0) {
            body._injectionStrings = injections;
        }
    }

    if (imagePayloads && imagePayloads.length > 0) {
        body.image_data = imagePayloads;
    }
    body.session_id = snapshot.interactionData.id;
    const thinkingLevel = getEffectiveCharacterStatistic(snapshot.character, 'thinkingLevel', profile);
    if (thinkingLevel >= 0) body.thinking_level = thinkingLevel;

    return {
        body,
        knownCharacterNames: snapshot.knownNames,
        fetchErrors,
        characterClothingWearingStatuses,
    };
}

export async function buildRequestBody(
    interactionData: InteractionData,
    character: Character,
    knownCharacterNames: Record<string, Record<string, boolean>>,
    existingCharacterText: string,
    allPromptBlocks: PromptBlock[],
    modelId: string,
    isToolMessage: boolean,
    allRawInteractionDataShells: RawInteractionData[],
    timelineId?: number,
): Promise<{
    body: Record<string, unknown>;
    knownCharacterNames: Record<string, Record<string, boolean>>;
    fetchErrors: string[];
    characterClothingWearingStatuses: Record<string, boolean>;
}> {
    const snapshot = await prepareTurnPromptSnapshot(
        interactionData,
        character,
        knownCharacterNames,
        allPromptBlocks,
        modelId,
        isToolMessage,
        allRawInteractionDataShells,
        { timelineId },
    );

    const workingState = createInitialTurnWorkingState(
        interactionData,
        character,
        snapshot.characterClothingWearingStatuses,
        timelineId,
    );

    return buildTurnRequestBody(snapshot, workingState, existingCharacterText);
}