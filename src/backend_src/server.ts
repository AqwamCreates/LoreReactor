// LoreReactor/src/backend_src/server.ts

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cors from 'cors';
import { spawn, execSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import open from 'open';
import clipboardy from 'clipboardy';
import notifier from 'node-notifier';
import si from 'systeminformation';
import screenshot from 'screenshot-desktop';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import chokidar, { type FSWatcher } from 'chokidar';
import { SerialPort } from 'serialport';
import say from 'say';
import { activeWindow, openWindows } from 'get-windows';
import loudness from 'loudness';
import findDevices from 'local-devices';
import trash from 'trash';
import robot from '@jitsi/robotjs';
import sharp from 'sharp';
import { GITHUB_API, GITHUB_REPOSITORIES, DIRECT_DOWNLOADS } from './externalUrls';

// --- Configuration ---
const app = express();
const PORT = 8448;
const ROOT_DIR = process.cwd();
const APP_NAME = "LoreReactor";
const LOCAL_MODEL_BACKENDS_PATH = 'local_model_backends';
const USER_FILES_DIR = path.resolve(ROOT_DIR, 'user_data', 'files');

// ── Platform helpers ────────────────────────────────────────────────
const IS_WINDOWS = process.platform === 'win32';
const IS_MACOS   = process.platform === 'darwin';

function isTrueAbsolutePath(inputPath: string): boolean {
  if (IS_WINDOWS) {
    return /^[a-zA-Z]:[\\/]/.test(inputPath) || inputPath.startsWith('\\\\');
  }
  return path.isAbsolute(inputPath);
}

/**
 * Resolve relative file paths for frontend/tool read & write operations
 * to LoreReactor/user_data/files while preserving explicit OS absolute paths
 * and avoiding duplicate user_data/files prefixes.
 */
function resolveUserFilePath(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (!trimmed || trimmed === '.') return USER_FILES_DIR;

  const normalizedSlashes = trimmed.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const strippedLeadingSlash = normalizedSlashes.replace(/^\/+/, '');

  if (
    strippedLeadingSlash === 'LoreReactor/user_data/files' ||
    strippedLeadingSlash.startsWith('LoreReactor/user_data/files/')
  ) {
    const subPath = strippedLeadingSlash.slice('LoreReactor/user_data/files'.length).replace(/^\/+/, '');
    return subPath ? path.resolve(USER_FILES_DIR, subPath) : USER_FILES_DIR;
  }

  if (
    strippedLeadingSlash === 'user_data/files' ||
    strippedLeadingSlash.startsWith('user_data/files/')
  ) {
    const subPath = strippedLeadingSlash.slice('user_data/files'.length).replace(/^\/+/, '');
    return subPath ? path.resolve(USER_FILES_DIR, subPath) : USER_FILES_DIR;
  }

  if (isTrueAbsolutePath(trimmed)) {
    return path.resolve(trimmed);
  }

  const cleanRelative = trimmed.replace(/^[\\/]+/, '');
  return path.resolve(USER_FILES_DIR, cleanRelative);
}

/** Append .exe on Windows, nothing on Linux/macOS */
function bin(name: string): string {
  return IS_WINDOWS ? `${name}.exe` : name;
}

/** Check if ffmpeg is available on system PATH */
function isFfmpegAvailable(): boolean {
  try {
    execSync('ffmpeg -version', { stdio: 'pipe', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve a Python interpreter path inside a backend directory.
 * Checks root and venv subdirectories.
 */
function pythonBin(backendDir: string): string {
  const direct = path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, backendDir, bin('python'));
  if (fs.existsSync(direct)) return direct;

  const venvScript = IS_WINDOWS
    ? path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, backendDir, 'venv', 'Scripts', 'python.exe')
    : path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, backendDir, 'venv', 'bin', 'python');
  if (fs.existsSync(venvScript)) return venvScript;

  return direct;
}

/**
 * Resolve an executable script path inside a backend directory or its Python venv.
 */
function venvBin(backendDir: string, executableName: string): string {
  const direct = path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, backendDir, bin(executableName));
  if (fs.existsSync(direct)) return direct;

  const venvScript = IS_WINDOWS
    ? path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, backendDir, 'venv', 'Scripts', bin(executableName))
    : path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, backendDir, 'venv', 'bin', executableName);
  if (fs.existsSync(venvScript)) return venvScript;

  return direct;
}

/**
 * Check if a string looks like a Hugging Face repo ID (e.g., "ggml-org/Qwen3-TTS-12Hz-1.7B-Base-GGUF:Q4_K_M")
 */
function isHuggingFaceRepoSlug(input: string): boolean {
  if (!input || fs.existsSync(input)) return false;
  if (/\.gguf$/i.test(input)) return false;
  return /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?::[a-zA-Z0-9_.-]+)?$/.test(input.trim());
}

type ModelCategory = 'languageModel' | 'image' | 'video' | 'decisionModel' | 'textToSpeechModel' | 'speechToTextModel';

type LocalBackend =
  | 'Llama.cpp'
  | 'Transformers'
  | 'ExLlamaV3'
  | 'ExLlamaV3 HF'
  | 'ExLlamaV2'
  | 'Ollama'
  | 'vLLM'
  | 'SGLang'
  | 'LocalAI'
  | 'mistral.rs'
  | 'stable-diffusion.cpp'
  | 'Ollaya'
  | 'Flide'
  | 'Laya'
  | 'whisper.cpp'
  | 'sherpa-onnx';

interface BackendConfig {
  binaryPath: string;
  buildArgs: (modelPath: string, port: number, extraArgs: string[]) => string[];
  healthUrl: (port: number) => string;
  cwd?: string;
  logLabel: string;
  readyPattern?: RegExp;
  envOverrides?: (port: number, modelPath: string) => Record<string, string>;
  modelNameNotPath?: boolean;
  optionalModelPath?: boolean;
  readyTimeoutMs?: number;
  categories: ModelCategory[];
}

const BACKEND_CONFIGS: Record<LocalBackend, BackendConfig> = {
  'Llama.cpp': {
    binaryPath: path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'llama', bin('llama-server')),
    buildArgs: (modelPath, port, extraArgs) => {
      const useHfFlag = isHuggingFaceRepoSlug(modelPath);
      const modelFlags = modelPath ? [useHfFlag ? '-hf' : '-m', modelPath] : [];
      return [
        ...modelFlags, '--port', port.toString(), '--host', '0.0.0.0', ...extraArgs,
      ];
    },
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'llama'),
    logLabel: 'LLAMA',
    readyPattern: /HTTP server listening/i,
    readyTimeoutMs: 180000,
    categories: ['languageModel', 'decisionModel', 'textToSpeechModel'],
  },
  'Transformers': {
    binaryPath: venvBin('transformers', 'transformers'),
    buildArgs: (modelPath, port, extraArgs) => [
      'serve',
      ...(modelPath ? ['--force-model', modelPath] : []),
      '--enable-cors',
      '--port', port.toString(),
      '--host', '0.0.0.0',
      ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'transformers'),
    logLabel: 'TRF',
    readyPattern: /Uvicorn running|Application startup complete|listening on/i,
    modelNameNotPath: true,
    optionalModelPath: true,
    readyTimeoutMs: 300000,
    categories: ['languageModel', 'decisionModel', 'speechToTextModel'],
  },
  'ExLlamaV3': {
    binaryPath: pythonBin('exllamav3'),
    buildArgs: (modelPath, port, extraArgs) => [
      'start.py', '--model-dir', modelPath, '--port', port.toString(), '--host', '0.0.0.0', ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/v1/models`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'exllamav3'),
    logLabel: 'EXLV3',
    readyPattern: /Uvicorn running/i,
    readyTimeoutMs: 180000,
    categories: ['languageModel', 'decisionModel'],
  },
  'ExLlamaV3 HF': {
    binaryPath: pythonBin('exllamav3_hf'),
    buildArgs: (modelPath, port, extraArgs) => [
      'start.py', '--model-dir', modelPath, '--port', port.toString(), '--host', '0.0.0.0', '--hf-model', ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/v1/models`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'exllamav3_hf'),
    logLabel: 'EXLV3HF',
    readyPattern: /Uvicorn running/i,
    modelNameNotPath: true,
    readyTimeoutMs: 300000,
    categories: ['languageModel', 'decisionModel'],
  },
  'ExLlamaV2': {
    binaryPath: pythonBin('exllamav2'),
    buildArgs: (modelPath, port, extraArgs) => [
      'start.py', '--model-dir', modelPath, '--port', port.toString(), '--host', '0.0.0.0', ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/v1/models`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'exllamav2'),
    logLabel: 'EXLV2',
    readyPattern: /Uvicorn running/i,
    readyTimeoutMs: 180000,
    categories: ['languageModel', 'decisionModel'],
  },
  'Ollama': {
    binaryPath: path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'ollama', 'bin', bin('ollama')),
    buildArgs: (_modelPath, _port, _extraArgs) => ['serve'],
    healthUrl: (port) => `http://127.0.0.1:${port}/`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'ollama'),
    logLabel: 'OLLAMA',
    readyPattern: /listening on/i,
    envOverrides: (port) => ({ OLLAMA_HOST: `0.0.0.0:${port}` }),
    modelNameNotPath: true,
    optionalModelPath: true,
    categories: ['languageModel', 'decisionModel', 'speechToTextModel'],
  },
  'vLLM': {
    binaryPath: pythonBin('vllm'),
    buildArgs: (modelPath, port, extraArgs) => [
      '-m', 'vllm.entrypoints.openai.api_server',
      '--model', modelPath, '--port', port.toString(), '--host', '0.0.0.0', ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'vllm'),
    logLabel: 'VLLM',
    readyPattern: /Application startup complete/i,
    modelNameNotPath: true,
    readyTimeoutMs: 300000,
    categories: ['languageModel', 'decisionModel', 'speechToTextModel', 'textToSpeechModel'],
  },
  'SGLang': {
    binaryPath: pythonBin('sglang'),
    buildArgs: (modelPath, port, extraArgs) => [
      '-m', 'sglang.launch_server',
      '--model-path', modelPath, '--port', port.toString(), '--host', '0.0.0.0', ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'sglang'),
    logLabel: 'SGLANG',
    readyPattern: /The server is fired up and ready/i,
    modelNameNotPath: true,
    readyTimeoutMs: 300000,
    categories: ['languageModel', 'decisionModel'],
  },
  'LocalAI': {
    binaryPath: path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'localai', bin('local-ai')),
    buildArgs: (_modelPath, port, extraArgs) => [
      '--address', `0.0.0.0:${port}`, ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/readyz`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'localai'),
    logLabel: 'LOCAI',
    readyPattern: /LocalAI is ready|listening on/i,
    modelNameNotPath: true,
    optionalModelPath: true,
    categories: ['languageModel', 'decisionModel', 'textToSpeechModel', 'speechToTextModel', 'image', 'video'],
  },
  'mistral.rs': {
    binaryPath: path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'mistral-rs', bin('mistralrs-server')),
    buildArgs: (modelPath, port, extraArgs) => [
      '--model-id', modelPath, '--port', port.toString(), '--host', '0.0.0.0', ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/v1/models`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'mistral-rs'),
    logLabel: 'MRSSV',
    readyPattern: /Started HTTP server/i,
    modelNameNotPath: true,
    readyTimeoutMs: 300000,
    categories: ['languageModel', 'decisionModel'],
  },
  'stable-diffusion.cpp': {
    binaryPath: path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'stable-diffusion.cpp', bin('sd-server')),
    buildArgs: (modelPath, port, extraArgs) => [
      '-m', modelPath, '--listen-ip', '0.0.0.0', '--listen-port', port.toString(), ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'stable-diffusion.cpp'),
    logLabel: 'SD-CPP',
    readyPattern: /listening on/i,
    categories: ['image', 'video'],
  },
  'Ollaya': {
    binaryPath: path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'ollaya', bin('ollaya')),
    buildArgs: (_modelPath, _port, extraArgs) => ['serve', ...extraArgs],
    healthUrl: (port) => `http://127.0.0.1:${port}/api/ready`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'ollaya'),
    logLabel: 'OLLAYA',
    readyPattern: /listening on/i,
    envOverrides: (port) => ({ OLLAYA_HOST: `0.0.0.0:${port}` }),
    modelNameNotPath: true,
    optionalModelPath: true,
    readyTimeoutMs: 180000,
    categories: ['decisionModel'],
  },
  'Flide': {
    binaryPath: venvBin('flide', 'flide'),
    buildArgs: (modelPath, port, extraArgs) => [
      'serve', '--model', modelPath, '--port', port.toString(), '--host', '0.0.0.0', ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'flide'),
    logLabel: 'FLIDE',
    readyPattern: /Uvicorn running|Application startup complete|listening on/i,
    modelNameNotPath: true,
    readyTimeoutMs: 300000,
    categories: ['decisionModel'],
  },
  'Laya': {
    binaryPath: venvBin('laya', 'laya-serve'),
    buildArgs: (_modelPath, _port, extraArgs) => [...extraArgs],
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'laya'),
    logLabel: 'LAYA',
    readyPattern: /Uvicorn running|Application startup complete/i,
    envOverrides: (port, modelPath) => ({
      LAYA_HOST: '0.0.0.0',
      LAYA_PORT: port.toString(),
      ...(modelPath ? { LAYA_MODELS: modelPath } : {}),
    }),
    modelNameNotPath: true,
    optionalModelPath: true,
    readyTimeoutMs: 300000,
    categories: ['decisionModel'],
  },
  'whisper.cpp': {
    binaryPath: path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'whisper.cpp', bin('whisper-server')),
    buildArgs: (modelPath, port, extraArgs) => [
      '-m', modelPath,
      '--port', port.toString(),
      '--host', '0.0.0.0',
      '--inference-path', '/v1/audio/transcriptions',
      ...(isFfmpegAvailable() ? ['--convert'] : []),
      ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'whisper.cpp'),
    logLabel: 'WHISPER',
    readyPattern: /whisper server listening/i,
    categories: ['speechToTextModel'],
  },
  'sherpa-onnx': {
    binaryPath: pythonBin('sherpa-onnx'),
    buildArgs: (modelPath, port, extraArgs) => [
      'start.py',
      ...(modelPath ? ['--model-dir', modelPath] : []),
      '--port', port.toString(),
      '--host', '0.0.0.0',
      ...extraArgs,
    ],
    healthUrl: (port) => `http://127.0.0.1:${port}/health`,
    cwd: path.join(LOCAL_MODEL_BACKENDS_PATH, 'sherpa-onnx'),
    logLabel: 'SHERPA',
    readyPattern: /Uvicorn running|Application startup complete/i,
    modelNameNotPath: true,
    optionalModelPath: true,
    readyTimeoutMs: 300000,
    categories: ['speechToTextModel', 'textToSpeechModel'],
  },
};

interface ModelInstance {
  id: string;
  process: ChildProcess;
  port: number;
  status: 'starting' | 'ready' | 'error';
  modelPath: string;
  backend: LocalBackend;
  category: ModelCategory;
  startTime: number;
}

const activeModels: Map<string, ModelInstance> = new Map();

const Colors = {
  Reset: "\x1b[0m", Bright: "\x1b[1m", Dim: "\x1b[2m",
  FgBlue: "\x1b[34m", FgGreen: "\x1b[32m", FgRed: "\x1b[31m",
  FgYellow: "\x1b[33m", FgCyan: "\x1b[36m", FgMagenta: "\x1b[35m", FgWhite: "\x1b[37m",
  BgBlue: "\x1b[44m", BgWhite: "\x1b[47m",
};

const log = {
  info: (msg: string) => console.log(`${Colors.FgBlue}[INFO]${Colors.Reset} ${msg}`),
  success: (msg: string) => console.log(`${Colors.FgGreen}[OK]${Colors.Reset} ${msg}`),
  warn: (msg: string) => console.log(`${Colors.FgYellow}[WARN]${Colors.Reset} ${msg}`),
  error: (msg: string) => console.log(`${Colors.FgRed}[ERROR]${Colors.Reset} ${msg}`),
  req: (method: string, url: string) => console.log(`${Colors.Dim}${Colors.FgCyan}↙ ${method}${Colors.Reset} ${url}`),
  reqError: (method: string, url: string, status: number) => console.log(`${Colors.FgRed}✗ ${method}${Colors.Reset} ${url} ${Colors.FgRed}→ ${status}${Colors.Reset}`),
  backend: (label: string, msg: string) => console.log(`${Colors.FgMagenta}[${label}]${Colors.Reset} ${msg}`),
};

app.use(cors({ origin: '*', credentials: true }));

app.use((_req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});

app.use(express.json({ limit: '50mb' }));

// ─── Instant /ping Endpoint ───
app.get('/ping', (_req, res) => {
  res.json({ status: 'ok', server: APP_NAME, timestamp: Date.now() });
});

// ─── Real-Time Notifications & SSE Dispatcher (/language_models/notify) ─
export interface BackendInstallNotification {
  backend: string;
  status: 'idle' | 'downloading' | 'extracting' | 'installing' | 'ready' | 'error';
  percent: number;
  message: string;
  timestamp: number;
}

const activeNotifications: Map<string, BackendInstallNotification> = new Map();
const notifySseClients: Set<express.Response> = new Set();

function broadcastNotify(
  backend: string,
  status: BackendInstallNotification['status'],
  percent: number,
  message: string
) {
  const notification: BackendInstallNotification = {
    backend,
    status,
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    message,
    timestamp: Date.now(),
  };

  activeNotifications.set(backend, notification);
  log.info(`[Notify:${backend}] (${notification.percent}%) ${message}`);

  const payload = `data: ${JSON.stringify(notification)}\n\n`;
  for (const client of notifySseClients) {
    try {
      client.write(payload);
    } catch {
      notifySseClients.delete(client);
    }
  }
}

app.get('/language_models/notify', (req, res) => {
  if (req.headers.accept?.includes('text/event-stream')) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    notifySseClients.add(res);

    for (const notif of activeNotifications.values()) {
      res.write(`data: ${JSON.stringify(notif)}\n\n`);
    }

    req.on('close', () => notifySseClients.delete(res));
  } else {
    res.json({
      success: true,
      notifications: Array.from(activeNotifications.values()),
    });
  }
});

app.post('/language_models/notify', (req, res) => {
  const { backend = 'General', status = 'downloading', percent = 0, message = '' } = req.body;
  broadcastNotify(backend, status, percent, message);
  res.json({ success: true });
});

// ─── Real-Time File Sync SSE Dispatcher (/sync) ─────────────
const syncSseClients: Set<express.Response> = new Set();

function broadcastSyncChange(method: string, path: string, clientId?: string) {
  const payload = `data: ${JSON.stringify({ method, path, clientId, timestamp: Date.now() })}\n\n`;
  for (const clientRes of syncSseClients) {
    try {
      clientRes.write(payload);
    } catch {
      syncSseClients.delete(clientRes);
    }
  }
}

app.get('/sync', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  syncSseClients.add(res);

  const ping = setInterval(() => res.write(':ping\n\n'), 15000);
  req.on('close', () => {
    clearInterval(ping);
    syncSseClients.delete(res);
  });
});

// ─── Automated On-Demand Installer Utilities ────────────────────────
const cancelledInstalls = new Set<string>();

function ensureDirectory(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function getDetectedCudaVersion(): { major: number; minor: number } | null {
  try {
    const raw = execSync('nvidia-smi', { stdio: 'pipe', timeout: 3000, encoding: 'utf-8' });
    // Matches both "CUDA Version: 12.4" and newer "CUDA UMD Version: 13.3"
    const match = raw.match(/CUDA(?:\s+UMD)?\s+Version:\s*(\d+)\.(\d+)/i);
    if (match) {
      return {
        major: Number.parseInt(match[1], 10),
        minor: Number.parseInt(match[2], 10),
      };
    }
  } catch {}
  try {
    const raw = execSync('nvcc --version', { stdio: 'pipe', timeout: 3000, encoding: 'utf-8' });
    const match = raw.match(/release\s+(\d+)\.(\d+)/i);
    if (match) {
      return {
        major: Number.parseInt(match[1], 10),
        minor: Number.parseInt(match[2], 10),
      };
    }
  } catch {}
  return null;
}

function getCudaExtra(): string {
  const cuda = getDetectedCudaVersion();
  if (cuda && cuda.major >= 13) return 'cu13';
  return 'cu12';
}

async function fetchGithubRelease(repo: string, tag?: string): Promise<any> {
  const headers: Record<string, string> = {
    'User-Agent': 'LoreReactor/1.0',
    'Accept': 'application/vnd.github+json',
  };
  if (process.env.GITHUB_TOKEN) {
    headers['Authorization'] = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const urls = tag
    ? [
        `${GITHUB_API.REPOS_BASE_URL}/${repo}/releases/tags/${tag}`,
        `${GITHUB_API.REPOS_BASE_URL}/${repo}/releases/latest`,
      ]
    : [
        `${GITHUB_API.REPOS_BASE_URL}/${repo}/releases/latest`,
        `${GITHUB_API.REPOS_BASE_URL}/${repo}/releases?per_page=5`,
      ];

  for (const url of urls) {
    try {
      const res = await fetch(url, { headers });
      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data)) {
        const validRelease = data.find((r: any) => Array.isArray(r.assets) && r.assets.length > 0);
        if (validRelease) return validRelease;
      } else if (data && Array.isArray(data.assets) && data.assets.length > 0) {
        return data;
      }
    } catch {}
  }

  throw new Error(`Could not fetch valid GitHub release with assets for ${repo}`);
}

function selectBestReleaseAsset(
  assets: any[],
  hw: HardwareProfile,
  options: {
    excludePatterns?: RegExp[];
    requirePrefix?: RegExp;
    allowRawBinary?: boolean;
  } = {}
): any | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;

  const candidates: { asset: any; score: number }[] = [];

  for (const asset of assets) {
    const name = String(asset.name || '').toLowerCase();
    if (!name || !asset.browser_download_url) continue;

    if (/(sha256|sha512|md5|sig|asc|key|txt|deb|rpm|apk|msi|pkg|dmg)$/i.test(name)) continue;
    if (options.excludePatterns?.some((rx) => rx.test(name))) continue;
    if (options.requirePrefix && !options.requirePrefix.test(name)) continue;

    const isStandardArchive = /\.(zip|tar\.gz|tgz|tar\.xz|tar\.bz2)$/i.test(name);
    const isZstArchive = /\.tar\.zst$/i.test(name);
    const isArchive = isStandardArchive || isZstArchive;
    const isExe = /\.exe$/i.test(name);
    if (!isArchive && !isExe && !options.allowRawBinary) continue;

    const mentionsWin = /(win|windows|msvc)/i.test(name);
    const mentionsMac = /(mac|macos|darwin|apple|osx)/i.test(name);
    const mentionsLinux = /(linux|ubuntu|debian|centos|glibc|musl)/i.test(name);

    if (hw.os === 'windows' && (!mentionsWin || mentionsMac || mentionsLinux)) continue;
    if (hw.os === 'macos' && (!mentionsMac || mentionsWin || mentionsLinux)) continue;
    if (hw.os === 'linux' && (!mentionsLinux || mentionsWin || mentionsMac)) continue;

    const mentionsArm = /(arm64|aarch64)/i.test(name);
    const mentionsX64 = /(x64|x86_64|amd64|win64)/i.test(name);
    const mentionsX86 = /(win32|i386|i686|x86(?!_64))/i.test(name);
    const mentionsUniversal = /universal/i.test(name);

    if (mentionsX86 && !mentionsX64) continue;
    if (hw.arch === 'arm64' && mentionsX64 && !mentionsArm && !mentionsUniversal) continue;
    if (hw.arch === 'x64' && mentionsArm && !mentionsX64 && !mentionsUniversal) continue;

    let score = isZstArchive ? 90 : 100;
    if (hw.arch === 'arm64' && mentionsArm) score += 30;
    else if (hw.arch === 'x64' && mentionsX64) score += 30;
    else if (mentionsUniversal) score += 20;

    const isCuda = /(cuda|cublas|cu1[123])/i.test(name);
    const isVulkan = /vulkan/i.test(name);
    const isRocm = /(rocm|hip|hipblas)/i.test(name);
    const isSycl = /(sycl|oneapi|opencl)/i.test(name);
    const isMetal = /(metal|mlx)/i.test(name);

    if (hw.os === 'macos') {
      if (isMetal) score += 60;
      if (isCuda || isRocm || isSycl) continue;
    } else if (hw.gpuVendor === 'nvidia') {
      if (isCuda) {
        score += 100;
        const assetCudaMatch = name.match(/(?:cuda-|cu)(\d+)(?:\.(\d+))?/i);
        if (assetCudaMatch && hw.cudaMajor !== null) {
          const assetMajor = Number.parseInt(assetCudaMatch[1], 10);
          const assetMinor = assetCudaMatch[2] ? Number.parseInt(assetCudaMatch[2], 10) : 0;
          const driverVersion = hw.cudaMajor + (hw.cudaMinor ?? 0) / 10;
          const assetVersion  = assetMajor + assetMinor / 10;
          if (assetVersion > driverVersion) {
            // Skip CUDA builds that require a newer driver than installed (e.g. 13.5 > 13.3)
            continue;
          }
          score += Math.round(assetVersion * 3);
        } else if (/cu12|cuda-12|12\./i.test(name)) {
          score += 35;
        }
      } else if (isVulkan) {
        score += 50;
      } else if (isRocm || isSycl) {
        continue;
      }
    } else if (hw.gpuVendor === 'amd') {
      if (isCuda || isSycl) continue;
      if (hw.os === 'linux' && isRocm) score += 90;
      else if (isVulkan) score += 85;
      else if (isRocm) score += 60;
    } else if (hw.gpuVendor === 'intel') {
      if (isCuda || isRocm) continue;
      if (isVulkan) score += 85;
      else if (isSycl) score += 80;
    } else {
      if (isCuda || isRocm || isSycl) continue;
      if (isVulkan) score += 20;
    }

    if (/avx512/i.test(name)) {
      if (!hw.cpuFlags.avx512) continue;
      score += 25;
    } else if (/avx2/i.test(name)) {
      if (!hw.cpuFlags.avx2) continue;
      score += 20;
    } else if (/avx(?!2|512)/i.test(name)) {
      if (!hw.cpuFlags.avx) continue;
      score += 15;
    } else if (/noavx|basic|sse/i.test(name)) {
      score += 5;
    }

    candidates.push({ asset, score });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].asset;
}

