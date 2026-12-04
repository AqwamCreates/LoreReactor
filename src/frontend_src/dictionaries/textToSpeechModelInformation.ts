// src/frontend_src/dictionaries/textToSpeechModelInformation.ts

import type { cloudBackend, localBackend } from "../types";

export const localBackends: localBackend[] = [
    'Llama.cpp', 'Transformers', 'LocalAI', 'sherpa-onnx'
];

export const cloudBackends: cloudBackend[] = [
    'OpenAI', 'Groq', 'Inworld', 'Other'
];

export const cloudEndpoints: Record<string, string> = {
    'OpenAI': 'https://api.openai.com/v1/audio/speech',
    'Groq': 'https://api.groq.com/openai/v1/audio/speech',
    'Inworld': 'https://api.inworld.ai/v1/tts',
};

export const openAiCompatibleLocalBackends = new Set<string>([
    'LocalAI', 'sherpa-onnx'
]);

export const backends = [...localBackends, ...cloudBackends];

// ⚠️ IMPORTANT! 'Llama.cpp' delegates to the local native llama-tts engine.
// 'Transformers' executes in-browser via WebGPU/WASM when apiKey is empty.