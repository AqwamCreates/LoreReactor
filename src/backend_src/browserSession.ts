// src/backend_src/browserSession.ts
//
// One shared headless browser on the host, streamed to the Web Browser view over `/browser`.

import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import express from 'express';
import puppeteer, { type Browser, type KeyInput, type Page } from 'puppeteer';
import * as puppeteerExports from 'puppeteer';
import type { RawData, WebSocket } from 'ws';
import {
  BROWSER_VIEWPORT,
  type BrowserClientMessage, type BrowserCommand, type BrowserCommandResult, type BrowserServerMessage, type BrowserUpload,
} from '../shared/browserProtocol';
import { asError } from '../shared/errorLogic';
import { audioLaunchOptions, openTabAudio, type TabAudio } from './browserAudio';
import { attachFiles, cleanPageText, clickElement, readElements, typeInto, type TabHandle as Tab } from './browserElements';
import { startBrowserGuard } from './browserGuard';
import { serveWebSocket } from './webSocketRoutes';

/** Connected views, and where each one is with the picture. */
const clients = new Map<WebSocket, { undrawn: number; behind: boolean }>();
/** Frames that can be on their way to a view at once. Any more would queue up on a slow link. */
const FRAMES_ON_THE_WAY = 2;
const tabs = new Map<string, Tab>();
let browser: Browser | null = null;
let launching: Promise<void> | null = null;
let guard: Promise<string> | null = null;
let profileDir = '';
let activeTabId = '';
let casting: Tab | null = null;
let lastFrame = '';
/** Devices with sound turned on. */
const listeners = new Set<WebSocket>();
let tabAudio: TabAudio | null = null;
/** The tab whose audio is being captured. */
let heard: Tab | null = null;
let audioSeen = false;
let tabCount = 0;
let queue: Promise<unknown> = Promise.resolve();
/** A file chooser a page has opened and the user has not answered. */
let chooser: { tab: Tab; nodeId: number; multiple: boolean } | null = null;
/** Set while the character's upload is clicking a button that opens a chooser. */
let takeChooser: ((nodeId: number) => void) | null = null;
/** Which slice of a long page each tab is showing the character. */
const parts = new Map<string, { url: string; part: number }>();
/** Where the character last pointed on each tab, marked on its picture of the page. */
const pointers = new Map<string, { x: number; y: number }>();
/** How long the mouse button stays down. Games that check it once per frame miss an instant click. */
const BUTTON_HOLD_MS = 80;
/** Keys the character has down, by tab. */
const held = new Map<string, Set<KeyInput>>();

function send(ws: WebSocket, message: BrowserServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

const broadcast = (message: BrowserServerMessage) => clients.forEach((_, ws) => send(ws, message));

/** Sends a view the newest frame once it has room. Frames it had no room for are skipped. */
function sendFrame(ws: WebSocket): void {
  const view = clients.get(ws);
  if (!view?.behind || view.undrawn >= FRAMES_ON_THE_WAY || !lastFrame) return;
  view.behind = false;
  view.undrawn += 1;
  send(ws, { type: 'frame', data: lastFrame });
}

function fail(error: unknown): void {
  const message = asError(error).message ?? String(error);
  // A newer navigation replacing an older one is not a failure.
  if (!message.includes('net::ERR_ABORTED')) broadcast({ type: 'error', message });
}

/** Runs browser operations one at a time, in arrival order. */
function run<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task);
  queue = next.catch(error => console.debug(error));
  return next;
}

const enqueue = (task: () => Promise<unknown>) => void run(task).catch(fail);

const fileRequest = (): BrowserServerMessage => ({
  type: 'fileRequest', open: Boolean(chooser), multiple: chooser?.multiple ?? false,
});

function setChooser(next: typeof chooser): void {
  chooser = next;
  broadcast(fileRequest());
}

function nextChooser(): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      takeChooser = null;
      reject(new Error('That element did not ask for a file.'));
    }, 4000);
    takeChooser = nodeId => {
      clearTimeout(timer);
      takeChooser = null;
      resolve(nodeId);
    };
  });
}

/** Inside the profile folder: never served over HTTP, and ignored by git. */
const uploadFolder = () => path.join(profileDir, 'uploads');