function findOllayaBinary(): string | null {
  const home = os.homedir();
  const candidates = IS_WINDOWS
    ? [
        path.join(home, '.ollaya', 'bin', 'ollaya.exe'),
        path.join(home, 'AppData', 'Local', 'Programs', 'Ollaya', 'ollaya.exe'),
        path.join(home, 'AppData', 'Local', 'Ollaya', 'ollaya.exe'),
      ]
    : [
        path.join(home, '.ollaya', 'bin', 'ollaya'),
        path.join(home, '.local', 'bin', 'ollaya'),
        '/usr/local/bin/ollaya',
        '/usr/bin/ollaya',
        '/opt/homebrew/bin/ollaya',
      ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  onProgress?: (loaded: number, total: number) => void,
  backendName?: string
): Promise<void> {
  const res = await fetch(url, { headers: { 'User-Agent': 'LoreReactor/1.0' }, redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download from ${url}: HTTP ${res.status}`);
  }

  const total = Number(res.headers.get('content-length')) || 0;
  let loaded = 0;

  const fileStream = fs.createWriteStream(destPath);
  const reader = res.body.getReader();

  while (true) {
    if (backendName && cancelledInstalls.has(backendName)) {
      reader.cancel();
      fileStream.close();
      try { fs.unlinkSync(destPath); } catch {}
      throw new Error(`Download cancelled for ${backendName}`);
    }

    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      loaded += value.length;
      fileStream.write(Buffer.from(value));
      if (onProgress && total > 0) {
        onProgress(loaded, total);
      }
    }
  }

  await new Promise<void>((resolve, reject) => {
    fileStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
  });
}

function extractArchive(archivePath: string, destDir: string): void {
  ensureDirectory(destDir);
  const lower = archivePath.toLowerCase();

  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
    execSync(`tar -xzf "${archivePath}" -C "${destDir}"`, { stdio: 'pipe' });
  } else if (lower.endsWith('.tar.xz') || lower.endsWith('.tar.bz2')) {
    execSync(`tar -xf "${archivePath}" -C "${destDir}"`, { stdio: 'pipe' });
  } else if (lower.endsWith('.tar.zst')) {
    try {
      execSync(`tar --zstd -xf "${archivePath}" -C "${destDir}"`, { stdio: 'pipe' });
    } catch {
      execSync(`zstd -d -c "${archivePath}" | tar -xf - -C "${destDir}"`, { stdio: 'pipe' });
    }
  } else if (lower.endsWith('.zip')) {
    if (IS_WINDOWS) {
      try {
        execSync(`tar -xf "${archivePath}" -C "${destDir}"`, { stdio: 'pipe' });
      } catch {
        execSync(`powershell -NoProfile -Command "Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${destDir}' -Force"`, { stdio: 'pipe' });
      }
    } else {
      try {
        execSync(`unzip -o "${archivePath}" -d "${destDir}"`, { stdio: 'pipe' });
      } catch {
        execSync(`tar -xf "${archivePath}" -C "${destDir}"`, { stdio: 'pipe' });
      }
    }
  }
}

function hoistBinaryIfExists(
  searchDir: string,
  binaryName: string,
  targetDest: string,
  fallbackNames: string[] = []
): boolean {
  const targetDir = path.dirname(targetDest);
  ensureDirectory(targetDir);
  const candidatesToMatch = [binaryName, ...fallbackNames].map((n) => n.toLowerCase());
  let matchedFilePath: string | null = null;

  function walk(currentDir: string): void {
    if (matchedFilePath) return;
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        if (matchedFilePath) return;
      } else {
        const lowerName = entry.name.toLowerCase();
        if (candidatesToMatch.includes(lowerName)) {
          matchedFilePath = fullPath;
          return;
        }
      }
    }
  }

  walk(searchDir);

  if (!matchedFilePath) return fs.existsSync(targetDest);

  const sourceDir = path.dirname(matchedFilePath);
  if (path.resolve(sourceDir) !== path.resolve(targetDir)) {
    const siblingEntries = fs.readdirSync(sourceDir, { withFileTypes: true });
    for (const sibling of siblingEntries) {
      if (!sibling.isFile()) continue;
      const ext = path.extname(sibling.name).toLowerCase();
      const isSharedLibOrBin =
        ext === '.dll' ||
        ext === '.so' ||
        ext === '.dylib' ||
        ext === '.metal' ||
        ext === '.exe' ||
        sibling.name.includes('.so.') ||
        sibling.name.startsWith('llama-') ||
        sibling.name.startsWith('whisper') ||
        sibling.name.startsWith('ggml') ||
        sibling.name.startsWith('mtmd') ||
        sibling.name.startsWith('ollaya') ||
        sibling.name.startsWith('sd');
      if (isSharedLibOrBin) {
        const srcSibling = path.join(sourceDir, sibling.name);
        const dstSibling = path.join(targetDir, sibling.name);
        if (path.resolve(srcSibling) !== path.resolve(dstSibling) && !fs.existsSync(dstSibling)) {
          try {
            fs.copyFileSync(srcSibling, dstSibling);
            if (!IS_WINDOWS) fs.chmodSync(dstSibling, 0o755);
          } catch {}
        }
      }
    }
  }

  if (path.resolve(matchedFilePath) !== path.resolve(targetDest)) {
    fs.copyFileSync(matchedFilePath, targetDest);
  }
  if (!IS_WINDOWS && fs.existsSync(targetDest)) {
    fs.chmodSync(targetDest, 0o755);
  }
  return true;
}

async function ensureUv(): Promise<string> {
  const uvDir = path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH, 'tools', 'uv');
  const uvBinary = path.join(uvDir, bin('uv'));
  if (fs.existsSync(uvBinary)) return uvBinary;

  broadcastNotify('uv', 'downloading', 10, 'Bootstrapping standalone Python manager (uv)...');
  ensureDirectory(uvDir);

  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  let asset = '';
  if (IS_WINDOWS) {
    asset = DIRECT_DOWNLOADS.UV.WINDOWS;
  } else if (IS_MACOS) {
    asset = arch === 'aarch64' ? DIRECT_DOWNLOADS.UV.MACOS_ARM : DIRECT_DOWNLOADS.UV.MACOS_X64;
  } else {
    asset = arch === 'aarch64' ? DIRECT_DOWNLOADS.UV.LINUX_ARM : DIRECT_DOWNLOADS.UV.LINUX_X64;
  }

  const uvUrl = `${DIRECT_DOWNLOADS.UV.BASE_URL}/${asset}`;
  const tempArchive = path.join(uvDir, `uv_archive${asset.endsWith('.tar.gz') ? '.tar.gz' : path.extname(asset)}`);

  await downloadFileWithProgress(uvUrl, tempArchive, (loaded, total) => {
    const pct = Math.round((loaded / total) * 100);
    broadcastNotify('uv', 'downloading', pct, `Downloading uv installer: ${pct}%`);
  }, 'uv');

  broadcastNotify('uv', 'extracting', 90, 'Extracting uv standalone binary...');
  extractArchive(tempArchive, uvDir);
  try { fs.unlinkSync(tempArchive); } catch {}
  hoistBinaryIfExists(uvDir, bin('uv'), uvBinary);

  broadcastNotify('uv', 'ready', 100, 'Standalone Python manager initialized.');
  return uvBinary;
}

function syncVenvPythonConfig(backend: LocalBackend, destDir: string, updateBinaryPath = true): string {
  const venvPy = IS_WINDOWS
    ? path.join(destDir, 'venv', 'Scripts', 'python.exe')
    : path.join(destDir, 'venv', 'bin', 'python');
  if (updateBinaryPath && fs.existsSync(venvPy)) {
    BACKEND_CONFIGS[backend].binaryPath = venvPy;
  }
  return venvPy;
}

function syncVenvExecutableConfig(backend: LocalBackend, destDir: string, executableName: string): string {
  const venvExec = IS_WINDOWS
    ? path.join(destDir, 'venv', 'Scripts', bin(executableName))
    : path.join(destDir, 'venv', 'bin', executableName);
  if (fs.existsSync(venvExec)) {
    BACKEND_CONFIGS[backend].binaryPath = venvExec;
  }
  return venvExec;
}

/**
 * Self-contained MIT FastAPI/Uvicorn OpenAI-compatible server for ExLlamaV2 (no AGPL-3.0 TabbyAPI).
 */
const EXLLAMAV2_START_PY = [
  '# MIT Licensed OpenAI-compatible wrapper for turboderp-org/exllamav2 (MIT)',
  'import argparse, asyncio, json, time, uuid, os',
  'from typing import List, Optional, Union',
  'from fastapi import FastAPI, HTTPException',
  'from fastapi.responses import StreamingResponse',
  'from pydantic import BaseModel',
  'import uvicorn',
  'from exllamav2 import ExLlamaV2, ExLlamaV2Config, ExLlamaV2Cache, ExLlamaV2Tokenizer',
  'from exllamav2.generator import ExLlamaV2DynamicGenerator, ExLlamaV2DynamicJobAsync, ExLlamaV2Sampler',
  '',
  'parser = argparse.ArgumentParser()',
  'parser.add_argument("--model-dir", required=True)',
  'parser.add_argument("--host", default="0.0.0.0")',
  'parser.add_argument("--port", type=int, default=5000)',
  'parser.add_argument("--max-seq-len", type=int, default=8192)',
  'args, _ = parser.parse_known_args()',
  '',
  'model_dir = args.model_dir',
  'if not os.path.isdir(model_dir):',
  '    from huggingface_hub import snapshot_download',
  '    model_dir = snapshot_download(model_dir)',
  '',
  'config = ExLlamaV2Config(model_dir)',
  'config.max_seq_len = args.max_seq_len',
  'config.prepare()',
  'model = ExLlamaV2(config)',
  'cache = ExLlamaV2Cache(model, max_seq_len=args.max_seq_len, lazy=True)',
  'model.load_autosplit(cache)',
  'tokenizer = ExLlamaV2Tokenizer(config)',
  'generator = ExLlamaV2DynamicGenerator(model=model, cache=cache, tokenizer=tokenizer)',
  '',
  'hf_tokenizer = None',
  'try:',
  '    from transformers import AutoTokenizer',
  '    hf_tokenizer = AutoTokenizer.from_pretrained(model_dir)',
  'except Exception:',
  '    pass',
  '',
  'app = FastAPI()',
  '',
  'class ChatMessage(BaseModel):',
  '    role: str',
  '    content: Union[str, list]',
  '',
  'class ChatCompletionRequest(BaseModel):',
  '    model: Optional[str] = "default"',
  '    messages: List[ChatMessage]',
  '    temperature: Optional[float] = 0.7',
  '    top_p: Optional[float] = 0.9',
  '    top_k: Optional[int] = 40',
  '    max_tokens: Optional[int] = 512',
  '    stream: Optional[bool] = False',
  '    stop: Optional[Union[str, List[str]]] = None',
  '',
  'def format_prompt(messages: List[ChatMessage]) -> str:',
  '    normalized = []',
  '    for m in messages:',
  '        txt = m.content if isinstance(m.content, str) else "\\n".join(p.get("text", "") for p in m.content if isinstance(p, dict) and p.get("type") == "text")',
  '        normalized.append({"role": m.role, "content": txt})',
  '    if hf_tokenizer is not None and hasattr(hf_tokenizer, "apply_chat_template"):',
  '        try:',
  '            return hf_tokenizer.apply_chat_template(normalized, tokenize=False, add_generation_prompt=True)',
  '        except Exception:',
  '            pass',
  '    return "\\n".join(f"<|im_start|>{m[\'role\']}\\n{m[\'content\']}<|im_end|>" for m in normalized) + "\\n<|im_start|>assistant\\n"',
  '',
  'def make_settings(req: ChatCompletionRequest):',
  '    s = ExLlamaV2Sampler.Settings()',
  '    s.temperature = req.temperature if req.temperature is not None else 0.7',
  '    s.top_p = req.top_p if req.top_p is not None else 0.9',
  '    s.top_k = req.top_k if req.top_k is not None else 40',
  '    return s',
  '',
  '@app.get("/health")',
  'def health(): return {"status": "ok"}',
  '',
  '@app.get("/v1/models")',
  'def list_models():',
  '    return {"object": "list", "data": [{"id": os.path.basename(model_dir), "object": "model"}]}',
  '',
  '@app.post("/v1/chat/completions")',
  'async def chat_completions(req: ChatCompletionRequest):',
  '    prompt = format_prompt(req.messages)',
  '    input_ids = tokenizer.encode(prompt)',
  '    stops = [req.stop] if isinstance(req.stop, str) else (req.stop or [])',
  '    job = ExLlamaV2DynamicJobAsync(generator, input_ids=input_ids, gen_settings=make_settings(req), max_new_tokens=req.max_tokens or 512, stop_conditions=[tokenizer.eos_token_id] + stops)',
  '    cid = f"chatcmpl-{uuid.uuid4().hex[:12]}"',
  '    if req.stream:',
  '        async def event_stream():',
  '            async for res in job:',
  '                chunk_txt = res.get("text", "")',
  '                if chunk_txt:',
  '                    yield "data: " + json.dumps({"id": cid, "object": "chat.completion.chunk", "created": int(time.time()), "model": req.model, "choices": [{"index": 0, "delta": {"content": chunk_txt}, "finish_reason": None}]}) + "\\n\\n"',
  '                if res.get("eos", False):',
  '                    yield "data: " + json.dumps({"id": cid, "object": "chat.completion.chunk", "created": int(time.time()), "model": req.model, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}) + "\\n\\n"',
  '            yield "data: [DONE]\\n\\n"',
  '        return StreamingResponse(event_stream(), media_type="text/event-stream")',
  '    out = []',
  '    async for res in job:',
  '        out.append(res.get("text", ""))',
  '    return {"id": cid, "object": "chat.completion", "created": int(time.time()), "model": req.model, "choices": [{"index": 0, "message": {"role": "assistant", "content": "".join(out)}, "finish_reason": "stop"}]}',
  '',
  'if __name__ == "__main__":',
  '    uvicorn.run(app, host=args.host, port=args.port)',
  '',
].join('\n');

/**
 * Self-contained MIT FastAPI/Uvicorn OpenAI-compatible server for ExLlamaV3 (no AGPL-3.0 TabbyAPI).
 */
const EXLLAMAV3_START_PY = [
  '# MIT Licensed OpenAI-compatible wrapper for turboderp-org/exllamav3 (MIT)',
  'import argparse, json, time, uuid, os, threading',
  'from typing import List, Optional, Union',
  'from fastapi import FastAPI',
  'from fastapi.responses import StreamingResponse',
  'from pydantic import BaseModel',
  'import uvicorn',
  '',
  'parser = argparse.ArgumentParser()',
  'parser.add_argument("--model-dir", required=True)',
  'parser.add_argument("--host", default="0.0.0.0")',
  'parser.add_argument("--port", type=int, default=5000)',
  'parser.add_argument("--max-seq-len", type=int, default=16384)',
  'parser.add_argument("--hf-model", action="store_true")',
  'args, _ = parser.parse_known_args()',
  '',
  'model_dir = args.model_dir',
  'if not os.path.isdir(model_dir):',
  '    from huggingface_hub import snapshot_download',
  '    model_dir = snapshot_download(model_dir)',
  '',
  'use_exl3 = not args.hf_model or os.path.isfile(os.path.join(model_dir, "quantization_config.json"))',
  'gen_lock = threading.Lock()',
  'hf_tokenizer = None',
  'try:',
  '    from transformers import AutoTokenizer',
  '    hf_tokenizer = AutoTokenizer.from_pretrained(model_dir)',
  'except Exception:',
  '    pass',
  '',
  'if use_exl3:',
  '    from exllamav3 import Config, Model, Cache, Tokenizer, Generator, Job',
  '    from exllamav3.generator.sampler.presets import ComboSampler',
  '    cfg = Config.from_directory(model_dir)',
  '    model = Model.from_config(cfg)',
  '    cache = Cache(model, max_num_tokens=args.max_seq_len)',
  '    model.load()',
  '    tokenizer = Tokenizer.from_config(cfg)',
  '    generator = Generator(model=model, cache=cache, tokenizer=tokenizer)',
  'else:',
  '    import torch',
  '    from transformers import AutoModelForCausalLM, TextIteratorStreamer',
  '    if hf_tokenizer is None:',
  '        from transformers import AutoTokenizer',
  '        hf_tokenizer = AutoTokenizer.from_pretrained(model_dir)',
  '    hf_model = AutoModelForCausalLM.from_pretrained(model_dir, torch_dtype="auto", device_map="auto")',
  '',
  'app = FastAPI()',
  '',
  'class ChatMessage(BaseModel):',
  '    role: str',
  '    content: Union[str, list]',
  '',
  'class ChatCompletionRequest(BaseModel):',
  '    model: Optional[str] = "default"',
  '    messages: List[ChatMessage]',
  '    temperature: Optional[float] = 0.7',
  '    top_p: Optional[float] = 0.9',
  '    top_k: Optional[int] = 40',
  '    min_p: Optional[float] = 0.0',
  '    max_tokens: Optional[int] = 512',
  '    stream: Optional[bool] = False',
  '    stop: Optional[Union[str, List[str]]] = None',
  '',
  'def format_prompt(messages: List[ChatMessage]) -> str:',
  '    normalized = []',
  '    for m in messages:',
  '        txt = m.content if isinstance(m.content, str) else "\\n".join(p.get("text", "") for p in m.content if isinstance(p, dict) and p.get("type") == "text")',
  '        normalized.append({"role": m.role, "content": txt})',
  '    if hf_tokenizer is not None and hasattr(hf_tokenizer, "apply_chat_template"):',
  '        try:',
  '            return hf_tokenizer.apply_chat_template(normalized, tokenize=False, add_generation_prompt=True)',
  '        except Exception:',
  '            pass',
  '    return "\\n".join(f"<|im_start|>{m[\'role\']}\\n{m[\'content\']}<|im_end|>" for m in normalized) + "\\n<|im_start|>assistant\\n"',
  '',
  'def run_exl3_tokens(prompt: str, req: ChatCompletionRequest):',
  '    input_ids = tokenizer.encode(prompt)',
  '    stops = [req.stop] if isinstance(req.stop, str) else (req.stop or [])',
  '    try:',
  '        sampler = ComboSampler(temperature=req.temperature or 0.7, top_p=req.top_p or 0.9, top_k=req.top_k or 40, min_p=req.min_p or 0.0)',
  '    except Exception:',
  '        sampler = None',
  '    job_kwargs = {"input_ids": input_ids, "max_new_tokens": req.max_tokens or 512}',
  '    if sampler is not None:',
  '        job_kwargs["sampler"] = sampler',
  '    if stops:',
  '        job_kwargs["stop_conditions"] = stops',
  '    with gen_lock:',
  '        job = Job(**job_kwargs)',
  '        generator.enqueue(job)',
  '        while generator.num_remaining_jobs() > 0:',
  '            for r in generator.iterate():',
  '                txt = r.get("text", "")',
  '                if txt:',
  '                    yield txt',
  '                if r.get("eos", False):',
  '                    return',
  '',
  'def run_hf_tokens(prompt: str, req: ChatCompletionRequest):',
  '    inputs = hf_tokenizer(prompt, return_tensors="pt").to(hf_model.device)',
  '    streamer = TextIteratorStreamer(hf_tokenizer, skip_prompt=True, skip_special_tokens=True)',
  '    temp = req.temperature if req.temperature is not None else 0.7',
  '    kw = dict(**inputs, streamer=streamer, max_new_tokens=req.max_tokens or 512, do_sample=temp > 0)',
  '    if temp > 0:',
  '        kw["temperature"] = temp',
  '        kw["top_p"] = req.top_p if req.top_p is not None else 0.9',
  '    t = threading.Thread(target=hf_model.generate, kwargs=kw)',
  '    t.start()',
  '    for txt in streamer:',
  '        if txt:',
  '            yield txt',
  '    t.join()',
  '',
  '@app.get("/health")',
  'def health(): return {"status": "ok"}',
  '',
  '@app.get("/v1/models")',
  'def list_models():',
  '    return {"object": "list", "data": [{"id": os.path.basename(model_dir), "object": "model"}]}',
  '',
  '@app.post("/v1/chat/completions")',
  'def chat_completions(req: ChatCompletionRequest):',
  '    prompt = format_prompt(req.messages)',
  '    cid = f"chatcmpl-{uuid.uuid4().hex[:12]}"',
  '    token_iter = run_exl3_tokens(prompt, req) if use_exl3 else run_hf_tokens(prompt, req)',
  '    if req.stream:',
  '        def sse():',
  '            for tok in token_iter:',
  '                yield "data: " + json.dumps({"id": cid, "object": "chat.completion.chunk", "created": int(time.time()), "model": req.model, "choices": [{"index": 0, "delta": {"content": tok}, "finish_reason": None}]}) + "\\n\\n"',
  '            yield "data: " + json.dumps({"id": cid, "object": "chat.completion.chunk", "created": int(time.time()), "model": req.model, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}) + "\\n\\n"',
  '            yield "data: [DONE]\\n\\n"',
  '        return StreamingResponse(sse(), media_type="text/event-stream")',
  '    full = "".join(token_iter)',
  '    return {"id": cid, "object": "chat.completion", "created": int(time.time()), "model": req.model, "choices": [{"index": 0, "message": {"role": "assistant", "content": full}, "finish_reason": "stop"}]}',
  '',
  'if __name__ == "__main__":',
  '    uvicorn.run(app, host=args.host, port=args.port)',
  '',
].join('\n');

/**
 * Self-contained Apache-2.0 / MIT FastAPI OpenAI-compatible Audio Server for k2-fsa/sherpa-onnx.
 * Exposes POST /v1/audio/transcriptions (STT) and POST /v1/audio/speech (TTS).
 */
const SHERPA_ONNX_START_PY = [
  '# MIT/Apache-2.0 OpenAI-compatible Audio Server wrapping k2-fsa/sherpa-onnx (Apache-2.0)',
  'import argparse, io, os, tempfile, wave',
  'from typing import Optional',
  'import numpy as np',
  'import miniaudio',
  'import sherpa_onnx',
  'from fastapi import FastAPI, File, Form, HTTPException, UploadFile',
  'from fastapi.responses import Response',
  'from pydantic import BaseModel',
  'import uvicorn',
  '',
  'parser = argparse.ArgumentParser()',
  'parser.add_argument("--model-dir", default="")',
  'parser.add_argument("--host", default="0.0.0.0")',
  'parser.add_argument("--port", type=int, default=5000)',
  'parser.add_argument("--num-threads", type=int, default=4)',
  'args, _ = parser.parse_known_args()',
  '',
  'def resolve_dir(path_or_repo: str) -> str:',
  '    if not path_or_repo:',
  '        return ""',
  '    if os.path.exists(path_or_repo):',
  '        return path_or_repo',
  '    from huggingface_hub import snapshot_download',
  '    return snapshot_download(path_or_repo)',
  '',
  'def find_file(root: str, predicate):',
  '    for cur, _, files in os.walk(root):',
  '        for f in sorted(files):',
  '            full = os.path.join(cur, f)',
  '            if predicate(f.lower(), full):',
  '                return full',
  '    return ""',
  '',
  'def find_dir(root: str, target_name: str):',
  '    for cur, dirs, _ in os.walk(root):',
  '        if target_name in dirs:',
  '            return os.path.join(cur, target_name)',
  '    return ""',
  '',
  'recognizers = {}',
  'tts_engines = {}',
  '',
  'def load_stt(model_path: str):',
  '    if model_path in recognizers:',
  '        return recognizers[model_path]',
  '    d = resolve_dir(model_path)',
  '    tokens = find_file(d, lambda n, _: n.endswith("tokens.txt"))',
  '    encoder = find_file(d, lambda n, _: "encoder" in n and n.endswith(".onnx"))',
  '    decoder = find_file(d, lambda n, _: "decoder" in n and n.endswith(".onnx"))',
  '    joiner = find_file(d, lambda n, _: "joiner" in n and n.endswith(".onnx"))',
  '    single = find_file(d, lambda n, _: n in ("model.int8.onnx", "model.onnx")) or find_file(d, lambda n, _: n.endswith(".onnx"))',
  '    if encoder and decoder and joiner and tokens:',
  '        rec = sherpa_onnx.OfflineRecognizer.from_transducer(encoder=encoder, decoder=decoder, joiner=joiner, tokens=tokens, num_threads=args.num_threads)',
  '    elif encoder and decoder and tokens:',
  '        rec = sherpa_onnx.OfflineRecognizer.from_whisper(encoder=encoder, decoder=decoder, tokens=tokens, num_threads=args.num_threads)',
  '    elif single and tokens:',
  '        lower_d = d.lower()',
  '        if "paraformer" in lower_d:',
  '            rec = sherpa_onnx.OfflineRecognizer.from_paraformer(paraformer=single, tokens=tokens, num_threads=args.num_threads)',
  '        else:',
  '            rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(model=single, tokens=tokens, num_threads=args.num_threads)',
  '    else:',
  '        raise RuntimeError(f"Unsupported sherpa-onnx STT directory layout: {d}")',
  '    recognizers[model_path] = rec',
  '    return rec',
  '',
  'def load_tts(model_path: str):',
  '    if model_path in tts_engines:',
  '        return tts_engines[model_path]',
  '    d = resolve_dir(model_path)',
  '    tokens = find_file(d, lambda n, _: n.endswith("tokens.txt"))',
  '    voices = find_file(d, lambda n, _: n == "voices.bin")',
  '    lexicon = find_file(d, lambda n, _: "lexicon" in n and n.endswith(".txt"))',
  '    data_dir = find_dir(d, "espeak-ng-data")',
  '    model_onnx = find_file(d, lambda n, _: n in ("model.int8.onnx", "model.onnx")) or find_file(d, lambda n, _: n.endswith(".onnx"))',
  '    if voices and model_onnx and tokens:',
  '        cfg = sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(model=model_onnx, voices=voices, tokens=tokens, lexicon=lexicon, data_dir=data_dir), num_threads=args.num_threads))',
  '    elif model_onnx and tokens:',
  '        cfg = sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=model_onnx, lexicon=lexicon, tokens=tokens, data_dir=data_dir), num_threads=args.num_threads))',
  '    else:',
  '        raise RuntimeError(f"Unsupported sherpa-onnx TTS directory layout: {d}")',
  '    engine = sherpa_onnx.OfflineTts(cfg)',
  '    tts_engines[model_path] = engine',
  '    return engine',
  '',
  'default_model_dir = args.model_dir',
  'if default_model_dir:',
  '    try:',
  '        resolved = resolve_dir(default_model_dir)',
  '        if find_file(resolved, lambda n, _: n == "voices.bin"):',
  '            load_tts(default_model_dir)',
  '        elif find_file(resolved, lambda n, _: ("encoder" in n and n.endswith(".onnx")) or n.endswith("tokens.txt")):',
  '            try:',
  '                load_stt(default_model_dir)',
  '            except Exception:',
  '                load_tts(default_model_dir)',
  '    except Exception as e:',
  '        print(f"[sherpa-onnx] Startup preload deferred: {e}")',
  '',
  'app = FastAPI()',
  '',
  'class SpeechRequest(BaseModel):',
  '    model: Optional[str] = None',
  '    input: str',
  '    voice: Optional[str] = "0"',
  '    speed: Optional[float] = 1.0',
  '    response_format: Optional[str] = "wav"',
  '',
  '@app.get("/health")',
  'def health(): return {"status": "ok"}',
  '',
  '@app.get("/v1/models")',
  'def list_models():',
  '    ids = list(set(list(recognizers.keys()) + list(tts_engines.keys()) + ([default_model_dir] if default_model_dir else [])))',
  '    return {"object": "list", "data": [{"id": m, "object": "model"} for m in ids]}',
  '',
  '@app.post("/v1/audio/transcriptions")',
  'async def transcriptions(file: UploadFile = File(...), model: Optional[str] = Form(None), language: Optional[str] = Form(None)):',
  '    target = model or default_model_dir',
  '    if not target:',
  '        raise HTTPException(status_code=400, detail="Missing model path or repo ID")',
  '    rec = load_stt(target)',
  '    raw_bytes = await file.read()',
  '    suffix = os.path.splitext(file.filename or "audio.wav")[1] or ".wav"',
  '    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:',
  '        tmp.write(raw_bytes)',
  '        tmp_path = tmp.name',
  '    try:',
  '        decoded = miniaudio.decode_file(tmp_path, output_format=miniaudio.SampleFormat.FLOAT32, nchannels=1, sample_rate=16000)',
  '        samples = np.frombuffer(decoded.samples, dtype=np.float32)',
  '        stream = rec.create_stream()',
  '        stream.accept_waveform(16000, samples)',
  '        rec.decode_stream(stream)',
  '        return {"text": stream.result.text.strip()}',
  '    finally:',
  '        try: os.unlink(tmp_path)',
  '        except Exception: pass',
  '',
  '@app.post("/v1/audio/speech")',
  'def speech(req: SpeechRequest):',
  '    target = req.model or default_model_dir',
  '    if not target:',
  '        raise HTTPException(status_code=400, detail="Missing model path or repo ID")',
  '    tts = load_tts(target)',
  '    try:',
  '        sid = int(req.voice) if req.voice is not None and str(req.voice).isdigit() else 0',
  '    except Exception:',
  '        sid = 0',
  '    speed = float(req.speed or 1.0)',
  '    try:',
  '        gen_cfg = sherpa_onnx.GenerationConfig()',
  '        gen_cfg.sid = sid',
  '        gen_cfg.speed = speed',
  '        audio = tts.generate(req.input, gen_cfg)',
  '    except Exception:',
  '        audio = tts.generate(req.input, sid=sid, speed=speed)',
  '    pcm = (np.clip(np.array(audio.samples, dtype=np.float32), -1.0, 1.0) * 32767.0).astype(np.int16)',
  '    buf = io.BytesIO()',
  '    with wave.open(buf, "wb") as wf:',
  '        wf.setnchannels(1)',
  '        wf.setsampwidth(2)',
  '        wf.setframerate(int(audio.sample_rate))',
  '        wf.writeframes(pcm.tobytes())',
  '    return Response(content=buf.getvalue(), media_type="audio/wav")',
  '',
  'if __name__ == "__main__":',
  '    uvicorn.run(app, host=args.host, port=args.port)',
  '',
].join('\n');

async function installBackendOnDemand(backend: LocalBackend): Promise<void> {
  cancelledInstalls.delete(backend);
  const config = BACKEND_CONFIGS[backend];
  const destDir = config.cwd
    ? (path.isAbsolute(config.cwd) ? config.cwd : path.join(ROOT_DIR, config.cwd))
    : path.dirname(config.binaryPath);

  ensureDirectory(destDir);

  const hw = await getHardwareProfile();
  log.info(`[AutoInstaller] Initiating on-demand setup for "${backend}" (OS: ${hw.os}, Arch: ${hw.arch}, GPU: ${hw.gpuVendor}${hw.cudaMajor ? ` CUDA \${hw.cudaMajor}.\${hw.cudaMinor ?? 0}` : ''})...`);
  broadcastNotify(backend, 'downloading', 0, `Initializing setup for ${backend} (${hw.gpuVendor.toUpperCase()})...`);

  if (backend === 'Llama.cpp') {
    broadcastNotify(backend, 'downloading', 5, 'Resolving Llama.cpp release assets for hardware...');
    let release: any = null;
    try {
      release = await fetchGithubRelease(GITHUB_REPOSITORIES.LLAMA_CPP);
    } catch (err: any) {
      log.warn(`[AutoInstaller] Latest Llama.cpp release lookup failed: ${err.message}`);
      release = await fetchGithubRelease(GITHUB_REPOSITORIES.LLAMA_CPP, GITHUB_REPOSITORIES.LLAMA_CPP_FALLBACK_TAG);
    }

    const asset = selectBestReleaseAsset(release.assets, hw, {
      excludePatterns: [/cudart/i, /kompute/i],
    });

    if (!asset?.browser_download_url) {
      throw new Error(`Could not locate a compatible Llama.cpp binary for ${hw.os}-${hw.arch} (${hw.gpuVendor}).`);
    }

    log.info(`[AutoInstaller] Selected Llama.cpp asset: ${asset.name}`);
    const ext = asset.name.endsWith('.tar.gz') ? '.tar.gz' : path.extname(asset.name);
    const tempPath = path.join(destDir, `llama_pkg_${Date.now()}${ext}`);

    await downloadFileWithProgress(asset.browser_download_url, tempPath, (loaded, total) => {
      const pct = Math.round((loaded / total) * 100);
      broadcastNotify(backend, 'downloading', pct, `Downloading ${asset.name} (${(loaded / 1048576).toFixed(1)}MB / ${(total / 1048576).toFixed(1)}MB)`);
    }, backend);

    broadcastNotify(backend, 'extracting', 85, 'Extracting Llama.cpp binaries...');
    extractArchive(tempPath, destDir);
    try { fs.unlinkSync(tempPath); } catch {}

    if (hw.os === 'windows' && /cuda|cu1[123]/i.test(asset.name)) {
      const cudaTagMatch = asset.name.match(/(?:cuda-\d+(?:\.\d+)?|cu1[123](?:\.\d+)?)/i);
      const archPattern = hw.arch === 'arm64' ? /arm64/i : /x64/i;
      const cudartAsset = release.assets.find((a: any) =>
        /cudart-llama-bin-win/i.test(a.name) &&
        archPattern.test(a.name) &&
        (!cudaTagMatch || a.name.toLowerCase().includes(cudaTagMatch[0].toLowerCase()))
      ) || release.assets.find((a: any) =>
        /cudart-llama-bin-win/i.test(a.name) &&
        (!cudaTagMatch || a.name.toLowerCase().includes(cudaTagMatch[0].toLowerCase()))
      ) || release.assets.find((a: any) => /cudart-llama-bin-win/i.test(a.name));

      if (cudartAsset?.browser_download_url) {
        broadcastNotify(backend, 'downloading', 90, `Downloading CUDA runtime (${cudartAsset.name})...`);
        const tempCudaZip = path.join(destDir, `cudart_${Date.now()}.zip`);
        await downloadFileWithProgress(cudartAsset.browser_download_url, tempCudaZip, undefined, backend);
        extractArchive(tempCudaZip, destDir);
        try { fs.unlinkSync(tempCudaZip); } catch {}
      }
    }

    hoistBinaryIfExists(destDir, bin('llama-server'), config.binaryPath, [bin('server')]);

  } else if (backend === 'whisper.cpp') {
    broadcastNotify(backend, 'downloading', 5, 'Resolving whisper.cpp (MIT) release assets for hardware...');
    const release = await fetchGithubRelease('ggml-org/whisper.cpp');
    const asset = selectBestReleaseAsset(release.assets, hw, {
      excludePatterns: [/cudart/i, /xcframework/i],
    });

    if (!asset?.browser_download_url) {
      throw new Error(`Could not locate a compatible whisper.cpp binary for ${hw.os}-${hw.arch} (${hw.gpuVendor}).`);
    }

    log.info(`[AutoInstaller] Selected whisper.cpp asset: ${asset.name}`);
    const ext = asset.name.endsWith('.tar.gz') ? '.tar.gz' : path.extname(asset.name);
    const tempPath = path.join(destDir, `whisper_pkg_${Date.now()}${ext}`);

    await downloadFileWithProgress(asset.browser_download_url, tempPath, (loaded, total) => {
      const pct = Math.round((loaded / total) * 100);
      broadcastNotify(backend, 'downloading', pct, `Downloading ${asset.name} (${(loaded / 1048576).toFixed(1)}MB / ${(total / 1048576).toFixed(1)}MB)`);
    }, backend);

    broadcastNotify(backend, 'extracting', 85, 'Extracting whisper.cpp binaries...');
    extractArchive(tempPath, destDir);
    try { fs.unlinkSync(tempPath); } catch {}

    hoistBinaryIfExists(destDir, bin('whisper-server'), config.binaryPath, [bin('whisper-whisper-server'), bin('server')]);

  } else if (backend === 'sherpa-onnx') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 20, 'Provisioning isolated Python 3.11 environment for sherpa-onnx (Apache-2.0)...');
    execSync(`"${uvBin}" python install 3.11`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.11`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir);
    broadcastNotify(backend, 'installing', 50, 'Installing sherpa-onnx + FastAPI/Uvicorn OpenAI audio runtime...');

    execSync(`"${uvBin}" pip --python "${venvPy}" install -U sherpa-onnx fastapi uvicorn python-multipart miniaudio huggingface_hub numpy`, {
      stdio: 'pipe',
      cwd: destDir,
      timeout: 1800000,
    });

    fs.writeFileSync(path.join(destDir, 'start.py'), SHERPA_ONNX_START_PY, 'utf-8');

    const rootPy = path.join(destDir, bin('python'));
    if (fs.existsSync(venvPy) && !fs.existsSync(rootPy)) fs.copyFileSync(venvPy, rootPy);

  } else if (backend === 'mistral.rs') {
    broadcastNotify(backend, 'downloading', 5, 'Resolving mistral.rs release assets...');
    let installedFromRelease = false;

    try {
      const release = await fetchGithubRelease(GITHUB_REPOSITORIES.MISTRAL_RS);
      const asset = selectBestReleaseAsset(release.assets, hw, { allowRawBinary: true });

      if (asset?.browser_download_url) {
        log.info(`[AutoInstaller] Selected mistral.rs asset: ${asset.name}`);
        const isArchive = /\.(zip|tar\.gz|tgz|tar\.xz|tar\.zst)$/i.test(asset.name);
        if (isArchive) {
          const ext = asset.name.endsWith('.tar.gz') ? '.tar.gz' : asset.name.endsWith('.tar.zst') ? '.tar.zst' : path.extname(asset.name);
          const tempArchive = path.join(destDir, `mistralrs_${Date.now()}${ext}`);
          await downloadFileWithProgress(asset.browser_download_url, tempArchive, (loaded, total) => {
            const pct = Math.round((loaded / total) * 100);
            broadcastNotify(backend, 'downloading', pct, `Downloading ${asset.name}: ${pct}%`);
          }, backend);
          broadcastNotify(backend, 'extracting', 85, 'Extracting mistral.rs binary...');
          extractArchive(tempArchive, destDir);
          try { fs.unlinkSync(tempArchive); } catch {}
          installedFromRelease = hoistBinaryIfExists(destDir, bin('mistralrs-server'), config.binaryPath);
        } else {
          ensureDirectory(path.dirname(config.binaryPath));
          await downloadFileWithProgress(asset.browser_download_url, config.binaryPath, (loaded, total) => {
            const pct = Math.round((loaded / total) * 100);
            broadcastNotify(backend, 'downloading', pct, `Downloading ${asset.name}: ${pct}%`);
          }, backend);
          if (!IS_WINDOWS) fs.chmodSync(config.binaryPath, 0o755);
          installedFromRelease = fs.existsSync(config.binaryPath);
        }
      }
    } catch (err: any) {
      log.warn(`[AutoInstaller] mistral.rs release lookup warning: ${err.message}`);
    }

    if (!installedFromRelease && !IS_WINDOWS) {
      broadcastNotify(backend, 'installing', 20, 'Running official mistral.rs installer script...');
      execSync(`curl -fsSL ${DIRECT_DOWNLOADS.MISTRAL_RS_INSTALLER} | sh`, {
        cwd: destDir,
        stdio: 'inherit',
        timeout: 1800000,
      });

      const candidates = [
        path.join(os.homedir(), '.cargo', 'bin', 'mistralrs-server'),
        path.join(os.homedir(), '.local', 'bin', 'mistralrs-server'),
        '/usr/local/bin/mistralrs-server',
        '/usr/bin/mistralrs-server',
        path.join(destDir, 'mistralrs-server'),
      ];
      const foundBinary = candidates.find((c) => fs.existsSync(c));
      if (!foundBinary) throw new Error('mistral.rs installation completed but binary could not be located.');
      ensureDirectory(path.dirname(config.binaryPath));
      fs.copyFileSync(foundBinary, config.binaryPath);
      fs.chmodSync(config.binaryPath, 0o755);
    }

    if (!fs.existsSync(config.binaryPath)) {
      throw new Error(`Could not locate or install mistral.rs binary for ${hw.os}-${hw.arch}.`);
    }

  } else if (backend === 'Ollama') {
    broadcastNotify(backend, 'downloading', 10, 'Fetching portable Ollama runtime...');
    ensureDirectory(path.dirname(config.binaryPath));

    const release = await fetchGithubRelease(GITHUB_REPOSITORIES.OLLAMA);
    let asset: any = null;

    if (IS_WINDOWS) {
      const archTag = hw.arch === 'arm64' ? 'arm64' : 'amd64';
      asset = release.assets.find((a: any) => a.name.toLowerCase() === `ollama-windows-${archTag}.zip`)
        || selectBestReleaseAsset(release.assets, hw, { excludePatterns: [/rocm/i] });
    } else if (IS_MACOS) {
      asset = release.assets.find((a: any) => /ollama-darwin\.(zip|tgz|tar\.gz)$/i.test(a.name))
        || release.assets.find((a: any) => /ollama-darwin$/i.test(a.name))
        || selectBestReleaseAsset(release.assets, hw, { allowRawBinary: true });
    } else {
      const archTag = hw.arch === 'arm64' ? 'arm64' : 'amd64';
      asset = release.assets.find((a: any) => new RegExp(`^ollama-linux-${archTag}\\.(tgz|tar\\.gz|tar\\.xz)$`, 'i').test(a.name))
        || selectBestReleaseAsset(release.assets, hw, { excludePatterns: [/rocm/i] });
    }

    const downloadUrl = asset?.browser_download_url || (IS_WINDOWS ? DIRECT_DOWNLOADS.OLLAMA_WINDOWS : null);
    if (!downloadUrl) throw new Error(`Could not locate portable Ollama asset for ${hw.os}-${hw.arch}.`);

    const assetName = asset?.name || 'ollama.zip';
    const ext = assetName.endsWith('.tar.gz') ? '.tar.gz' : (path.extname(assetName) || '.zip');
    const tempPath = path.join(destDir, `ollama_${Date.now()}${ext}`);

    await downloadFileWithProgress(downloadUrl, tempPath, (loaded, total) => {
      const pct = Math.round((loaded / total) * 100);
      broadcastNotify(backend, 'downloading', pct, `Downloading Ollama (${assetName}): ${pct}%`);
    }, backend);

    if (/\.(zip|tgz|tar\.gz|tar\.xz)$/i.test(assetName)) {
      broadcastNotify(backend, 'extracting', 85, 'Extracting portable Ollama runtime...');
      extractArchive(tempPath, destDir);
      try { fs.unlinkSync(tempPath); } catch {}
      hoistBinaryIfExists(destDir, bin('ollama'), config.binaryPath);
    } else {
      fs.copyFileSync(tempPath, config.binaryPath);
      try { fs.unlinkSync(tempPath); } catch {}
      if (!IS_WINDOWS) fs.chmodSync(config.binaryPath, 0o755);
    }

  } else if (backend === 'Ollaya') {
    broadcastNotify(backend, 'downloading', 10, 'Resolving Ollaya release assets...');
    ensureDirectory(path.dirname(config.binaryPath));
    let installedFromRelease = false;

    try {
      const release = await fetchGithubRelease(GITHUB_REPOSITORIES.OLLAYA);
      const asset = selectBestReleaseAsset(release.assets, hw, {
        allowRawBinary: true,
        excludePatterns: [/setup|installer|\.dmg\$|\.msi\$/i],
      });

      if (asset?.browser_download_url) {
        log.info(`[AutoInstaller] Selected Ollaya asset: ${asset.name}`);
        const isArchive = /\.(zip|tar\.gz|tgz|tar\.xz|tar\.zst)$/i.test(asset.name);
        if (isArchive) {
          const ext = asset.name.endsWith('.tar.gz') ? '.tar.gz' : asset.name.endsWith('.tar.zst') ? '.tar.zst' : path.extname(asset.name);
          const tempPath = path.join(destDir, `ollaya_${Date.now()}${ext}`);
          await downloadFileWithProgress(asset.browser_download_url, tempPath, (loaded, total) => {
            const pct = Math.round((loaded / total) * 100);
            broadcastNotify(backend, 'downloading', pct, `Downloading Ollaya (${asset.name}): ${pct}%`);
          }, backend);
          broadcastNotify(backend, 'extracting', 85, 'Extracting Ollaya runtime...');
          extractArchive(tempPath, destDir);
          try { fs.unlinkSync(tempPath); } catch {}
          installedFromRelease = hoistBinaryIfExists(destDir, bin('ollaya'), config.binaryPath);
        } else {
          await downloadFileWithProgress(asset.browser_download_url, config.binaryPath, (loaded, total) => {
            const pct = Math.round((loaded / total) * 100);
            broadcastNotify(backend, 'downloading', pct, `Downloading Ollaya (${asset.name}): ${pct}%`);
          }, backend);
          if (!IS_WINDOWS) fs.chmodSync(config.binaryPath, 0o755);
          installedFromRelease = fs.existsSync(config.binaryPath);
        }
      }
    } catch (err: any) {
      log.warn(`[AutoInstaller] Ollaya GitHub release lookup warning: ${err.message}`);
    }

    if (!installedFromRelease && !IS_WINDOWS) {
      broadcastNotify(backend, 'installing', 25, 'Running official Ollaya installer...');
      execSync(`curl -fsSL ${DIRECT_DOWNLOADS.OLLAYA_INSTALLER} | sh`, {
        cwd: destDir,
        stdio: 'inherit',
        timeout: 1800000,
      });
    }

    if (!fs.existsSync(config.binaryPath)) {
      const existingOllaya = findOllayaBinary();
      if (existingOllaya) {
        fs.copyFileSync(existingOllaya, config.binaryPath);
        if (!IS_WINDOWS) fs.chmodSync(config.binaryPath, 0o755);
      }
    }

    if (!fs.existsSync(config.binaryPath)) {
      throw new Error(`Could not locate or install Ollaya binary for ${hw.os}-${hw.arch}.`);
    }

  } else if (backend === 'Flide') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 20, 'Provisioning isolated Python 3.12 environment for Flide...');
    execSync(`"${uvBin}" python install 3.12`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.12`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir, false);
    broadcastNotify(backend, 'installing', 50, `Installing Flide decision engine for ${hw.gpuVendor.toUpperCase()}...`);

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U torch torchvision --torch-backend=auto`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch (err: any) {
      log.warn(`[AutoInstaller] torch auto backend preinstall warning: ${err.message}`);
    }

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U flide`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "${DIRECT_DOWNLOADS.FLIDE_GIT}"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    }

    syncVenvExecutableConfig(backend, destDir, 'flide');

  } else if (backend === 'Laya') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 20, 'Provisioning isolated Python 3.11 environment for Laya...');
    execSync(`"${uvBin}" python install 3.11`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.11`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir, false);
    broadcastNotify(backend, 'installing', 50, `Installing Laya System 1 engine for ${hw.gpuVendor.toUpperCase()}...`);

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U torch --torch-backend=auto`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch (err: any) {
      log.warn(`[AutoInstaller] torch auto backend preinstall warning: ${err.message}`);
    }

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "laya[serve]"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "laya[serve] @ ${DIRECT_DOWNLOADS.LAYA_GIT}"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    }

    syncVenvExecutableConfig(backend, destDir, 'laya-serve');

  } else if (backend === 'Transformers') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 20, 'Provisioning isolated Python 3.11 environment for Transformers...');
    execSync(`"${uvBin}" python install 3.11`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.11`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir, false);
    broadcastNotify(backend, 'installing', 50, `Installing Apache-2.0 Transformers Serve CLI for ${hw.gpuVendor.toUpperCase()}...`);

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U torch torchvision pillow --torch-backend=auto`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch (err: any) {
      log.warn(`[AutoInstaller] torch auto backend preinstall warning: ${err.message}`);
    }

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "transformers[serving]"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "transformers[serving] @ ${DIRECT_DOWNLOADS.TRANSFORMERS_GIT}"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    }

    syncVenvExecutableConfig(backend, destDir, 'transformers');

  } else if (backend === 'LocalAI') {
    broadcastNotify(backend, 'downloading', 10, 'Locating prebuilt LocalAI distribution...');
    const release = await fetchGithubRelease(GITHUB_REPOSITORIES.LOCAL_AI);
    const asset = selectBestReleaseAsset(release.assets, hw, { allowRawBinary: true });

    if (!asset?.browser_download_url) throw new Error(`LocalAI prebuilt asset not found for ${hw.os}-${hw.arch}.`);

    log.info(`[AutoInstaller] Selected LocalAI asset: ${asset.name}`);
    const isArchive = /\.(zip|tar\.gz|tgz|tar\.xz)$/i.test(asset.name);
    if (isArchive) {
      const ext = asset.name.endsWith('.tar.gz') ? '.tar.gz' : path.extname(asset.name);
      const tempPath = path.join(destDir, `localai_${Date.now()}${ext}`);
      await downloadFileWithProgress(asset.browser_download_url, tempPath, (loaded, total) => {
        const pct = Math.round((loaded / total) * 100);
        broadcastNotify(backend, 'downloading', pct, `Downloading LocalAI: ${pct}%`);
      }, backend);
      broadcastNotify(backend, 'extracting', 85, 'Extracting LocalAI binary...');
      extractArchive(tempPath, destDir);
      try { fs.unlinkSync(tempPath); } catch {}
      hoistBinaryIfExists(destDir, bin('local-ai'), config.binaryPath);
    } else {
      ensureDirectory(path.dirname(config.binaryPath));
      await downloadFileWithProgress(asset.browser_download_url, config.binaryPath, (loaded, total) => {
        const pct = Math.round((loaded / total) * 100);
        broadcastNotify(backend, 'downloading', pct, `Downloading LocalAI: ${pct}%`);
      }, backend);
      if (!IS_WINDOWS) fs.chmodSync(config.binaryPath, 0o755);
    }

  } else if (backend === 'ExLlamaV2') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 20, 'Provisioning isolated Python 3.11 environment for ExLlamaV2 (MIT)...');
    execSync(`"${uvBin}" python install 3.11`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.11`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir);
    broadcastNotify(backend, 'installing', 45, `Installing ExLlamaV2 (MIT) + FastAPI/Uvicorn for ${hw.gpuVendor.toUpperCase()}...`);

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U torch --torch-backend=auto`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch (err: any) {
      log.warn(`[AutoInstaller] torch auto backend preinstall warning: ${err.message}`);
    }

    execSync(`"${uvBin}" pip --python "${venvPy}" install -U fastapi uvicorn pydantic transformers huggingface_hub`, {
      stdio: 'pipe',
      cwd: destDir,
      timeout: 900000,
    });

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U exllamav2`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "${DIRECT_DOWNLOADS.EXLLAMA_V2_GIT}"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    }

    fs.writeFileSync(path.join(destDir, 'start.py'), EXLLAMAV2_START_PY, 'utf-8');

    const rootPy = path.join(destDir, bin('python'));
    if (fs.existsSync(venvPy) && !fs.existsSync(rootPy)) fs.copyFileSync(venvPy, rootPy);

  } else if (backend === 'ExLlamaV3' || backend === 'ExLlamaV3 HF') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 20, `Provisioning isolated Python 3.12 environment for ${backend} (MIT)...`);
    execSync(`"${uvBin}" python install 3.12`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.12`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir);
    broadcastNotify(backend, 'installing', 45, `Installing ExLlamaV3 (MIT) + FastAPI/Uvicorn for ${hw.gpuVendor.toUpperCase()}...`);

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U torch --torch-backend=auto`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch (err: any) {
      log.warn(`[AutoInstaller] torch auto backend preinstall warning: ${err.message}`);
    }

    execSync(`"${uvBin}" pip --python "${venvPy}" install -U fastapi uvicorn pydantic transformers huggingface_hub`, {
      stdio: 'pipe',
      cwd: destDir,
      timeout: 900000,
    });

    try {
      const extraTag = hw.gpuVendor === 'nvidia' ? getCudaExtra() : null;
      const pkg = extraTag ? `exllamav3[${extraTag}]` : 'exllamav3';
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "${pkg}"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch {
      try {
        execSync(`"${uvBin}" pip --python "${venvPy}" install -U exllamav3`, {
          stdio: 'pipe',
          cwd: destDir,
          timeout: 1800000,
        });
      } catch {
        execSync(`"${uvBin}" pip --python "${venvPy}" install -U "${DIRECT_DOWNLOADS.EXLLAMA_V3_GIT}"`, {
          stdio: 'pipe',
          cwd: destDir,
          timeout: 1800000,
        });
      }
    }

    fs.writeFileSync(path.join(destDir, 'start.py'), EXLLAMAV3_START_PY, 'utf-8');

    const rootPy = path.join(destDir, bin('python'));
    if (fs.existsSync(venvPy) && !fs.existsSync(rootPy)) fs.copyFileSync(venvPy, rootPy);

  } else if (backend === 'vLLM') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 25, 'Provisioning portable Python 3.11 for vLLM...');
    execSync(`"${uvBin}" python install 3.11`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.11`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir);
    broadcastNotify(backend, 'installing', 50, 'Fetching vLLM high-throughput engine wheels (with audio support)...');

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U torch --torch-backend=auto`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch (err: any) {
      log.warn(`[AutoInstaller] torch auto backend preinstall failed: ${err.message}`);
    }

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U "vllm[audio]"`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U vllm`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    }

    const rootPy = path.join(destDir, bin('python'));
    if (fs.existsSync(venvPy) && !fs.existsSync(rootPy)) fs.copyFileSync(venvPy, rootPy);

  } else if (backend === 'SGLang') {
    const uvBin = await ensureUv();
    broadcastNotify(backend, 'installing', 25, 'Provisioning isolated Python environment for SGLang...');
    execSync(`"${uvBin}" python install 3.11`, { stdio: 'pipe', timeout: 900000 });
    execSync(`"${uvBin}" venv "${path.join(destDir, 'venv')}" --python 3.11`, { stdio: 'pipe', timeout: 300000 });

    const venvPy = syncVenvPythonConfig(backend, destDir);
    broadcastNotify(backend, 'installing', 50, 'Installing sglang[srt] optimized runtime...');

    try {
      execSync(`"${uvBin}" pip --python "${venvPy}" install -U torch --torch-backend=auto`, {
        stdio: 'pipe',
        cwd: destDir,
        timeout: 1800000,
      });
    } catch (err: any) {
      log.warn(`[AutoInstaller] torch auto backend preinstall failed: ${err.message}`);
    }

    execSync(`"${uvBin}" pip --python "${venvPy}" install -U "sglang[srt]"`, {
      stdio: 'pipe',
      cwd: destDir,
      timeout: 1800000,
    });

    const rootPy = path.join(destDir, bin('python'));
    if (fs.existsSync(venvPy) && !fs.existsSync(rootPy)) fs.copyFileSync(venvPy, rootPy);

  } else if (backend === 'stable-diffusion.cpp') {
    broadcastNotify(backend, 'downloading', 5, 'Resolving stable-diffusion.cpp release assets...');
    const release = await fetchGithubRelease(GITHUB_REPOSITORIES.STABLE_DIFFUSION_CPP);
    const asset = selectBestReleaseAsset(release.assets, hw, {
      excludePatterns: [/cudart/i],
    });

    if (!asset?.browser_download_url) {
      throw new Error(`Could not locate a compatible stable-diffusion.cpp binary for ${hw.os}-${hw.arch} (${hw.gpuVendor}).`);
    }

    log.info(`[AutoInstaller] Selected stable-diffusion.cpp asset: ${asset.name}`);
    const ext = asset.name.endsWith('.tar.gz') ? '.tar.gz' : path.extname(asset.name);
    const tempPath = path.join(destDir, `sdcpp_pkg_${Date.now()}${ext}`);

    await downloadFileWithProgress(asset.browser_download_url, tempPath, (loaded, total) => {
      const pct = Math.round((loaded / total) * 100);
      broadcastNotify(backend, 'downloading', pct, `Downloading ${asset.name} (${(loaded / 1048576).toFixed(1)}MB / ${(total / 1048576).toFixed(1)}MB)`);
    }, backend);

    broadcastNotify(backend, 'extracting', 85, 'Extracting stable-diffusion.cpp binaries...');
    extractArchive(tempPath, destDir);
    try { fs.unlinkSync(tempPath); } catch {}

    if (hw.os === 'windows' && /cuda|cublas|cu1[123]/i.test(asset.name)) {
      const cudartAsset = release.assets.find((a: any) => /cudart.*win/i.test(a.name));
      if (cudartAsset?.browser_download_url) {
        const tempCudaZip = path.join(destDir, `sd_cudart_${Date.now()}.zip`);
        await downloadFileWithProgress(cudartAsset.browser_download_url, tempCudaZip, undefined, backend);
        extractArchive(tempCudaZip, destDir);
        try { fs.unlinkSync(tempCudaZip); } catch {}
      }
    }

    hoistBinaryIfExists(destDir, bin('sd-server'), config.binaryPath, [bin('sd')]);
  }

  broadcastNotify(backend, 'ready', 100, `${backend} is installed and ready.`);
  log.success(`[AutoInstaller] ${backend} installed successfully!`);
  cancelledInstalls.delete(backend);
}

