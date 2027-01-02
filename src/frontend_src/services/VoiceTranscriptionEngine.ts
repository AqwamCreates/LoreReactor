// src/frontend_src/services/VoiceTranscriptionEngine.ts

import { v4 as uuidv4 } from 'uuid';
import { getSpeechToTextModelEngine } from './SpeechToTextModelEngine';
import {
    getSpeechToTextModelStrategyEngine,
    type SpeechToTextModelStrategyEngine,
} from './SpeechToTextModelStrategyEngine';
import { sentimentAnalysisEngine } from './SentimentAnalysisEngine';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { uploadCharacterVoice } from '../storages/serverStorage';

export interface TranscriptionResult {
    success: boolean;
    voiceId?: string;
    transcript?: string;
    language?: string;
    expression?: string;
}

function resolveActiveSttStrategyEngine(): SpeechToTextModelStrategyEngine | null {
    const activeStrategy = useRuntimeStore.getState().activeSpeechToTextModelStrategy;
    if (!activeStrategy || activeStrategy.speechToTextModelIds.length === 0) {
        return null;
    }
    try {
        return getSpeechToTextModelStrategyEngine();
    } catch (error) {
        console.debug('[VoiceTranscriptionEngine] Using the fallback in resolveActiveSttStrategyEngine() after an error:', error);
        return null;
    }
}

export class VoiceTranscriptionEngine {
    private queue: Array<{
        characterId: string;
        voiceId?: string;
        file: File;
        language?: string;
        expression?: string;
        alreadyUploaded?: boolean;
        resolve: (r: TranscriptionResult) => void;
        reject: (e: unknown) => void;
    }> = [];
    private isProcessing = false;

    async enqueueTranscription(
        characterId: string,
        voiceId: string | undefined,
        file: File,
        language?: string,
        expression?: string,
        alreadyUploaded = true,
    ): Promise<TranscriptionResult> {
        return new Promise((resolve, reject) => {
            this.queue.push({
                characterId,
                voiceId,
                file,
                language,
                expression,
                alreadyUploaded,
                resolve,
                reject,
            });
            void this.processQueue();
        });
    }

    private async processQueue() {
        if (this.isProcessing) return;
        this.isProcessing = true;

        while (this.queue.length > 0) {
            const task = this.queue.shift()!;
            let resolvedVoiceId = task.voiceId;

            try {
                // 1. Ensure the audio file is uploaded to backend storage with its voiceId
                resolvedVoiceId =
                    task.alreadyUploaded && task.voiceId
                        ? task.voiceId
                        : await uploadCharacterVoice(
                              task.characterId,
                              task.file,
                              task.voiceId || uuidv4(),
                          );

                // 2. Transcribe using active STT strategy engine (with rotation) or direct engine
                const strategyEngine = resolveActiveSttStrategyEngine();
                const rawTranscript = strategyEngine
                    ? await strategyEngine.transcribeFile(task.file, task.language)
                    : await getSpeechToTextModelEngine().transcribeFile(task.file, task.language);

                const transcript = (rawTranscript || '').trim();

                // 3. If user did not manually pick an expression, try to infer it from the transcript
                let resolvedExpression = task.expression;
                if (!resolvedExpression && transcript) {
                    try {
                        if (!sentimentAnalysisEngine.isReady()) {
                            await sentimentAnalysisEngine.initialize();
                        }
                        if (sentimentAnalysisEngine.isReady()) {
                            const sentiment = await sentimentAnalysisEngine.analyze(transcript);
                            if (sentiment?.topEmotion) {
                                resolvedExpression = sentiment.topEmotion;
                            }
                        }
                    } catch (error) {
                        // Sentiment analysis is optional; ignore if unavailable
                        console.debug('[VoiceTranscriptionEngine] Sentiment analysis unavailable:', error);
                    }
                }

                task.resolve({
                    success: true,
                    voiceId: resolvedVoiceId,
                    transcript,
                    language: task.language,
                    expression: resolvedExpression,
                });
            } catch (err) {
                console.error('[VoiceTranscriptionEngine] Transcription/Upload failed:', err);
                task.resolve({ success: false, voiceId: resolvedVoiceId });
            }
        }

        this.isProcessing = false;
        void getSpeechToTextModelEngine().unloadIfInactive();
    }
}

// ─── Singleton Accessor ──────────────────────────────────────────────

let instance: VoiceTranscriptionEngine | null = null;

export function getVoiceTranscriptionEngine(): VoiceTranscriptionEngine {
    if (!instance) instance = new VoiceTranscriptionEngine();
    return instance;
}

export const voiceTranscriptionEngine = getVoiceTranscriptionEngine();