// src/backend_src/browserGuard.ts
//
// A loopback proxy that all shared-browser traffic goes through. It only connects to public
// addresses, so no page, redirect or popup can reach LoreReactor, this machine or the LAN.

import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import { isOwnAddress } from './deviceAuthorization';

const local = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3],
] as const) local.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) {
  local.addSubnet(address, prefix, 'ipv6');
}

/** The address to connect to, or null if the name leads anywhere local. */
async function publicAddress(hostname: string): Promise<string | null> {
  try {
    const found = await dns.lookup(hostname.replace(/^\[|\]$/g, ''), { all: true });
    const isLocal = found.some(
      ({ address, family }) => local.check(address, family === 6 ? 'ipv6' : 'ipv4') || isOwnAddress(address),
    );
    if (isLocal) return null;
    return (found.find(entry => entry.family === 4) ?? found[0])?.address ?? null;
  } catch (error) {
    console.debug('[browserGuard] Could not resolve', hostname, error);
    return null;
  }
}

const BLOCKED = 'Blocked by LoreReactor: local, private or unknown address.';

/** Starts the proxy and returns its URL. */
export async function startBrowserGuard(): Promise<string> {
  const proxy = http.createServer(async (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url || '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    const address = url.protocol === 'http:' ? await publicAddress(url.hostname) : null;
    if (!address) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end(BLOCKED);
      return;
    }
    const upstream = http.request(
      { host: address, port: url.port || 80, method: req.method, path: url.pathname + url.search, headers: req.headers },
      reply => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });

  // HTTPS and WebSockets arrive as CONNECT tunnels.
  proxy.on('connect', async (req, client, head) => {
    client.on('error', () => client.destroy());
    const [, hostname, port] = /^(.*):(\d+)$/.exec(req.url || '') ?? [];
    const address = hostname ? await publicAddress(hostname) : null;
    if (!address) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = net.connect(Number(port), address, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('close', () => upstream.destroy());
  });

  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  proxy.unref();
  return `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`;
}