function resolveModelPath(inputPath: string): string {
  if (path.isAbsolute(inputPath)) return inputPath;
  const cleanPath = inputPath.startsWith('/') ? inputPath.slice(1) : inputPath;
  return path.join(ROOT_DIR, cleanPath);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

// --- Cloud API Streaming Proxy (Bypasses Browser CORS for NVIDIA, etc.) ---
app.post('/api/cloud/proxy', async (req, response) => {
  const headerTargetUrl = req.headers['x-proxy-target-url'];
  const isJsonRequest = String(req.headers['content-type'] || '').toLowerCase().includes('application/json');

  const targetUrl =
    typeof headerTargetUrl === 'string'
      ? headerTargetUrl
      : isJsonRequest
        ? req.body?.targetUrl
        : undefined;

  if (!targetUrl || typeof targetUrl !== 'string') {
    return response.status(400).json({ error: 'Missing or invalid targetUrl' });
  }

  const abortController = new AbortController();
  const onClose = () => {
    if (!response.writableEnded) abortController.abort();
  };
  response.on('close', onClose);

  try {
    const outgoingHeaders: Record<string, string> = {};
    let outgoingBody: BodyInit | undefined;
    let upstreamMethod = 'POST';

    if (typeof headerTargetUrl === 'string' && !isJsonRequest) {
      // Multipart FormData / binary passthrough (used by SpeechToTextModelEngine)
      if (req.headers['content-type']) {
        outgoingHeaders['Content-Type'] = String(req.headers['content-type']);
      }
      if (typeof req.headers['x-proxy-authorization'] === 'string') {
        outgoingHeaders['Authorization'] = req.headers['x-proxy-authorization'];
      }
      const rawChunks: Buffer[] = [];
      for await (const chunk of req) {
        rawChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      if (rawChunks.length > 0) {
        outgoingBody = new Uint8Array(Buffer.concat(rawChunks));
      }
    } else {
      // Standard JSON envelope passthrough (supports both POST and GET for video polling/downloading)
      const { method: requestedMethod, headers: forwardHeaders, body: forwardBody } = req.body || {};
      if (typeof requestedMethod === 'string' && requestedMethod.trim()) {
        upstreamMethod = requestedMethod.trim().toUpperCase();
      }
      if (upstreamMethod !== 'GET' && upstreamMethod !== 'HEAD') {
        outgoingHeaders['Content-Type'] = 'application/json';
      }
      if (forwardHeaders && typeof forwardHeaders === 'object') {
        for (const [k, v] of Object.entries(forwardHeaders)) {
          if (typeof v === 'string') outgoingHeaders[k] = v;
        }
      }
      if (upstreamMethod !== 'GET' && upstreamMethod !== 'HEAD') {
        outgoingBody =
          typeof forwardBody === 'string'
            ? forwardBody
            : forwardBody !== undefined
              ? JSON.stringify(forwardBody)
              : undefined;
      }
    }

    const upstreamRes = await fetch(targetUrl, {
      method: upstreamMethod,
      headers: outgoingHeaders,
      body: outgoingBody,
      signal: abortController.signal,
    });

    response.status(upstreamRes.status);

    const skipHeaders = new Set([
      'transfer-encoding', 'connection', 'keep-alive', 'content-encoding', 'content-length',
      'access-control-allow-origin', 'access-control-allow-credentials',
      'access-control-allow-headers', 'access-control-allow-methods',
    ]);
    upstreamRes.headers.forEach((value, key) => {
      if (!skipHeaders.has(key.toLowerCase())) response.setHeader(key, value);
    });

    if (upstreamRes.headers.get('content-type')?.includes('text/event-stream')) {
      response.setHeader('Cache-Control', 'no-cache');
      response.setHeader('Connection', 'keep-alive');
      response.flushHeaders?.();
    }

    if (upstreamRes.body) {
      const reader = upstreamRes.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) { response.end(); break; }
        response.write(Buffer.from(value));
      }
    } else {
      response.end();
    }
  } catch (error: any) {
    if (error?.name === 'AbortError' || abortController.signal.aborted) {
      if (!response.writableEnded) response.end();
      return;
    }
    if (!response.headersSent) {
      response.status(502).json({ error: 'Cloud proxy request failed', details: error.message });
    } else if (!response.writableEnded) {
      response.end();
    }
  } finally {
    response.off('close', onClose);
  }
});