/** Writes each file under its own name. They stay until the next start, as sites read them on submit. */
async function saveUploads(files: BrowserUpload[]): Promise<string[]> {
  if (files.length === 0) throw new Error('No file was given.');
  await fs.mkdir(uploadFolder(), { recursive: true });
  return Promise.all(files.map(async file => {
    const name = path.basename(String(file.name).replace(/\\/g, '/'));
    const folder = await fs.mkdtemp(path.join(uploadFolder(), 'file-'));
    const target = path.join(folder, name === '' || name === '.' || name === '..' ? 'file' : name);
    await fs.writeFile(target, Buffer.from(String(file.data), 'base64'));
    return target;
  }));
}

/** The user's own pick, for the chooser that is waiting. */
async function answerChooser(files: BrowserUpload[]): Promise<void> {
  const waiting = chooser;
  if (!waiting) throw new Error('The page is no longer asking for a file.');
  const paths = await saveUploads(files);
  await run(() => waiting.tab.cdp.send('DOM.setFileInputFiles', {
    files: waiting.multiple ? paths : paths.slice(0, 1),
    backendNodeId: waiting.nodeId,
  }));
  setChooser(null);
}

// Runs inside the page. Password fields are left out.
const SELECTED_TEXT = `(() => {
  const field = document.activeElement;
  if (field && (field.tagName === 'TEXTAREA' || (field.tagName === 'INPUT' && field.type !== 'password'))) {
    const text = field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
    if (text) return text;
  }
  return String(getSelection() ?? '');
})()`;

async function publishSelection(page: Page): Promise<void> {
  // A click can start a navigation, which leaves nothing selected.
  const text = await page.evaluate(SELECTED_TEXT).catch(() => '');
  broadcast({ type: 'selection', text: String(text).slice(0, 200_000) });
}

async function publish(): Promise<void> {
  const active = tabs.get(activeTabId);
  if (!active || clients.size === 0) return;
  try {
    const list = await Promise.all(
      [...tabs.values()].map(async ({ id, page }) => ({ id, url: page.url(), title: await page.title().catch(() => '') })),
    );
    const { currentIndex, entries } = await active.cdp.send('Page.getNavigationHistory');
    broadcast({
      type: 'state',
      tabs: list,
      activeTabId: active.id,
      history: entries
        .filter(entry => entry.url !== 'about:blank')
        .map(({ id, url, title }) => ({ id, url, title }))
        .reverse(),
      historyId: entries[currentIndex]?.id ?? null,
      canGoBack: currentIndex > 0,
    });
  } catch (error) {
    // The page can navigate or close while it is being read. The next event publishes again.
    console.debug('[browserSession] Skipped a state update:', error);
  }
}

/** Streams frames of one tab, or stops streaming when given null. */
async function cast(tab: Tab | null): Promise<void> {
  if (casting === tab) return;
  const previous = casting;
  casting = tab;
  lastFrame = '';
  await previous?.cdp.send('Page.stopScreencast').catch(error => console.debug('[browserSession]', error));
  await tab?.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70 });
}

/** Captures the selected tab while any device has sound on, and nothing otherwise. */
async function followSound(): Promise<void> {
  const tab = listeners.size > 0 ? tabs.get(activeTabId) ?? null : null;
  if (!tabAudio || tab === heard) return;
  heard = tab;
  audioSeen = false;
  await (tab ? tabAudio.start() : tabAudio.stop()).catch(error => {
    heard = null;
    fail(error);
  });
}

function playAudio(chunk: Buffer): void {
  // Said once per capture, to tell a silent capture apart from a silent speaker.
  if (!audioSeen) console.log('[browserSession] Sound: receiving audio from the selected tab.');
  audioSeen = true;
  // A device that cannot keep up misses sound, so it never falls further behind.
  listeners.forEach(ws => {
    if (ws.readyState === ws.OPEN && ws.bufferedAmount < 1_000_000) ws.send(chunk);
  });
}

async function activate(tabId: string): Promise<void> {
  const tab = tabs.get(tabId);
  if (!tab) return;
  activeTabId = tabId;
  broadcast({ type: 'selection', text: '' });
  await tab.page.bringToFront();
  await cast(clients.size > 0 ? tab : null);
  await followSound();
  await publish();
}

