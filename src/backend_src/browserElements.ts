// src/backend_src/browserElements.ts
//
// Turns a tab into numbered text for a character, and acts on those numbers.

import type { CDPSession, Page } from 'puppeteer';

export interface TabHandle {
  id: string;
  page: Page;
  cdp: CDPSession;
}

interface ElementRef {
  tabId: string;
  /** Changes with every new document, so old numbers cannot hit a new page. */
  loaderId: string;
  nodeId: number;
}

const refs = new Map<number, ElementRef>();
const numbers = new Map<string, number>();

const ACTIONABLE = new Set([
  'link', 'button', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'tab',
  'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'slider', 'spinbutton', 'treeitem',
]);
const BLOCKS = new Set(['paragraph', 'heading', 'listitem', 'row', 'list', 'table', 'navigation', 'main', 'form', 'article']);
const WITH_VALUE = new Set(['textbox', 'searchbox', 'combobox', 'slider', 'spinbutton']);

/** Removes what the tool, diff and template parsers would read as commands. */
export function cleanPageText(value: unknown, max = 120): string {
  return String(value ?? '')
    .replace(/[⟨⟩⟮⟯⦃⦄⟦⟧]|\{\{|\}\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

async function loaderOf(cdp: CDPSession): Promise<string> {
  const { frameTree } = await cdp.send('Page.getFrameTree');
  return frameTree.frame.loaderId;
}

function numberFor(ref: ElementRef): number {
  const key = `${ref.tabId}:${ref.loaderId}:${ref.nodeId}`;
  let number = numbers.get(key);
  if (number === undefined) {
    number = numbers.size + 1;
    numbers.set(key, number);
    refs.set(number, ref);
  }
  return number;
}

const IS_FILE_FIELD = "function () { return this.tagName === 'INPUT' && this.type === 'file'; }";

// Runs inside the page.
const DESCRIBE_FILE_FIELD = `function () {
  const label = this.labels?.[0]?.innerText || this.getAttribute('aria-label') || this.name || this.accept || '';
  return [label, [...this.files].map(file => file.name).join(', ')];
}`;

/** File fields by node id. Found through the DOM, because most pages hide them. */
async function fileFields(tab: TabHandle): Promise<Map<number, { label: string; chosen: string }>> {
  const { root } = await tab.cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await tab.cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
  const found = new Map<number, { label: string; chosen: string }>();
  for (const id of nodeIds) {
    const { node } = await tab.cdp.send('DOM.describeNode', { nodeId: id });
    const { object } = await tab.cdp.send('DOM.resolveNode', { backendNodeId: node.backendNodeId });
    if (!object.objectId) continue;
    const [label, chosen] = (await callOn(tab, object.objectId, DESCRIBE_FILE_FIELD)) as [string, string];
    found.set(node.backendNodeId, { label: cleanPageText(label), chosen: cleanPageText(chosen) });
  }
  return found;
}

/** The main frame of a tab in reading order, one line per element or block of text. */
export async function readElements(tab: TabHandle): Promise<string[]> {
  const loaderId = await loaderOf(tab.cdp);
  const { nodes } = await tab.cdp.send('Accessibility.getFullAXTree');
  type Node = (typeof nodes)[number];
  const byId = new Map(nodes.map(node => [node.nodeId, node]));
  const lines: string[] = [];
  let text = '';
  const flush = () => {
    if (text.trim()) lines.push(cleanPageText(text, 600));
    text = '';
  };
  const files = await fileFields(tab);
  const fileLine = (nodeId: number) => {
    const field = files.get(nodeId)!;
    files.delete(nodeId);
    const number = numberFor({ tabId: tab.id, loaderId, nodeId });
    return `⟦${number}⟧ file upload "${field.label}"${field.chosen ? ` = "${field.chosen}"` : ''}`;
  };

  const optionNames = (node: Node): string[] =>
    (node.childIds ?? []).flatMap(id => {
      const child = byId.get(id);
      if (!child) return [];
      const role = String(child.role?.value);
      if (role === 'option' || role === 'menuitem') return [cleanPageText(child.name?.value, 60)];
      return optionNames(child);
    });

  const visit = (node: Node | undefined): void => {
    if (!node) return;
    const role = String(node.role?.value ?? '');
    if (node.backendDOMNodeId && files.has(node.backendDOMNodeId)) {
      flush();
      lines.push(fileLine(node.backendDOMNodeId));
      return;
    }
    if (!node.ignored) {
      const name = cleanPageText(node.name?.value);
      if (role === 'StaticText') {
        text += ` ${name}`;
        return;
      }
      if (role === 'image' && name) text += ` [image: ${name}]`;
      if (ACTIONABLE.has(role) && node.backendDOMNodeId) {
        flush();
        const number = numberFor({ tabId: tab.id, loaderId, nodeId: node.backendDOMNodeId });
        let line = `⟦${number}⟧ ${role} "${name}"`;
        const value = cleanPageText(node.value?.value);
        if (WITH_VALUE.has(role)) line += ` = "${/^•+$/.test(value) ? '(hidden)' : value}"`;
        if (node.properties?.some(p => p.name === 'checked' && String(p.value.value) === 'true')) line += ' (checked)';
        if (role === 'combobox') {
          const options = optionNames(node);
          if (options.length > 0) line += ` options: ${options.slice(0, 30).join(' | ')}`;
        }
        lines.push(line);
        return;
      }
      if (role === 'heading') {
        flush();
        text = '#';
      }
    }
    for (const id of node.childIds ?? []) visit(byId.get(id));
    if (BLOCKS.has(role)) flush();
  };

  visit(nodes[0]);
  flush();
  // Hidden fields are not in the accessibility tree.
  for (const nodeId of [...files.keys()]) lines.push(fileLine(nodeId));
  return lines;
}

/** Finds the element behind a number, on this tab and this document only. */
async function resolve(tab: TabHandle, number: number): Promise<{ nodeId: number; objectId: string }> {
  const stale = new Error(`Element ${number} is stale: it is not on the current page. Use the newest list.`);
  const ref = refs.get(number);
  if (!ref || ref.tabId !== tab.id || ref.loaderId !== (await loaderOf(tab.cdp))) throw stale;
  const objectId = await tab.cdp
    .send('DOM.resolveNode', { backendNodeId: ref.nodeId })
    .then(({ object }) => object.objectId)
    .catch(error => void console.debug('[browserElements]', error));
  // Scripts often remove elements without loading a new document.
  if (!objectId || !(await callOn(tab, objectId, 'function () { return this.isConnected; }'))) throw stale;
  return { nodeId: ref.nodeId, objectId };
}

async function callOn(tab: TabHandle, objectId: string, fn: string, ...args: string[]): Promise<unknown> {
  const { result } = await tab.cdp.send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: fn,
    arguments: args.map(value => ({ value })),
    returnByValue: true,
  });
  return result.value;
}

export async function clickElement(tab: TabHandle, number: number): Promise<void> {
  const { nodeId, objectId } = await resolve(tab, number);
  await tab.cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: nodeId }).catch(error => console.debug(error));
  const box = await tab.cdp.send('DOM.getContentQuads', { backendNodeId: nodeId }).catch(error => {
    console.debug(error);
    return null;
  });
  const quad = box?.quads[0];
  // A real mouse click where possible, so the user sees what a person would do.
  if (quad) await tab.page.mouse.click((quad[0] + quad[4]) / 2, (quad[1] + quad[5]) / 2);
  else await callOn(tab, objectId, 'function () { this.click(); }');
}

