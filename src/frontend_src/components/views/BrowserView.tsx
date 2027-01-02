// src/frontend_src/components/views/BrowserView.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ViewModeProps } from './types';
import { WorkspaceShell, useWorkspaceShell } from '../WorkspaceShell';
import { localURL } from '../../../configurations';
import { sendBrowserFiles } from '../../services/browserAgent';
import { createBrowserSound, type BrowserSound } from '../../services/browserSound';
import type { BrowserClientMessage, BrowserServerMessage } from '../../../shared/browserProtocol';

const BROWSER_SHELL_OPTIONS = {
  leftTrayToggle: ['🗂️', 'Tabs & History'],
  fileViewerToggle: ['🌐', 'Web Page'],
} as const;

/** Sound is on unless this device muted it. */
const SOUND_MUTED_KEY = 'lorereactor.browserSoundMuted';

const SIDE_TABS = [['tabs', 'Tabs'], ['history', 'History']] as const;

const SPECIAL_KEYS = new Set([
  'Enter', 'Backspace', 'Delete', 'Tab', 'Escape',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown',
]);

type BrowserState = Extract<BrowserServerMessage, { type: 'state' }>;

function pageLabel({ title, url }: { title: string; url: string }): string {
  if (title) return title;
  if (url === 'about:blank') return 'New tab';
  return url.startsWith('chrome-error:') ? 'Failed to load' : url;
}

/** Connects to the host browser. Frames go straight to the <img>, so they never re-render React. */
function useBrowserSocket() {
  const [state, setState] = useState<BrowserState | null>(null);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [fileRequest, setFileRequest] = useState<{ multiple: boolean } | null>(null);
  const [selection, setSelection] = useState('');
  const socket = useRef<WebSocket | null>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const frame = useRef('');
  const speaker = useRef<BrowserSound | null>(null);
  const [sound, setSound] = useState(() => localStorage.getItem(SOUND_MUTED_KEY) !== 'true');

  useEffect(() => {
    let disposed = false;
    let retry: number | undefined;
    if (localStorage.getItem(SOUND_MUTED_KEY) !== 'true') speaker.current = createBrowserSound();
    const connect = () => {
      const url = new URL(`${localURL.replace(/\/+$/, '')}/browser`, window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      socket.current = ws;
      ws.onopen = () => {
        setConnected(true);
        setError('');
        // After a reconnect, the host no longer knows this device wanted sound.
        if (speaker.current) ws.send(JSON.stringify({ type: 'audio', on: true } satisfies BrowserClientMessage));
      };
      ws.onmessage = event => {
        if (event.data instanceof ArrayBuffer) {
          speaker.current?.play(event.data);
          return;
        }
        const message = JSON.parse(String(event.data)) as BrowserServerMessage;
        if (message.type === 'state') setState(message);
        else if (message.type === 'error') setError(message.message);
        else if (message.type === 'selection') setSelection(message.text);
        else if (message.type === 'fileRequest') setFileRequest(message.open ? { multiple: message.multiple } : null);
        else {
          frame.current = `data:image/jpeg;base64,${message.data}`;
          // The host waits for these replies, so a slow link skips frames instead of queuing them.
          const shown = () => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'frameShown' } satisfies BrowserClientMessage));
          };
          const img = image.current;
          if (img) {
            img.src = frame.current;
            // Rejects if a newer frame replaces this one first, which also finishes with it.
            void img.decode().then(shown, shown);
          } else shown();
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setConnected(false);
        setFileRequest(null);
        retry = window.setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      socket.current?.close();
      speaker.current?.close();
      speaker.current = null;
    };
  }, []);

  const send = useCallback((message: BrowserClientMessage) => {
    setError('');
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  }, []);

  const attachImage = useCallback((node: HTMLImageElement | null) => {
    image.current = node;
    if (node && frame.current) node.src = frame.current;
  }, []);

  const toggleSound = useCallback(() => {
    const on = !speaker.current;
    speaker.current?.close();
    speaker.current = on ? createBrowserSound() : null;
    localStorage.setItem(SOUND_MUTED_KEY, String(!on));
    setSound(on);
    send({ type: 'audio', on });
  }, [send]);

  return { state, error, setError, connected, fileRequest, selection, sound, toggleSound, send, attachImage };
}