async function adoptTab(page: Page): Promise<void> {
  const tab: Tab = { id: `t${++tabCount}`, page, cdp: await page.createCDPSession() };
  tabs.set(tab.id, tab);

  // Many sites refuse anything that calls itself headless.
  await page.setUserAgent({ userAgent: (await page.browser().userAgent()).replace('Headless', '') });
  page.on('dialog', dialog => void dialog.dismiss().catch(fail));
  page.on('popup', popup => {
    if (popup) enqueue(() => adoptTab(popup));
  });
  page.on('framenavigated', frame => {
    if (frame !== page.mainFrame()) return;
    pointers.delete(tab.id);
    if (chooser?.tab === tab) setChooser(null);
    broadcast({ type: 'selection', text: '' });
    void publish();
  });
  // Headless Chromium has no file window, so the choice is made by the user or the character.
  await tab.cdp.send('Page.enable');
  await tab.cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
  tab.cdp.on('Page.fileChooserOpened', ({ backendNodeId, mode }) => {
    if (backendNodeId === undefined) return;
    if (takeChooser) takeChooser(backendNodeId);
    else setChooser({ tab, nodeId: backendNodeId, multiple: mode === 'selectMultiple' });
  });
  page.on('load', () => void publish());
  page.on('close', () => enqueue(() => dropTab(tab.id)));
  tab.cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    tab.cdp.send('Page.screencastFrameAck', { sessionId }).catch(error => console.debug('[browserSession]', error));
    if (casting !== tab) return;
    lastFrame = data;
    clients.forEach((view, ws) => {
      view.behind = true;
      sendFrame(ws);
    });
  });

  await activate(tab.id);
}

async function dropTab(tabId: string): Promise<void> {
  const tab = tabs.get(tabId);
  if (!tab) return;
  tabs.delete(tabId);
  held.delete(tabId);
  if (casting === tab) casting = null;
  if (chooser?.tab === tab) setChooser(null);
  const next = [...tabs.values()].pop();
  if (activeTabId !== tabId) await publish();
  else if (next) await activate(next.id);
}

/** Without a UTF-8 locale, Linux Chromium silently drops uploads named like "Résumé.pdf". */
function browserEnvironment(): NodeJS.ProcessEnv {
  const locale = process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || '';
  return process.platform === 'linux' && !/utf-?8/i.test(locale) ? { ...process.env, LC_ALL: 'C.UTF-8' } : process.env;
}

/** Launches Chromium, able to pass audio on if `sound` is given. */
async function startChromium(sound?: Awaited<ReturnType<typeof audioLaunchOptions>>): Promise<Browser> {
  guard ??= startBrowserGuard();
  return puppeteer.launch({
    headless: true,
    userDataDir: profileDir,
    // Keeps the scrollbars in the streamed frames.
    ignoreDefaultArgs: ['--hide-scrollbars', ...(sound?.ignoreDefaultArgs ?? [])],
    env: browserEnvironment(),
    defaultViewport: { ...BROWSER_VIEWPORT },
    // "<-loopback>" stops Chromium skipping the guard for localhost.
    args: [`--proxy-server=${await guard}`, '--proxy-bypass-list=<-loopback>', '--enable-gpu', ...(sound?.args ?? [])],
  });
}

async function launch(): Promise<void> {
  let instance = await startChromium(await audioLaunchOptions(profileDir));
  const [first] = await instance.pages();
  tabAudio = await openTabAudio(instance, playAudio).catch(error => {
    console.warn('[browserSession] No sound: the audio extension did not load.', error);
    return null;
  });
  // Without the extension nothing would mute the tabs, so start again with Chromium muted.
  if (!tabAudio) {
    await instance.close();
    instance = await startChromium();
  }
  const session = await instance.target().createCDPSession();
  await session.send('Browser.setDownloadBehavior', { behavior: 'deny' });
  instance.on('disconnected', () => {
    browser = null;
    casting = null;
    heard = null;
    tabAudio = null;
    tabs.clear();
  });
  browser = instance;
  const page = tabAudio ? first : (await instance.pages())[0];
  await adoptTab(page ?? (await instance.newPage()));
}

async function ensureBrowser(): Promise<Browser> {
  if (!browser?.connected) {
    launching ??= launch().finally(() => {
      launching = null;
    });
    await launching;
  }
  return browser!;
}

/** Typed text to a web address. Anything that is not an http(s) address becomes a search. */
function toUrl(input: string): string {
  const text = input.trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[^\s/]+\.[^\s]{2,}$/.test(text)) return `https://${text}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(text)}`;
}

