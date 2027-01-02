// src/backend_src/hostTerminal.ts
//
// A real OS terminal (PTY) over WebSocket, served on the existing API port.

import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import type { WebSocket, RawData } from 'ws';
import * as pty from 'node-pty';
import { asError } from '../shared/errorLogic';
import type { TerminalClientMessage, TerminalServerMessage } from '../shared/terminalProtocol';
import { serveWebSocket } from './webSocketRoutes';

const activePtys = new Set<pty.IPty>();

process.once('exit', () => {
  for (const proc of activePtys) {
    try {
      proc.kill();
    } catch (error) {
      // Ignore already exited PTY
      console.debug('[hostTerminal] Could not kill PTY (it may have already exited):', error);
    }
  }
  activePtys.clear();
});

const clamp = (value: unknown, fallback: number): number => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : fallback;
};

function shellCommand(): { file: string; args: string[] } {
  const custom = process.env.LOREREACTOR_SHELL;
  if (custom) return { file: custom, args: [] };
  if (process.platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'] };
  return { file: process.env.SHELL || '/bin/bash', args: ['-l'] };
}

function shellEnv(): Record<string, string> {
  const env = { ...process.env, TERM: 'xterm-256color' } as Record<string, string>;
  const uvDir = path.join(process.cwd(), 'local_model_backends', 'tools', 'uv');
  const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = `${env[pathKey] ?? ''}${path.delimiter}${uvDir}`;
  return env;
}

function serveTerminal(ws: WebSocket, cwd: string): void {
  let term: pty.IPty | null = null;
  let exited = false;

  const send = (message: TerminalServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };

  ws.on('message', (raw: RawData) => {
    let msg: TerminalClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as TerminalClientMessage;
    } catch (error) {
      console.debug('[hostTerminal] Ignoring a message that is not valid JSON:', error);
      return;
    }

    if (!term) {
      if (msg?.type !== 'start') return;
      try {
        fs.mkdirSync(cwd, { recursive: true });
        const { file, args } = shellCommand();
        term = pty.spawn(file, args, {
          name: 'xterm-256color',
          cols: clamp(msg.cols, 80),
          rows: clamp(msg.rows, 24),
          cwd,
          env: shellEnv(),
        });
        activePtys.add(term);
      } catch (err) {
        send({ type: 'output', data: `Failed to start shell: ${asError(err).message || err}\r\n` });
        ws.close(1011, 'Spawn failed');
        return;
      }

      send({ type: 'ready' });
      term.onData(data => send({ type: 'output', data }));
      term.onExit(({ exitCode }) => {
        exited = true;
        if (term) activePtys.delete(term);
        send({ type: 'exit', exitCode });
        ws.close(1000);
      });
      return;
    }

    if (exited) return;
    if (msg?.type === 'input' && typeof msg.data === 'string') term.write(msg.data);
    else if (msg?.type === 'resize') term.resize(clamp(msg.cols, 80), clamp(msg.rows, 24));
  });

  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    if (term) {
      activePtys.delete(term);
      if (!exited) {
        try {
          term.kill();
        } catch (error) {
          // Already gone
          console.debug('[hostTerminal] Could not kill terminal (it may already be gone):', error);
        }
      }
    }
  });
}

/** Serves ws://<host>:<port>/terminal on the existing API server. */
export function attachHostTerminal(server: Server, cwd: string): void {
  serveWebSocket(server, '/terminal', 4 * 1024 * 1024, ws => serveTerminal(ws, cwd));
}
