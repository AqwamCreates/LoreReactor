// src/frontend_src/components/views/CanvasView.tsx

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getStroke } from 'perfect-freehand';
import type { ViewModeProps } from './types';
import { WorkspaceShell, useWorkspaceShell } from '../WorkspaceShell';
import { useRuntimeStore } from '../../hooks/useRuntimeStore';
import { saveRawInteractionData } from '../../storages/serverStorage';
import { getActiveFiles, readFileContentSafe, upsertFileInHistories } from '../../utilities/fileHistoryLogic';

// One SVG file. Each layer is a top-level <g>, marked the way Inkscape marks layers.
// ".xml" makes it count as text, so characters can read it and send line diffs.
const PATH = 'Untitled.svg.xml';
const FILE = /\.(svg|xml)$/i;
const INK = 'http://www.inkscape.org/namespaces/inkscape';
const COLORS = ['#000000', '#6b7280', '#ffffff', '#92400e', '#e11d48', '#f97316', '#facc15', '#84cc16', '#16a34a', '#14b8a6', '#06b6d4', '#2563eb', '#4f46e5', '#9333ea', '#ec4899', '#fda4af'];
const TOOLS = [['pen', '✏️', 'Pen'], ['eraser', '🧽', 'Eraser'], ['fill', '🪣', 'Fill'], ['pick', '💧', 'Eyedropper'], ['pan', '✋', 'Pan'], ['select', '✂️', 'Crop'], ['resize', '⤡', 'Resize selection']] as const;
const SIDE_TABS = [
  ['tool', 'Tool'],
  ['layer', 'Layer'],
  ['canvas', 'Canvas'],
] as const;
const CANVAS_SHELL_OPTIONS = {
  leftTrayToggle: ['🎨', 'Tools Sidebar'],
  fileViewerToggle: ['🖼️', 'Canvas Board'],
  snapshotBannerTarget: 'Canvas',
} as const;

const url = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const avg = (a: number, b: number) => (a + b) / 2;
const fmt = (n: number) => Number(n.toFixed(2));
const fillAlphaAttr = (pct: number) => (pct < 100 ? ` fill-opacity="${fmt(pct / 100)}"` : '');

type SideTab = (typeof SIDE_TABS)[number][0];
type Box = [number, number, number, number];
type StrokeSample = [x: number, y: number, pressure: number];
type Layer = { id: string; name: string; hidden: boolean; opacity: number; body: string };
type Doc = { w: number; h: number; layers: Layer[] };

const label = (path: string) => path.replace(/\.svg\.xml$/i, '');
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const blank = (n: number): Layer => ({
  id: `layer${n}`,
  name: `Layer ${n}`,
  hidden: false,
  opacity: 1,
  body: '',
});

function isHardwarePressureEvent(e: { pointerType: string; pressure: number }): boolean {
  return e.pointerType === 'pen' || (e.pressure > 0 && e.pressure !== 0.5);
}

function getSvgPathFromStroke(points: number[][]): string {
  const len = points.length;
  if (len < 4) return '';
  let a = points[0];
  let b = points[1];
  const c = points[2];
  let d = `M${fmt(a[0])},${fmt(a[1])} Q${fmt(b[0])},${fmt(b[1])} ${fmt(avg(b[0], c[0]))},${fmt(avg(b[1], c[1]))} T`;
  for (let i = 2, max = len - 1; i < max; i++) {
    a = points[i];
    b = points[i + 1];
    d += `${fmt(avg(a[0], b[0]))},${fmt(avg(a[1], b[1]))} `;
  }
  return `${d.trim()}Z`;
}

function buildFreehandPathData(
  samples: StrokeSample[],
  size: number,
  hasRealPressure: boolean,
  isComplete: boolean,
  thinning = 0.5,
): string {
  if (!samples.length) return '';
  const outline = getStroke(samples, {
    size,
    thinning,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !hasRealPressure,
    last: isComplete,
  });
  const d = getSvgPathFromStroke(outline);
  if (d) return d;
  const [x, y] = samples[0];
  const r = fmt(Math.max(0.5, size / 2));
  return `M${fmt(x - r)},${fmt(y)}a${r},${r} 0 1,0 ${fmt(r * 2)},0a${r},${r} 0 1,0 -${fmt(r * 2)},0Z`;
}

function parseLayerOpacity(node: Element): number {
  const attr = node.getAttribute('opacity');
  const styleMatch = /\bopacity\s*:\s*([0-9.]+)/i.exec(node.getAttribute('style') ?? '');
  const raw = attr ?? styleMatch?.[1];
  if (raw === null || raw === undefined || raw.trim() === '') return 1;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clamp(parsed, 0, 1) : 1;
}

