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
    interactionData: '💬',
    languageModel: '🤖',
    textToSpeechModel: '🗣️',
    speechToTextModel: '🎙️',
    imageGenerationModel: '🎨',
    videoGenerationModel: '🎬',
    decisionModel: '⚖️',
    promptBlock: '🧱',
    tokenSampler: '🎚️',
    stopPattern: '🛑',
    summarizer: '📝',
    retrievalConfiguration: '🧭',
    applicationProgrammingInterfaceKeyContainer: '🗝️',
    profile: '👤',
    languageModelStrategy: '🧠',
    textToSpeechModelStrategy: '🗣️',
    speechToTextModelStrategy: '🎙️',
    imageGenerationModelStrategy: '🎨',
    videoGenerationModelStrategy: '🎬',
    decisionModelStrategy: '⚖️',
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