/** One code path for the user and the character. Returns a navigation still in progress, if any. */
async function handle(message: BrowserClientMessage): Promise<{ loading?: Promise<unknown> }> {
  const instance = await ensureBrowser();
  const tab = tabs.get(activeTabId);
  if (!tab) return {};
  const { page, cdp } = tab;
  const options = { waitUntil: 'domcontentloaded', timeout: 20_000 } as const;

  // Navigations are not awaited, so a slow page never blocks clicks or tab switches.
  switch (message.type) {
    case 'navigate':
      if (!message.input.trim()) break;
      return { loading: page.goto(toUrl(message.input), options) };
    case 'back':
      return { loading: page.goBack({ ...options, timeout: 8_000 }) };
    case 'reload':
      return { loading: page.reload(options) };
    case 'history':
      await cdp.send('Page.navigateToHistoryEntry', { entryId: message.entryId });
      break;
    case 'newTab':
      await adoptTab(await instance.newPage());
      break;
    case 'switchTab':
      await activate(message.tabId);
      break;
    case 'closeTab': {
      const target = tabs.get(message.tabId);
      if (!target) break;
      // Closing the last page would close the browser, so open its replacement first.
      if (tabs.size === 1) await adoptTab(await instance.newPage());
      await target.page.close();
      break;
    }
    case 'click':
      await page.mouse.click(message.x, message.y, { delay: BUTTON_HOLD_MS });
      break;
    case 'scroll':
      await page.mouse.move(message.x, message.y);
      await page.mouse.wheel({ deltaX: message.deltaX, deltaY: message.deltaY });
      break;
    case 'text':
      await page.keyboard.type(message.text);
      break;
    case 'key':
      await page.keyboard.press(message.key as KeyInput);
      break;
    case 'mouse': {
      // Sent to Chromium directly: Puppeteer's mouse refuses a new press if a release was ever lost.
      const { x, y, clickCount, phase } = message;
      const pointer = { x, y, button: 'left', clickCount } as const;
      if (phase === 'down') await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      const type = phase === 'down' ? 'mousePressed' : phase === 'up' ? 'mouseReleased' : 'mouseMoved';
      await cdp.send('Input.dispatchMouseEvent', { ...pointer, type, buttons: phase === 'up' ? 0 : 1 });
      if (phase === 'up') await publishSelection(page);
      break;
    }
    case 'selectAll':
      await page.evaluate("document.execCommand('selectAll')");
      await publishSelection(page);
      break;
    case 'cancelFiles':
      setChooser(null);
      break;
  }
  return {};
}

// ─── Character access ───────────────────────────────────────────────────────

// Puppeteer exports its key table but leaves it out of its types.
const { _keyDefinitions } = puppeteerExports as unknown as { _keyDefinitions: Record<string, unknown> };
/** Spellings models tend to use, for the browser's own key names. */
const KEY_ALIASES = new Map([
  ['spacebar', 'Space'], ['up', 'ArrowUp'], ['down', 'ArrowDown'], ['left', 'ArrowLeft'], ['right', 'ArrowRight'],
  ['esc', 'Escape'], ['return', 'Enter'], ['ctrl', 'Control'], ['cmd', 'Meta'], ['command', 'Meta'], ['win', 'Meta'],
  ['windows', 'Meta'], ['option', 'Alt'], ['del', 'Delete'], ['ins', 'Insert'], ['pgup', 'PageUp'], ['pgdn', 'PageDown'],
  ['plus', '+'],
]);
/** Every named key the browser knows, by its lower-case spelling. */
const KEY_NAMES = new Map(Object.keys(_keyDefinitions).filter(key => key.length > 1).map(key => [key.toLowerCase(), key]));

/** "ctrl+shift+a" to ['Control', 'Shift', 'a']. */
function parseKeys(value: string): KeyInput[] {
  if (value === ' ') return ['Space'];
  // A "+" right after another "+" is the key itself, as in "Control++".
  return value.trim().split(/(?<=[^+\s])\s*\+\s*/).map(part => {
    const lower = part.toLowerCase();
    const key = part.length === 1 ? part : KEY_ALIASES.get(lower) ?? KEY_NAMES.get(lower);
    if (!key || !(key in _keyDefinitions)) throw new Error(`There is no key called "${part}".`);
    return key as KeyInput;
  });
}

/** Puts keys down in order. Returns the ones that were not down already. */
async function keysDown(tab: Tab, keys: KeyInput[]): Promise<KeyInput[]> {
  const down = held.get(tab.id) ?? new Set<KeyInput>();
  held.set(tab.id, down);
  const added: KeyInput[] = [];
  for (const key of keys) {
    if (down.has(key)) continue;
    await tab.page.keyboard.down(key);
    down.add(key);
    added.push(key);
  }
  return added;
}

