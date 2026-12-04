// src/frontend_src/services/VoiceTranscriptionEngine.ts
import { getSpeechToTextModelEngine } from './SpeechToTextModelEngine';
import { getSpeechToTextModelStrategyEngine } from './SpeechToTextModelStrategyEngine';
import { useChatStore } from '../hooks/useChatStore';
import { uploadCharacterVoice } from '../storages/serverStorage';

export interface TranscriptionResult {
    success: boolean;
    voiceFilename?: string;
    transcript?: string;
    language?: string;
}

export class VoiceTranscriptionEngine {
    private queue: Array<{
        characterId: string; 
        file: File;
        language?: string; 
        resolve: (r: TranscriptionResult) => void; 
        reject: (e: any) => void
    }> = [];
    private isProcessing = false;

    async enqueueTranscription(characterId: string, file: File, language?: string): Promise<TranscriptionResult> {
        return new Promise((resolve, reject) => {
            this.queue.push({ characterId, file, language, resolve, reject });
            this.processQueue();
        });
    }

    private async processQueue() {
        if (this.isProcessing) return;
        this.isProcessing = true;

        while (this.queue.length > 0) {
            const task = this.queue.shift()!;
            try {
                // 1. Upload the audio file to the backend storage
                const filename = await uploadCharacterVoice(task.characterId, task.file);
                
                // 2. Transcribe using active STT strategy engine (with rotation) or direct engine
                const state = useChatStore.getState();
                const transcript = state.activeSpeechToTextModelStrategy
                    ? await getSpeechToTextModelStrategyEngine().transcribeFile(task.file, task.language)
                    : await getSpeechToTextModelEngine().transcribeFile(task.file, task.language);
                
                task.resolve({
                    success: true,
                    voiceFilename: filename,
                    transcript: transcript || '',
                    language: task.language
                });
            } catch (err) {
                console.error('[VoiceTranscriptionEngine] Transcription/Upload failed:', err);
                task.resolve({ success: false }); 
            }
        }
        this.isProcessing = false;
        getSpeechToTextModelEngine().unloadIfInactive();
    }
}

// ─── Singleton Accessor ──────────────────────────────────────────────

let instance: VoiceTranscriptionEngine | null = null;

export function getVoiceTranscriptionEngine(): VoiceTranscriptionEngine {
    if (!instance) instance = new VoiceTranscriptionEngine();
    return instance;
}

export const voiceTranscriptionEngine = getVoiceTranscriptionEngine();