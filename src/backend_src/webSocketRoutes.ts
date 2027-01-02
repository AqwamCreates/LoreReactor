// src/backend_src/webSocketRoutes.ts
//
// The one place that accepts WebSocket upgrades, so every socket gets the same device checks.

import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { isAllowedRequest, isAuthorized } from './deviceAuthorization';

const servers = new WeakMap<Server, Map<string, WebSocketServer>>();

/** Serves ws://<host>:<port><route> on the API server. */
export function serveWebSocket(
  server: Server,
  route: string,
  maxPayload: number,
  onConnection: (ws: WebSocket) => void,
): void {
  let routes = servers.get(server);
  if (!routes) {
    const map = new Map<string, WebSocketServer>();
    routes = map;
    servers.set(server, map);
    server.on('upgrade', (req, socket, head) => {
      const wss = map.get((req.url || '').split('?')[0]);
      if (!wss || !isAllowedRequest(req) || !isAuthorized(req)) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
    });
  }
  const wss = new WebSocketServer({ noServer: true, maxPayload });
  wss.on('connection', onConnection);
  routes.set(route, wss);
}
