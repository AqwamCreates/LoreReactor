// src/frontend_src/hooks/useCharacterVoice.ts
import { useCallback } from 'react';
import type { Character, TokenSampler } from '../types';
import { getTextToSpeechModelEngine, fetchVoiceReference } from '../services/TextToSpeechModelEngine';
import { getTextToSpeechModelStrategyEngine } from '../services/TextToSpeechModelStrategyEngine';
import { useChatStore } from './useChatStore';
import { extractNarratableText } from '../utilities/voiceTextExtractor';

export function useCharacterVoice(allCharacters: Character[] = []) {
    const speakMessage = useCallback((text: string, character: Character) => {
        const state = useChatStore.getState();
        const profile = state.interactionData?.profile;
        const narrateTexts = profile?.narrateTexts;
        const narrateTextCharacterIds = profile?.narrateTextCharacterIds;
        
        if (!narrateTexts) return;
        if (!state.selectedTextToSpeechModel && !state.activeTextToSpeechModelStrategy) return;

        const segments = extractNarratableText(text, narrateTexts);
        if (segments.length === 0) return;

        (async () => {
            let currentIndex = 0;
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
                    const base64 = (targetChar.voice?.voiceFilename ? await fetchVoiceReference(targetChar) : null) || '';
                    const transcript = targetChar.voice?.textContent || '';
                    const tokenSampler: TokenSampler | undefined = profile?.characterTextToSpeechModelTokenSampler ?? targetChar.textToSpeechModelTokenSampler;

                    const currentState = useChatStore.getState();
                    const engine = (currentState.activeTextToSpeechModelStrategy && currentState.modelUsageData)
                        ? getTextToSpeechModelStrategyEngine()
                        : getTextToSpeechModelEngine();

                    const blob = await engine.synthesize(
                        segment.text,
                        tokenSampler,
                        base64,
                        transcript,
                        targetChar.voice?.language,
                        targetChar.voicePrompt,
                    );

                    if (blob) {
                        const url = URL.createObjectURL(blob);
                        const audio = new Audio(url);
                        audio.onended = () => {
                            URL.revokeObjectURL(url);
                            playNext();
                        };
                        audio.onerror = () => {
                            URL.revokeObjectURL(url);
                            playNext();
                        };
                        audio.play().catch(e => {
                            console.warn('Text To Speech playback failed:', e);
                            playNext();
                        });
                    } else {
                        playNext();
                    }
                } catch (e) {
                    console.warn('Text To Speech speak failed:', e);
                    playNext();
                }
            };
            playNext();
        })();
    }, [allCharacters]);

    return { speakMessage };
}