/** Pointer position in the page's own pixels. */
function pagePoint(event: React.MouseEvent<HTMLImageElement>) {
  const img = event.currentTarget;
  const box = img.getBoundingClientRect();
  // object-fit: contain can leave bars beside or above the picture, so measure from the picture's edge.
  const scale = Math.max(img.naturalWidth / box.width, img.naturalHeight / box.height) || 1;
  const left = box.left + (box.width - img.naturalWidth / scale) / 2;
  const top = box.top + (box.height - img.naturalHeight / scale) / 2;
  return { x: (event.clientX - left) * scale, y: (event.clientY - top) * scale, scale };
}

const LONG_PRESS_MS = 500;
/** Width of the page's own scrollbar, with room for a finger. */
const SCROLLBAR_ZONE = 24;

type Point = { x: number; y: number };

/**
 * A mouse is forwarded as it happens, which covers scrollbars, sliders and selecting text.
 * A finger taps to click and drags to scroll. A long press starts selecting, as on a phone.
 */
function useRemotePointer(send: (message: BrowserClientMessage) => void) {
  const gesture = useRef<{ start: Point; last: Point; held: boolean; timer?: number } | null>(null);
  const clicks = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const queued = useRef<Point | null>(null);

  const mouse = (phase: 'down' | 'move' | 'up', { x, y }: Point, clickCount = 1) =>
    send({ type: 'mouse', phase, x, y, clickCount });

  /** At most one drag position per screen refresh. */
  const drag = (point: Point) => {
    const waiting = queued.current !== null;
    queued.current = point;
    if (waiting) return;
    requestAnimationFrame(() => {
      if (queued.current) mouse('move', queued.current);
      queued.current = null;
    });
  };

  const release = (point: Point, count: number) => {
    queued.current = null;
    mouse('up', point, count);
  };

  return {
    onPointerDown(e: React.PointerEvent<HTMLImageElement>) {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { x, y } = pagePoint(e);
      const point = { x, y };
      const held = e.pointerType !== 'touch' || x > e.currentTarget.naturalWidth - SCROLLBAR_ZONE;
      gesture.current = { start: point, last: point, held };
      if (held) {
        const previous = clicks.current;
        const again = e.timeStamp - previous.at < 400 && Math.hypot(x - previous.x, y - previous.y) < 6;
        clicks.current = { at: e.timeStamp, x, y, count: again ? Math.min(previous.count + 1, 3) : 1 };
        mouse('down', point, clicks.current.count);
      } else {
        gesture.current.timer = window.setTimeout(() => {
          if (!gesture.current) return;
          gesture.current.held = true;
          clicks.current.count = 1;
          mouse('down', point);
        }, LONG_PRESS_MS);
      }
    },
    onPointerMove(e: React.PointerEvent<HTMLImageElement>) {
      const current = gesture.current;
      if (!current) return;
      const { x, y, scale } = pagePoint(e);
      current.last = { x, y };
      if (current.held) drag(current.last);
      else if (Math.hypot(x - current.start.x, y - current.start.y) >= 10 * scale) window.clearTimeout(current.timer);
    },
    onPointerUp(e: React.PointerEvent<HTMLImageElement>) {
      const current = gesture.current;
      gesture.current = null;
      if (!current) return;
      window.clearTimeout(current.timer);
      const { x, y, scale } = pagePoint(e);
      const moved = Math.hypot(x - current.start.x, y - current.start.y) >= 10 * scale;
      if (current.held) {
        release({ x, y }, clicks.current.count);
        // A long press that did not move selects the word under the finger.
        if (e.pointerType === 'touch' && !moved) {
          mouse('down', current.start, 2);
          mouse('up', current.start, 2);
        }
      } else if (!moved) {
        send({ type: 'click', ...current.start });
      } else {
        send({ type: 'scroll', ...current.start, deltaX: current.start.x - x, deltaY: current.start.y - y });
      }
    },
    onPointerCancel() {
      const current = gesture.current;
      gesture.current = null;
      if (!current) return;
      window.clearTimeout(current.timer);
      if (current.held) release(current.last, 1);
    },
  };
}