async function waitForModelReady(
  healthUrl: string,
  timeoutMs = 60000,
  hasProcessExited?: () => boolean
): Promise<boolean> {
  const startTime = Date.now();
  while (Date.now() - startTime < timeoutMs) {
    if (hasProcessExited?.()) return false;
    try {
      const res = await fetch(healthUrl);
      if (res.ok) return true;
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
}

async function ensureDaemonModelPulled(
  backendName: LocalBackend,
  port: number,
  modelName: string
): Promise<void> {
  if (!modelName || (backendName !== 'Ollaya' && backendName !== 'Ollama')) return;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const showRes = await fetch(`${baseUrl}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: modelName, model: modelName }),
    });
    if (showRes.ok) return;
    if (showRes.status !== 404) return;
  } catch {
    return;
  }

  log.info(`[${backendName}] Model "${modelName}" not cached locally. Pulling via /api/pull...`);
  broadcastNotify(backendName, 'downloading', 10, `Pulling ${backendName} model "${modelName}"...`);

  const pullRes = await fetch(`${baseUrl}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: modelName, model: modelName, stream: false }),
  });

  if (!pullRes.ok) {
    const errText = await pullRes.text().catch(() => pullRes.statusText);
    broadcastNotify(backendName, 'error', 0, `Failed to pull "${modelName}": ${errText}`);
    throw new Error(`Failed to pull ${backendName} model "${modelName}": ${errText}`);
  }

  broadcastNotify(backendName, 'ready', 100, `${backendName} model "${modelName}" ready.`);
  log.success(`[${backendName}] Model "${modelName}" pulled successfully.`);
}

function validateAuxPaths(args: string[]): void {
  const auxFlags = new Set([
    '--mmproj', '-mm',
    '--lora',
    '-md', '--model-draft',
    '--tts-speaker-file',
    '--model-vocoder', '-mv',
  ]);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (auxFlags.has(flag) && args[i + 1]) {
      const resolved = resolveModelPath(args[i + 1]);
      if (!fs.existsSync(resolved)) {
        log.warn(`${flag} file not found at ${resolved}, removing flag`);
        args.splice(i, 2);
        i--;
      } else {
        args[i + 1] = resolved;
        log.info(`${flag}: ${resolved}`);
        i++;
      }
    }
  }
}

function terminateChildProcess(proc: ChildProcess): void {
  if (IS_WINDOWS && proc.pid) {
    try {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'pipe' });
      return;
    } catch {}
  }
  try {
    proc.kill('SIGTERM');
    if (!IS_WINDOWS && proc.pid) {
      const pid = proc.pid;
      setTimeout(() => {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }, 2000);
    }
  } catch {}
}

function cleanupActiveModels(): void {
  for (const [id, instance] of activeModels.entries()) {
    try {
      log.info(`Stopping active ${instance.backend} model "${id}"...`);
      terminateChildProcess(instance.process);
    } catch {}
  }
  activeModels.clear();
}

// ─── Screenshot ────────────────────
app.post('/screenshot', async (_req, res) => {
  try {
    const screenshotDir = path.join(ROOT_DIR, 'user_data', 'screenshots');
    ensureDirectory(screenshotDir);
    const imgBuffer = await screenshot({ format: 'jpg' });
    const filename = `${Date.now()}.jpg`;
    const filePath = path.join(screenshotDir, filename);
    fs.writeFileSync(filePath, imgBuffer);
    res.json({ success: true, contentType: 'image/jpeg', base64: imgBuffer.toString('base64'), path: filePath });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── Virtual Controller State (ViGEmBus / XInput) ────────────────────
let ViGEmClient: any = null;
let vigemBus: any = null;
let x360Controller: any = null;
let vigemInitError: string | null = null;

const X360_BUTTON_MAP: Record<string, string> = {
  'A': 'A', 'B': 'B', 'X': 'X', 'Y': 'Y',
  'LB': 'LEFT_SHOULDER', 'L1': 'LEFT_SHOULDER', 'LEFT_SHOULDER': 'LEFT_SHOULDER',
  'RB': 'RIGHT_SHOULDER', 'R1': 'RIGHT_SHOULDER', 'RIGHT_SHOULDER': 'RIGHT_SHOULDER',
  'START': 'START', 'MENU': 'START', 'BACK': 'BACK', 'SELECT': 'BACK', 'VIEW': 'BACK',
  'GUIDE': 'GUIDE', 'HOME': 'GUIDE',
  'LS': 'LEFT_THUMB', 'L3': 'LEFT_THUMB', 'L_STICK': 'LEFT_THUMB', 'LEFT_STICK': 'LEFT_THUMB', 'LEFT_THUMB': 'LEFT_THUMB',
  'RS': 'RIGHT_THUMB', 'R3': 'RIGHT_THUMB', 'R_STICK': 'RIGHT_THUMB', 'RIGHT_STICK': 'RIGHT_THUMB', 'RIGHT_THUMB': 'RIGHT_THUMB',
};

const DPAD_DIRECTIONS = new Set([
  'UP', 'DOWN', 'LEFT', 'RIGHT',
  'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT'
]);

function getOrInitVirtualController(): { controller: any; error: string | null } {
  if (!IS_WINDOWS) {
    return { controller: null, error: 'Virtual controller is currently supported on Windows only (requires ViGEmBus).' };
  }
  if (x360Controller) {
    return { controller: x360Controller, error: null };
  }
  try {
    if (!ViGEmClient) ViGEmClient = require('vigemclient');
    if (!vigemBus) {
      vigemBus = new ViGEmClient();
      const connectErr = vigemBus.connect();
      if (connectErr) {
        vigemBus = null;
        vigemInitError = `ViGEmBus connection failed: ${connectErr.message || connectErr}. Ensure ViGEmBus driver is installed.`;
        log.warn(`[ViGEm] ${vigemInitError}`);
        return { controller: null, error: vigemInitError };
      }
    }
    const ctrl = vigemBus.createX360Controller();
    const targetErr = ctrl.connect();
    if (targetErr) {
      vigemInitError = `Failed to connect virtual controller target: ${targetErr.message || targetErr}`;
      log.warn(`[ViGEm] ${vigemInitError}`);
      return { controller: null, error: vigemInitError };
    }
    x360Controller = ctrl;
    vigemInitError = null;
    log.success('🎮 Virtual Xbox 360 Controller connected to ViGEmBus');
    return { controller: x360Controller, error: null };
  } catch (err: any) {
    vigemInitError = `vigemclient not available: ${err.message}. Install 'vigemclient' and the ViGEmBus driver.`;
    log.warn(`[ViGEm] ${vigemInitError}`);
    return { controller: null, error: vigemInitError };
  }
}

function cleanupVirtualController() {
  if (x360Controller) {
    try {
      x360Controller.disconnect();
      log.info('🎮 Virtual controller disconnected cleanly.');
    } catch {}
    x360Controller = null;
  }
}

// ─── GPU Monitoring ─────────────────────────────────────────────────
type GpuVendor = 'nvidia' | 'amd' | 'intel' | 'apple' | 'unknown';

interface GpuStatus {
  vendor: GpuVendor;
  utilizationPercent: number;
  memoryUsedMB: number;
  memoryTotalMB: number;
  temperatureC: number | null;
  powerWatts: number | null;
  name: string;
  timestamp: number;
}

interface HardwareProfile {
  os: 'windows' | 'macos' | 'linux';
  arch: 'x64' | 'arm64';
  gpuVendor: GpuVendor;
  cudaMajor: number | null;
  cudaMinor: number | null;
  cpuFlags: { avx512: boolean; avx2: boolean; avx: boolean };
}

function detectGpuVendor(): GpuVendor {
  const checks: { vendor: GpuVendor; cmd: string }[] = [
    { vendor: 'nvidia', cmd: 'nvidia-smi --query-gpu=name --format=csv,noheader,nounits' },
    { vendor: 'amd',    cmd: 'rocm-smi --showproductname --json' },
    { vendor: 'intel',  cmd: 'xpu-smi discovery' },
  ];
  for (const { vendor, cmd } of checks) {
    try {
      execSync(cmd, { stdio: 'pipe', timeout: 3000 });
      return vendor;
    } catch {}
  }

  if (IS_WINDOWS) {
    try {
      const out = execSync(
        'powershell -NoProfile -Command "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name"',
        { stdio: 'pipe', timeout: 4000, encoding: 'utf-8' }
      ).toLowerCase();
      if (out.includes('nvidia') || out.includes('geforce') || out.includes('quadro') || out.includes('rtx') || out.includes('gtx')) return 'nvidia';
      if (out.includes('amd') || out.includes('radeon') || out.includes('rx ')) return 'amd';
      if (out.includes('intel') || out.includes('arc ') || out.includes('iris') || out.includes('uhd')) return 'intel';
    } catch {}
  } else if (IS_MACOS) {
    try {
      execSync('system_profiler SPDisplaysDataType', { stdio: 'pipe', timeout: 3000 });
      return 'apple';
    } catch {}
  } else {
    try {
      const out = execSync('lspci | grep -iE "vga|3d|display"', { stdio: 'pipe', timeout: 3000, encoding: 'utf-8' }).toLowerCase();
      if (out.includes('nvidia')) return 'nvidia';
      if (out.includes('amd') || out.includes('ati') || out.includes('radeon')) return 'amd';
      if (out.includes('intel')) return 'intel';
    } catch {}
  }
  return 'unknown';
}

let detectedGpuVendor: GpuVendor = 'unknown';

async function getHardwareProfile(): Promise<HardwareProfile> {
  if (detectedGpuVendor === 'unknown') {
    detectedGpuVendor = detectGpuVendor();
  }
  let gpuVendor = detectedGpuVendor;
  if (gpuVendor === 'unknown') {
    try {
      const gfx = await si.graphics();
      for (const ctrl of gfx.controllers) {
        const v = `${ctrl.vendor || ''} ${ctrl.model || ''}`.toLowerCase();
        if (v.includes('nvidia') || v.includes('geforce') || v.includes('rtx') || v.includes('gtx')) { gpuVendor = 'nvidia'; break; }
        if (v.includes('amd') || v.includes('radeon')) { gpuVendor = 'amd'; break; }
        if (v.includes('apple')) { gpuVendor = 'apple'; break; }
        if (v.includes('intel') || v.includes('arc') || v.includes('iris')) { gpuVendor = 'intel'; break; }
      }
      detectedGpuVendor = gpuVendor;
    } catch {}
  }

  const cuda = gpuVendor === 'nvidia' ? getDetectedCudaVersion() : null;

  let avx512 = false;
  let avx2 = true;
  let avx = true;
  try {
    const flags = (await si.cpuFlags()).toLowerCase();
    avx512 = flags.includes('avx512');
    avx2 = flags.includes('avx2');
    avx = flags.includes('avx');
  } catch {}

  return {
    os: IS_WINDOWS ? 'windows' : IS_MACOS ? 'macos' : 'linux',
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    gpuVendor,
    cudaMajor: cuda ? cuda.major : null,
    cudaMinor: cuda ? cuda.minor : null,
    cpuFlags: { avx512, avx2, avx },
  };
}

function queryNvidiaGpu(): GpuStatus | null {
  try {
    const raw = execSync(
      'nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader,nounits',
      { stdio: 'pipe', timeout: 3000, encoding: 'utf-8' },
    );
    const line = raw.split('\n')[0];
    const parts = line.split(',').map(s => s.trim());
    if (parts.length < 4) return null;
    return {
      vendor: 'nvidia',
      name: parts[0],
      utilizationPercent: Number.parseFloat(parts[1]) || 0,
      memoryUsedMB: Number.parseFloat(parts[2]) || 0,
      memoryTotalMB: Number.parseFloat(parts[3]) || 0,
      temperatureC: parts[4] ? Number.parseFloat(parts[4]) : null,
      powerWatts: parts[5] ? Number.parseFloat(parts[5]) : null,
      timestamp: Date.now(),
    };
  } catch {
    return null;
  }
}

function queryAmdGpu(): GpuStatus | null {
  try {
    const raw = execSync('rocm-smi --showuse --showmeminfo vram --json', {
      stdio: 'pipe', timeout: 3000, encoding: 'utf-8',
    });
    const data = JSON.parse(raw);
    const cardKeys = Object.keys(data).filter(k => k.startsWith('card'));
    if (cardKeys.length === 0) return null;
    const card = data[cardKeys[0]];
    const gpuUse   = card['GPU use (%)']               ?? card['gpu_use_percent']  ?? 0;
    const memUsed  = card['VRAM Total Used Memory (MB)'] ?? card['vram_used_mb']   ?? 0;
    const memTotal = card['VRAM Total Memory (MB)']      ?? card['vram_total_mb']  ?? 0;
    const temp     = card['Temperature (Sensor edge) (C)'] ?? card['temp_edge_c']  ?? null;
    return {
      vendor: 'amd',
      name: cardKeys[0],
      utilizationPercent: Number.parseFloat(String(gpuUse))   || 0,
      memoryUsedMB:       Number.parseFloat(String(memUsed))  || 0,
      memoryTotalMB:      Number.parseFloat(String(memTotal)) || 0,
      temperatureC: temp !== null ? Number.parseFloat(String(temp)) : null,
      powerWatts: null,
      timestamp: Date.now(),
    };
  } catch {
    return null;
  }
}

function queryIntelGpu(): GpuStatus | null {
  try {
    const raw = execSync('xpu-smi discovery', {
      stdio: 'pipe', timeout: 3000, encoding: 'utf-8',
    });
    const devices = JSON.parse(raw);
    if (!Array.isArray(devices) || devices.length === 0) return null;
    const dev = devices[0];
    return {
      vendor: 'intel',
      name: dev.device_name || dev.name || 'Intel GPU',
      utilizationPercent: dev.utilization    ?? 0,
      memoryUsedMB:       dev.memory_used_mb ?? dev.memory_used  ?? 0,
      memoryTotalMB:      dev.memory_total_mb ?? dev.memory_total ?? 0,
      temperatureC:       dev.temperature    ?? null,
      powerWatts:         dev.power_draw     ?? null,
      timestamp: Date.now(),
    };
  } catch {
    return null;
  }
}

function queryAppleGpu(): GpuStatus | null {
  try {
    const raw = execSync('ioreg -r -c AGXAccelerator -d 1', { stdio: 'pipe', timeout: 3000, encoding: 'utf-8' });
    const nameMatch = raw.match(/"IOClass"\s*=\s*"([^"]+)"/);
    const gpuName = nameMatch ? nameMatch[1] : 'Apple GPU';

    let utilization = 0;
    let power: number | null = null;
    try {
      const pmRaw = execSync('powermetrics --samplers gpu_power -n 1 -i 500 --format json', { stdio: 'pipe', timeout: 3000, encoding: 'utf-8' });
      const pmData = JSON.parse(pmRaw);
      const gpu = pmData.gpu_power?.[0] || pmData.gpu;
      if (gpu) {
        utilization = gpu.gpu_busy_pct ?? gpu.utilization ?? 0;
        power = gpu.gpu_power_mw ? gpu.gpu_power_mw / 1000 : null;
      }
    } catch {}

    let memTotal = 0;
    try {
      const sysctlRaw = execSync('sysctl hw.memsize', { stdio: 'pipe', timeout: 1000, encoding: 'utf-8' });
      const memMatch = sysctlRaw.match(/(\d+)/);
      if (memMatch) memTotal = Math.round(Number.parseInt(memMatch[1], 10) / (1024 * 1024));
    } catch {}

    return {
      vendor: 'apple',
      name: gpuName,
      utilizationPercent: utilization,
      memoryUsedMB: 0,
      memoryTotalMB: memTotal,
      temperatureC: null,
      powerWatts: power,
      timestamp: Date.now(),
    };
  } catch {
    return null;
  }
}

function queryGpuStatus(): GpuStatus | null {
  switch (detectedGpuVendor) {
    case 'nvidia': return queryNvidiaGpu();
    case 'amd':    return queryAmdGpu();
    case 'intel':  return queryIntelGpu();
    case 'apple':  return queryAppleGpu();
    default:       return null;
  }
}

let lastGpuStatus: GpuStatus | null = null;
let lastGpuQueryTime = 0;
const GPU_QUERY_MIN_INTERVAL_MS = 1000;

// ─── Media & Output file detection helpers ───────────────────────────
const MEDIA_DIR_PREFIXES = [
  'character_images/', 'character_voices/',
  'multiplayer_character_images/', 'multiplayer_character_voices/',
  'context_images/', 'location_images/', 'audio_track_audio/',
  'transport_images/', 'event_images/',
  'prompt_block_images/', 'factorization_machine_data/', 'screenshots/',
  'scene_files/', 'output_files/',
];

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];
const AUDIO_EXTENSIONS = ['.ogg', '.mp3', '.wav', '.flac'];
const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov'];
const DOCUMENT_EXTENSIONS = ['.txt', '.md', '.csv', '.html', '.json', '.xml', '.pdf', '.zip'];
const BINARY_EXTENSIONS = ['.bin'];

const ALL_MEDIA_EXTENSIONS = [
  ...IMAGE_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...DOCUMENT_EXTENSIONS,
  ...BINARY_EXTENSIONS,
];

function isMediaUploadPath(relativePath: string): boolean {
  return MEDIA_DIR_PREFIXES.some(prefix => relativePath.includes(prefix));
}

function getMimeType(ext: string): string {
  const mimeMap: Record<string, string> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
    '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
    '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
    '.html': 'text/html', '.json': 'application/json', '.xml': 'application/xml',
    '.pdf': 'application/pdf', '.zip': 'application/zip',
    '.bin': 'application/octet-stream',
  };
  return mimeMap[ext] || 'image/png';
}