/** Lets go of whichever of these keys are still down, last first. */
async function keysUp(tab: Tab, keys: KeyInput[]): Promise<void> {
  for (const key of [...keys].reverse()) {
    if (held.get(tab.id)?.delete(key)) await tab.page.keyboard.up(key);
  }
}

const PAGE_CHARACTERS = 5000;

const digits = (value: string) => Number(value.replace(/\D/g, ''));

function currentTab(): Tab {
  const tab = tabs.get(activeTabId);
  if (!tab) throw new Error('No tab is open.');
  return tab;
}

function namedTab(value: string): string {
  const id = `t${digits(value)}`;
  if (!tabs.has(id)) throw new Error(`There is no tab ${id}.`);
  return id;
}

/** Screen positions from "640 400" or "200, 400, 600, 400", refusing any outside the window. */
function positions(action: string, value: string, names: string[]): number[] {
  const { width, height } = BROWSER_VIEWPORT;
  const found = (value.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  // Even places are x, odd places are y.
  const inside = found.every((number, index) => number >= 0 && number < (index % 2 === 0 ? width : height));
  if (found.length !== names.length || !inside) {
    throw new Error(`${action} takes ${names.join(', ')}, with x from 0 to ${width - 1} and y from 0 to ${height - 1}.`);
  }
  return found;
}

/** A picture of the tab. Headless pictures have no mouse cursor, so the last pointed spot gets a ring. */
async function picture(tab: Tab): Promise<string> {
  const point = pointers.get(tab.id);
  // The ring is in the page only for as long as the screenshot takes.
  const ring = point && await tab.page.evaluateHandle(({ x, y }) => {
    const mark = document.createElement('div');
    mark.style.cssText = `all:initial;position:fixed;left:${x - 9}px;top:${y - 9}px;width:14px;height:14px;`
      + 'border:2px solid red;border-radius:50%;box-shadow:0 0 0 1px white;pointer-events:none;z-index:2147483647;'
      + 'background:radial-gradient(circle,red 1.5px,transparent 2px);';
    document.documentElement.append(mark);
    return mark;
  }, point).catch(error => {
    console.debug('[browserSession]', error);
    return null;
  });
  try {
    return await tab.page.screenshot({ type: 'jpeg', quality: 60, encoding: 'base64' });
  } finally {
    await ring?.evaluate(mark => mark.remove()).catch(error => console.debug('[browserSession]', error));
  }
}

/** The tab list and the current slice of the current page. */
async function describePage(): Promise<{ page: string; image: string }> {
  const tab = currentTab();
  const titles = await Promise.all(
    [...tabs.values()].map(async ({ id, page }) => {
      const title = cleanPageText(await page.title().catch(() => ''), 60) || 'New tab';
      return `${id}${id === tab.id ? '*' : ''} ${title}`;
    }),
  );

  const chunks: string[] = [''];
  for (const line of await readElements(tab)) {
    if (chunks[chunks.length - 1].length + line.length > PAGE_CHARACTERS) chunks.push('');
    chunks[chunks.length - 1] += `${line}\n`;
  }
  const url = tab.page.url().startsWith('chrome-error:') ? '(failed to load)' : tab.page.url();
  const seen = parts.get(tab.id);
  const part = Math.max(0, Math.min(seen?.url === url ? seen.part : 0, chunks.length - 1));
  parts.set(tab.id, { url, part });

  const more = chunks.length > 1 ? ` (part ${part + 1} of ${chunks.length}; scroll to change part)` : '';
  const down = [...(held.get(tab.id) ?? [])];
  const holding = down.length > 0 ? `\nKeys held down: ${down.join('+')}` : '';
  const shot = await picture(tab);
  return {
    page: `Tabs: ${titles.join(' | ')}\nAddress: ${cleanPageText(url, 200)}${more}${holding}\n${chunks[part]}`,
    image: `data:image/jpeg;base64,${shot}`,
  };
}

/** Lets a click or navigation take effect before the page is read again. */
async function settle(): Promise<void> {
  await pause(400);
  await currentTab().page.waitForNetworkIdle({ idleTime: 500, timeout: 3000 }).catch(error => console.debug(error));
}

/** Keys that come up again once `ms` has passed. */
interface Lift {
  tab: Tab;
  keys: KeyInput[];
  ms: number;
}

interface Performed {
  message: string;
  loading?: Promise<unknown>;
  lift?: Lift;
}

async function perform({ action, value, text, files = [] }: BrowserCommand): Promise<Performed> {
  // These two move the mouse elsewhere, so an old ring would mislead.
  if (action === 'click' || action === 'scroll') pointers.delete(activeTabId);
  switch (action) {
    case 'read':
      return { message: 'Read the page.' };
    case 'open':
      if (!value.trim()) throw new Error('open needs an address or search words.');
      return { message: `Opened "${value}".`, ...(await handle({ type: 'navigate', input: value })) };
    case 'new_tab':
      await handle({ type: 'newTab' });
      return { message: 'Opened a new tab.', ...(await handle({ type: 'navigate', input: value })) };
    case 'switch':
      await handle({ type: 'switchTab', tabId: namedTab(value) });
      return { message: `Switched to tab ${value}.` };
    case 'close':
      await handle({ type: 'closeTab', tabId: namedTab(value) });
      return { message: `Closed tab ${value}.` };
    case 'back':
      return { message: 'Went back.', ...(await handle({ type: 'back' })) };
    case 'click':
      await clickElement(currentTab(), digits(value));
      return { message: `Clicked element ${digits(value)}.` };
    case 'click_at': {
      const tab = currentTab();
      const [x, y] = positions(action, value, ['x', 'y']);
      await handle({ type: 'click', x, y });
      pointers.set(tab.id, { x, y });
      return { message: `Clicked at ${x}, ${y}.` };
    }
    case 'move_to': {
      const tab = currentTab();
      const [x, y] = positions(action, value, ['x', 'y']);
      await tab.page.mouse.move(x, y);
      pointers.set(tab.id, { x, y });
      return { message: `Moved the mouse to ${x}, ${y}.` };
    }
    case 'drag': {
      const tab = currentTab();
      const [x, y, toX, toY] = positions(action, value, ['x', 'y', 'to_x', 'to_y']);
      const { mouse } = tab.page;
      await mouse.move(x, y);
      await mouse.down();
      try {
        await pause(BUTTON_HOLD_MS);
        await mouse.move(toX, toY, { steps: 15 });
        await pause(BUTTON_HOLD_MS);
      } finally {
        await mouse.up();
      }
      pointers.set(tab.id, { x: toX, y: toY });
      return { message: `Dragged from ${x}, ${y} to ${toX}, ${toY}.` };
    }
    case 'type':
      await typeInto(currentTab(), digits(value), text);
      return { message: `Typed into element ${digits(value)}.` };
    case 'upload': {
      await attachFiles(currentTab(), digits(value), await saveUploads(files), nextChooser);
      setChooser(null);
      return { message: `Uploaded ${files.map(file => cleanPageText(file.name)).join(', ')} into element ${digits(value)}.` };
    }
    case 'press': {
      const tab = currentTab();
      const keys = await keysDown(tab, parseKeys(value));
      return { message: `Pressed ${value}.`, lift: { tab, keys, ms: BUTTON_HOLD_MS } };
    }
    case 'hold': {
      const ms = Number(text.replace(/\s*ms$/i, ''));
      // The upper bound is the longest wait a timer can hold.
      if (!(ms > 0 && ms <= 2_147_483_647)) throw new Error('hold takes keys and a time in milliseconds, like hold, w, 500.');
      const tab = currentTab();
      const keys = await keysDown(tab, parseKeys(value));
      return { message: `Held ${value} for ${ms} ms.`, lift: { tab, keys, ms } };
    }
    case 'key_down':
      await keysDown(currentTab(), parseKeys(value));
      return { message: `Holding ${value} down.` };
    case 'key_up':
      await keysUp(currentTab(), parseKeys(value));
      return { message: `Let go of ${value}.` };
    case 'write':
      if (!value) throw new Error('write needs the text to type.');
      await handle({ type: 'text', text: value });
      return { message: `Typed "${value}".` };
    case 'scroll': {
      const direction = value.toLowerCase() === 'up' ? -1 : 1;
      const seen = parts.get(currentTab().id);
      if (seen) seen.part += direction;
      await handle({ type: 'scroll', x: 640, y: 400, deltaX: 0, deltaY: direction * 700 });
      return { message: `Scrolled ${direction < 0 ? 'up' : 'down'}.` };
    }
    default:
      throw new Error('Unknown action. Use open, new_tab, switch, close, click, click_at, move_to, drag, type, write, upload, press, hold, key_down, key_up, scroll, back or read.');
  }
}

export async function runBrowserCommand(command: BrowserCommand, stopped?: AbortSignal): Promise<BrowserCommandResult> {
  await ensureBrowser();
  const done = await run(() => perform(command));
  let { message } = done;
  if (done.lift) {
    const { tab, keys, ms } = done.lift;
    // Timed outside the queue, so a long hold does not block the user's own input.
    await pause(ms, undefined, { signal: stopped }).catch(error => console.debug(error));
    await run(() => keysUp(tab, keys));
  }
  // Awaited outside the queue, so a slow site does not freeze the user's own clicks.
  await done.loading?.catch(error => {
    message = `The page did not finish loading: ${cleanPageText(asError(error).message, 200)}`;
  });
  await settle();
  if (command.action === 'click' && chooser) message += ' It asks for a file: use upload on the same element.';
  if (command.action === 'click_at' && chooser) message += " It asks for a file: use upload on the file field's number.";
  return { success: true, message, ...(await run(describePage)) };
}

/** POST /api/browser/command, behind the server's device checks. */
export const browserRouter = express.Router();
browserRouter.post('/command', async (req, res) => {
  const body = (req.body ?? {}) as Partial<BrowserCommand>;
  // Fires when the app stops waiting, so Stop also ends a hold.
  const stopped = new AbortController();
  res.on('close', () => stopped.abort());
  try {
    res.json(await runBrowserCommand({
      action: String(body.action ?? ''), value: String(body.value ?? ''), text: String(body.text ?? ''),
      files: Array.isArray(body.files) ? body.files : [],
    }, stopped.signal));
  } catch (error) {
    res.json({ success: false, error: asError(error).message } satisfies BrowserCommandResult);
  }
});

function serveClient(ws: WebSocket): void {
  clients.set(ws, { undrawn: 0, behind: true });
  enqueue(async () => {
    await ensureBrowser();
    sendFrame(ws);
    if (chooser) send(ws, fileRequest());
    await activate(activeTabId);
  });

  ws.on('message', (raw: RawData) => {
    let message: BrowserClientMessage;
    try {
      message = JSON.parse(raw.toString()) as BrowserClientMessage;
    } catch (error) {
      console.debug('[browserSession] Ignoring a message that is not valid JSON:', error);
      return;
    }
    // Not the user taking control, and it must not wait behind other work.
    if (message.type === 'frameShown') {
      const view = clients.get(ws);
      if (view) view.undrawn = Math.max(0, view.undrawn - 1);
      sendFrame(ws);
      return;
    }
    // Only this device's sound changes, so it is not treated as the user taking control.
    if (message.type === 'audio') {
      if (message.on) listeners.add(ws);
      else listeners.delete(ws);
      enqueue(async () => {
        await ensureBrowser();
        if (message.on && !tabAudio) send(ws, { type: 'error', message: 'No sound: the audio extension did not load. See the server log.' });
        await followSound();
      });
      return;
    }
    enqueue(async () => {
      // The user takes the keyboard back from anything the character left down.
      const tab = tabs.get(activeTabId);
      if (tab) await keysUp(tab, [...(held.get(tab.id) ?? [])]);
      const { loading } = await handle(message);
      loading?.catch(fail);
    });
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    clients.delete(ws);
    listeners.delete(ws);
    enqueue(followSound);
    // Tabs stay open; only the streaming stops.
    if (clients.size === 0) enqueue(() => cast(null));
  });
}

/** POST /api/browser/files: what the user picked for the waiting page. */
browserRouter.post('/files', async (req, res) => {
  const { files } = (req.body ?? {}) as { files?: BrowserUpload[] };
  try {
    await answerChooser(Array.isArray(files) ? files : []);
    res.json({ success: true } satisfies BrowserCommandResult);
  } catch (error) {
    res.json({ success: false, error: asError(error).message } satisfies BrowserCommandResult);
  }
});

/** Serves ws://<host>:<port>/browser on the existing API server. */
export function attachBrowserSession(server: Server, userDataDir: string): void {
  profileDir = userDataDir;
  fs.rm(uploadFolder(), { recursive: true, force: true }).catch(fail);
  serveWebSocket(server, '/browser', 64 * 1024, serveClient);
}
