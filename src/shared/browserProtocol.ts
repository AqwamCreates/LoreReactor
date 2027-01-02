// src/shared/browserProtocol.ts

export interface BrowserTabInfo {
  id: string;
  title: string;
  url: string;
}

export interface BrowserHistoryEntry {
  id: number;
  title: string;
  url: string;
}

/** Messages the Web Browser view sends to the host over `/browser`. */
export type BrowserClientMessage =
  | { type: 'navigate'; input: string }
  | { type: 'back' }
  | { type: 'reload' }
  | { type: 'history'; entryId: number }
  | { type: 'newTab' }
  | { type: 'switchTab'; tabId: string }
  | { type: 'closeTab'; tabId: string }
  | { type: 'click'; x: number; y: number }
  | { type: 'scroll'; x: number; y: number; deltaX: number; deltaY: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: string }
  | { type: 'cancelFiles' }
  /** A real press, drag and release, for scrollbars, sliders and selecting text. */
  | { type: 'mouse'; phase: 'down' | 'move' | 'up'; x: number; y: number; clickCount: number }
  | { type: 'selectAll' }
  /** One frame has been drawn, so the host may send another. */
  | { type: 'frameShown' }
  /** Turns this device's sound on or off. Audio arrives as binary messages, not as JSON. */
  | { type: 'audio'; on: boolean };

/** Messages the host sends back. */
export type BrowserServerMessage =
  | {
      type: 'state';
      tabs: BrowserTabInfo[];
      activeTabId: string;
      /** History of the active tab, newest first. */
      history: BrowserHistoryEntry[];
      historyId: number | null;
      canGoBack: boolean;
    }
  | { type: 'frame'; data: string }
  /** The text selected in the page, so the user's own device can copy it. */
  | { type: 'selection'; text: string }
  /** A page opened a file chooser, or stopped waiting for one. */
  | { type: 'fileRequest'; open: boolean; multiple: boolean }
  | { type: 'error'; message: string };

/** A file to put into a web page. Its bytes travel with it, so the host never reads a path it is given. */
export interface BrowserUpload {
  name: string;
  /** Base64. */
  data: string;
}

/** The shared browser's window. Pictures of the page are this size, so their pixels are click positions. */
export const BROWSER_VIEWPORT = { width: 1280, height: 800 } as const;

/** What a character's `browser` tool asks the host to do. */
export interface BrowserCommand {
  action: string;
  value: string;
  text: string;
  files?: BrowserUpload[];
}

export interface BrowserCommandResult {
  success: boolean;
  error?: string;
  /** One line, kept in the chat history. */
  message?: string;
  /** Numbered text of the current tab, shown to the character for this turn only. */
  page?: string;
  /** Screenshot as a data URL. */
  image?: string;
}

/** Sample rate of the binary audio messages: 16-bit stereo, left then right. */
export const BROWSER_AUDIO_RATE = 48_000;
