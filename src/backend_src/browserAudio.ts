// src/backend_src/browserAudio.ts
//
// Sound from the shared browser. Headless Chromium only hands a tab's audio to an extension, so a
// small one is written to disk at launch. It keeps every tab muted on this machine and captures
// the selected tab for the devices that turned sound on.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { Browser } from 'puppeteer';
import { BROWSER_AUDIO_RATE } from '../shared/browserProtocol';

// A fixed public key gives the extension a fixed id, which a launch flag allows to capture tabs.
const PUBLIC_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAl7Yc8j8woyPLSWQf1DVmU1KUZwQ1NJuvJeqgSFXyGP8JyT16d6yAuqZcRBbqWFoQCv6ZZWuMbkkBGaZA88K4yjtTLECW/8asUx1GFIOcZZX/kYGddmJVCZGFRwvabpy4N3IgWnryouX3KTjW2BHitfHoHogvseqzZqiZOx0LtHXg7F1ZFqzuXJ2buCAdmZLOofK3K/548inufs2O6BTX7TPL7IuS2Iplp4vgC1K80XiEREnZQThLqO6N16GEvOu1JCVd1KKj04HtZ/GwqhBVDN23yY3YrS3OYlSYV25AKR4Q224M3YJSB9j0g9bTYkXcjbYRo18pQcrHqtttkenexwIDAQAB';
const EXTENSION_ID = 'kjconpaaaeiekjgknebfdmdcfkmjpbcf';

const MANIFEST = {
  manifest_version: 3,
  name: 'LoreReactor tab audio',
  version: '1',
  key: PUBLIC_KEY,
  permissions: ['tabCapture'],
};

const CAPTURE_PAGE = '<!doctype html><script src="capture.js"></script>';

const CAPTURE_SCRIPT = `
const mute = tab => chrome.tabs.update(tab.id, { muted: true }).catch(error => console.debug(error));
chrome.tabs.onCreated.addListener(mute);
chrome.tabs.query({}).then(tabs => tabs.forEach(mute));

let stream = null;
let context = null;

window.stopCapture = async () => {
  stream?.getTracks().forEach(track => track.stop());
  await context?.close();
  stream = context = null;
};

// Captures whichever tab is in front. A muted tab is still captured at full volume.
window.startCapture = async () => {
  await window.stopCapture();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
  });
  context = new AudioContext({ sampleRate: ${BROWSER_AUDIO_RATE} });
  await context.audioWorklet.addModule('worklet.js');
  const node = new AudioWorkletNode(context, 'pcm', { numberOfOutputs: 0 });
  node.port.onmessage = event => {
    const bytes = new Uint8Array(event.data);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    window.sendAudio(btoa(binary));
  };
  context.createMediaStreamSource(stream).connect(node);
};
`;

// Interleaved 16-bit stereo, about 85 ms a chunk. Silence is not sent.
const WORKLET = `
class Pcm extends AudioWorkletProcessor {
  samples = new Int16Array(8192);
  length = 0;
  heard = false;
  process([input]) {
    if (!input.length) return true;
    const left = input[0];
    const right = input[1] ?? left;
    for (let i = 0; i < left.length; i++) {
      for (const value of [left[i], right[i]]) {
        const sample = Math.max(-1, Math.min(1, value)) * 32767;
        if (sample !== 0) this.heard = true;
        this.samples[this.length++] = sample;
      }
    }
    if (this.length === this.samples.length) {
      if (this.heard) this.port.postMessage(this.samples.slice().buffer);
      this.length = 0;
      this.heard = false;
    }
    return true;
  }
}
registerProcessor('pcm', Pcm);
`;

/** Writes the extension and returns what Chromium must be launched with. */
export async function audioLaunchOptions(profileDir: string) {
  const folder = path.join(profileDir, 'audio-extension');
  await fs.mkdir(folder, { recursive: true });
  await Promise.all(Object.entries({
    'manifest.json': JSON.stringify(MANIFEST),
    'capture.html': CAPTURE_PAGE,
    'capture.js': CAPTURE_SCRIPT,
    'worklet.js': WORKLET,
  }).map(([name, content]) => fs.writeFile(path.join(folder, name), content)));
  return {
    // Puppeteer's "--mute-audio" would silence the capture as well.
    ignoreDefaultArgs: ['--disable-extensions', '--mute-audio'],
    args: [
      `--load-extension=${folder}`,
      `--disable-extensions-except=${folder}`,
      `--allowlisted-extension-id=${EXTENSION_ID}`,
    ],
  };
}

export interface TabAudio {
  /** Captures the tab in front, replacing any earlier capture. */
  start: () => Promise<unknown>;
  stop: () => Promise<unknown>;
}

/** Opens the extension's page, which is not one of the browser's tabs as far as the app is concerned. */
export async function openTabAudio(browser: Browser, onAudio: (chunk: Buffer) => void): Promise<TabAudio> {
  const page = await browser.newPage();
  await page.exposeFunction('sendAudio', (data: string) => onAudio(Buffer.from(data, 'base64')));
  await page.goto(`chrome-extension://${EXTENSION_ID}/capture.html`);
  return {
    start: () => page.evaluate('startCapture()'),
    stop: () => page.evaluate('stopCapture()'),
  };
}