// Runs inside the page.
const PREPARE_FIELD = `function (wanted) {
  if (!this.isConnected) return 'gone';
  if (this.tagName === 'INPUT' && (this.type === 'password' || this.type === 'file')) return this.type;
  if (this.tagName === 'SELECT') {
    const want = wanted.trim().toLowerCase();
    const option = [...this.options].find(o => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want);
    if (!option) return 'no-option';
    this.value = option.value;
    this.dispatchEvent(new Event('input', { bubbles: true }));
    this.dispatchEvent(new Event('change', { bubbles: true }));
    return 'selected';
  }
  this.focus();
  if (typeof this.select === 'function') this.select();
  else if (this.isContentEditable) getSelection().selectAllChildren(this);
  else return 'not-editable';
  return 'ready';
}`;

const REFUSALS: Record<string, string> = {
  gone: 'That element is gone. Use the newest list.',
  password: 'Only the user types passwords. Ask them to.',
  file: 'That is a file field. Use upload.',
  'no-option': 'That list has no such option.',
  'not-editable': 'That element cannot be typed into. Click it instead.',
};

/** Replaces the contents of a text field, or picks an option of a list. */
export async function typeInto(tab: TabHandle, number: number, text: string): Promise<void> {
  const { objectId } = await resolve(tab, number);
  const outcome = String(await callOn(tab, objectId, PREPARE_FIELD, text));
  if (outcome === 'selected') return;
  if (outcome !== 'ready') throw new Error(REFUSALS[outcome] ?? 'Could not type there.');
  await tab.page.keyboard.press('Backspace');
  await tab.page.keyboard.type(text);
}

/** Puts files into a file field, or into whichever field the element opens. */
export async function attachFiles(
  tab: TabHandle,
  number: number,
  paths: string[],
  nextChooser: () => Promise<number>,
): Promise<void> {
  const { nodeId, objectId } = await resolve(tab, number);
  let target = nodeId;
  if (!(await callOn(tab, objectId, IS_FILE_FIELD))) {
    const opened = nextChooser(); // Listening before the click, so the event cannot be missed.
    opened.catch(() => undefined);
    await clickElement(tab, number);
    target = await opened;
  }
  await tab.cdp.send('DOM.setFileInputFiles', { files: paths, backendNodeId: target });
}
