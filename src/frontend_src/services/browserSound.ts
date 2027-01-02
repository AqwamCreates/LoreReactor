// src/frontend_src/services/browserSound.ts
//
// Plays the shared browser's audio on this device: raw 16-bit stereo chunks, queued end to end.

import { BROWSER_AUDIO_RATE } from '../../shared/browserProtocol';

export interface BrowserSound {
  play: (data: ArrayBuffer) => void;
  close: () => void;
}

/**
 * Starts at once where the browser allows it. Otherwise, such as on a freshly loaded page
 * or an iPhone, it starts with the first tap or key press anywhere.
 */
export function createBrowserSound(): BrowserSound {
  const context = new AudioContext();
  // A resume that is still waiting for a click is rejected when the context closes.
  const unlock = () => void context.resume().catch(error => console.debug('[browserSound]', error));
  const gestures = ['pointerdown', 'pointerup', 'click', 'keydown'] as const;
  gestures.forEach(type => document.addEventListener(type, unlock, true));
  unlock();
  let next = 0;

  return {
    play(data) {
      // Chunks that arrive before sound is allowed would only pile up.
      if (context.state !== 'running') return;
      const now = context.currentTime;
      // A long queue means the sound lags the picture, so the backlog is dropped.
      if (next - now > 0.5) return;
      const samples = new Int16Array(data);
      const buffer = context.createBuffer(2, samples.length / 2, BROWSER_AUDIO_RATE);
      for (let channel = 0; channel < 2; channel++) {
        const target = buffer.getChannelData(channel);
        for (let i = 0; i < target.length; i++) target[i] = samples[i * 2 + channel] / 32768;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      // A little slack after a gap absorbs network jitter.
      if (next < now) next = now + 0.12;
      source.start(next);
      next += buffer.duration;
    },
    close() {
      gestures.forEach(type => document.removeEventListener(type, unlock, true));
      void context.close();
    },
  };
}
