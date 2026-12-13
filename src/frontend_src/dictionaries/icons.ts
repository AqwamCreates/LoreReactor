// src/frontend_src/dictionaries/icons.ts

import type { entityType } from "../types";

export const entityIcons: Record<entityType, string> = {
    character: '🎭',
    context: '📜',
    location: '📍',
    audioTrack: '🔊',
    transport: '🛞',
    event: '📅',
    world: '🌍',
    promptBlock: '🧱',
    interactionData: '💬',
    languageModel: '🤖',
    textToSpeechModel: '🗣️',
    speechToTextModel: '🎙️',
    imageGenerationModel: '🎨',
    videoGenerationModel: '🎬',
    decisionModel: '⚖️',
    tokenSampler: '🎚️',
    stopPattern: '🛑',
    summarizer: '📝',
    retrievalConfiguration: '🧭',
    languageModelStrategy: '🧠',
    textToSpeechModelStrategy: '🗣️',
    speechToTextModelStrategy: '🎙️',
    imageGenerationModelStrategy: '🎨',
    videoGenerationModelStrategy: '🎬',
    decisionModelStrategy: '⚖️',
    profile: '👤',
    account: '🔑',
    multiplayerData: '🌐',
    entityFolder: '📁',
};

export const entitySupersetIcons: Record<string, string> = {
    universe: '🌌',
    asset: '🗂️',
    component: '🎛️',
    model: '🧠',
    strategy: '🎯',
};
