// src/frontend_src/hooks/useCharacterVoice.ts
import { useCallback } from 'react';
import type { Character, TokenSampler } from '../types';
import {
    getTextToSpeechModelEngine,
    fetchVoiceReference,
    selectVoiceForSynthesis,
} from '../services/TextToSpeechModelEngine';
import { getTextToSpeechModelStrategyEngine } from '../services/TextToSpeechModelStrategyEngine';
import { useRuntimeStore } from './useRuntimeStore';
import { extractNarratableText } from '../utilities/voiceTextExtractor';

export function useCharacterVoice(allCharacters: Character[] = []) {
    const speakMessage = useCallback((text: string, character: Character) => {
        const state = useRuntimeStore.getState();
        const profile = state.interactionData?.profile;
        const narrateTexts = profile?.narrateTexts;
        const narrateTextCharacterIds = profile?.narrateTextCharacterIds;
        
        if (!narrateTexts) return;
        if (!state.selectedTextToSpeechModel && !state.activeTextToSpeechModelStrategy) return;

        const segments = extractNarratableText(text, narrateTexts);
        if (segments.length === 0) return;

        (async () => {
            const voiceRefCache = new Map<string, string>();
            let currentIndex = 0;

            const getOrFetchVoiceBase64 = async (targetChar: Character, voiceId: string): Promise<string> => {
                const key = `${targetChar.id}:${voiceId}`;
                const cached = voiceRefCache.get(key);
                if (cached !== undefined) return cached;

                const fetched = await fetchVoiceReference(targetChar, voiceId);
                const resolved = fetched || '';
                voiceRefCache.set(key, resolved);
                return resolved;
            };

            const playNext = async () => {
                if (currentIndex >= segments.length) return;
                const segment = segments[currentIndex];
                currentIndex++;

                let targetChar = character;
                if (narrateTextCharacterIds?.[segment.textType]) {
                    const overrideId = narrateTextCharacterIds[segment.textType];
                    const overrideChar = allCharacters.find(c => c.id === overrideId);
                    if (overrideChar) {
                        targetChar = overrideChar;
                    }
                }

                try {
                    const selectedVoice = await selectVoiceForSynthesis(
                        targetChar,
                        segment.text,
                        segment.textType,
                    );

                    const base64 = selectedVoice?.id
                        ? await getOrFetchVoiceBase64(targetChar, selectedVoice.id)
                        : '';
                    const transcript = selectedVoice?.text || '';
                    const language = selectedVoice?.language;
                    const tokenSampler: TokenSampler | undefined =
                        profile?.characterTextToSpeechModelTokenSampler ?? targetChar.textToSpeechModelTokenSampler;

                    const currentState = useRuntimeStore.getState();
                    const engine = (currentState.activeTextToSpeechModelStrategy && currentState.modelUsageData)
                        ? getTextToSpeechModelStrategyEngine()
                        : getTextToSpeechModelEngine();

                    const blob = await engine.synthesize(
                        segment.text,
                        tokenSampler,
                        base64,
                        transcript,
                        language,
                        targetChar.voicePrompt,
                    );

                    if (blob) {
                        const url = URL.createObjectURL(blob);
                        const audio = new Audio(url);
                        audio.onended = () => {
                            URL.revokeObjectURL(url);
                            void playNext();
                        };
                        audio.onerror = () => {
                            URL.revokeObjectURL(url);
                            void playNext();
                        };
                        audio.play().catch(e => {
                            console.warn('Text To Speech playback failed:', e);
                            void playNext();
                        });
                    } else {
                        void playNext();
                    }
                } catch (e) {
                    console.warn('Text To Speech speak failed:', e);
                    void playNext();
                }
            };
            void playNext();
        })();
    }, [allCharacters]);

    return { speakMessage };
}