// src/frontend_src/services/TextToSpeechModelEngine.ts

import { localURL, localAddress } from '../../configurations';
import { getCharacterVoiceURL } from '../storages/serverStorage';
import type { Character, TextToSpeechModel, TokenSampler } from '../types';
import {
    cloudEndpoints,
    openAiCompatibleLocalBackends,
} from '../dictionaries/textToSpeechModelInformation';

export async function fetchVoiceReference(character: Character): Promise<string | null> {
    const voice = character.voice;
    if (!voice?.voiceFilename) return null;

    const voiceUrl = getCharacterVoiceURL(character.id, voice.voiceFilename);
    if (!voiceUrl) return null;

    try {
        const response = await fetch(voiceUrl);
        if (!response.ok) return null;

        const blob = await response.blob();
        return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    } catch {
        return null;
    }
}

export class TextToSpeechEngine {
    private model: TextToSpeechModel | null = null;
    private runtimePort: number | undefined = undefined;

    setContext(model: TextToSpeechModel | null, port?: number): void {
        this.model = model;
        this.runtimePort = port;
    }

    getContext(): TextToSpeechModel | null {
        return this.model;
    }

    async synthesize(
        text: string,
        tokenSampler: TokenSampler | undefined,
        audioBase64: string,
        transcript: string,
        language?: string,
    ): Promise<Blob | null> {
        if (!text?.trim()) return null;

        const backend = this.model?.backend || 'Llama.cpp';
        const apiKey = this.model?.apiKey;

        try {
            // ─── 1. OpenAI-Compatible Standard (Cloud or Local Server) ───
            const isOpenAiFormat =
                (apiKey && cloudEndpoints[backend]) ||
                backend === 'Other' ||
                openAiCompatibleLocalBackends.has(backend);

            if (isOpenAiFormat && backend !== 'Llama.cpp') {
                let url = '';
                if (backend === 'Other') {
                    url = this.model?.model || '';
                    if (!url) throw new Error("Custom URL is required in 'Model' for 'Other' backend.");
                } else if (cloudEndpoints[backend]) {
                    url = cloudEndpoints[backend];
                } else {
                    const port = this.runtimePort || 8000;
                    url = `${localAddress}:${port}/v1/audio/speech`;
                }

                const response = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
                    },
                    body: JSON.stringify({
                        model: this.model?.model,
                        input: text,
                        voice: 'alloy',
                        response_format: 'wav',
                        ...(tokenSampler?.parameters || {}),
                    }),
                });

                if (!response.ok) {
                    const err = await response.text();
                    throw new Error(`TTS API Error ${response.status}: ${err}`);
                }

                return await response.blob();
            }

            // ─── 2. Local Native C++ (llama-tts pipeline via server.ts) ───
            const targetUrl = this.runtimePort
                ? `${localAddress}:${this.runtimePort}/api/text-to-speech/synthesize`
                : `${localURL}/api/text-to-speech/synthesize`;

            const response = await fetch(targetUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text,
                    modelPath: this.model?.model,
                    tokenSampler,
                    audioBase64,
                    transcript,
                    language: language || this.model?.language || 'en',
                }),
            });

            if (!response.ok) {
                const err = await response.json().catch(() => ({ error: 'Unknown local error' }));
                throw new Error(err.error || `HTTP ${response.status}`);
            }

            return await response.blob();
        } catch (e) {
            console.error('[TextToSpeechEngine] Synthesis failed:', e);
            return null;
        }
    }
}

export const textToSpeechEngine = new TextToSpeechEngine();