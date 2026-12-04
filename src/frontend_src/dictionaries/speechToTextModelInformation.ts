// src/frontend_src/dictionaries/speechToTextModelInformation.ts

import type { cloudBackend, localBackend } from "../types";

export const localBackends: localBackend[] = [
    'Transformers', 'whisper.cpp', 'LocalAI', 'Llama.cpp', 'sherpa-onnx', 'vLLM', 'Ollama'
];

export const cloudBackends: cloudBackend[] = [
    'Groq', 'OpenAI', 'Other'
];

export const cloudEndpoints: Record<string, string> = {
    'Groq': 'https://api.groq.com/openai/v1/audio/transcriptions',
    'OpenAI': 'https://api.openai.com/v1/audio/transcriptions',
};

export const openAiCompatibleLocalBackends = new Set<string>([
    'whisper.cpp', 'LocalAI', 'sherpa-onnx', 'vLLM', 'Ollama'
]);

export const backends = [...localBackends, ...cloudBackends];

// ⚠️ IMPORTANT! 'Transformers' executes in-browser via WebGPU/WASM when apiKey is empty.
// Cloud and OpenAI-compatible local backends accept multipart/form-data with 'file' and 'model'.