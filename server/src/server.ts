// HTTP + WebSocket transport around the Hub.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { WS_PATH } from '../../shared/types.ts';
import { ClassroomStore } from './classrooms.ts';
import type { TargetRoom } from './game.ts';
import { Hub } from './hub.ts';
import { serveStatic } from './static.ts';
import { LIMITS } from './validation.ts';

export interface ServerOptions {
  port?: number;
  host?: string;
  clientDist?: string;
  /** Candidate classrooms.json paths (first readable wins). Ignored when `classrooms` is given. */
  classroomPaths?: string[];
  classrooms?: () => readonly TargetRoom[];
  now?: () => number;
  random?: () => number;
  snapMs?: number;
  heartbeatMs?: number;
  roundMs?: number;
  intermissionMs?: number;
  maxPlayers?: number;
  maxConnections?: number;
  /** Sockets per remote address (default 16; raise it behind a reverse proxy or a campus NAT). */
  maxConnectionsPerIp?: number;
  /** A socket that has not sent a valid 'join' after this long is closed (default 10 s). */
  joinTimeoutMs?: number;
  /** See GameOptions.minClaimMs (default 3 s here). */
  minClaimMs?: number;
  /** See HubOptions.spaceChangeMinMs (default 1 s here). */
  spaceChangeMinMs?: number;
  idleSnapMs?: number;
  log?: (m: string) => void;
}

export interface GameServer {
  readonly port: number;
  readonly hub: Hub;
  readonly http: Server;
  close(): Promise<void>;
}

export async function startServer(opts: ServerOptions = {}): Promise<GameServer> {
  const log = opts.log ?? (() => {});
  const store = opts.classrooms ? null : new ClassroomStore(opts.classroomPaths ?? [], log);
  store?.reload();
  store?.watch();

  const hub = new Hub({
    now: opts.now ?? Date.now,
    random: opts.random ?? Math.random,
    classrooms: opts.classrooms ?? store!.get,
    roundMs: opts.roundMs,
    intermissionMs: opts.intermissionMs,
    maxPlayers: opts.maxPlayers,
    minClaimMs: opts.minClaimMs ?? 3_000,
    spaceChangeMinMs: opts.spaceChangeMinMs ?? 1_000,
    idleSnapMs: opts.idleSnapMs,
  });
  const maxConnections = opts.maxConnections ?? (opts.maxPlayers ?? LIMITS.maxPlayers) * 2;
  const maxPerIp = opts.maxConnectionsPerIp ?? 16;
  const joinTimeoutMs = opts.joinTimeoutMs ?? 10_000;
  const perIp = new Map<string, number>();

  const http = createServer((req, res) => {
    try {
      const urlPath = (req.url ?? '/').split(/[?#]/, 1)[0];
      if (urlPath === '/healthz') {
        const body = JSON.stringify({ ok: true, players: hub.playerCount });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
        return void res.end(body);
      }
      if (urlPath === WS_PATH) {
        res.writeHead(426, { 'content-type': 'text/plain; charset=utf-8', upgrade: 'websocket' });
        return void res.end('websocket endpoint');
      }
      if (!opts.clientDist) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        return void res.end('not found');
      }
      serveStatic(opts.clientDist, req, res);
    } catch (err) {
      log(`http error: ${String(err)}`);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('internal error');
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.maxMessageBytes, perMessageDeflate: false });
  const alive = new WeakMap<WebSocket, boolean>();

  http.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url ?? '/').split(/[?#]/, 1)[0];
    if (urlPath !== WS_PATH) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    if (wss.clients.size >= maxConnections) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    const ip = req.socket.remoteAddress ?? 'unknown';
    if ((perIp.get(ip) ?? 0) >= maxPerIp) {
      socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      return;
    }
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n > 0) perIp.set(ip, n); else perIp.delete(ip);
    };
    socket.once('close', release);
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws: WebSocket) => {
    alive.set(ws, true);
    // idle sockets that never join must not hold a connection slot
    const joinTimer = setTimeout(() => { if (!conn.player && ws.readyState === ws.OPEN) ws.close(1008, 'join timeout'); }, joinTimeoutMs);
    joinTimer.unref();
    ws.once('close', () => clearTimeout(joinTimer));
    const conn = hub.connect({
      send: (data) => {
        // Drop frames for clients that cannot keep up instead of buffering without bound.
        if (ws.readyState === ws.OPEN && ws.bufferedAmount < 1_000_000) ws.send(data);
      },
      close: (code, reason) => ws.close(code, reason),
    });
    ws.on('pong', () => alive.set(ws, true));
    ws.on('message', (data, isBinary) => {
      alive.set(ws, true);
      if (isBinary) {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: 'error', message: 'text frames only' }));
        return;
      }
      hub.message(conn, data.toString());
    });
    ws.on('close', () => hub.disconnect(conn));
    ws.on('error', () => { /* e.g. oversized frame: ws closes the socket with 1009, 'close' follows */ });
  });

  const snapTimer = setInterval(() => {
    try { hub.tick(); } catch (err) { log(`tick error: ${String(err)}`); }
  }, opts.snapMs ?? 100);

  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) { ws.terminate(); continue; }
      alive.set(ws, false);
      try { ws.ping(); } catch { /* closing */ }
    }
  }, opts.heartbeatMs ?? 15_000);

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(opts.port ?? 0, opts.host, () => { http.off('error', reject); resolve(); });
  });

  return {
    port: (http.address() as AddressInfo).port,
    hub,
    http,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(snapTimer);
        clearInterval(heartbeatTimer);
        store?.close();
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => {
          http.close(() => resolve());
          http.closeAllConnections();
        });
      }),
  };
}
