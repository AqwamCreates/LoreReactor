// src/frontend_src/dictionaries/textToSpeechModelInformation.ts

import type { cloudBackend, localBackend } from "../types";

export const localBackends: localBackend[] = [
    'Llama.cpp', 'Transformers', 'LocalAI', 'sherpa-onnx', 'vLLM'
];

export const cloudBackends: cloudBackend[] = [
    'OpenAI', 'Groq', 'Inworld', 'Other'
];

export const cloudEndpoints: Record<string, string> = {
    'OpenAI': 'https://api.openai.com/v1/audio/speech',
    'Groq': 'https://api.groq.com/openai/v1/audio/speech',
    'Inworld': 'https://api.inworld.ai/tts/v1/voice',
};

export const openAiCompatibleLocalBackends = new Set<string>([
    'LocalAI', 'sherpa-onnx', 'vLLM'
]);

export const requireCorsBypass = new Set<string>([
    'NVIDIA',
]);

export const backends = [...localBackends, ...cloudBackends];