// ─── Startup Data Sanitizer & Auto Manifest-Rebuild ───────────────────
const MANIFEST_DIRS = [
  'character_data', 'multiplayer_character_data', 'token_sampler_data',
  'application_programming_interface_key_container_data',
  'context_data', 'location_data',
  'transport_data', 'event_data',
  'world_data', 'prompt_block_data',
  'language_model_data', 'text_to_speech_model_data', 'speech_to_text_model_data',
  'image_generation_model_data', 'video_generation_model_data', 'decision_model_data', 'stop_pattern_data',
  'summarizer_data', 'retrieval_configuration_data',
  'interaction_messages', 'location_messages', 'transport_messages', 'file_messages',
  'interaction_data',
  'entity_folders', 'language_model_strategy_data', 'text_to_speech_model_strategy_data', 'speech_to_text_model_strategy_data',
  'image_generation_model_strategy_data', 'video_generation_model_strategy_data', 'decision_model_strategy_data', 'profile_data',
  'webpage_data', 'memory_data', 'audio_track_data',
  'account_data', 'multiplayer_data',
];

function sanitizeManifestDir(dirName: string): number {
  const dirPath = path.join(ROOT_DIR, 'user_data', dirName);
  const manifestPath = path.join(dirPath, 'manifest.json');
  ensureDirectory(dirPath);

  const filesOnDisk = fs.readdirSync(dirPath)
    .filter(f => f.endsWith('.json') && f !== 'manifest.json')
    .map(f => f.replace('.json', ''));

  if (!fs.existsSync(manifestPath) || filesOnDisk.length > 0) {
    try {
      const currentManifest = fs.existsSync(manifestPath)
        ? JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
        : [];
      const validIds = Array.isArray(currentManifest) ? currentManifest.filter((id: string) => filesOnDisk.includes(id)) : [];
      const finalManifest = Array.from(new Set([...validIds, ...filesOnDisk]));
      fs.writeFileSync(manifestPath, JSON.stringify(finalManifest, null, 2), 'utf-8');
    } catch {}
  }
  return filesOnDisk.length;
}