export const BrowserView = React.memo(function BrowserView(props: ViewModeProps) {
  const shell = useWorkspaceShell(props, BROWSER_SHELL_OPTIONS);
  const { panes, isViewingPastSnapshot } = shell;
  const { state, error, setError, connected, fileRequest, selection, sound, toggleSound, send, attachImage } = useBrowserSocket();
  const pointer = useRemotePointer(send);
  const picker = useRef<HTMLInputElement>(null);
  const [sideTab, setSideTab] = useState<(typeof SIDE_TABS)[number][0]>('tabs');
  const [draft, setDraft] = useState<string | null>(null);
  const keys = useRef<HTMLInputElement>(null);

  // From history, because a page that failed to load reports an internal error URL.
  const address = state?.history.find(entry => entry.id === state.historyId)?.url ?? '';

  const flushText = (input: HTMLInputElement) => {
    if (input.value) send({ type: 'text', text: input.value });
    input.value = '';
  };

  const uploadPicked = async (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0) return;
    const result = await sendBrowserFiles(files);
    if (!result.success) setError(result.error ?? 'The upload failed.');
  };

  const copySelection = () => {
    const input = keys.current;
    if (!input) return;
    input.value = ' ';
    input.select();
    document.execCommand('copy'); // Raises onCopy below. Unlike the Clipboard API, it works without HTTPS.
    input.blur();
  };

  const leftSidebar = (
    <aside className={`ws-card ws-side ${!panes.fileViewer ? 'is-expanded' : ''}`}>
      <div className="ws-side-tabs" role="tablist" aria-label="Browser sidebar tabs">
        {SIDE_TABS.map(([id, title]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={sideTab === id}
            className={`ws-side-tab${sideTab === id ? ' active' : ''}`}
            onClick={() => setSideTab(id)}
          >
            {title}
          </button>
        ))}
      </div>

      <div className="ws-side-body">
        {sideTab === 'tabs' ? (
          <>
            {state?.tabs.map(tab => (
              <div key={tab.id} className="br-row">
                <button
                  type="button"
                  className={`ws-side-tab br-entry${tab.id === state.activeTabId ? ' active' : ''}`}
                  title={tab.url}
                  onClick={() => send({ type: 'switchTab', tabId: tab.id })}
                >
                  <span>{pageLabel(tab)}</span>
                </button>
                <button
                  type="button"
                  className="ws-side-tab"
                  aria-label={`Close ${pageLabel(tab)}`}
                  onClick={() => send({ type: 'closeTab', tabId: tab.id })}
                >
                  ×
                </button>
              </div>
            ))}
            <button type="button" className="ws-side-tab" onClick={() => send({ type: 'newTab' })}>
              + New tab
            </button>
          </>
        ) : (
          state?.history.map(entry => (
            <button
              key={entry.id}
              type="button"
              className={`ws-side-tab br-entry${entry.id === state.historyId ? ' active' : ''}`}
              title={entry.url}
              onClick={() => send({ type: 'history', entryId: entry.id })}
            >
              <span>{pageLabel(entry)}</span>
            </button>
          ))
        )}
      </div>
    </aside>
  );

  const addressBar = (
    <div className="br-bar">
      <button type="button" className="ws-step-btn" disabled={!state?.canGoBack} onClick={() => send({ type: 'back' })} title="Back">
        ←
      </button>
      <button type="button" className="ws-step-btn" onClick={() => send({ type: 'reload' })} title="Reload">
        ⟳
      </button>
      <input
        className="br-address"
        aria-label="Address or search"
        placeholder="Address or search"
        value={draft ?? address}
        onChange={e => setDraft(e.target.value)}
        onBlur={() => setDraft(null)}
        onKeyDown={e => {
          if (e.key !== 'Enter') return;
          send({ type: 'navigate', input: e.currentTarget.value });
          e.currentTarget.blur();
        }}
      />
      <button type="button" className="ws-step-btn" aria-pressed={sound} onClick={toggleSound} title={sound ? 'Mute page sound' : 'Unmute page sound'}>
        {sound ? '🔊' : '🔇'}
      </button>
      {/* Touch screens only: they have no Ctrl+C, and a tap must not pop the keyboard up every time. */}
      <button type="button" className="ws-step-btn br-touch" disabled={!selection} onClick={copySelection} title="Copy selected text">
        ⧉
      </button>
      <button type="button" className="ws-step-btn br-touch" onClick={() => keys.current?.focus()} title="Keyboard">
        ⌨
      </button>
    </div>
  );

  const note =
    error ||
    (!connected && 'Connecting to the host browser…') ||
    (isViewingPastSnapshot && 'The browser is live. It does not rewind with chat turns.');

  return (
    <WorkspaceShell
      shell={shell}
      leftSidebar={leftSidebar}
      tabs={addressBar}
      banners={
        <>
          {note && <div className="br-note">{note}</div>}
          {fileRequest && (
            <div className="br-note br-files">
              <span>This page wants a file.</span>
              <button type="button" className="ws-side-tab" onClick={() => picker.current?.click()}>
                Choose file
              </button>
              <button type="button" className="ws-side-tab" onClick={() => send({ type: 'cancelFiles' })}>
                Cancel
              </button>
              <input ref={picker} type="file" hidden multiple={fileRequest.multiple} onChange={e => void uploadPicked(e.currentTarget)} />
            </div>
          )}
        </>
      }
    >
      <div className="br-stage">
        <img
          ref={attachImage}
          className="br-frame"
          alt="Web page"
          draggable={false}
          {...pointer}
          onPointerUp={e => {
            pointer.onPointerUp(e);
            if (e.pointerType === 'mouse') keys.current?.focus();
          }}
          onContextMenu={e => e.preventDefault()}
          onWheel={e => {
            const { x, y } = pagePoint(e);
            send({ type: 'scroll', x, y, deltaX: e.deltaX, deltaY: e.deltaY });
          }}
        />
        <input
          ref={keys}
          className="br-keys"
          aria-label="Type into the web page"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onKeyDown={e => {
            const shortcut = e.ctrlKey || e.metaKey ? e.key.toLowerCase() : '';
            if (shortcut === 'a') {
              e.preventDefault();
              send({ type: 'selectAll' });
              return;
            }
            // Some browsers only raise "copy" when something is selected here.
            if (shortcut === 'c' && selection) {
              e.currentTarget.value = ' ';
              e.currentTarget.select();
              return;
            }
            if (!SPECIAL_KEYS.has(e.key) || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send({ type: 'key', key: e.key });
          }}
          onInput={e => {
            if (!(e.nativeEvent as InputEvent).isComposing) flushText(e.currentTarget);
          }}
          onCompositionEnd={e => flushText(e.currentTarget)}
          onCopy={e => {
            if (!selection) return;
            // Set here, on the user's device, so it also works from a phone over plain HTTP.
            e.preventDefault();
            e.clipboardData.setData('text/plain', selection);
            e.currentTarget.value = '';
          }}
        />
      </div>
    </WorkspaceShell>
  );
});

export default BrowserView;