function toSvg({ w, h, layers }: Doc) {
  const groups = layers.map(
    l =>
      `<g id="${esc(l.id)}" inkscape:groupmode="layer" inkscape:label="${esc(l.name)}"${
        l.opacity < 1 ? ` opacity="${fmt(l.opacity)}"` : ''
      }${l.hidden ? ' display="none"' : ''}>\n${l.body ? `${l.body}\n` : ''}</g>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="${INK}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n<!-- Each <g> below is a layer. Add one element per line inside one. -->\n${groups.join('\n')}\n</svg>`;
}

function parse(svg: string): Doc | null {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  if (root.tagName !== 'svg' || root.getElementsByTagName('parsererror').length) return null;
  const serializer = new XMLSerializer();
  const text = (node: Node) => serializer.serializeToString(node).replace(/ xmlns(:inkscape)?="[^"]*"/g, '');
  const [, , w = 800, h = 600] = (root.getAttribute('viewBox') ?? '').split(/\s+/).map(Number);
  const layers: Layer[] = [];
  let stray = '';
  for (const node of Array.from(root.children)) {
    if (node.getAttributeNS(INK, 'groupmode') !== 'layer') {
      stray += `${text(node)}\n`;
      continue;
    }
    layers.push({
      id: node.id,
      name: node.getAttributeNS(INK, 'label') || node.id,
      hidden: node.getAttribute('display') === 'none',
      opacity: parseLayerOpacity(node),
      body: Array.from(node.childNodes).map(text).join('').trim(),
    });
  }
  if (!layers.length) layers.push(blank(1));
  const top = layers[layers.length - 1];
  top.body = [top.body, stray.trim()].filter(Boolean).join('\n');
  return { w, h, layers };
}

function scaled(body: string, [a, b, c, d]: Box, [e, f, g, h]: Box) {
  const id = `r${Date.now()}`;
  return `<defs>\n<g id="${id}">\n${body}\n</g>\n<clipPath id="${id}o"><path clip-rule="evenodd" d="M0 0H2048V2048H0ZM${a} ${b}H${c}V${d}H${a}Z"/></clipPath>\n<clipPath id="${id}i"><rect x="${a}" y="${b}" width="${c - a}" height="${d - b}"/></clipPath>\n</defs>\n<use href="#${id}" clip-path="url(#${id}o)"/>\n<g transform="translate(${e} ${f}) scale(${(g - e) / (c - a)} ${(h - f) / (d - b)}) translate(${-a} ${-b})">\n<use href="#${id}" clip-path="url(#${id}i)"/>\n</g>`;
}

function erased(body: string, line: string) {
  if (/^<mask id="(e\d+)"[\s\S]*<\/g><!--\1-->$/.test(body)) return body.replace('</mask>', `${line}</mask>`);
  const id = `e${Date.now()}`;
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="2048" height="2048"><rect width="2048" height="2048" fill="#fff"/>${line}</mask>\n<g mask="url(#${id})">\n${body}\n</g><!--${id}-->`;
}

async function raster(svgs: string[], w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  for (const svg of svgs) {
    const img = new Image();
    img.src = url(svg.replace(/<svg(?![^>]*\swidth=)/, `<svg width="${w}" height="${h}"`));
    try {
      await img.decode();
      ctx.drawImage(img, 0, 0, w, h);
    } catch (error) {
      console.warn('Layer has a markup error', error);
    }
  }
  return ctx.getImageData(0, 0, w, h).data;
}

function floodPath(px: Uint8ClampedArray, w: number, h: number, x: number, y: number) {
  const start = (y * w + x) * 4;
  const same = (i: number) =>
    Math.abs(px[i * 4] - px[start]) +
      Math.abs(px[i * 4 + 1] - px[start + 1]) +
      Math.abs(px[i * 4 + 2] - px[start + 2]) <
    96;
  const seen = new Uint8Array(w * h);
  const stack = [y * w + x];
  seen[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const cx = i % w;
    for (const n of [cx ? i - 1 : -1, cx < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (n >= 0 && n < w * h && !seen[n] && same(n)) {
        seen[n] = 1;
        stack.push(n);
      }
    }
  }
  const last = new Map<string, number[]>();
  const rects: number[][] = [];
  for (let top = 0; top < h; top += 3) {
    const row = Math.min(h - 1, top + 1) * w;
    for (let a = 0; a < w; a++) {
      if (!seen[row + a]) continue;
      let b = a;
      while (b < w && seen[row + b]) b++;
      const key = `${a},${b}`;
      const rect = last.get(key);
      if (rect && rect[1] + rect[3] === top) rect[3] += 3;
      else {
        const next = [a, top, b - a, 3];
        last.set(key, next);
        rects.push(next);
      }
      a = b;
    }
  }
  return rects.map(([a, top, len, tall]) => `M${a} ${top}h${len}v${tall}h-${len}z`).join('');
}

export const CanvasView = React.memo(function CanvasView(props: ViewModeProps) {
  const shell = useWorkspaceShell(props, CANVAS_SHELL_OPTIONS);
  const {
    interactionData,
    snapshotInteractionData,
    isBusy: busy,
    isViewingPastSnapshot,
    panes,
    exitPastSnapshot,
  } = shell;
  const setInteractionData = useRuntimeStore(s => s.setInteractionData);

  const files = useMemo(
    () => getActiveFiles(snapshotInteractionData).filter(f => FILE.test(f.path)),
    [snapshotInteractionData],
  );
  const [closed, setClosed] = useState<string[]>([]);
  const [fileKey, setFileKey] = useState('');
  const [editingTab, setEditingTab] = useState('');
  const tabs = files.filter(f => !closed.includes(f.fileIndex));
  const file = tabs.find(f => f.fileIndex === fileKey) ?? tabs.find(f => f.path === PATH) ?? tabs[0];
  const stem = (file?.path.split('/').pop() ?? '').replace(/(\.svg)?(\.xml)?$/i, '') || 'canvas';
  const [loaded, setLoaded] = useState({ key: '', text: '' });
  const svg = loaded.key === file?.fileIndex ? loaded.text : '';
  const doc = useMemo(() => (svg ? parse(svg) : null), [svg]);

  const [sideTab, setSideTab] = useState<SideTab>('tool');
  const [picked, setPicked] = useState(-1);
  const [tool, setTool] = useState<(typeof TOOLS)[number][0]>('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [hex, setHex] = useState(COLORS[0]);
  const [size, setSize] = useState(6);
  const [brushOpacity, setBrushOpacity] = useState(100);
  const [layerOpacityDraft, setLayerOpacityDraft] = useState<number | null>(null);

  const [stroke, setStroke] = useState<StrokeSample[]>([]);
  const realPressureRef = useRef(false);
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const [draft, setDraft] = useState(['800', '600']);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [cursor, setCursor] = useState<{ x: number; y: number; d: number } | null>(null);
  const boxDrag = useRef<{ i: number; anchor?: [number, number]; grab?: [number, number] } | null>(null);
  const [source, setSource] = useState<Box | null>(null);
  const [renaming, setRenaming] = useState(-1);
  const [format, setFormat] = useState('image/png');
  const history = useRef<Record<string, string[]>>({});
  const key = file?.fileIndex ?? '';
  const past = history.current[key] ?? [];
  const drag = useRef<[number, number] | null>(null);
  const paper = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);

  const layers = doc?.layers ?? [];
  const active = layers[picked] ?? layers[layers.length - 1];
  const activeIndex = layers.indexOf(active);
  const activeOpacityPct = layerOpacityDraft ?? Math.round((active?.opacity ?? 1) * 100);
  const effectiveActiveOpacity = fmt(activeOpacityPct / 100);

  const W = doc?.w ?? 800;
  const H = doc?.h ?? 600;
  useEffect(() => {
    setDraft([String(W), String(H)]);
    setBoxes([]);
    setSource(null);
  }, [W, H]);
  useEffect(() => {
    setBoxes([]);
    setSource(null);
    setLayerOpacityDraft(null);
  }, [tool, activeIndex]);

  const unit = paper.current ? W / paper.current.getBoundingClientRect().width : 1;

  const pick = (value: string) => {
    setColor(value);
    setHex(value);
  };
  const commit = (data: NonNullable<typeof interactionData>) => {
    setInteractionData(data);
    saveRawInteractionData(data).catch(error => console.warn('Canvas save failed', error));
  };
  const save = (content: string) => {
    const data = useRuntimeStore.getState().interactionData;
    const target =
      (snapshotInteractionData && getActiveFiles(snapshotInteractionData).find(f => f.fileIndex === key)) ??
      (data && getActiveFiles(data).find(f => f.fileIndex === key));
    if (!data || !target) return;
    exitPastSnapshot();
    const { updatedData } = upsertFileInHistories(data, target.path, content, key, Date.now());
    setLoaded(previous => (previous.key === key ? { key, text: content } : previous));
    commit(updatedData);
  };
  const freshName = () => {
    const taken = new Set(getActiveFiles(useRuntimeStore.getState().interactionData).map(f => f.path));
    let name = 'Untitled';
    for (let n = 1; taken.has(`${name}.svg.xml`); n++) name = `Untitled (${n})`;
    return `${name}.svg.xml`;
  };
  const createFile = (path: string, body = '') => {
    const data = useRuntimeStore.getState().interactionData;
    if (!data) return '';
    exitPastSnapshot();
    const start = toSvg({ w: 800, h: 600, layers: [blank(1)] });
    const content = body ? toSvg({ w: 800, h: 600, layers: [{ ...blank(1), body }] }) : start;
    const { updatedData, fileIndex } = upsertFileInHistories(data, path, content, undefined, Date.now());
    if (body) history.current[fileIndex] = [start];
    setFileKey(fileIndex);
    setLoaded({ key: fileIndex, text: content });
    commit(updatedData);
    return fileIndex;
  };
  const newFile = () => setEditingTab(createFile(freshName()));
  const renameFile = (target: (typeof files)[number], value: string) => {
    setEditingTab('');
    const name = value.trim();
    if (!name || name === label(target.path)) return;
    const path = /\.xml$/i.test(name) ? name : /\.svg$/i.test(name) ? `${name}.xml` : `${name}.svg.xml`;
    readFileContentSafe(target).then(text => {
      const data = useRuntimeStore.getState().interactionData;
      if (data && text !== null && text !== undefined) {
        exitPastSnapshot();
        commit(upsertFileInHistories(data, path, text, target.fileIndex, Date.now()).updatedData);
      }
    });
  };
  const change = (next: Partial<Doc>) => {
    if (!doc) return;
    history.current[key] = [...past, svg];
    save(toSvg({ ...doc, ...next }));
  };
  const withLayer = (edit: Partial<Layer>) => layers.map(l => (l === active ? { ...l, ...edit } : l));
  const setBody = (body: string) => change({ layers: withLayer({ body }) });
  const append = (line: string) => {
    if (!file) createFile(freshName(), line);
    else if (active) setBody(active.body ? `${active.body}\n${line}` : line);
  };
  const commitLayerOpacity = (pct: number) => {
    setLayerOpacityDraft(null);
    if (!active || busy) return;
    const nextOpacity = fmt(clamp(pct, 0, 100) / 100);
    if (nextOpacity !== fmt(active.opacity)) {
      change({ layers: withLayer({ opacity: nextOpacity }) });
    }
  };
  const addLayer = () => {
    const next = 1 + Math.max(0, ...layers.map(l => Number(/\d+$/.exec(l.id)?.[0] ?? 0)));
    change({ layers: [...layers, blank(next)] });
    setPicked(layers.length);
  };
  const swap = (step: number) => {
    const from = layers.indexOf(active);
    const to = from + step;
    if (!active || to < 0 || to >= layers.length) return;
    const next = layers.filter(l => l !== active);
    next.splice(to, 0, active);
    change({ layers: next });
    setPicked(to);
  };
  const rename = (layer: Layer, value: string) => {
    setRenaming(-1);
    const name = value.trim();
    if (busy || !name || name === layer.name) return;
    const id = name.replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/^(?![\p{L}_])/u, '_');
    change({ layers: layers.map(l => (l === layer ? { ...l, id, name } : l)) });
  };
  const resize = () => {
    const [w, h] = draft.map(v => clamp(Math.round(Number(v)) || 0, 64, 2048));
    change({ w, h });
    setDraft([String(w), String(h)]);
    setView({ z: 1, x: 0, y: 0 });
  };
  const crop = () => {
    const x = Math.min(...boxes.map(b => b[0]));
    const y = Math.min(...boxes.map(b => b[1]));
    const w = Math.max(...boxes.map(b => b[2])) - x;
    const h = Math.max(...boxes.map(b => b[3])) - y;
    const rects = boxes.map(([a, b, c, d]) => `<rect x="${a}" y="${b}" width="${c - a}" height="${d - b}"/>`).join('');
    const stamp = `c${Date.now()}`;
    change({
      w,
      h,
      layers: layers.map((l, i) => ({
        ...l,
        body: `<clipPath id="${stamp}_${i}">${rects}</clipPath>\n<g clip-path="url(#${stamp}_${i})" transform="translate(${-x} ${-y})">\n${l.body}\n</g>`,
      })),
    });
    setBoxes([]);
    setView({ z: 1, x: 0, y: 0 });
  };
  const cancelResize = () => {
    setSource(null);
    setBoxes([]);
  };
  const applyResize = () => {
    if (active && source && boxes[0]) setBody(scaled(active.body, source, boxes[0]));
    cancelResize();
  };
  const undo = () => {
    if (!past.length) return;
    history.current[key] = past.slice(0, -1);
    save(past[past.length - 1]);
  };

  // Partial black fill-opacity inside the SVG luminance mask erases proportionally to brushOpacity.
  const eraseShape = (samples: StrokeSample[], isComplete: boolean) => {
    const hasReal = realPressureRef.current;
    const d = buildFreehandPathData(samples, size, hasReal, isComplete, hasReal ? 0.5 : 0);
    return `<path d="${d}" fill="#000"${fillAlphaAttr(brushOpacity)}/>`;
  };

  const livePenPath = useMemo(
    () => (tool === 'pen' && stroke.length ? buildFreehandPathData(stroke, size, realPressureRef.current, false) : ''),
    [tool, stroke, size],
  );

  const previewBody = !active
    ? null
    : tool === 'eraser' && stroke.length
    ? erased(active.body, eraseShape(stroke, false))
    : source && boxes[0]
    ? scaled(active.body, source, boxes[0])
    : null;

  const preview =
    doc && active && (previewBody !== null || layerOpacityDraft !== null)
      ? toSvg({
          ...doc,
          layers: withLayer({
            body: previewBody ?? active.body,
            opacity: effectiveActiveOpacity,
          }),
        })
      : svg;

  const download = (blob: Blob, name: string) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  const exportImage = async () => {
    const data = await raster([svg], W, H);
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(W, H);
    image.data.set(data);
    ctx.putImageData(image, 0, 0);
    canvas.toBlob(
      blob => blob && download(blob, `${stem}.${blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1]}`),
      format,
      0.92,
    );
  };

  useEffect(() => {
    history.current = {};
    setClosed([]);
    setFileKey('');
  }, [interactionData?.id]);
  useEffect(() => {
    setPicked(-1);
    setRenaming(-1);
    setLayerOpacityDraft(null);
    setBoxes([]);
    setSource(null);
    setStroke([]);
    setView({ z: 1, x: 0, y: 0 });
  }, [key]);
  useEffect(() => {
    if (isViewingPastSnapshot) return;
    const data = useRuntimeStore.getState().interactionData;
    if (data && !getActiveFiles(data).some(f => /\.svg(\.xml)?$/i.test(f.path))) createFile(PATH);
  }, [interactionData, isViewingPastSnapshot]);
  useEffect(() => {
    let stale = false;
    if (file) {
      readFileContentSafe(file).then(text => {
        if (!stale) setLoaded({ key: file.fileIndex, text: text || '' });
      });
    }
    return () => {
      stale = true;
    };
  }, [file?.id, file?.fileIndex]);

  const zoom = (factor: number, clientX?: number, clientY?: number) => {
    if (!stage.current) return;
    const box = stage.current.getBoundingClientRect();
    const dx = clientX === undefined ? 0 : clientX - box.left - box.width / 2;
    const dy = clientY === undefined ? 0 : clientY - box.top - box.height / 2;
    setView(v => {
      const z = clamp(v.z * factor, 0.25, 8);
      return { z, x: dx - ((dx - v.x) * z) / v.z, y: dy - ((dy - v.y) * z) / v.z };
    });
  };

  const sampleEvent = (
    ev: { clientX: number; clientY: number; pressure: number },
    rect: DOMRect,
  ): StrokeSample => [
    ((ev.clientX - rect.left) * W) / rect.width,
    ((ev.clientY - rect.top) * H) / rect.height,
    ev.pressure > 0 ? ev.pressure : 0.5,
  ];

  const point = (e: React.PointerEvent): [number, number] => {
    const box = paper.current!.getBoundingClientRect();
    return [Math.floor(((e.clientX - box.left) * W) / box.width), Math.floor(((e.clientY - box.top) * H) / box.height)];
  };

  const down = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'pan' || e.button === 1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = [e.clientX - view.x, e.clientY - view.y];
      return;
    }
    if (e.button !== 0 || !paper.current) return;
    const [x, y] = point(e);
    if (tool === 'select' || tool === 'resize') {
      e.currentTarget.setPointerCapture(e.pointerId);
      for (let i = boxes.length - 1; i >= 0; i--) {
        const [a, b, c, d] = boxes[i];
        for (const [cx, cy, ox, oy] of [[a, b, c, d], [c, b, a, d], [a, d, c, b], [c, d, a, b]]) {
          if (Math.hypot(x - cx, y - cy) <= 10 * unit) {
            boxDrag.current = { i, anchor: [ox, oy] };
            return;
          }
        }
        if (x >= a && x <= c && y >= b && y <= d) {
          boxDrag.current = { i, grab: [x - a, y - b] };
          return;
        }
      }
      const start: [number, number] = [clamp(x, 0, W), clamp(y, 0, H)];
      const keep = tool === 'resize' ? [] : boxes;
      if (tool === 'resize') setSource(null);
      boxDrag.current = { i: keep.length, anchor: start };
      setBoxes([...keep, [...start, ...start]]);
      return;
    }
    if (tool === 'pen' || tool === 'eraser') {
      if (!busy) {
        e.currentTarget.setPointerCapture(e.pointerId);
        realPressureRef.current = isHardwarePressureEvent(e);
        const rect = paper.current.getBoundingClientRect();
        setStroke([sampleEvent(e, rect)]);
      }
      return;
    }
    if (x < 0 || y < 0 || x >= W || y >= H || (tool === 'fill' && busy)) return;
    const px = await raster([svg], W, H);
    if (tool === 'fill') {
      append(`<path d="${floodPath(px, W, H, x, y)}" fill="${color}"${fillAlphaAttr(brushOpacity)}/>`);
    } else {
      const i = (y * W + x) * 4;
      pick(`#${[px[i], px[i + 1], px[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('')}`);
      setTool('pen');
    }
  };

  const move = (e: React.PointerEvent) => {
    if (!stage.current) return;
    const area = stage.current.getBoundingClientRect();
    const activePressure = stroke.length && isHardwarePressureEvent(e) ? e.pressure : 1;
    setCursor({
      x: e.clientX - area.left,
      y: e.clientY - area.top,
      d: tool === 'pen' || tool === 'eraser' ? Math.max(6, (size * (0.5 + activePressure * 0.5)) / unit) : 14,
    });
    if (boxDrag.current && paper.current) {
      const { i, anchor, grab } = boxDrag.current;
      const [x, y] = point(e);
      setBoxes(list =>
        list.map((box, n): Box => {
          if (n !== i) return box;
          if (anchor) {
            const px = clamp(x, 0, W);
            const py = clamp(y, 0, H);
            return [Math.min(anchor[0], px), Math.min(anchor[1], py), Math.max(anchor[0], px), Math.max(anchor[1], py)];
          }
          const w = box[2] - box[0];
          const h = box[3] - box[1];
          const left = clamp(x - grab![0], 0, W - w);
          const top = clamp(y - grab![1], 0, H - h);
          return [left, top, left + w, top + h];
        }),
      );
      return;
    }
    if (drag.current) {
      const [ox, oy] = drag.current;
      setView(v => ({ ...v, x: e.clientX - ox, y: e.clientY - oy }));
    } else if (stroke.length && paper.current) {
      if (isHardwarePressureEvent(e)) realPressureRef.current = true;
      const rect = paper.current.getBoundingClientRect();
      const rawEvents = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
      const incoming = (rawEvents.length ? rawEvents : [e.nativeEvent]).map(ev => sampleEvent(ev, rect));
      setStroke(prev => {
        if (!prev.length) return prev;
        const next = [...prev];
        for (const pt of incoming) {
          const lastPt = next[next.length - 1];
          if (Math.hypot(pt[0] - lastPt[0], pt[1] - lastPt[1]) >= 0.5 || Math.abs(pt[2] - lastPt[2]) >= 0.02) {
            next.push(pt);
          }
        }
        return next.length === prev.length ? prev : next;
      });
    }
  };

  const up = () => {
    if (boxDrag.current) {
      boxDrag.current = null;
      const box = boxes[0];
      if (tool === 'resize' && !source && box && box[2] - box[0] >= 8 && box[3] - box[1] >= 8) setSource(box);
      setBoxes(list => list.filter(([a, b, c, d]) => c - a >= 8 && d - b >= 8));
    }
    drag.current = null;
    if (stroke.length && tool === 'eraser') {
      if (active) setBody(erased(active.body, eraseShape(stroke, true)));
      setStroke([]);
    } else if (stroke.length) {
      const d = buildFreehandPathData(stroke, size, realPressureRef.current, true);
      if (d) append(`<path d="${d}" fill="${color}"${fillAlphaAttr(brushOpacity)}/>`);
      setStroke([]);
    }
  };

  const leftSidebar = (
    <aside className={`ws-card ws-side ${!panes.fileViewer ? 'is-expanded' : ''}`}>
      <div className="ws-side-tabs" role="tablist" aria-label="Canvas sidebar tabs">
        {SIDE_TABS.map(([id, tabTitle]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={sideTab === id}
            className={`ws-side-tab${sideTab === id ? ' active' : ''}`}
            onClick={() => setSideTab(id)}
          >
            {tabTitle}
          </button>
        ))}
      </div>

      <div className="ws-side-body">
        {tool === 'resize' && source && (
          <div className="cv-row">
            <button type="button" className="cv-btn" disabled={busy} onClick={applyResize}>Apply resize</button>
            <button type="button" className="cv-btn" onClick={cancelResize}>Cancel</button>
          </div>
        )}
        {tool === 'select' && boxes.length > 0 && (
          <div className="cv-row">
            <button type="button" className="cv-btn" disabled={busy} onClick={crop}>Crop to {boxes.length} area{boxes.length > 1 ? 's' : ''}</button>
            <button type="button" className="cv-btn" onClick={() => setBoxes([])}>Deselect</button>
          </div>
        )}

        {sideTab === 'tool' && (
          <>
            <div className="cv-row">
              {TOOLS.map(([id, icon, toolLabel]) => (
                <button
                  key={id}
                  type="button"
                  title={toolLabel}
                  aria-label={toolLabel}
                  className={`cv-btn cv-icon-btn${tool === id ? ' active' : ''}`}
                  onClick={() => setTool(id)}
                >
                  {icon}
                </button>
              ))}
            </div>
            <div className="cv-row">
              {COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  className={`cv-btn cv-icon-btn${c === color ? ' active' : ''}`}
                  onClick={() => pick(c)}
                >
                  <span className="cv-swatch" style={{ background: c }} />
                </button>
              ))}
            </div>
            <div className="cv-row">
              <label className="cv-btn cv-icon-btn" title="Custom colour">
                <input type="color" value={color} onChange={e => pick(e.target.value)} />
              </label>
              <input
                className="cv-field"
                aria-label="Hex colour"
                value={hex}
                maxLength={7}
                onChange={e => {
                  setHex(e.target.value);
                  if (/^#[0-9a-f]{6}$/i.test(e.target.value)) setColor(e.target.value.toLowerCase());
                }}
              />
            </div>
            <label className="cv-row">
              <span className="cv-slider-label">Size</span>
              <input type="range" min={1} max={60} value={size} onChange={e => setSize(Number(e.target.value))} />
              <span className="cv-px-readout">{size}px</span>
            </label>
            <label className="cv-row">
              <span className="cv-slider-label">Opacity</span>
              <input
                type="range"
                min={1}
                max={100}
                aria-label="Brush opacity"
                value={brushOpacity}
                onChange={e => setBrushOpacity(Number(e.target.value))}
              />
              <span className="cv-px-readout">{brushOpacity}%</span>
            </label>
          </>
        )}

        {sideTab === 'layer' && (
          <>
            <div className="cv-row">
              <button type="button" title="Add layer" aria-label="Add layer" className="cv-btn cv-icon-btn" disabled={busy} onClick={addLayer}>+</button>
              <button type="button" title="Move up" className="cv-btn cv-icon-btn" disabled={busy} onClick={() => swap(1)}>↑</button>
              <button type="button" title="Move down" className="cv-btn cv-icon-btn" disabled={busy} onClick={() => swap(-1)}>↓</button>
              <button
                type="button"
                title="Delete layer"
                className="cv-btn cv-icon-btn"
                disabled={busy || layers.length < 2}
                onClick={() => {
                  change({ layers: layers.filter(l => l !== active) });
                  setPicked(-1);
                }}
              >
                🗑
              </button>
              <button type="button" title="Clear layer" className="cv-btn" disabled={busy || !active} onClick={() => setBody('')}>
                Clear
              </button>
            </div>
            <label className="cv-row">
              <span className="cv-slider-label">Opacity</span>
              <input
                type="range"
                min={0}
                max={100}
                aria-label="Layer opacity"
                disabled={busy || !active}
                value={activeOpacityPct}
                onChange={e => setLayerOpacityDraft(Number(e.target.value))}
                onPointerUp={e => commitLayerOpacity(Number(e.currentTarget.value))}
                onKeyUp={e => commitLayerOpacity(Number(e.currentTarget.value))}
                onBlur={() => {
                  if (layerOpacityDraft !== null) commitLayerOpacity(layerOpacityDraft);
                }}
              />
              <span className="cv-px-readout">{activeOpacityPct}%</span>
            </label>
            <div className="cv-layer-list">
              {layers.map((l, i) => {
                const isCurrent = l === active;
                const pct = isCurrent ? activeOpacityPct : Math.round(l.opacity * 100);
                return (
                  <div className="cv-row" key={i}>
                    <button
                      type="button"
                      title="Show or hide"
                      className="cv-btn cv-icon-btn"
                      disabled={busy}
                      onClick={() => change({ layers: layers.map(x => (x === l ? { ...x, hidden: !x.hidden } : x)) })}
                    >
                      {l.hidden ? '🚫' : '👁️'}
                    </button>
                    {renaming === i ? (
                      <input
                        autoFocus
                        className="cv-field cv-name"
                        aria-label="Layer name"
                        defaultValue={l.name}
                        onBlur={e => rename(l, e.currentTarget.value)}
                        onKeyDown={e => {
                          if (e.key === 'Escape') e.currentTarget.value = l.name;
                          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        title="Double-click to rename"
                        className={`cv-btn cv-name${isCurrent ? ' active' : ''}`}
                        onClick={() => setPicked(i)}
                        onDoubleClick={() => setRenaming(i)}
                      >
                        <span className="cv-layer-title">{l.name}</span>
                        {pct < 100 && <span className="cv-layer-alpha">{pct}%</span>}
                      </button>
                    )}
                  </div>
                );
              }).reverse()}
            </div>
          </>
        )}

        {sideTab === 'canvas' && (
          <>
            <div className="cv-row">
              <span className="cv-dim-group">
                <input
                  className="cv-field cv-dim-field"
                  type="number"
                  aria-label="Canvas width"
                  value={draft[0]}
                  onChange={e => setDraft([e.target.value, draft[1]])}
                />
                <span>px</span>
              </span>
              <span>×</span>
              <span className="cv-dim-group">
                <input
                  className="cv-field cv-dim-field"
                  type="number"
                  aria-label="Canvas height"
                  value={draft[1]}
                  onChange={e => setDraft([draft[0], e.target.value])}
                />
                <span>px</span>
              </span>
              <button type="button" className="cv-btn" disabled={busy} onClick={resize}>
                Set size
              </button>
            </div>
            <div className="cv-row">
              <button
                type="button"
                className="cv-btn"
                disabled={!doc}
                onClick={() => download(new Blob([svg], { type: 'image/svg+xml' }), `${stem}.svg`)}
              >
                Save SVG
              </button>
              <button type="button" className="cv-btn" disabled={!doc} onClick={exportImage}>
                Export
              </button>
              <select
                className="cv-field"
                aria-label="Export file type"
                value={format}
                onChange={e => setFormat(e.target.value)}
              >
                <option value="image/png">PNG</option>
                <option value="image/jpeg">JPEG</option>
                <option value="image/webp">WebP</option>
              </select>
            </div>
            {svg && !doc && (
              <div className="cv-row">
                <span role="alert">This file isn't a valid SVG. Undo, or fix it in the code editor.</span>
              </div>
            )}
          </>
        )}
      </div>

      <div className="ws-side-footer">
        <button
          type="button"
          className="ws-side-tab"
          disabled={busy || !past.length}
          onClick={undo}
        >
          ↺ Undo
        </button>
      </div>
    </aside>
  );

  const tabNodes = (
    <>
      {tabs.map(f => (
        <div key={f.fileIndex} className={`ws-tab${f === file ? ' active' : ''}`}>
          {editingTab === f.fileIndex ? (
            <input
              autoFocus
              className="cv-field cv-tab-input"
              aria-label="File name"
              defaultValue={label(f.path)}
              onFocus={e => e.currentTarget.select()}
              onBlur={e => renameFile(f, e.currentTarget.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') e.currentTarget.value = label(f.path);
                if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
              }}
            />
          ) : (
            <button type="button" className="ws-tab-label" title="Double-click to rename" onClick={() => setFileKey(f.fileIndex)} onDoubleClick={() => setEditingTab(f.fileIndex)}>{label(f.path)}</button>
          )}
          <button type="button" className="ws-tab-close" title="Close tab" onClick={() => setClosed(c => [...c, f.fileIndex])}>×</button>
        </div>
      ))}
      {!file && (
        <span className="cv-row" style={{ padding: '0 8px' }}>
          {isViewingPastSnapshot ? 'No SVG canvas existed at this turn.' : 'Draw to start a new file.'}
        </span>
      )}
    </>
  );

  const toolbarExtras = (
    <>
      {closed.length > 0 && (
        <select className="cv-field" aria-label="Open a closed file" value="" onChange={e => { setClosed(c => c.filter(i => i !== e.target.value)); setFileKey(e.target.value); }}>
          <option value="">Open…</option>
          {files.filter(f => closed.includes(f.fileIndex)).map(f => <option key={f.fileIndex} value={f.fileIndex}>{label(f.path)}</option>)}
        </select>
      )}
      <button type="button" className="cv-btn" disabled={busy} onClick={newFile}>+ New</button>
    </>
  );

  return (
    <WorkspaceShell
      shell={shell}
      className="cv-root"
      mainClassName="cv-main"
      isTyping={stroke.length > 0}
      leftSidebar={leftSidebar}
      tabs={tabNodes}
      toolbarExtras={toolbarExtras}
    >
      <div className="cv-stage" ref={stage}>
        <div className={`cv-view${tool === 'pan' ? ' pan' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setCursor(null)} onWheel={e => zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY)}>
          <div className="cv-paper" ref={paper} style={{ width: `min(94cqw, ${(86 * W) / H}cqh)`, aspectRatio: `${W} / ${H}`, transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
            {svg && <img alt="" src={url(preview)} />}
            <svg viewBox={`0 0 ${W} ${H}`}>
              {livePenPath && !active?.hidden && (
                <path
                  d={livePenPath}
                  fill={color}
                  fillOpacity={brushOpacity / 100}
                  opacity={effectiveActiveOpacity}
                />
              )}
            </svg>
            <svg className="cv-boxes" viewBox={`0 0 ${W} ${H}`}>
              {boxes.map(([a, b, c, d], i) => (
                <g key={i} fill="#fff" stroke="#fff" strokeWidth={1.5 * unit}>
                  <rect x={a} y={b} width={c - a} height={d - b} fill="none" strokeDasharray={6 * unit} />
                  {[[a, b], [c, b], [a, d], [c, d]].map(([cx, cy], n) => <rect key={n} x={cx - 4 * unit} y={cy - 4 * unit} width={8 * unit} height={8 * unit} />)}
                </g>
              ))}
            </svg>
          </div>
          {cursor && tool !== 'pan' && <div className="cv-cursor" style={{ left: cursor.x, top: cursor.y, width: cursor.d, height: cursor.d }} />}
        </div>
        <div className="cv-float">
          <button type="button" className="cv-btn" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}>−</button>
          <button type="button" className="cv-btn" title="Reset view" onClick={() => setView({ z: 1, x: 0, y: 0 })}>{Math.round(view.z * 100)}%</button>
          <button type="button" className="cv-btn" aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
          <button type="button" className="cv-btn" onClick={() => setView(v => ({ ...v, x: 0, y: 0 }))}>Center</button>
        </div>
      </div>
    </WorkspaceShell>
  );
});

export default CanvasView;