function sanitizeOrphanedSubMessages(
  dirName: 'interaction_messages' | 'location_messages' | 'transport_messages' | 'file_messages',
  chatHistoryField: 'interactionHistories' | 'locationHistories' | 'transportHistories' | 'fileHistories',
): number {
  const targetDir = path.join(ROOT_DIR, 'user_data', dirName);
  const chatsDir = path.join(ROOT_DIR, 'user_data', 'interaction_data');
  if (!fs.existsSync(targetDir)) return 0;

  const referencedIds = new Set<string>();
  if (fs.existsSync(chatsDir)) {
    const chatFiles = fs.readdirSync(chatsDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
    for (const file of chatFiles) {
      try {
        const raw = fs.readFileSync(path.join(chatsDir, file), 'utf-8');
        const chat = JSON.parse(raw);
        const histories = chat[chatHistoryField];
        if (histories && typeof histories === 'object' && !Array.isArray(histories)) {
          for (const key in histories) {
            const ids = histories[key];
            if (Array.isArray(ids)) {
              for (const id of ids) {
                if (typeof id === 'string') referencedIds.add(id);
              }
            }
          }
        }
      } catch {}
    }
  }

  const filesOnDisk = fs.readdirSync(targetDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
  let orphanedCount = 0;
  for (const file of filesOnDisk) {
    const msgId = file.replace(/\.json$/, '');
    if (!referencedIds.has(msgId)) {
      try { fs.unlinkSync(path.join(targetDir, file)); orphanedCount++; } catch {}
    }
  }

  const manifestPath = path.join(targetDir, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const raw = fs.readFileSync(manifestPath, 'utf-8');
      const manifest: unknown = JSON.parse(raw);
      if (Array.isArray(manifest)) {
        const cleaned = manifest.filter((id: unknown) => typeof id === 'string' && referencedIds.has(id));
        fs.writeFileSync(manifestPath, JSON.stringify(cleaned, null, 2), 'utf-8');
      }
    } catch {}
  }

  if (orphanedCount > 0) {
    log.warn(`Sanitized ${dirName}/: removed ${orphanedCount} orphaned message file${orphanedCount === 1 ? '' : 's'}`);
  }
  return orphanedCount;
}

function sanitizeOrphanedMessages(): number {
  return (
    sanitizeOrphanedSubMessages('interaction_messages', 'interactionHistories') +
    sanitizeOrphanedSubMessages('location_messages', 'locationHistories') +
    sanitizeOrphanedSubMessages('transport_messages', 'transportHistories') +
    sanitizeOrphanedSubMessages('file_messages', 'fileHistories')
  );
}

function sanitizeHollowMessages(): number {
  const messagesDir = path.join(ROOT_DIR, 'user_data', 'interaction_messages');
  if (!fs.existsSync(messagesDir)) return 0;

  const messageFiles = fs.readdirSync(messagesDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
  let hollowCount = 0;

  for (const file of messageFiles) {
    try {
      const raw = fs.readFileSync(path.join(messagesDir, file), 'utf-8');
      const msg = JSON.parse(raw);
      const hasText = Boolean(msg.text && String(msg.text));
      const hasFiles = Array.isArray(msg.files) && msg.files.length > 0;
      const hasFrontCamera = Boolean(msg.frontCameraImage);
      const hasToolResults = Array.isArray(msg.toolExecutionResults) && msg.toolExecutionResults.length > 0;
      if (msg.messageType === 'chat' && !hasText && !hasFiles && !hasFrontCamera && !hasToolResults) {
        fs.unlinkSync(path.join(messagesDir, file));
        hollowCount++;
      }
    } catch {}
  }

  if (hollowCount > 0) {
    log.warn(`Sanitized interaction_messages/: removed ${hollowCount} hollow message file${hollowCount === 1 ? '' : 's'}`);
  }
  return hollowCount;
}

function getExistingJsonIdsInDir(dirName: string): Set<string> {
  const dirPath = path.join(ROOT_DIR, 'user_data', dirName);
  const existingIds = new Set<string>();
  if (fs.existsSync(dirPath)) {
    const files = fs.readdirSync(dirPath).filter(f => f.endsWith('.json') && f !== 'manifest.json');
    for (const f of files) existingIds.add(f.replace(/\.json$/, ''));
  }
  return existingIds;
}

function sanitizeChatHistories(): number {
  const chatsDir = path.join(ROOT_DIR, 'user_data', 'interaction_data');
  if (!fs.existsSync(chatsDir)) return 0;

  const existingMessageIds = getExistingJsonIdsInDir('interaction_messages');
  const existingLocationMessageIds = getExistingJsonIdsInDir('location_messages');
  const existingTransportMessageIds = getExistingJsonIdsInDir('transport_messages');
  const existingFileMessageIds = getExistingJsonIdsInDir('file_messages');

  const chatFiles = fs.readdirSync(chatsDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
  let totalPruned = 0;

  const pruneHistoryMap = (
    historyObj: unknown,
    validIds: Set<string>,
  ): number => {
    if (!historyObj || typeof historyObj !== 'object' || Array.isArray(historyObj)) return 0;
    let prunedCount = 0;
    const record = historyObj as Record<string, unknown>;
    for (const key in record) {
      if (Array.isArray(record[key])) {
        const arr = record[key] as unknown[];
        const originalLength = arr.length;
        record[key] = arr.filter((id: unknown) => typeof id === 'string' && validIds.has(id));
        const diff = originalLength - (record[key] as unknown[]).length;
        if (diff > 0) prunedCount += diff;
      }
    }
    return prunedCount;
  };

  for (const file of chatFiles) {
    try {
      const filePath = path.join(chatsDir, file);
      const raw = fs.readFileSync(filePath, 'utf-8');
      const chat = JSON.parse(raw);
      let pruned = 0;
      let changed = false;

      const prunedInteraction = pruneHistoryMap(chat.interactionHistories, existingMessageIds);
      if (prunedInteraction > 0) { pruned += prunedInteraction; changed = true; }

      const prunedLocation = pruneHistoryMap(chat.locationHistories, existingLocationMessageIds);
      if (prunedLocation > 0) { pruned += prunedLocation; changed = true; }

      const prunedTransport = pruneHistoryMap(chat.transportHistories, existingTransportMessageIds);
      if (prunedTransport > 0) { pruned += prunedTransport; changed = true; }

      const prunedFile = pruneHistoryMap(chat.fileHistories, existingFileMessageIds);
      if (prunedFile > 0) { pruned += prunedFile; changed = true; }

      if (chat.scenes && typeof chat.scenes === 'object') {
        for (const [endMsgId, scene] of Object.entries(chat.scenes as Record<string, any>)) {
          const hasEndMsg = existingMessageIds.has(endMsgId);
          const hasStartMsg = Boolean(scene?.startMessageId && existingMessageIds.has(scene.startMessageId));
          if (!hasEndMsg || !hasStartMsg) {
            delete chat.scenes[endMsgId];
            pruned++;
            changed = true;
          }
        }
      }

      if (changed) {
        fs.writeFileSync(filePath, JSON.stringify(chat, null, 2), 'utf-8');
        totalPruned += pruned;
      }
    } catch {}
  }

  if (totalPruned > 0) {
    log.warn(`Sanitized chat histories: pruned ${totalPruned} dangling message/scene reference${totalPruned === 1 ? '' : 's'}`);
  }
  return totalPruned;
}

function sanitizeOrphanedSceneFiles(): number {
  const sceneFilesDir = path.join(ROOT_DIR, 'user_data', 'scene_files');
  const chatsDir = path.join(ROOT_DIR, 'user_data', 'interaction_data');
  if (!fs.existsSync(sceneFilesDir)) return 0;

  const referencedSceneFiles = new Set<string>();
  if (fs.existsSync(chatsDir)) {
    const chatFiles = fs.readdirSync(chatsDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
    for (const file of chatFiles) {
      try {
        const raw = fs.readFileSync(path.join(chatsDir, file), 'utf-8');
        const chat = JSON.parse(raw);
        if (chat.scenes && typeof chat.scenes === 'object') {
          for (const scene of Object.values(chat.scenes) as any[]) {
            if (scene && typeof scene.file === 'string' && scene.file) {
              referencedSceneFiles.add(scene.file);
            }
          }
        }
      } catch {}
    }
  }

  const filesOnDisk = fs.readdirSync(sceneFilesDir);
  let orphanedCount = 0;
  for (const file of filesOnDisk) {
    const baseName = file.replace(/\.[^/.]+$/, '');
    if (!referencedSceneFiles.has(file) && !referencedSceneFiles.has(baseName)) {
      try {
        fs.unlinkSync(path.join(sceneFilesDir, file));
        orphanedCount++;
      } catch {}
    }
  }

  if (orphanedCount > 0) {
    log.warn(`Sanitized scene_files/: removed ${orphanedCount} orphaned scene file${orphanedCount === 1 ? '' : 's'}`);
  }
  return orphanedCount;
}

function sanitizeOrphanedOutputFiles(): number {
  const outputFilesDir = path.join(ROOT_DIR, 'user_data', 'output_files');
  const messagesDir = path.join(ROOT_DIR, 'user_data', 'interaction_messages');
  if (!fs.existsSync(outputFilesDir)) return 0;

  const referencedOutputFiles = new Set<string>();
  const addRef = (val: unknown) => {
    if (typeof val !== 'string' || !val) return;
    const clean = val.replace(/^\/?(?:user_data\/)?output_files\//, '');
    referencedOutputFiles.add(clean);
    referencedOutputFiles.add(path.basename(clean));
  };

  if (fs.existsSync(messagesDir)) {
    const msgFiles = fs.readdirSync(messagesDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
    for (const file of msgFiles) {
      try {
        const raw = fs.readFileSync(path.join(messagesDir, file), 'utf-8');
        const msg = JSON.parse(raw);
        if (Array.isArray(msg.files)) {
          for (const f of msg.files) {
            if (typeof f === 'string') addRef(f);
            else if (f && typeof f === 'object') {
              addRef((f as any).fileName || (f as any).filename || (f as any).url || (f as any).path || (f as any).file);
            }
          }
        }
        if (Array.isArray(msg.toolExecutionResults)) {
          for (const tr of msg.toolExecutionResults) {
            if (tr && typeof tr === 'object') {
              addRef((tr as any).outputFile || (tr as any).fileName || (tr as any).filename || (tr as any).file || (tr as any).url || (tr as any).path);
              if (Array.isArray((tr as any).files)) {
                for (const tf of (tr as any).files) {
                  if (typeof tf === 'string') addRef(tf);
                  else if (tf && typeof tf === 'object') {
                    addRef(tf.fileName || tf.filename || tf.url || tf.path || tf.file);
                  }
                }
              }
            }
          }
        }
      } catch {}
    }
  }

  const filesOnDisk = fs.readdirSync(outputFilesDir);
  let orphanedCount = 0;
  for (const file of filesOnDisk) {
    const baseName = file.replace(/\.[^/.]+$/, '');
    if (!referencedOutputFiles.has(file) && !referencedOutputFiles.has(baseName)) {
      try {
        fs.unlinkSync(path.join(outputFilesDir, file));
        orphanedCount++;
      } catch {}
    }
  }

  if (orphanedCount > 0) {
    log.warn(`Sanitized output_files/: removed ${orphanedCount} orphaned output file${orphanedCount === 1 ? '' : 's'}`);
  }
  return orphanedCount;
}

function sanitizeToolPermissions(): number {
  const toolPermissionsPath = path.join(ROOT_DIR, 'user_data', 'tool_permissions.json');
  if (!fs.existsSync(toolPermissionsPath)) return 0;

  try {
    const raw = fs.readFileSync(toolPermissionsPath, 'utf-8');
    const toolPermissions = JSON.parse(raw);
    if (!toolPermissions || typeof toolPermissions !== 'object' || Array.isArray(toolPermissions)) return 0;

    const charactersDir = path.join(ROOT_DIR, 'user_data', 'character_data');
    const multiplayerCharactersDir = path.join(ROOT_DIR, 'user_data', 'multiplayer_character_data');
    const existingCharacterIds = new Set<string>();
    let hasCharacterFilesOnDisk = false;

    if (fs.existsSync(charactersDir)) {
      const charFiles = fs.readdirSync(charactersDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
      if (charFiles.length > 0) hasCharacterFilesOnDisk = true;
      for (const f of charFiles) existingCharacterIds.add(f.replace(/\.json$/, ''));
    }
    if (fs.existsSync(multiplayerCharactersDir)) {
      const mpCharFiles = fs.readdirSync(multiplayerCharactersDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
      for (const f of mpCharFiles) existingCharacterIds.add(f.replace(/\.json$/, ''));
    }

    const currentTimestamp = Date.now();
    let prunedCount = 0;
    let changed = false;

    for (const [characterId, characterToolPermissions] of Object.entries(toolPermissions)) {
      if (hasCharacterFilesOnDisk && !existingCharacterIds.has(characterId)) {
        delete toolPermissions[characterId];
        prunedCount++;
        changed = true;
        continue;
      }

      if (!characterToolPermissions || typeof characterToolPermissions !== 'object' || Array.isArray(characterToolPermissions)) {
        delete toolPermissions[characterId];
        prunedCount++;
        changed = true;
        continue;
      }

      for (const [toolType, permissionInfo] of Object.entries(characterToolPermissions as Record<string, any>)) {
        if (
          !permissionInfo ||
          typeof permissionInfo !== 'object' ||
          typeof permissionInfo.startTimestamp !== 'number' ||
          (typeof permissionInfo.expirationTimestamp === 'number' && currentTimestamp >= permissionInfo.expirationTimestamp)
        ) {
          delete (characterToolPermissions as Record<string, any>)[toolType];
          prunedCount++;
          changed = true;
        }
      }

      if (Object.keys(characterToolPermissions as object).length === 0) {
        delete toolPermissions[characterId];
        changed = true;
      }
    }

    if (changed) {
      fs.writeFileSync(toolPermissionsPath, JSON.stringify(toolPermissions, null, 2), 'utf-8');
      log.warn(`Sanitized tool_permissions.json: removed ${prunedCount} expired or orphaned tool permission${prunedCount === 1 ? '' : 's'}`);
    }

    return prunedCount;
  } catch {
    return 0;
  }
}

function runStartupSanitization(): void {
  log.info('Running startup data sanitization & manifest auto-scaffolding...');
  ensureDirectory(USER_FILES_DIR);
  let totalManifestOrphans = 0;
  for (const dir of MANIFEST_DIRS) totalManifestOrphans += sanitizeManifestDir(dir);

  const hollowMessages = sanitizeHollowMessages();
  const orphanedMessages = sanitizeOrphanedMessages();
  const prunedReferences = sanitizeChatHistories();
  const orphanedSceneFiles = sanitizeOrphanedSceneFiles();
  const orphanedOutputFiles = sanitizeOrphanedOutputFiles();
  const prunedToolPermissions = sanitizeToolPermissions();

  sanitizeManifestDir('interaction_messages');
  sanitizeManifestDir('location_messages');
  sanitizeManifestDir('transport_messages');
  sanitizeManifestDir('file_messages');

  const totalCleaned =
    totalManifestOrphans +
    hollowMessages +
    orphanedMessages +
    prunedReferences +
    orphanedSceneFiles +
    orphanedOutputFiles +
    prunedToolPermissions;

  if (totalCleaned > 0) {
    log.success(`Startup sanitization complete: ${totalCleaned} issues fixed.`);
  } else {
    log.info('Startup sanitization: data is clean.');
  }
}

// ─── Fast Snippet Extractor for Search ────────────────────────────────
function createSnippet(text: string, query: string, radius = 50): string {
  const lowerText = text.toLowerCase();
  const idx = lowerText.indexOf(query.toLowerCase());
  if (idx === -1) return text.slice(0, radius * 2);
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + query.length + radius);
  return `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`;
}

app.get('/search', async (req, response) => {
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  const limit = Math.min(Number.parseInt(String(req.query.limit || '40'), 10), 100);
  if (!query) return response.json({ query, results: [], count: 0, durationMs: 0 });

  const startTime = Date.now();
  const lowerQuery = query.toLowerCase();
  const chatsDir = path.join(ROOT_DIR, 'user_data', 'interaction_data');
  const messagesDir = path.join(ROOT_DIR, 'user_data', 'interaction_messages');

  const messageToChatsMap = new Map<string, Array<{ chatId: string; chatName: string }>>();
  const chatResults: Array<{ type: 'chat'; id: string; name: string }> = [];

  if (fs.existsSync(chatsDir)) {
    const chatFiles = fs.readdirSync(chatsDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
    for (const file of chatFiles) {
      try {
        const raw = fs.readFileSync(path.join(chatsDir, file), 'utf-8');
        const chat = JSON.parse(raw);
        const chatId = file.replace(/\.json$/, '');
        const chatName = chat.name || 'Untitled Session';
        if (chatName.toLowerCase().includes(lowerQuery)) {
          chatResults.push({ type: 'chat', id: chatId, name: chatName });
        }
        if (chat.interactionHistories && typeof chat.interactionHistories === 'object') {
          for (const locId in chat.interactionHistories) {
            const msgIds = chat.interactionHistories[locId];
            if (Array.isArray(msgIds)) {
              for (const msgId of msgIds) {
                if (typeof msgId === 'string') {
                  let list = messageToChatsMap.get(msgId);
                  if (!list) { list = []; messageToChatsMap.set(msgId, list); }
                  if (!list.some(c => c.chatId === chatId)) list.push({ chatId, chatName });
                }
              }
            }
          }
        }
      } catch {}
    }
  }

  const messageResults: Array<{
    type: 'message'; id: string; chats: Array<{ chatId: string; chatName: string }>;
    characterId?: string; snippet: string; timestamp: number;
  }> = [];

  if (fs.existsSync(messagesDir)) {
    const msgFiles = fs.readdirSync(messagesDir).filter(f => f.endsWith('.json') && f !== 'manifest.json');
    for (const file of msgFiles) {
      if (messageResults.length >= limit) break;
      try {
        const filePath = path.join(messagesDir, file);
        const raw = fs.readFileSync(filePath, 'utf-8');
        if (raw.toLowerCase().includes(lowerQuery)) {
          const msg = JSON.parse(raw);
          const msgId = file.replace(/\.json$/, '');
          const text = msg.text || '';
          if (text.toLowerCase().includes(lowerQuery)) {
            messageResults.push({
              type: 'message',
              id: msgId,
              chats: messageToChatsMap.get(msgId) || [],
              characterId: msg.characterId,
              snippet: createSnippet(text, query),
              timestamp: msg.lastUpdatedTimestamp || msg.firstCreatedTimestamp || 0,
            });
          }
        }
      } catch {}
    }
  }

  const allResults = [...chatResults, ...messageResults].slice(0, limit);
  response.json({ query, results: allResults, count: allResults.length, durationMs: Date.now() - startTime });
});

// --- /user_data routes with Automatic Folder Auto-Scaffolding ---
app.use('/user_data', (req, response) => {
  const rawPath = req.path?.startsWith('/') ? req.path.slice(1) : req.path;
  let relativePath: string;
  try {
    relativePath = rawPath ? decodeURIComponent(rawPath) : '';
  } catch {
    return response.status(400).json({ error: 'Malformed path encoding' });
  }
  const userDataRoot = path.resolve(ROOT_DIR, 'user_data');
  const filePath = path.resolve(userDataRoot, relativePath);

  if (
    !relativePath ||
    relativePath.includes('..') ||
    (filePath !== userDataRoot && !filePath.startsWith(userDataRoot + path.sep))
  ) {
    return response.status(403).json({ error: 'Invalid path structure' });
  }

  const directory = path.dirname(filePath);

  if (req.method === 'HEAD') {
    if (!fs.existsSync(filePath)) {
      for (const ext of ALL_MEDIA_EXTENSIONS) {
        if (fs.existsSync(filePath + ext)) {
          response.setHeader('Content-Type', getMimeType(ext));
          return response.status(200).end();
        }
      }
      return response.status(404).end();
    }
    fs.stat(filePath, (error, stats) => {
      if (error) return response.status(500).end();
      response.setHeader('Content-Length', stats.size);
      const ext = path.extname(filePath).toLowerCase();
      if (ALL_MEDIA_EXTENSIONS.includes(ext) || isMediaUploadPath(relativePath)) response.setHeader('Content-Type', getMimeType(ext));
      response.status(200).end();
    });
    return;
  }

  if (req.method === 'GET') {
    if (!fs.existsSync(filePath)) {
      for (const ext of ALL_MEDIA_EXTENSIONS) {
        const withExt = filePath + ext;
        if (fs.existsSync(withExt)) {
          response.setHeader('Content-Type', getMimeType(ext));
          return fs.readFile(withExt, (ie, buf) => ie ? response.status(500).send('Media Read Error') : response.send(buf));
        }
      }
      return response.status(404).json({ error: 'Resource not found' });
    }
    fs.stat(filePath, (error, stats) => {
      if (error) return response.status(500).json({ error: 'FS Error' });
      if (stats.isDirectory()) {
        const dirName = path.basename(filePath);
        if (MANIFEST_DIRS.includes(dirName)) {
          sanitizeManifestDir(dirName);
        }
        const manifestPath = path.join(filePath, 'manifest.json');
        if (!fs.existsSync(manifestPath)) {
          try { fs.writeFileSync(manifestPath, '[]', 'utf-8'); } catch {}
        }
        fs.readdir(filePath, (err, files) => err ? response.status(500).json({ error: 'Read Error' }) : response.json(files));
      } else {
        const ext = path.extname(filePath).toLowerCase();
        if (isMediaUploadPath(relativePath) || (ext !== '.json' && ALL_MEDIA_EXTENSIONS.includes(ext))) {
          response.setHeader('Content-Type', getMimeType(ext));
          fs.readFile(filePath, (ie, buf) => ie ? response.status(500).send('Media Read Error') : response.send(buf));
        } else {
          fs.readFile(filePath, 'utf8', (err, data) => {
            if (err) return response.status(500).json({ error: 'Read Error' });
            if (ext === '.json') response.setHeader('Content-Type', 'application/json');
            response.send(data);
          });
        }
      }
    });
    return;
  }

  if (req.method === 'PUT') {
    if (!fs.existsSync(directory)) {
      try { fs.mkdirSync(directory, { recursive: true }); } catch (e: any) {
        return response.status(500).json({ error: 'Mkdir Failed', details: e.message });
      }
    }
    const body: unknown = req.body;
    const base64 = typeof body === 'object' && body !== null && 'base64' in body && typeof (body as any).base64 === 'string'
      ? (body as any).base64 : undefined;

    if (isMediaUploadPath(relativePath) && base64) {
      try {
        const buffer = Buffer.from(base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
        return fs.writeFile(filePath, buffer, err => {
          if (err) return response.status(500).json({ error: 'Write Media Failed' });
          broadcastSyncChange('PUT', relativePath, req.headers['x-client-id'] as string);
          response.json({ success: true });
        });
      } catch { return response.status(400).json({ error: 'Invalid Base64' }); }
    }
    fs.writeFile(filePath, JSON.stringify(body, null, 2), err => {
      if (err) return response.status(500).json({ error: 'Write JSON Failed' });
      broadcastSyncChange('PUT', relativePath, req.headers['x-client-id'] as string);
      response.json({ success: true });
    });
    return;
  }

  if (req.method === 'DELETE') {
    fs.unlink(filePath, (error) => {
      if (error && error.code !== 'ENOENT') return response.status(500).json({ error: 'Delete Failed' });
      const relativeDir = path.dirname(relativePath);
      const fileName = path.basename(filePath);
      if (MANIFEST_DIRS.includes(relativeDir) && fileName.endsWith('.json') && fileName !== 'manifest.json') {
        const id = fileName.replace(/\.json$/, '');
        const manifestPath = path.join(directory, 'manifest.json');
        if (fs.existsSync(manifestPath)) {
          try {
            const manifest: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
            if (Array.isArray(manifest)) {
              const cleaned = manifest.filter(entry => String(entry) !== id);
              fs.writeFileSync(manifestPath, JSON.stringify(cleaned, null, 2), 'utf-8');
            }
          } catch {}
        }
        if (relativeDir === 'character_data' || relativeDir === 'multiplayer_character_data') {
          const toolPermissionsPath = path.join(userDataRoot, 'tool_permissions.json');
          if (fs.existsSync(toolPermissionsPath)) {
            try {
              const toolPermissions: unknown = JSON.parse(fs.readFileSync(toolPermissionsPath, 'utf-8'));
              if (toolPermissions && typeof toolPermissions === 'object' && !Array.isArray(toolPermissions) && id in toolPermissions) {
                delete (toolPermissions as Record<string, unknown>)[id];
                fs.writeFileSync(toolPermissionsPath, JSON.stringify(toolPermissions, null, 2), 'utf-8');
              }
            } catch {}
          }
        }
      }
      broadcastSyncChange('DELETE', relativePath, req.headers['x-client-id'] as string);
      response.json({ success: true });
    });
    return;
  }
  response.status(405).json({ error: 'Method Not Allowed' });
});

// --- Language, Image Generation, Video Generation, Decision, Text-to-Speech & Speech-to-Text Model Management ---
const LANGUAGE_MODEL_ROUTE = '/language_models';
const LANGUAGE_MODEL_STATUS_ROUTE    = `${LANGUAGE_MODEL_ROUTE}/status`;
const LANGUAGE_MODEL_LOAD_ROUTE      = `${LANGUAGE_MODEL_ROUTE}/load`;
const LANGUAGE_MODEL_UNLOAD_ROUTE    = `${LANGUAGE_MODEL_ROUTE}/unload`;
const LANGUAGE_MODEL_RECONCILE_ROUTE = `${LANGUAGE_MODEL_ROUTE}/reconcile`;
const LANGUAGE_MODEL_INSTALL_ROUTE   = `${LANGUAGE_MODEL_ROUTE}/install`;
const LANGUAGE_MODEL_CANCEL_ROUTE    = `${LANGUAGE_MODEL_ROUTE}/cancel`;
const LANGUAGE_MODEL_DELETE_ROUTE    = `${LANGUAGE_MODEL_ROUTE}/delete`;

const IMAGE_GENERATION_MODEL_ROUTE = '/image_generation_models';
const IMAGE_GENERATION_MODEL_STATUS_ROUTE    = `${IMAGE_GENERATION_MODEL_ROUTE}/status`;
const IMAGE_GENERATION_MODEL_LOAD_ROUTE      = `${IMAGE_GENERATION_MODEL_ROUTE}/load`;
const IMAGE_GENERATION_MODEL_UNLOAD_ROUTE    = `${IMAGE_GENERATION_MODEL_ROUTE}/unload`;
const IMAGE_GENERATION_MODEL_RECONCILE_ROUTE = `${IMAGE_GENERATION_MODEL_ROUTE}/reconcile`;
const IMAGE_GENERATION_MODEL_INSTALL_ROUTE   = `${IMAGE_GENERATION_MODEL_ROUTE}/install`;
const IMAGE_GENERATION_MODEL_CANCEL_ROUTE    = `${IMAGE_GENERATION_MODEL_ROUTE}/cancel`;
const IMAGE_GENERATION_MODEL_DELETE_ROUTE    = `${IMAGE_GENERATION_MODEL_ROUTE}/delete`;

const VIDEO_GENERATION_MODEL_ROUTE = '/video_generation_models';
const VIDEO_GENERATION_MODEL_STATUS_ROUTE    = `${VIDEO_GENERATION_MODEL_ROUTE}/status`;
const VIDEO_GENERATION_MODEL_LOAD_ROUTE      = `${VIDEO_GENERATION_MODEL_ROUTE}/load`;
const VIDEO_GENERATION_MODEL_UNLOAD_ROUTE    = `${VIDEO_GENERATION_MODEL_ROUTE}/unload`;
const VIDEO_GENERATION_MODEL_RECONCILE_ROUTE = `${VIDEO_GENERATION_MODEL_ROUTE}/reconcile`;
const VIDEO_GENERATION_MODEL_INSTALL_ROUTE   = `${VIDEO_GENERATION_MODEL_ROUTE}/install`;
const VIDEO_GENERATION_MODEL_CANCEL_ROUTE    = `${VIDEO_GENERATION_MODEL_ROUTE}/cancel`;
const VIDEO_GENERATION_MODEL_DELETE_ROUTE    = `${VIDEO_GENERATION_MODEL_ROUTE}/delete`;

const DECISION_MODEL_ROUTE = '/decision_models';
const DECISION_MODEL_STATUS_ROUTE    = `${DECISION_MODEL_ROUTE}/status`;
const DECISION_MODEL_LOAD_ROUTE      = `${DECISION_MODEL_ROUTE}/load`;
const DECISION_MODEL_UNLOAD_ROUTE    = `${DECISION_MODEL_ROUTE}/unload`;
const DECISION_MODEL_RECONCILE_ROUTE = `${DECISION_MODEL_ROUTE}/reconcile`;
const DECISION_MODEL_INSTALL_ROUTE   = `${DECISION_MODEL_ROUTE}/install`;
const DECISION_MODEL_CANCEL_ROUTE    = `${DECISION_MODEL_ROUTE}/cancel`;
const DECISION_MODEL_DELETE_ROUTE    = `${DECISION_MODEL_ROUTE}/delete`;

const TEXT_TO_SPEECH_MODEL_ROUTE = '/text_to_speech_models';
const TEXT_TO_SPEECH_MODEL_STATUS_ROUTE    = `${TEXT_TO_SPEECH_MODEL_ROUTE}/status`;
const TEXT_TO_SPEECH_MODEL_LOAD_ROUTE      = `${TEXT_TO_SPEECH_MODEL_ROUTE}/load`;
const TEXT_TO_SPEECH_MODEL_UNLOAD_ROUTE    = `${TEXT_TO_SPEECH_MODEL_ROUTE}/unload`;
const TEXT_TO_SPEECH_MODEL_RECONCILE_ROUTE = `${TEXT_TO_SPEECH_MODEL_ROUTE}/reconcile`;
const TEXT_TO_SPEECH_MODEL_INSTALL_ROUTE   = `${TEXT_TO_SPEECH_MODEL_ROUTE}/install`;
const TEXT_TO_SPEECH_MODEL_CANCEL_ROUTE    = `${TEXT_TO_SPEECH_MODEL_ROUTE}/cancel`;
const TEXT_TO_SPEECH_MODEL_DELETE_ROUTE    = `${TEXT_TO_SPEECH_MODEL_ROUTE}/delete`;

const SPEECH_TO_TEXT_MODEL_ROUTE = '/speech_to_text_models';
const SPEECH_TO_TEXT_MODEL_STATUS_ROUTE    = `${SPEECH_TO_TEXT_MODEL_ROUTE}/status`;
const SPEECH_TO_TEXT_MODEL_LOAD_ROUTE      = `${SPEECH_TO_TEXT_MODEL_ROUTE}/load`;
const SPEECH_TO_TEXT_MODEL_UNLOAD_ROUTE    = `${SPEECH_TO_TEXT_MODEL_ROUTE}/unload`;
const SPEECH_TO_TEXT_MODEL_RECONCILE_ROUTE = `${SPEECH_TO_TEXT_MODEL_ROUTE}/reconcile`;
const SPEECH_TO_TEXT_MODEL_INSTALL_ROUTE   = `${SPEECH_TO_TEXT_MODEL_ROUTE}/install`;
const SPEECH_TO_TEXT_MODEL_CANCEL_ROUTE    = `${SPEECH_TO_TEXT_MODEL_ROUTE}/cancel`;
const SPEECH_TO_TEXT_MODEL_DELETE_ROUTE    = `${SPEECH_TO_TEXT_MODEL_ROUTE}/delete`;

function getCategoryActiveModelsStatus(category: ModelCategory) {
  return Array.from(activeModels.entries())
    .filter(([_, instance]) => instance.category === category)
    .map(([id, instance]) => ({
      id,
      port: instance.port,
      status: instance.status,
      backend: instance.backend,
      modelPath: instance.modelPath,
      uptime: Date.now() - instance.startTime,
    }));
}

/**
 * Keeps ONLY the active models in `category` that intersect with `allowedIds`.
 * Any running model in `category` whose ID is not in `allowedIds` is terminated and unloaded from VRAM.
 */
function reconcileCategoryModels(category: ModelCategory, allowedIds: Set<string>): string[] {
  const unloadedIds: string[] = [];
  for (const [id, instance] of activeModels.entries()) {
    if (instance.category === category && !allowedIds.has(id)) {
      log.info(`[Reconcile:${category}] Unloading non-intersecting ${instance.backend} model "${id}" (port ${instance.port})...`);
      terminateChildProcess(instance.process);
      activeModels.delete(id);
      unloadedIds.push(id);
    }
  }
  return unloadedIds;
}

const createStatusHandler = (category: ModelCategory) => (_req: express.Request, response: express.Response) => {
  const status = getCategoryActiveModelsStatus(category);
  response.json({ activeModels: status, count: status.length });
};

const createReconcileHandler = (category: ModelCategory) => (req: express.Request, response: express.Response) => {
  const rawIds = Array.isArray(req.body?.activeIds)
    ? req.body.activeIds
    : Array.isArray(req.body?.activeModelIds)
      ? req.body.activeModelIds
      : [];
  const allowedIds = new Set<string>(rawIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0));
  const unloadedIds = reconcileCategoryModels(category, allowedIds);
  const remaining = getCategoryActiveModelsStatus(category);
  response.json({
    success: true,
    unloadedIds,
    activeModels: remaining,
    count: remaining.length,
  });
};

const createListBackendsHandler = (category: ModelCategory) => (_req: express.Request, res: express.Response) => {
  const result = Object.entries(BACKEND_CONFIGS)
    .filter(([_, cfg]) => cfg.categories.includes(category))
    .map(([name, cfg]) => ({
      name,
      installed: fs.existsSync(cfg.binaryPath),
      binaryPath: cfg.binaryPath,
    }));
  res.json({ success: true, backends: result });
};

app.get(LANGUAGE_MODEL_STATUS_ROUTE, createStatusHandler('languageModel'));
app.get(IMAGE_GENERATION_MODEL_STATUS_ROUTE, createStatusHandler('image'));
app.get(VIDEO_GENERATION_MODEL_STATUS_ROUTE, createStatusHandler('video'));
app.get(DECISION_MODEL_STATUS_ROUTE, createStatusHandler('decisionModel'));
app.get(TEXT_TO_SPEECH_MODEL_STATUS_ROUTE, createStatusHandler('textToSpeechModel'));
app.get(SPEECH_TO_TEXT_MODEL_STATUS_ROUTE, createStatusHandler('speechToTextModel'));

app.post(LANGUAGE_MODEL_RECONCILE_ROUTE, createReconcileHandler('languageModel'));
app.post(IMAGE_GENERATION_MODEL_RECONCILE_ROUTE, createReconcileHandler('image'));
app.post(VIDEO_GENERATION_MODEL_RECONCILE_ROUTE, createReconcileHandler('video'));
app.post(DECISION_MODEL_RECONCILE_ROUTE, createReconcileHandler('decisionModel'));
app.post(TEXT_TO_SPEECH_MODEL_RECONCILE_ROUTE, createReconcileHandler('textToSpeechModel'));
app.post(SPEECH_TO_TEXT_MODEL_RECONCILE_ROUTE, createReconcileHandler('speechToTextModel'));

app.get(LANGUAGE_MODEL_ROUTE, createListBackendsHandler('languageModel'));
app.get(IMAGE_GENERATION_MODEL_ROUTE, createListBackendsHandler('image'));
app.get(VIDEO_GENERATION_MODEL_ROUTE, createListBackendsHandler('video'));
app.get(DECISION_MODEL_ROUTE, createListBackendsHandler('decisionModel'));
app.get(TEXT_TO_SPEECH_MODEL_ROUTE, createListBackendsHandler('textToSpeechModel'));
app.get(SPEECH_TO_TEXT_MODEL_ROUTE, createListBackendsHandler('speechToTextModel'));

const handleInstall = async (req: express.Request, res: express.Response) => {
  const { backend } = req.body;
  if (!backend || !BACKEND_CONFIGS[backend as LocalBackend]) {
    return res.status(400).json({ error: `Invalid backend "${backend}".` });
  }

  try {
    installBackendOnDemand(backend as LocalBackend).catch((err) => {
      log.error(`[InstallManager] ${backend} failed: ${err.message}`);
      if (!cancelledInstalls.has(backend)) {
        broadcastNotify(backend as string, 'error', 0, `Installation failed: ${err.message}`);
      }
    });
    res.json({ success: true, message: `Installation for ${backend} started.` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

const handleCancel = (req: express.Request, res: express.Response) => {
  const { backend } = req.body;
  if (!backend) return res.status(400).json({ error: 'Missing backend' });

  cancelledInstalls.add(backend);
  broadcastNotify(backend, 'idle', 0, `Installation of ${backend} cancelled by user.`);
  activeNotifications.delete(backend);
  log.info(`[InstallManager] Cancellation requested for ${backend}.`);
  res.json({ success: true, message: `Cancellation requested for ${backend}.` });
};

const handleDelete = async (req: express.Request, res: express.Response) => {
  const { backend } = req.body;
  if (!backend || !BACKEND_CONFIGS[backend as LocalBackend]) {
    return res.status(400).json({ error: `Invalid backend "${backend}".` });
  }

  const config = BACKEND_CONFIGS[backend as LocalBackend];
  const destDir = config.cwd
    ? (path.isAbsolute(config.cwd) ? config.cwd : path.join(ROOT_DIR, config.cwd))
    : path.dirname(config.binaryPath);

  const activeBackendModels = Array.from(activeModels.values()).filter(m => m.backend === backend);
  if (activeBackendModels.length > 0) {
    return res.status(409).json({
      error: `Cannot delete ${backend} while ${activeBackendModels.length} model(s) are still loaded. Please unload them first.`,
    });
  }

  try {
    const normalizedDest = path.resolve(destDir);
    const normalizedRoot = path.resolve(ROOT_DIR);
    const normalizedBackendsRoot = path.resolve(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH);
    if (normalizedDest === normalizedRoot || normalizedDest === normalizedBackendsRoot) {
      return res.status(400).json({ error: 'Cannot delete shared or root directories.' });
    }

    if (fs.existsSync(destDir)) {
      log.info(`[DeleteManager] Moving ${backend} directory to trash: ${destDir}`);
      await trash([destDir]);
      activeNotifications.delete(backend);
      res.json({ success: true, message: `${backend} uninstalled and moved to trash.` });
    } else {
      res.json({ success: true, message: `${backend} files not found. Already uninstalled?` });
    }
  } catch (err: any) {
    log.error(`[DeleteManager] Failed to delete ${backend}: ${err.message}`);
    res.status(500).json({ error: `Failed to delete ${backend}: ${err.message}` });
  }
};

const createLoadHandler = (defaultCategory: ModelCategory) => async (req: express.Request, response: express.Response) => {
  const { id, modelPath = '', port: requestedPort, args = [], backend: requestedBackend, activeModelIds } = req.body;
  if (!id) return response.status(400).json({ error: 'Missing id' });

  if (Array.isArray(activeModelIds)) {
    const allowedSet = new Set<string>(activeModelIds.filter((k: unknown): k is string => typeof k === 'string'));
    allowedSet.add(id);
    reconcileCategoryModels(defaultCategory, allowedSet);
  }

  if (activeModels.has(id)) {
    return response.status(409).json({
      error: `Model ${id} is already loaded`,
      port: activeModels.get(id)?.port,
    });
  }

  const defaultBackend: LocalBackend =
    defaultCategory === 'image' || defaultCategory === 'video'
      ? 'stable-diffusion.cpp'
      : defaultCategory === 'decisionModel'
        ? 'Ollaya'
        : defaultCategory === 'speechToTextModel'
          ? 'whisper.cpp'
          : 'Llama.cpp';

  const backendName = (requestedBackend || defaultBackend) as LocalBackend;
  const config = BACKEND_CONFIGS[backendName];

  if (!config) {
    return response.status(400).json({
      error: `Unsupported local backend: ${backendName}. Supported: ${Object.keys(BACKEND_CONFIGS).join(', ')}`,
    });
  }

  const trimmedModelPath = typeof modelPath === 'string' ? modelPath.trim() : '';
  if (!trimmedModelPath && !config.optionalModelPath) {
    return response.status(400).json({ error: `Missing modelPath for ${backendName}` });
  }

  if (!fs.existsSync(config.binaryPath)) {
    log.info(`Backend binary for "${backendName}" not found at ${config.binaryPath}. Triggering automated on-demand installation...`);
    try {
      await installBackendOnDemand(backendName);
    } catch (installErr: any) {
      broadcastNotify(backendName, 'error', 0, `On-demand installation failed: ${installErr.message}`);
      return response.status(500).json({
        error: `Automated on-demand installation of "${backendName}" failed: ${installErr.message}`,
      });
    }

    if (!fs.existsSync(config.binaryPath)) {
      return response.status(500).json({
        error: `${backendName} installation routine completed, but executable was not found at ${config.binaryPath}.`,
      });
    }
  }

  const candidateResolvedPath = trimmedModelPath ? resolveModelPath(trimmedModelPath) : '';
  const isHfRepoForLlama =
    backendName === 'Llama.cpp' &&
    Boolean(trimmedModelPath) &&
    !fs.existsSync(candidateResolvedPath) &&
    isHuggingFaceRepoSlug(trimmedModelPath);

  const absoluteModelPath = config.modelNameNotPath || isHfRepoForLlama || !trimmedModelPath
    ? trimmedModelPath
    : candidateResolvedPath;

  if (!config.modelNameNotPath && !isHfRepoForLlama && absoluteModelPath && !fs.existsSync(absoluteModelPath)) {
    return response.status(404).json({ error: `Model file not found at ${absoluteModelPath}` });
  }

  const mutableArgs = Array.isArray(args) ? [...args] : [];
  if (backendName === 'Llama.cpp') validateAuxPaths(mutableArgs);

  const port = requestedPort || await getFreePort();
  log.info(`Starting ${backendName} (${defaultCategory}) "${id}" on port ${port} ...`);
  log.info(`Model path : ${absoluteModelPath || '(default / lazy)'}`);

  const launchArgs = config.buildArgs(absoluteModelPath, port, mutableArgs);
  log.info(`Launch args: ${launchArgs.join(' ')}`);

  const spawnCwd = config.cwd
    ? (path.isAbsolute(config.cwd) ? config.cwd : path.join(ROOT_DIR, config.cwd))
    : path.dirname(config.binaryPath);

  const envOverrides = config.envOverrides ? config.envOverrides(port, absoluteModelPath) : {};

  let processExited = false;

  const proc = spawn(config.binaryPath, launchArgs, {
    cwd: spawnCwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...envOverrides },
    shell: IS_WINDOWS && /\.(cmd|bat)$/i.test(config.binaryPath),
  });

  const instance: ModelInstance = {
    id,
    process: proc,
    port,
    status: 'starting',
    modelPath: absoluteModelPath,
    backend: backendName,
    category: defaultCategory,
    startTime: Date.now(),
  };

  activeModels.set(id, instance);

  proc.stdout?.on('data', (data: Buffer) => {
    const str = data.toString();
    if (str) log.backend(config.logLabel, `[${id}] ${str}`);
    if (config.readyPattern?.test(str)) instance.status = 'ready';
  });

  proc.stderr?.on('data', (data: Buffer) => {
    const str = data.toString();
    if (!str) return;
    const lowerStr = str.toLowerCase();
    const isError = lowerStr.includes('error:') || lowerStr.includes('fatal') || lowerStr.includes('failed to') || lowerStr.includes('abort');
    const isFalsePositive = lowerStr.includes('was not control-type') || lowerStr.includes('overridden') || lowerStr.includes('already set by user');
    if (isError && !isFalsePositive) log.error(`[${config.logLabel}:${id}] ${str}`);
    else log.backend(config.logLabel, `[${id}] ${str}`);
  });

  proc.on('exit', (code) => {
    processExited = true;
    log.warn(`[${config.logLabel}:${id}] Process exited with code ${code}`);
    activeModels.delete(id);
  });

  proc.on('error', (err) => {
    processExited = true;
    log.error(`[${config.logLabel}:${id}] Spawn error: ${err.message}`);
    activeModels.delete(id);
  });

  const healthUrl = config.healthUrl(port);
  const readyTimeoutMs = config.readyTimeoutMs ?? 90000;
  const isReady = await waitForModelReady(healthUrl, readyTimeoutMs, () => processExited);

  if (!isReady) {
    instance.status = 'error';
    const failReason = processExited
      ? `${backendName} process exited unexpectedly during startup`
      : `${backendName} model "${id}" failed to start within ${Math.round(readyTimeoutMs / 1000)}s timeout`;
    log.error(`${failReason}. Killing process.`);
    terminateChildProcess(proc);
    activeModels.delete(id);
    return response.status(processExited ? 500 : 504).json({ error: failReason });
  }

  try {
    if (absoluteModelPath && (backendName === 'Ollaya' || backendName === 'Ollama')) {
      await ensureDaemonModelPulled(backendName, port, absoluteModelPath);
    }
  } catch (pullErr: any) {
    instance.status = 'error';
    log.error(`[${backendName}:${id}] Model pull failed: ${pullErr.message}`);
    terminateChildProcess(proc);
    activeModels.delete(id);
    return response.status(500).json({ error: pullErr.message });
  }

  instance.status = 'ready';
  log.success(`${backendName} model "${id}" loaded successfully on port ${port}`);
  response.json({ success: true, id, port, status: 'ready', backend: backendName, category: defaultCategory });
};

const handleUnload = (req: express.Request, response: express.Response) => {
  const { id } = req.body;
  if (!id) return response.status(400).json({ error: 'Missing id' });

  const instance = activeModels.get(id);
  if (!instance) return response.status(404).json({ error: `Model ${id} not found` });

  log.info(`Unloading ${instance.backend} model "${id}" ...`);
  terminateChildProcess(instance.process);
  activeModels.delete(id);
  log.success(`${instance.backend} model "${id}" unloaded`);
  response.json({ success: true, message: 'Model unloaded' });
};

app.post(LANGUAGE_MODEL_INSTALL_ROUTE, handleInstall);
app.post(IMAGE_GENERATION_MODEL_INSTALL_ROUTE, handleInstall);
app.post(VIDEO_GENERATION_MODEL_INSTALL_ROUTE, handleInstall);
app.post(DECISION_MODEL_INSTALL_ROUTE, handleInstall);
app.post(TEXT_TO_SPEECH_MODEL_INSTALL_ROUTE, handleInstall);
app.post(SPEECH_TO_TEXT_MODEL_INSTALL_ROUTE, handleInstall);

app.post(LANGUAGE_MODEL_CANCEL_ROUTE, handleCancel);
app.post(IMAGE_GENERATION_MODEL_CANCEL_ROUTE, handleCancel);
app.post(VIDEO_GENERATION_MODEL_CANCEL_ROUTE, handleCancel);
app.post(DECISION_MODEL_CANCEL_ROUTE, handleCancel);
app.post(TEXT_TO_SPEECH_MODEL_CANCEL_ROUTE, handleCancel);
app.post(SPEECH_TO_TEXT_MODEL_CANCEL_ROUTE, handleCancel);

app.post(LANGUAGE_MODEL_DELETE_ROUTE, handleDelete);
app.post(IMAGE_GENERATION_MODEL_DELETE_ROUTE, handleDelete);
app.post(VIDEO_GENERATION_MODEL_DELETE_ROUTE, handleDelete);
app.post(DECISION_MODEL_DELETE_ROUTE, handleDelete);
app.post(TEXT_TO_SPEECH_MODEL_DELETE_ROUTE, handleDelete);
app.post(SPEECH_TO_TEXT_MODEL_DELETE_ROUTE, handleDelete);

app.post(LANGUAGE_MODEL_LOAD_ROUTE, createLoadHandler('languageModel'));
app.post(IMAGE_GENERATION_MODEL_LOAD_ROUTE, createLoadHandler('image'));
app.post(VIDEO_GENERATION_MODEL_LOAD_ROUTE, createLoadHandler('video'));
app.post(DECISION_MODEL_LOAD_ROUTE, createLoadHandler('decisionModel'));
app.post(TEXT_TO_SPEECH_MODEL_LOAD_ROUTE, createLoadHandler('textToSpeechModel'));
app.post(SPEECH_TO_TEXT_MODEL_LOAD_ROUTE, createLoadHandler('speechToTextModel'));

app.post(LANGUAGE_MODEL_UNLOAD_ROUTE, handleUnload);
app.post(IMAGE_GENERATION_MODEL_UNLOAD_ROUTE, handleUnload);
app.post(VIDEO_GENERATION_MODEL_UNLOAD_ROUTE, handleUnload);
app.post(DECISION_MODEL_UNLOAD_ROUTE, handleUnload);
app.post(TEXT_TO_SPEECH_MODEL_UNLOAD_ROUTE, handleUnload);
app.post(SPEECH_TO_TEXT_MODEL_UNLOAD_ROUTE, handleUnload);

app.all('/proxy/:modelId/{*path}', async (req, response) => {
  const modelId       = req.params.modelId;
  const rawPath       = (req.params as { path?: string | string[] }).path;
  const remainingPath = Array.isArray(rawPath) ? rawPath.join('/') : (rawPath || '');
  const instance      = activeModels.get(modelId);

  if (!instance || instance.status !== 'ready') {
    return response.status(503).json({ error: `Model ${modelId} is not loaded or ready` });
  }

  const queryIdx = req.originalUrl.indexOf('?');
  const queryStr = queryIdx !== -1 ? req.originalUrl.slice(queryIdx) : '';
  const targetUrl = `http://127.0.0.1:${instance.port}/${remainingPath}${queryStr}`;
  const skippedRequestHeaders = new Set(['host', 'content-length', 'connection', 'accept-encoding']);

  try {
    let requestBody: BodyInit | undefined = undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const bodyObj = (req.body && typeof req.body === 'object') ? { ...req.body } : req.body;
        // Automatically convert a local speaker_ref file path into speaker_ref_b64 for llama-server /tts or /v1/audio/speech
        if (
          bodyObj &&
          typeof bodyObj === 'object' &&
          !bodyObj.speaker_ref_b64 &&
          typeof bodyObj.speaker_ref === 'string' &&
          bodyObj.speaker_ref.trim()
        ) {
          const resolvedSpeakerPath = resolveModelPath(bodyObj.speaker_ref.trim());
          if (fs.existsSync(resolvedSpeakerPath) && fs.statSync(resolvedSpeakerPath).isFile()) {
            try {
              bodyObj.speaker_ref_b64 = fs.readFileSync(resolvedSpeakerPath).toString('base64');
              delete bodyObj.speaker_ref;
            } catch {}
          }
        }
        requestBody = JSON.stringify(bodyObj);
      } else {
        const rawChunks: Buffer[] = [];
        for await (const chunk of req) {
          rawChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        if (rawChunks.length > 0) {
          requestBody = new Uint8Array(Buffer.concat(rawChunks));
        }
      }
    }

    const proxyRes = await fetch(targetUrl, {
      method: req.method,
      headers: Object.fromEntries(
        Object.entries(req.headers).flatMap(([key, value]) =>
          value === undefined || skippedRequestHeaders.has(key.toLowerCase())
            ? []
            : [[key, Array.isArray(value) ? value.join(', ') : value]],
        ),
      ),
      body: requestBody,
    });

    response.status(proxyRes.status);
    proxyRes.headers.forEach((value, key) => {
      const skipHeaders = ['transfer-encoding', 'connection', 'keep-alive', 'content-encoding', 'content-length'];
      if (!skipHeaders.includes(key.toLowerCase())) response.setHeader(key, value);
    });

    if (proxyRes.body) {
      const reader = proxyRes.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) { response.end(); break; }
        response.write(Buffer.from(value));
      }
    } else {
      response.end();
    }
  } catch (error: any) {
    response.status(502).json({ error: 'Proxy error', details: error.message });
  }
});

// --- GPU Status Endpoint ---
app.get('/gpu/status', (_req, response) => {
  const now = Date.now();
  if (now - lastGpuQueryTime < GPU_QUERY_MIN_INTERVAL_MS && lastGpuStatus) {
    return response.json(lastGpuStatus);
  }
  const status = queryGpuStatus();
  if (status) {
    lastGpuStatus    = status;
    lastGpuQueryTime = now;
    response.json(status);
  } else if (lastGpuStatus) {
    response.json(lastGpuStatus);
  } else {
    response.json({
      vendor: detectedGpuVendor,
      utilizationPercent: 0,
      memoryUsedMB: 0,
      memoryTotalMB: 0,
      temperatureC: null,
      powerWatts: null,
      name: 'No GPU detected',
      timestamp: now,
    });
  }
});

// --- Web Fetch Proxy (Puppeteer CORS bypass) ---
import puppeteer, { type Browser, type Page } from 'puppeteer';

const MAX_CONCURRENT_WEB_PAGES = 3;
let activeWebFetchSlots = 0;
const webFetchWaitQueue: Array<() => void> = [];
let webFetchBrowser: Browser | null = null;
let webFetchBrowserLaunchPromise: Promise<Browser> | null = null;
let webFetchBrowserClosingPromise: Promise<void> | null = null;
let webFetchInitialBlankPage: Page | null = null;
let activeWebFetchPages = 0;
let webFetchIdleTimer: NodeJS.Timeout | null = null;

async function acquireWebFetchSlot(): Promise<void> {
  if (activeWebFetchSlots < MAX_CONCURRENT_WEB_PAGES) {
    activeWebFetchSlots++;
    return;
  }
  await new Promise<void>((resolve) => {
    webFetchWaitQueue.push(resolve);
  });
}

function releaseWebFetchSlot(): void {
  const next = webFetchWaitQueue.shift();
  if (next) {
    next();
  } else {
    activeWebFetchSlots = Math.max(0, activeWebFetchSlots - 1);
  }
}

async function acquireWebFetchBrowser(): Promise<Browser> {
  if (webFetchIdleTimer) {
    clearTimeout(webFetchIdleTimer);
    webFetchIdleTimer = null;
  }
  if (webFetchBrowserClosingPromise) {
    await webFetchBrowserClosingPromise.catch(() => {});
  }
  if (webFetchBrowser && webFetchBrowser.connected) {
    return webFetchBrowser;
  }
  if (webFetchBrowserLaunchPromise) {
    return webFetchBrowserLaunchPromise;
  }

  webFetchBrowserLaunchPromise = (async () => {
    const launchArgs = ['--no-sandbox', '--disable-setuid-sandbox', '--window-size=700,700'];
    const profileDir = path.join(ROOT_DIR, 'user_data', 'browser_profile');
    ensureDirectory(profileDir);

    let browser: Browser;
    try {
      browser = await puppeteer.launch({
        headless: false,
        userDataDir: profileDir,
        args: launchArgs,
      });
    } catch (err: any) {
      log.warn(`[WebFetch] Launch with persistent browser_profile failed (${err.message}); falling back to isolated profile.`);
      browser = await puppeteer.launch({
        headless: false,
        args: launchArgs,
      });
    }

    webFetchBrowser = browser;
    try {
      const pages = await browser.pages();
      webFetchInitialBlankPage = pages[0] ?? null;
    } catch {
      webFetchInitialBlankPage = null;
    }

    browser.once('disconnected', () => {
      if (webFetchBrowser === browser) {
        webFetchBrowser = null;
        webFetchInitialBlankPage = null;
      }
    });

    return browser;
  })();

  try {
    return await webFetchBrowserLaunchPromise;
  } finally {
    webFetchBrowserLaunchPromise = null;
  }
}

function scheduleWebFetchBrowserClose(): void {
  if (activeWebFetchPages > 0) return;
  if (webFetchIdleTimer) clearTimeout(webFetchIdleTimer);
  webFetchIdleTimer = setTimeout(async () => {
    webFetchIdleTimer = null;
    if (activeWebFetchPages > 0) return;
    const browser = webFetchBrowser;
    webFetchBrowser = null;
    webFetchInitialBlankPage = null;
    if (browser && browser.connected) {
      const closing = browser.close().catch(() => {});
      webFetchBrowserClosingPromise = closing;
      try {
        await closing;
      } finally {
        if (webFetchBrowserClosingPromise === closing) {
          webFetchBrowserClosingPromise = null;
        }
      }
    }
  }, 750);
}

function cleanupWebFetchBrowser(): void {
  if (webFetchIdleTimer) {
    clearTimeout(webFetchIdleTimer);
    webFetchIdleTimer = null;
  }
  const browser = webFetchBrowser;
  webFetchBrowser = null;
  webFetchInitialBlankPage = null;
  if (browser) {
    try {
      const proc = browser.process();
      if (proc) terminateChildProcess(proc);
      else browser.close().catch(() => {});
    } catch {}
  }
}

function isImageRequest(url: string, reqHeaders?: Record<string, unknown>): boolean {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch { /* fallback to raw url */ }
  if (/\.(png|jpe?g|webp|gif|svg|ico|avif|bmp|tiff)$/i.test(pathname)) {
    return true;
  }
  const accept = reqHeaders?.Accept ?? reqHeaders?.accept;
  return typeof accept === 'string' && accept.trim().toLowerCase().startsWith('image/');
}

function isBotChallenge(text: string, title = '', hasChallengeDom = false): boolean {
  if (hasChallengeDom) return true;
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  const lowerTitle = title.trim().toLowerCase();

  if (
    lowerTitle === 'just a moment...' ||
    lowerTitle.includes('attention required! | cloudflare') ||
    lowerTitle.includes('ddos-guard')
  ) {
    return true;
  }

  if (
    lower.includes('detected unusual traffic') ||
    lower.includes('bots use duckduckgo too') ||
    lower.includes('select all squares') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('challenges.cloudflare.com') ||
    lower.includes('verify you are human') ||
    lower.includes('enable javascript and cookies to continue')
  ) {
    return true;
  }

  if (
    trimmed.length < 1500 &&
    (lower.includes('just a moment...') ||
      lower.includes('please wait') ||
      lower.includes('please click here if you are not redirected') ||
      lower.includes('checking your browser'))
  ) {
    return true;
  }

  return false;
}

app.post('/api/web/fetch', async (req, response) => {
  req.setTimeout(0);
  response.setTimeout(0);

  const { url, headers: reqHeaders } = req.body;
  if (!url || typeof url !== 'string') {
    return response.status(400).json({ error: 'Missing url' });
  }

  if (isImageRequest(url, reqHeaders)) {
    try {
      const res = await fetch(url, { headers: reqHeaders });
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      const buffer = Buffer.from(await res.arrayBuffer());
      return response.json({ ok: res.ok, status: res.status, contentType, base64: buffer.toString('base64') });
    } catch { /* fallback to browser */ }
  }

  await acquireWebFetchSlot();

  let browser: Browser | null = null;
  let page: Page | null = null;
  let pageCounted = false;
  let clientClosed = false;

  const onResponseClose = () => {
    if (!response.writableEnded) {
      clientClosed = true;
      if (page && !page.isClosed()) {
        page.close().catch(() => {});
      }
    }
  };
  response.on('close', onResponseClose);

  try {
    if (clientClosed) return;

    activeWebFetchPages++;
    pageCounted = true;

    browser = await acquireWebFetchBrowser();
    if (clientClosed || !browser.connected) {
      if (!clientClosed && !response.headersSent) {
        return response.status(400).json({ ok: false, status: 400, contentType: '', error: 'Browser was closed before the page could be resolved.' });
      }
      return;
    }

    page = await browser.newPage();

    if (webFetchInitialBlankPage && webFetchInitialBlankPage !== page && !webFetchInitialBlankPage.isClosed()) {
      const blankToClose = webFetchInitialBlankPage;
      webFetchInitialBlankPage = null;
      blankToClose.close().catch(() => {});
    }

    page.setDefaultNavigationTimeout(0);
    page.setDefaultTimeout(0);

    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 0 });

    let finalText = '';
    let finalLinks: string[] = [];
    let finalImageUrls: string[] = [];

    while (!clientClosed && !page.isClosed() && browser.connected) {
      try {
        const extracted = await page.evaluate(() => {
          const text = document.body?.innerText || document.documentElement?.textContent || '';
          const title = document.title || '';
          const hasChallengeDom = Boolean(
            document.querySelector(
              '#challenge-running, #challenge-form, #cf-challenge-running, #cf-turnstile, .cf-turnstile, .g-recaptcha, .h-captcha, iframe[src*="challenges.cloudflare.com"], iframe[src*="recaptcha"], iframe[src*="hcaptcha.com"]'
            )
          );
          return { text, title, hasChallengeDom };
        });

        if (extracted.text.trim().length > 0 && !isBotChallenge(extracted.text, extracted.title, extracted.hasChallengeDom)) {
          await new Promise((r) => setTimeout(r, 1500));
          if (clientClosed || page.isClosed() || !browser.connected) break;

          const settled = await page.evaluate(() => {
            const text = document.body?.innerText || document.documentElement?.textContent || '';
            const title = document.title || '';
            const hasChallengeDom = Boolean(
              document.querySelector(
                '#challenge-running, #challenge-form, #cf-challenge-running, #cf-turnstile, .cf-turnstile, .g-recaptcha, .h-captcha, iframe[src*="challenges.cloudflare.com"], iframe[src*="recaptcha"], iframe[src*="hcaptcha.com"]'
              )
            );
            const links: string[] = [];
            const seenLinks = new Set<string>();
            document.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
              const href = a.href;
              if (href && (href.startsWith('http://') || href.startsWith('https://')) && !seenLinks.has(href)) {
                seenLinks.add(href);
                links.push(href);
              }
            });

            const imageUrls: string[] = [];
            const seenImgs = new Set<string>();
            document.querySelectorAll<HTMLImageElement>('img[src]').forEach((img) => {
              const src = img.src;
              if (
                src &&
                (src.startsWith('http://') || src.startsWith('https://')) &&
                !src.includes('pixel') &&
                !src.includes('spacer') &&
                !src.includes('1x1') &&
                !src.includes('blank.gif') &&
                !seenImgs.has(src)
              ) {
                seenImgs.add(src);
                imageUrls.push(src);
              }
            });

            return { text, title, hasChallengeDom, links, imageUrls };
          });

          if (settled.text.trim().length > 0 && !isBotChallenge(settled.text, settled.title, settled.hasChallengeDom)) {
            finalText = settled.text;
            finalLinks = settled.links;
            finalImageUrls = settled.imageUrls;
            break;
          }
        }
      } catch {
        if (clientClosed || page.isClosed() || !browser.connected) break;
      }

      await new Promise((r) => setTimeout(r, 500));
    }

    if (clientClosed || response.headersSent) return;

    if (!finalText.trim()) {
      return response.status(400).json({ ok: false, status: 400, contentType: '', error: 'Browser was closed before the page could be resolved.' });
    }

    response.json({
      ok: true,
      status: 200,
      contentType: 'text/plain',
      text: finalText,
      links: finalLinks,
      imageUrls: finalImageUrls,
    });
  } catch (err: any) {
    if (clientClosed || response.headersSent) return;
    if ((page && page.isClosed()) || (browser && !browser.connected)) {
      return response.status(400).json({ ok: false, status: 400, contentType: '', error: 'Browser was closed before the page could be resolved.' });
    }
    log.error(`[WebFetch] Puppeteer error: ${err.message}`);
    response.status(500).json({ ok: false, status: 500, contentType: '', error: err.message });
  } finally {
    response.off('close', onResponseClose);
    if (page && !page.isClosed()) {
      await page.close().catch(() => {});
    }
    if (pageCounted) {
      activeWebFetchPages = Math.max(0, activeWebFetchPages - 1);
      scheduleWebFetchBrowserClose();
    }
    releaseWebFetchSlot();
  }
});

// ─── Tool Endpoints (/tool) ──────────────────────────────────────────
app.post('/tool/text_to_speech/start', (req, res) => {
  const { text, voice, speed = 1.0 } = req.body;
  if (!text) return res.status(400).json({ error: 'Missing text' });
  say.speak(text, voice || undefined, speed, (err) => { if (err) log.error(`Text To Speech failed: ${err}`); });
  res.json({ success: true, message: 'Speech queued' });
});

app.post('/tool/text_to_speech/stop', (_req, res) => {
  say.stop();
  res.json({ success: true, message: 'Speech stopped' });
});

app.get('/tool/system-info', async (_req, res) => {
  try {
    const [cpu, mem, currentLoad, fsSize] = await Promise.all([si.cpu(), si.mem(), si.currentLoad(), si.fsSize()]);
    res.json({
      success: true,
      data: {
        cpuManufacturer: cpu.manufacturer, cpuBrand: cpu.brand, cores: cpu.cores,
        loadPercent: Math.round(currentLoad.currentLoad),
        memoryTotalMB: Math.round(mem.total / (1024 * 1024)),
        memoryUsedMB: Math.round(mem.used / (1024 * 1024)),
        disks: fsSize.map(d => ({
          fs: d.fs, type: d.type,
          sizeGB: Math.round(d.size / (1024 * 1024 * 1024)),
          usedGB: Math.round(d.used / (1024 * 1024 * 1024)),
          usePercent: d.use,
        })),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/tool/notify', (req, res) => {
  const { title, message } = req.body;
  if (!message) return res.status(400).json({ success: false, error: 'Missing message' });
  notifier.notify({ title: title || 'LoreReactor Agent', message, sound: true, wait: false }, (err) => {
    if (err) return res.status(500).json({ success: false, error: err.message });
    res.json({ success: true, message: 'Notification sent' });
  });
});

app.post('/tool/volume', async (req, res) => {
  const { action, level } = req.body;
  try {
    if (action === 'get') return res.json({ success: true, volume: await loudness.getVolume(), muted: await loudness.getMuted() });
    if (action === 'set') {
      const num = Math.max(0, Math.min(100, Number(level) || 0));
      await loudness.setVolume(num);
      return res.json({ success: true, volume: num });
    }
    if (action === 'mute') { await loudness.setMuted(true); return res.json({ success: true, muted: true }); }
    if (action === 'unmute') { await loudness.setMuted(false); return res.json({ success: true, muted: false }); }
    res.status(400).json({ success: false, error: 'Invalid action.' });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post('/tool/focus-window', (req, res) => {
  const { appName, title, pid } = req.body;
  if (!appName && !title && !pid) {
    return res.status(400).json({ success: false, error: 'Missing appName, title, or pid' });
  }

  try {
    if (IS_WINDOWS) {
      const script = `
        $sig = '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);'
        Add-Type -MemberDefinition $sig -Name Win32Utils -Namespace Win32 -ErrorAction SilentlyContinue
        ${pid ? `$proc = Get-Process -Id ${pid} -ErrorAction SilentlyContinue` : ''}
        ${!pid && appName ? `$proc = Get-Process -Name "*${String(appName).replace(/[^a-zA-Z0-9_*-]/g, '')}*" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1` : ''}
        ${!pid && !appName && title ? `$proc = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*${String(title).replace(/[^a-zA-Z0-9_*\s-]/g, '')}*" -and $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1` : ''}
        if ($proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
          [Win32.Win32Utils]::ShowWindow($proc.MainWindowHandle, 9)
          [Win32.Win32Utils]::SetForegroundWindow($proc.MainWindowHandle)
          exit 0
        }
        $wshell = New-Object -ComObject WScript.Shell
        $targetName = "${String(appName || title || pid).replace(/"/g, '`"')}"
        $activated = $wshell.AppActivate($targetName)
        if ($activated) { exit 0 } else { exit 1 }
      `;
      execSync(`powershell -NoProfile -Command "${script.replace(/\r?\n/g, ' ')}"`, { stdio: 'pipe', timeout: 5000 });
    } else if (IS_MACOS) {
      const target = String(appName || title || '').replace(/"/g, '\\"');
      execSync(`osascript -e 'tell application "${target}" to activate'`, { stdio: 'pipe', timeout: 5000 });
    } else {
      const target = String(title || appName || '').replace(/"/g, '\\"');
      execSync(`wmctrl -a "${target}" || xdotool search --name "${target}" windowactivate`, { stdio: 'pipe', timeout: 5000 });
    }
    res.json({ success: true, message: `Focused window: ${appName || title || pid}` });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/tool/lock-screen', (_req, res) => {
  try {
    if (IS_WINDOWS) execSync('rundll32.exe user32.dll,LockWorkStation');
    else if (IS_MACOS) execSync('pmset displaysleepnow');
    else execSync('xdg-screensaver lock || loginctl lock-session');
    res.json({ success: true, message: 'Workstation locked' });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post('/tool/power', (req, res) => {
  const { action } = req.body;
  if (!['sleep', 'shutdown', 'restart'].includes(action)) {
    return res.status(400).json({ success: false, error: 'Invalid power action' });
  }
  try {
    log.warn(`⚠️ SYSTEM POWER COMMAND: ${action.toUpperCase()}`);
    if (IS_WINDOWS) {
      if (action === 'shutdown') execSync('shutdown /s /t 5');
      else if (action === 'restart') execSync('shutdown /r /t 5');
      else if (action === 'sleep') execSync('rundll32.exe powrprof.dll,SetSuspendState 0,1,0');
    } else if (IS_MACOS) {
      if (action === 'shutdown') execSync('osascript -e \'tell application "System Events" to shut down\'');
      else if (action === 'restart') execSync('osascript -e \'tell application "System Events" to restart\'');
      else if (action === 'sleep') execSync('pmset sleepnow');
    } else {
      if (action === 'shutdown') execSync('systemctl poweroff');
      else if (action === 'restart') execSync('systemctl reboot');
      else if (action === 'sleep') execSync('systemctl suspend');
    }
    res.json({ success: true, message: `System power action triggered: ${action}` });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/tool/clipboard', async (req, res) => {
  const { action, text } = req.body;
  try {
    if (action === 'read') return res.json({ success: true, content: await clipboardy.read() });
    if (action === 'write') {
      if (typeof text !== 'string') return res.status(400).json({ success: false, error: 'Missing text parameter' });
      await clipboardy.write(text);
      return res.json({ success: true, message: 'Successfully copied to clipboard' });
    }
    res.status(400).json({ success: false, error: 'Invalid action.' });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/tool/network', async (_req, res) => {
  try { res.json({ success: true, devices: await findDevices() }); } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

const activeWatchers = new Map<string, FSWatcher>();
const fileChangeEvents: Array<{ event: string; path: string; timestamp: number }> = [];

app.post('/tool/file-watcher/start', (req, res) => {
  const { dirPath } = req.body;
  const targetDir = typeof dirPath === 'string' && dirPath.trim()
    ? resolveUserFilePath(dirPath)
    : USER_FILES_DIR;
  ensureDirectory(targetDir);
  if (activeWatchers.has(targetDir)) return res.json({ success: true, message: `Already watching ${targetDir}` });
  try {
    const watcher = chokidar.watch(targetDir, { ignoreInitial: true });
    watcher.on('all', (event, filePath) => {
      fileChangeEvents.push({ event, path: filePath, timestamp: Date.now() });
      if (fileChangeEvents.length > 50) fileChangeEvents.shift();
    });
    activeWatchers.set(targetDir, watcher);
    res.json({ success: true, path: targetDir });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/tool/file-watcher/events', (_req, res) => {
  const events = [...fileChangeEvents];
  fileChangeEvents.length = 0;
  res.json({ success: true, events });
});

app.get('/tool/window-monitor', async (_req, res) => {
  try {
    const currentWindow = await activeWindow();
    if (!currentWindow) return res.json({ success: true, window: null, message: 'No active window detected' });
    res.json({
      success: true,
      window: {
        title: currentWindow.title,
        appName: currentWindow.owner?.name,
        processId: currentWindow.owner?.processId,
        url: ('url' in currentWindow && currentWindow.url) ? currentWindow.url : undefined,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/tool/process-monitor', async (req, res) => {
  const filter = typeof req.query.q === 'string' ? req.query.q.toLowerCase() : '';
  const limit = Math.min(Number.parseInt(String(req.query.limit || '10'), 10), 50);
  try {
    const procData = await si.processes();
    let list = procData.list;
    if (filter) list = list.filter(p => p.name.toLowerCase().includes(filter));
    list = list.sort((a, b) => b.cpu - a.cpu).slice(0, limit);
    res.json({
      success: true,
      totalCount: procData.all,
      runningCount: procData.running,
      processes: list.map(p => ({ pid: p.pid, name: p.name, cpu: p.cpu, memPercent: p.mem })),
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/tool/trash', async (req, res) => {
  const { targetPath } = req.body;
  if (!targetPath || typeof targetPath !== 'string') {
    return res.status(400).json({ success: false, error: 'Missing targetPath' });
  }
  try {
    const resolved = resolveUserFilePath(targetPath);
    if (!fs.existsSync(resolved)) return res.status(404).json({ success: false, error: `Path does not exist: ${resolved}` });
    await trash([resolved]);
    res.json({ success: true, path: resolved, message: 'Item moved to recycle bin/trash' });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post('/tool/browser', async (req, response) => {
  const { target } = req.body;
  if (!target || typeof target !== 'string') {
    return response.status(400).json({ success: false, error: 'Missing target' });
  }
  try {
    const isUrl = /^https?:\/\//i.test(target);
    let resolvedTarget = target;
    if (!isUrl) {
      const candidateUserFile = resolveUserFilePath(target);
      const candidateRootFile = isTrueAbsolutePath(target) ? target : path.join(ROOT_DIR, target);
      resolvedTarget = fs.existsSync(candidateUserFile) || !fs.existsSync(candidateRootFile)
        ? candidateUserFile
        : candidateRootFile;
    }
    if (!isUrl && !fs.existsSync(resolvedTarget)) {
      return response.status(404).json({ success: false, error: `File not found: ${target}` });
    }
    await open(resolvedTarget);
    response.json({ success: true, target: resolvedTarget });
  } catch (error: any) {
    response.status(500).json({ success: false, error: error.message });
  }
});

app.post('/tool/read-file', (req, res) => {
  try {
    const targetPath = req.body?.path ?? req.body?.filePath;
    if (!targetPath || typeof targetPath !== 'string') {
      return res.status(400).json({ error: 'File path is required.' });
    }

    const resolved = resolveUserFilePath(targetPath);
    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ error: `File not found: ${targetPath}` });
    }

    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(resolved);
      return res.json({
        status: `Directory contents of ${targetPath}:\n${entries.join('\n')}`,
        isDirectory: true,
        entries,
        path: targetPath,
        resolvedPath: resolved,
      });
    }

    const content = fs.readFileSync(resolved, 'utf-8');
    return res.json({ status: content, content, path: targetPath, resolvedPath: resolved });
  } catch (e: any) {
    return res.status(500).json({ error: e?.message || 'Failed to read file.' });
  }
});

app.post('/tool/write-file', (req, response) => {
  const filePath = req.body?.filePath ?? req.body?.path;
  const { content } = req.body;
  if (!filePath || typeof filePath !== 'string' || content === undefined) {
    return response.status(400).json({ success: false, error: 'Missing filePath or content' });
  }
  try {
    const resolvedPath = resolveUserFilePath(filePath);
    ensureDirectory(path.dirname(resolvedPath));
    fs.writeFileSync(resolvedPath, content, 'utf-8');
    response.json({ success: true, path: resolvedPath, bytes: Buffer.byteLength(content, 'utf-8') });
  } catch (error: any) {
    response.status(500).json({ success: false, error: error.message });
  }
});

const execAsync = promisify(exec);

app.post('/tool/shell', async (req, response) => {
  const { command } = req.body;
  if (!command || typeof command !== 'string') return response.status(400).json({ success: false, error: 'Missing command' });
  const dangerousPatterns = [/rm\s+-rf\s+\//i, /mkfs/i, />\s*\/dev\/sd/i];
  if (dangerousPatterns.some(pattern => pattern.test(command))) {
    return response.status(403).json({ success: false, error: 'Command blocked by security policy' });
  }
  try {
    const { stdout, stderr } = await execAsync(command, { timeout: 10000, cwd: ROOT_DIR });
    response.json({ success: true, stdout, stderr });
  } catch (error: any) {
    response.status(500).json({ success: false, error: error.message, stdout: error.stdout || '', stderr: error.stderr || '' });
  }
});

const PITCH_CLASSES = [
  { sharp: 'C',  flat: 'C',  dual: 'C',       solfege: 'Do' },
  { sharp: 'C#', flat: 'Db', dual: 'C#/Db',   solfege: 'Do#' },
  { sharp: 'D',  flat: 'D',  dual: 'D',       solfege: 'Re' },
  { sharp: 'D#', flat: 'Eb', dual: 'D#/Eb',   solfege: 'Re#' },
  { sharp: 'E',  flat: 'E',  dual: 'E',       solfege: 'Mi' },
  { sharp: 'F',  flat: 'F',  dual: 'F',       solfege: 'Fa' },
  { sharp: 'F#', flat: 'Gb', dual: 'F#/Gb',   solfege: 'Fa#' },
  { sharp: 'G',  flat: 'G',  dual: 'G',       solfege: 'Sol' },
  { sharp: 'G#', flat: 'Ab', dual: 'G#/Ab',   solfege: 'Sol#' },
  { sharp: 'A',  flat: 'A',  dual: 'A',       solfege: 'La' },
  { sharp: 'A#', flat: 'Bb', dual: 'A#/Bb',   solfege: 'La#' },
  { sharp: 'B',  flat: 'B',  dual: 'B',       solfege: 'Ti' },
] as const;

let serverLoopbackCapture: { stop: () => void } | null = null;
let serverHearingChunks: Buffer[] = [];
let serverHearingTimer: NodeJS.Timeout | null = null;
let isServerHearingActive = false;

function serverDetectPitch(buffer: Float32Array, sampleRate: number): { pitch: number; clarity: number } | null {
  const size = buffer.length;
  let sumOfSquares = 0;
  for (let i = 0; i < size; i++) sumOfSquares += buffer[i] * buffer[i];
  const rms = Math.sqrt(sumOfSquares / size);
  if (rms < 0.015) return null;

  const windowSize = Math.floor(size / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / 8000));
  const maxLag = Math.min(windowSize - 1, Math.ceil(sampleRate / 16));
  if (minLag >= maxLag) return null;

  const nsdf = new Float32Array(maxLag + 1);
  let m0 = 0;
  for (let j = 0; j < windowSize; j++) m0 += buffer[j] * buffer[j] + buffer[j] * buffer[j];

  let runningM = m0;
  for (let tau = 1; tau <= maxLag; tau++) {
    const prevSample = buffer[tau - 1];
    const nextSample = buffer[tau + windowSize - 1];
    runningM = runningM - (prevSample * prevSample) + (nextSample * nextSample);
    if (tau >= minLag) {
      let r = 0;
      for (let j = 0; j < windowSize; j++) r += buffer[j] * buffer[j + tau];
      nsdf[tau] = runningM > 0 ? (2 * r) / runningM : 0;
    }
  }

  const localPeaks: number[] = [];
  let globalMaxVal = 0;
  for (let tau = minLag; tau < maxLag; tau++) {
    if (nsdf[tau] > 0 && nsdf[tau] > nsdf[tau - 1] && nsdf[tau] >= nsdf[tau + 1]) {
      localPeaks.push(tau);
      if (nsdf[tau] > globalMaxVal) globalMaxVal = nsdf[tau];
    }
  }
  if (globalMaxVal < 0.65 || localPeaks.length === 0) return null;

  const peakThreshold = globalMaxVal * 0.85;
  let chosenPeak = localPeaks[0];
  for (const peak of localPeaks) {
    if (nsdf[peak] >= peakThreshold) { chosenPeak = peak; break; }
  }

  const y0 = nsdf[chosenPeak - 1];
  const y1 = nsdf[chosenPeak];
  const y2 = nsdf[chosenPeak + 1];
  const denom = y0 - 2 * y1 + y2;
  const delta = denom !== 0 ? (y0 - y2) / (2 * denom) : 0;
  const refinedLag = chosenPeak + delta;
  if (refinedLag <= 0) return null;

  const fundamentalFreq = sampleRate / refinedLag;
  if (fundamentalFreq < 16 || fundamentalFreq > 8000) return null;

  return { pitch: fundamentalFreq, clarity: Math.max(0, Math.min(1, y1 - 0.25 * (y0 - y2) * delta)) };
}

function serverFrequencyToRichNote(freq: number): string | null {
  if (freq < 16 || freq > 8000) return null;
  const exactMidi = 12 * Math.log2(freq / 440) + 69;
  const roundedMidi = Math.round(exactMidi);
  const cents = Math.round((exactMidi - roundedMidi) * 100);
  if (Math.abs(cents) > 35) return null;

  const pitchClass = ((roundedMidi % 12) + 12) % 12;
  const octave = Math.floor(roundedMidi / 12) - 1;
  const info = PITCH_CLASSES[pitchClass];
  const centsTag = Math.abs(cents) >= 5 ? `(${cents > 0 ? '+' : ''}${cents}¢)` : '';
  return `${info.dual}${octave}${centsTag}`;
}

function stopServerHearingStream(): void {
  if (serverHearingTimer) { clearTimeout(serverHearingTimer); serverHearingTimer = null; }
  if (serverLoopbackCapture) {
    try { serverLoopbackCapture.stop(); } catch {}
    serverLoopbackCapture = null;
  }
  isServerHearingActive = false;
}

app.post('/tool/virtual-hearing', async (req, res) => {
  const { action = 'start', duration = 30 } = req.body;
  const normalizedAction = String(action).toLowerCase();

  if (normalizedAction === 'start') {
    stopServerHearingStream();
    serverHearingChunks = [];
    const durationSec = Math.max(5, Math.min(120, Number(duration) || 30));
    try {
      const loopbackPkg = 'loopback-capture';
      const mod: any = await import(loopbackPkg);
      const LoopbackCaptureCtor = mod?.LoopbackCapture ?? mod?.default?.LoopbackCapture;
      if (!LoopbackCaptureCtor) {
        return res.status(501).json({
          success: false,
          error: 'Desktop loopback capture requires the MIT "loopback-capture" package (npm install loopback-capture).',
        });
      }
      const capture = new LoopbackCaptureCtor();
      isServerHearingActive = true;
      serverLoopbackCapture = capture;
      capture.startSystemAudio((chunk: Buffer) => {
        if (isServerHearingActive) serverHearingChunks.push(Buffer.from(chunk));
      });
      serverHearingTimer = setTimeout(() => { stopServerHearingStream(); }, durationSec * 1000);
      return res.json({ success: true, active: true, message: `Recording desktop audio up to ${durationSec}s.` });
    } catch (err: any) {
      stopServerHearingStream();
      return res.status(501).json({
        success: false,
        error: `Desktop loopback capture unavailable (${err.message}). Install optional MIT package "loopback-capture".`,
      });
    }
  }

  if (normalizedAction === 'stop' || normalizedAction === 'end') {
    const capturedChunks = [...serverHearingChunks];
    stopServerHearingStream();

    const combinedBuffer = Buffer.concat(capturedChunks);
    // loopback-capture produces interleaved signed 16-bit LE stereo PCM at 48 kHz -> downsample 3:1 to 16 kHz mono
    const frameBytes = 4;
    const stepBytes = frameBytes * 3;
    const monoCount = Math.floor(combinedBuffer.length / stepBytes);
    const pcmData = new Float32Array(monoCount);

    for (let i = 0; i < monoCount; i++) {
      const base = i * stepBytes;
      let sum = 0;
      for (let k = 0; k < 3; k++) {
        const l = combinedBuffer.readInt16LE(base + k * frameBytes) / 32768;
        const r = combinedBuffer.readInt16LE(base + k * frameBytes + 2) / 32768;
        sum += (l + r) * 0.5;
      }
      pcmData[i] = sum / 3;
    }

    const detectedNotes: string[] = [];
    const chunkSize = 2048;
    for (let offset = 0; offset + chunkSize < pcmData.length; offset += chunkSize) {
      const chunk = pcmData.subarray(offset, offset + chunkSize);
      const pitchRes = serverDetectPitch(chunk, 16000);
      if (pitchRes) {
        const noteStr = serverFrequencyToRichNote(pitchRes.pitch);
        if (noteStr && (!detectedNotes.length || detectedNotes[detectedNotes.length - 1] !== noteStr)) detectedNotes.push(noteStr);
      }
    }

    let sumSquares = 0;
    for (let i = 0; i < pcmData.length; i++) sumSquares += pcmData[i] * pcmData[i];
    const rms = Math.sqrt(sumSquares / (pcmData.length || 1));
    const events: string[] = [];
    if (rms > 0.15) events.push('Heavy Bass/Impact');
    else if (rms > 0.05) events.push('Notification Sound');

    const melodyCompact = detectedNotes.slice(0, 12).join('-');
    const lines = ['[Virtual Hearing Perception]'];
    if (melodyCompact) lines.push(`- Melody:${melodyCompact}`);
    if (events.length > 0) lines.push(`- Sounds:[${events.join(',')}]`);

    return res.json({
      success: true, active: false,
      rawObservation: lines.length > 1 ? lines.join('\n') : '[Virtual Hearing Perception]\n- Ambient silence.',
      melody: melodyCompact ? [melodyCompact] : [], events,
    });
  }

  if (normalizedAction === 'status') {
    return res.json({ success: true, active: isServerHearingActive });
  }

  return res.status(400).json({ success: false, error: `Invalid action "${action}"` });
});

app.post('/tool/virtual-vision', async (req, res) => {
  const { target = 'active', appName, title, x, y, width, height } = req.body;
  try {
    const screenBuffer = await screenshot({ format: 'png' });
    let cropRegion: { left: number; top: number; width: number; height: number } | null = null;
    let targetLabel = 'fullscreen';

    if (appName || title) {
      const allWins = typeof openWindows === 'function' ? await openWindows() : [];
      const matchedWin = allWins.find(w =>
        (appName && w.owner?.name?.toLowerCase().includes(String(appName).toLowerCase())) ||
        (title && w.title?.toLowerCase().includes(String(title).toLowerCase()))
      );
      if (matchedWin?.bounds) {
        cropRegion = {
          left: Math.max(0, matchedWin.bounds.x), top: Math.max(0, matchedWin.bounds.y),
          width: Math.max(1, matchedWin.bounds.width), height: Math.max(1, matchedWin.bounds.height),
        };
        targetLabel = `window "${matchedWin.title}"`;
      }
    }

    if (!cropRegion && target === 'active') {
      const activeWin = await activeWindow();
      if (activeWin?.bounds) {
        cropRegion = {
          left: Math.max(0, activeWin.bounds.x), top: Math.max(0, activeWin.bounds.y),
          width: Math.max(1, activeWin.bounds.width), height: Math.max(1, activeWin.bounds.height),
        };
        targetLabel = `active window "${activeWin.title}"`;
      }
    } else if (!cropRegion && typeof x === 'number' && typeof y === 'number' && typeof width === 'number' && typeof height === 'number') {
      cropRegion = { left: Math.max(0, x), top: Math.max(0, y), width: Math.max(1, width), height: Math.max(1, height) };
      targetLabel = `region (${x}, ${y}, ${width}x${height})`;
    }

    let finalBuffer = screenBuffer;
    if (cropRegion) {
      const metadata = await sharp(screenBuffer).metadata();
      const imgWidth = metadata.width || 1920;
      const imgHeight = metadata.height || 1080;
      finalBuffer = await sharp(screenBuffer)
        .extract({
          left: Math.min(cropRegion.left, imgWidth - 1),
          top: Math.min(cropRegion.top, imgHeight - 1),
          width: Math.min(cropRegion.width, imgWidth - cropRegion.left),
          height: Math.min(cropRegion.height, imgHeight - cropRegion.top),
        })
        .png().toBuffer();
    }

    res.json({ success: true, target: targetLabel, contentType: 'image/png', base64: finalBuffer.toString('base64'), bounds: cropRegion });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ── Virtual Input Tool (Mouse & Keyboard) ───────────────────────────
app.post('/tool/virtual-input', async (req, res) => {
  const { action, x, y, toX, toY, button = 'left', double = false, text, key, modifier, smooth = true, durationMs = 500 } = req.body;
  try {
    const clickBtn = button === 'right' || button === 'middle' ? button : 'left';
    if (action === 'move') {
      if (typeof x !== 'number' || typeof y !== 'number') return res.status(400).json({ success: false, error: 'x and y are required numbers' });
      if (smooth) robot.moveMouseSmooth(x, y); else robot.moveMouse(x, y);
      return res.json({ success: true, message: `Moved cursor to (${x}, ${y})` });
    }
    if (action === 'click') {
      robot.mouseClick(clickBtn, Boolean(double));
      return res.json({ success: true, message: `Clicked ${clickBtn} button` });
    }
    if (action === 'drag') {
      if (typeof x === 'number' && typeof y === 'number') robot.moveMouse(x, y);
      robot.mouseToggle('down', clickBtn);
      if (typeof toX === 'number' && typeof toY === 'number') robot.moveMouseSmooth(toX, toY);
      robot.mouseToggle('up', clickBtn);
      return res.json({ success: true, message: `Dragged ${clickBtn}` });
    }
    if (action === 'hold') {
      if (!key || typeof key !== 'string') return res.status(400).json({ success: false, error: 'Key required' });
      robot.keyToggle(key.toLowerCase(), 'down');
      setTimeout(() => { try { robot.keyToggle(key.toLowerCase(), 'up'); } catch {} }, Math.max(50, Math.min(10000, durationMs)));
      return res.json({ success: true, message: `Holding key "${key}"` });
    }
    if (action === 'type') {
      if (typeof text !== 'string') return res.status(400).json({ success: false, error: 'Text string required' });
      robot.typeString(text);
      return res.json({ success: true, message: `Typed "${text}"` });
    }
    if (action === 'press') {
      if (!key || typeof key !== 'string') return res.status(400).json({ success: false, error: 'Key required' });
      if (modifier) robot.keyTap(key.toLowerCase(), modifier.toLowerCase()); else robot.keyTap(key.toLowerCase());
      return res.json({ success: true, message: `Tapped "${key}"` });
    }
    if (action === 'screen_size') {
      const size = robot.getScreenSize();
      return res.json({ success: true, width: size.width, height: size.height });
    }
    if (action === 'get_position') {
      const pos = robot.getMousePos();
      return res.json({ success: true, x: pos.x, y: pos.y });
    }
    res.status(400).json({ success: false, error: `Unknown virtual_input action: "${action}"` });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ── Virtual Controller (Xbox 360 / ViGEmBus) ────────────────────────
app.post('/tool/virtual-controller', (req, res) => {
  const { controller, error } = getOrInitVirtualController();
  if (!controller) return res.status(503).json({ success: false, error: error || 'Virtual controller unavailable.' });

  const { action = 'tap', button, stick = 'left', x, y, trigger = 'right', value, durationMs = 120 } = req.body;
  try {
    if (action === 'reset') {
      Object.values(X360_BUTTON_MAP).forEach(btn => { try { controller.button[btn]?.setValue(false); } catch {} });
      controller.axis.leftX?.setValue(0.0); controller.axis.leftY?.setValue(0.0);
      controller.axis.rightX?.setValue(0.0); controller.axis.rightY?.setValue(0.0);
      controller.axis.leftTrigger?.setValue(0.0); controller.axis.rightTrigger?.setValue(0.0);
      controller.axis.dpadHorz?.setValue(0.0); controller.axis.dpadVert?.setValue(0.0);
      return res.json({ success: true, message: 'Virtual controller inputs reset to neutral.' });
    }
    if (action === 'status') return res.json({ success: true, message: 'Virtual Xbox 360 controller connected.' });
    if (action === 'stick') {
      const clampedX = Math.max(-1.0, Math.min(1.0, Number.isFinite(Number(x)) ? Number(x) : 0.0));
      const clampedY = Math.max(-1.0, Math.min(1.0, Number.isFinite(Number(y)) ? Number(y) : 0.0));
      const isRight = String(stick).toLowerCase() === 'right';
      const targetX = isRight ? controller.axis.rightX : controller.axis.leftX;
      const targetY = isRight ? controller.axis.rightY : controller.axis.leftY;
      targetX.setValue(clampedX);
      targetY.setValue(clampedY);
      if (durationMs > 0) {
        setTimeout(() => { try { targetX.setValue(0.0); targetY.setValue(0.0); } catch {} }, Math.max(30, Math.min(10000, durationMs)));
      }
      return res.json({ success: true, message: `${isRight ? 'Right' : 'Left'} stick set to (${clampedX}, ${clampedY})` });
    }
    if (action === 'trigger') {
      const clampedVal = Math.max(0.0, Math.min(1.0, Number.isFinite(Number(value)) ? Number(value) : 1.0));
      const isLeft = String(trigger).toLowerCase() === 'left';
      const targetTrigger = isLeft ? controller.axis.leftTrigger : controller.axis.rightTrigger;
      targetTrigger.setValue(clampedVal);
      if (durationMs > 0) {
        setTimeout(() => { try { targetTrigger.setValue(0.0); } catch {} }, Math.max(30, Math.min(10000, durationMs)));
      }
      return res.json({ success: true, message: `${isLeft ? 'Left' : 'Right'} trigger set to ${clampedVal}` });
    }
    if (!button || typeof button !== 'string') return res.status(400).json({ success: false, error: 'Button name required.' });
    const normalizedBtn = button.toUpperCase();
    if (DPAD_DIRECTIONS.has(normalizedBtn)) {
      const isUp = normalizedBtn === 'UP' || normalizedBtn === 'DPAD_UP';
      const isDown = normalizedBtn === 'DOWN' || normalizedBtn === 'DPAD_DOWN';
      const isLeft = normalizedBtn === 'LEFT' || normalizedBtn === 'DPAD_LEFT';
      const isRight = normalizedBtn === 'RIGHT' || normalizedBtn === 'DPAD_RIGHT';
      if (action === 'press') {
        if (isUp) controller.axis.dpadVert.setValue(1.0);
        if (isDown) controller.axis.dpadVert.setValue(-1.0);
        if (isLeft) controller.axis.dpadHorz.setValue(-1.0);
        if (isRight) controller.axis.dpadHorz.setValue(1.0);
      } else if (action === 'release') {
        if (isUp || isDown) controller.axis.dpadVert.setValue(0.0);
        if (isLeft || isRight) controller.axis.dpadHorz.setValue(0.0);
      } else {
        if (isUp) controller.axis.dpadVert.setValue(1.0);
        if (isDown) controller.axis.dpadVert.setValue(-1.0);
        if (isLeft) controller.axis.dpadHorz.setValue(-1.0);
        if (isRight) controller.axis.dpadHorz.setValue(1.0);
        setTimeout(() => {
          try {
            if (isUp || isDown) controller.axis.dpadVert.setValue(0.0);
            if (isLeft || isRight) controller.axis.dpadHorz.setValue(0.0);
          } catch {}
        }, Math.max(30, Math.min(3000, durationMs)));
      }
      return res.json({ success: true, message: `D-Pad ${normalizedBtn} ${action}ed` });
    }
    const internalKey = X360_BUTTON_MAP[normalizedBtn];
    if (!internalKey || !controller.button[internalKey]) {
      return res.status(400).json({ success: false, error: `Unknown button "${button}".` });
    }
    if (action === 'press') { controller.button[internalKey].setValue(true); return res.json({ success: true }); }
    if (action === 'release') { controller.button[internalKey].setValue(false); return res.json({ success: true }); }
    controller.button[internalKey].setValue(true);
    setTimeout(() => { try { controller.button[internalKey].setValue(false); } catch {} }, Math.max(30, Math.min(3000, durationMs)));
    return res.json({ success: true, message: `Tapped button ${normalizedBtn}` });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ── Hardware Control ────────────────────────────────────────────────
app.get('/tool/hardware/list', async (_req, res) => {
  try { res.json({ success: true, ports: await SerialPort.list() }); } catch (error: any) { res.status(500).json({ success: false, error: error.message }); }
});

app.post('/tool/hardware/send', async (req, res) => {
  const { portPath, command, baudRate = 9600 } = req.body;
  if (!portPath || !command) return res.status(400).json({ error: 'Missing portPath or command' });
  try {
    const port = new SerialPort({ path: portPath, baudRate });
    port.write(`${command}\n`, (err) => {
      port.close();
      if (err) return res.status(500).json({ success: false, error: err.message });
      res.json({ success: true, sent: command });
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// --- Files ---
// POST /file/read
// Body: { path?: string; filePath?: string; paths?: string[] }
app.post('/file/read', async (req, res) => {
  try {
    if (Array.isArray(req.body?.paths)) {
      const files: Record<
        string,
        { exists: boolean; isDirectory?: boolean; content?: string; entries?: string[]; resolvedPath: string; error?: string }
      > = {};

      for (const rawPath of req.body.paths) {
        const targetPath = typeof rawPath === 'string' ? rawPath.trim() : '';
        if (!targetPath) continue;
        const resolved = resolveUserFilePath(targetPath);
        try {
          const stat = await fs.promises.stat(resolved);
          if (stat.isDirectory()) {
            const entries = await fs.promises.readdir(resolved);
            files[rawPath] = { exists: true, isDirectory: true, entries, resolvedPath: resolved };
          } else {
            const content = await fs.promises.readFile(resolved, 'utf-8');
            files[rawPath] = { exists: true, isDirectory: false, content, resolvedPath: resolved };
          }
        } catch (err: any) {
          files[rawPath] = {
            exists: false,
            resolvedPath: resolved,
            error: err?.code === 'ENOENT' ? 'File not found' : err?.message || 'Read failed',
          };
        }
      }

      return res.json({ ok: true, files });
    }

    const rawSinglePath = req.body?.path ?? req.body?.filePath;
    const targetPath = typeof rawSinglePath === 'string' ? rawSinglePath.trim() : '';
    if (!targetPath) {
      return res.status(400).json({ ok: false, error: 'File path is required.' });
    }

    const resolved = resolveUserFilePath(targetPath);
    const stat = await fs.promises.stat(resolved);
    if (stat.isDirectory()) {
      const entries = await fs.promises.readdir(resolved);
      return res.json({ ok: true, isDirectory: true, entries, path: targetPath, resolvedPath: resolved });
    }

    const content = await fs.promises.readFile(resolved, 'utf-8');
    return res.json({ ok: true, content, path: targetPath, resolvedPath: resolved });
  } catch (err: any) {
    const status = err?.code === 'ENOENT' ? 404 : 500;
    return res.status(status).json({ ok: false, error: err?.message || 'Read failed' });
  }
});

// POST /file/write
// Body: { files: Array<{ path: string; content?: string }>, checkOnly?: boolean }
app.post('/file/write', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.files) ? req.body.files : [];
    const checkOnly = Boolean(req.body?.checkOnly);

    if (checkOnly) {
      const existingPaths: string[] = [];
      const existingFiles: Record<string, string> = {};

      for (const item of items) {
        const targetPath = typeof item?.path === 'string' ? item.path.trim() : '';
        if (!targetPath) continue;
        try {
          const resolved = resolveUserFilePath(targetPath);
          await fs.promises.access(resolved, fs.constants.F_OK);
          existingPaths.push(item.path);
          try {
            const stat = await fs.promises.stat(resolved);
            // Read text content for diff preview (cap at 2MB for safety)
            if (stat.isFile() && stat.size <= 2 * 1024 * 1024) {
              existingFiles[item.path] = await fs.promises.readFile(resolved, 'utf-8');
            }
          } catch {
            // Ignore read errors for binary/locked files
          }
        } catch {
          // File does not exist yet
        }
      }
      return res.json({ ok: true, existingPaths, existingFiles });
    }

    const results: Array<{ path: string; success: boolean; error?: string }> = [];

    for (const item of items) {
      const targetPath = typeof item?.path === 'string' ? item.path.trim() : '';
      if (!targetPath) continue;

      try {
        const resolved = resolveUserFilePath(targetPath);
        await fs.promises.mkdir(path.dirname(resolved), { recursive: true });

        const rawContent = typeof item.content === 'string' ? item.content : '';
        if (rawContent.startsWith('data:')) {
          const commaIdx = rawContent.indexOf(',');
          const header = commaIdx !== -1 ? rawContent.slice(0, commaIdx) : '';
          const payload = commaIdx !== -1 ? rawContent.slice(commaIdx + 1) : rawContent;
          const buf = header.includes(';base64')
            ? Buffer.from(payload, 'base64')
            : Buffer.from(decodeURIComponent(payload), 'utf-8');
          await fs.promises.writeFile(resolved, buf);
        } else {
          await fs.promises.writeFile(resolved, rawContent, 'utf-8');
        }

        results.push({ path: resolved, success: true });
      } catch (err: any) {
        results.push({ path: targetPath, success: false, error: err?.message || 'Write failed' });
      }
    }

    res.json({ ok: true, results });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err?.message || 'Write failed' });
  }
});

// --- Startup & Cleanup ---
process.on('SIGINT', () => {
  cleanupActiveModels();
  stopServerHearingStream();
  cleanupVirtualController();
  cleanupWebFetchBrowser();
  process.exit(0);
});

process.on('SIGTERM', () => {
  cleanupActiveModels();
  stopServerHearingStream();
  cleanupVirtualController();
  cleanupWebFetchBrowser();
  process.exit(0);
});

process.on('exit', () => {
  cleanupActiveModels();
  stopServerHearingStream();
  cleanupVirtualController();
  cleanupWebFetchBrowser();
  process.exit(0);
});

const startServer = () => {
  detectedGpuVendor = detectGpuVendor();
  runStartupSanitization();

  const border = '────────────────────────────────────────';
  const title  = `${Colors.Bright}${Colors.FgCyan}⚛️  ${APP_NAME} Server${Colors.Reset}`;
  const archLabel = process.arch === 'x64' ? 'x64' : process.arch === 'ia32' ? 'x86 (32-bit)' : process.arch === 'arm64' ? 'ARM64' : process.arch;
  const platLabel = IS_WINDOWS ? `Windows ${archLabel}` : IS_MACOS ? `macOS ${archLabel}` : `Linux ${archLabel}`;

  console.clear();
  console.log(`${Colors.BgBlue}${Colors.Bright}${Colors.FgWhite}  ${APP_NAME}  ${Colors.Reset}`);
  console.log(border);
  console.log(`  ${title}`);
  console.log(`  🖥️  Platform : ${Colors.Dim}${platLabel}${Colors.Reset}`);
  console.log(`  📂 Backends  : ${Colors.Dim}${path.join(ROOT_DIR, LOCAL_MODEL_BACKENDS_PATH)}${Colors.Reset}`);
  for (const [name, cfg] of Object.entries(BACKEND_CONFIGS)) {
    const exists = fs.existsSync(cfg.binaryPath);
    const icon   = exists ? `${Colors.FgGreen}●${Colors.Reset}` : `${Colors.FgRed}○${Colors.Reset}`;
    console.log(`     ${icon} ${(name as string).padEnd(16)} ${Colors.Dim}${cfg.binaryPath}${Colors.Reset}`);
  }
  console.log(border);
  console.log(`  📡 API Port  : ${Colors.FgGreen}http://127.0.0.1:${PORT}${Colors.Reset}`);
  console.log(`  💾 Data Path : ${Colors.Dim}/user_data/${Colors.Reset}`);
  console.log(`  📄 Files Dir : ${Colors.Dim}${USER_FILES_DIR}${Colors.Reset}`);
  console.log(`  🎮 GPU: ${Colors.FgGreen}${detectedGpuVendor}${Colors.Reset} ${Colors.Dim}(GET /gpu/status)${Colors.Reset}`);
  console.log(border);
  console.log(`  ${Colors.FgGreen}●${Colors.Reset} System Ready.`);
  console.log(`  ${Colors.FgMagenta}●${Colors.Reset} Multi-Backend Model Control Enabled.`);
  console.log('');

  app.listen(PORT, '0.0.0.0', () => {});
};

startServer();