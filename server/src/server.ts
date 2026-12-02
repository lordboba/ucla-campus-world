// HTTP + WebSocket transport around the Hub.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { WS_PATH, type TunnelFile } from '../../shared/types.ts';
import { ClassroomStore } from './classrooms.ts';
import type { TargetRoom } from './game.ts';
import { Hub } from './hub.ts';
import type { WorldAnchors } from './relocation.ts';
import { loadWorldAnchors } from './worldAnchors.ts';
import { MINI_MAX_FRAME_BYTES, MINI_SUBMIT_PREFIX } from './minigames/index.ts';
import { activityConfigsFromQuestData, loadQuestData, type ActivityConfigs } from './quests/index.ts';
import { serveStatic, urlPathOf } from './static.ts';
import { LIMITS } from './validation.ts';
import { WeatherService, attachWeather, type FetchLike, type WeatherZoneConfig } from './weather/index.ts';

export interface ServerOptions {
  /** World data for the relocation rules (tests); default: read from the published world files. */
  world?: WorldAnchors;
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
  /**
   * Number of reverse proxies in front of this server whose X-Forwarded-For / X-Forwarded-Host are trusted
   * (default 0: the socket's address is the client). With N > 0 the per-IP cap counts the N-th address from
   * the RIGHT of X-Forwarded-For (the one the outermost trusted proxy saw), which a client cannot forge.
   */
  trustProxy?: number;
  /**
   * WebSocket Origin allow-list. Default (undefined / empty): a browser page may connect when its Origin is
   * the host it is talking to (same origin; also X-Forwarded-Host behind a trusted proxy) or a localhost dev
   * server; requests without an Origin header (native clients, tests, curl) are always accepted.
   * Entries are full origins ("https://play.example.org"); the single entry "*" disables the check.
   */
  allowedOrigins?: readonly string[];
  /** Bear Tag / Hide and Seek configs. Default: built from the world files next to the classrooms file / in clientDist. */
  questConfigs?: ActivityConfigs;
  /** A socket that has not sent a valid 'join' after this long is closed (default 10 s). */
  joinTimeoutMs?: number;
  /** See GameOptions.minClaimMs (default 3 s here). */
  minClaimMs?: number;
  /** See HubOptions.spaceChangeMinMs (default 1 s here). */
  spaceChangeMinMs?: number;
  idleSnapMs?: number;
  /**
   * Live weather (api.weather.gov), shared by all players: an S2CWeather on join and on every change.
   * Off unless `enabled` (the entry point enables it; tests leave it off or inject `fetchImpl`, so the
   * test suite never touches the network). While disabled or failing, clients get clear-sky fallbacks.
   */
  weather?: { enabled?: boolean; zones?: readonly WeatherZoneConfig[]; refreshMs?: number; fetchImpl?: FetchLike };
  log?: (m: string) => void;
}

/** Weather anchors of the game's zones (WGS84, the `origin` of client/public/world/<zone>.json). */
export const GAME_WEATHER_ZONES: readonly WeatherZoneConfig[] = [
  { zone: 'ucla', lat: 34.071, lon: -118.444 },
  { zone: 'rosebowl', lat: 34.1613, lon: -118.1676 },
  { zone: 'jrs', lat: 34.0592, lon: -118.4593 }, // Jackie Robinson Stadium (origin of world/jrs.json)
];

export interface GameServer {
  readonly port: number;
  readonly hub: Hub;
  readonly http: Server;
  /** Weather service (always present; only polls the API when ServerOptions.weather.enabled). */
  readonly weather: WeatherService;
  close(): Promise<void>;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const hostOnly = (h: string): string => h.trim().toLowerCase();

/**
 * Origin policy for WebSocket upgrades (pure; see ServerOptions.allowedOrigins). Browsers always send Origin
 * on a WebSocket handshake and scripts cannot change it, so this stops other web sites from opening sockets
 * with a visitor's browser; it is not an authentication mechanism (a native client can send any header).
 */
export function originAllowed(origin: string | undefined, host: string | undefined, allowed: readonly string[] = [], forwardedHost?: string): boolean {
  if (origin === undefined || origin === '') return true; // not a browser
  if (allowed.includes('*')) return true;
  let u: URL;
  try { u = new URL(origin); } catch { return false; } // includes the opaque origin "null" (sandboxed frames, file:)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (allowed.some((a) => a.replace(/\/+$/, '').toLowerCase() === u.origin.toLowerCase())) return true;
  if (host !== undefined && hostOnly(host) === u.host.toLowerCase()) return true;
  if (forwardedHost !== undefined && hostOnly(forwardedHost.split(',')[0]!) === u.host.toLowerCase()) return true;
  return LOCAL_HOSTS.has(u.hostname.toLowerCase()); // vite dev / preview proxy on this machine
}

/** The address the per-IP cap counts: the socket's, or (behind `trustProxy` proxies) the N-th from the right of X-Forwarded-For. */
export function clientAddress(req: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }, trustProxy = 0): string {
  const direct = req.socket.remoteAddress ?? 'unknown';
  if (!(trustProxy > 0)) return direct;
  const raw = req.headers['x-forwarded-for'];
  const list = (Array.isArray(raw) ? raw.join(',') : raw ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (list.length === 0) return direct;
  return list[Math.max(0, list.length - Math.floor(trustProxy))]!.slice(0, 64);
}

/** Class Rush targets: the rooms whose building is enterable (a mapped room in a building with no door is dropped). */
export function reachableRooms<T extends { osmBuildingId?: string }>(rooms: readonly T[], world: WorldAnchors): T[] {
  return rooms.filter((c) => !c.osmBuildingId || world.building('ucla', c.osmBuildingId)?.enterable !== false);
}

export async function startServer(opts: ServerOptions = {}): Promise<GameServer> {
  const log = opts.log ?? (() => {});
  const store = opts.classrooms ? null : new ClassroomStore(opts.classroomPaths ?? [], log);
  store?.reload();
  store?.watch();

  // bus stops + building entrances for the relocation rules (same directories as the quest data)
  const world = opts.world ?? loadWorldAnchors([...(opts.classroomPaths ?? []).map((p) => path.dirname(p)), ...(opts.clientDist ? [path.join(opts.clientDist, 'world')] : [])], log);
  // Class Rush only sends players to rooms they can walk into: a mapped room's building must be enterable
  // (THE ENTERABLE RULE, shared/importance.ts; undefined while the rule's data is missing = not checked)
  const hub = new Hub({
    now: opts.now ?? Date.now,
    random: opts.random ?? Math.random,
    classrooms: opts.classrooms ?? (() => reachableRooms(store!.get(), world)),
    roundMs: opts.roundMs,
    intermissionMs: opts.intermissionMs,
    maxPlayers: opts.maxPlayers,
    minClaimMs: opts.minClaimMs ?? 3_000,
    spaceChangeMinMs: opts.spaceChangeMinMs ?? 1_000,
    idleSnapMs: opts.idleSnapMs,
    quests: { configs: opts.questConfigs ?? worldQuestConfigs(opts, log) },
    minigames: { tunnels: worldTunnels(opts, log) },
    world,
  });
  // weather: one shared poll per zone (10 min), broadcast on join + on change; never fatal
  const weather = new WeatherService({
    zones: opts.weather?.zones ?? GAME_WEATHER_ZONES,
    refreshMs: opts.weather?.refreshMs,
    fetchImpl: opts.weather?.fetchImpl ?? (opts.weather?.enabled ? undefined : async () => { throw new Error('weather fetching is disabled'); }),
    now: opts.now,
    log: (m) => log(`weather: ${m}`),
  });
  const detachWeather = attachWeather({ broadcast: (m) => hub.broadcastAll(m), onJoin: (cb) => hub.onJoin((send) => cb(send)) }, weather);
  if (opts.weather?.enabled) {
    weather.onChange((w) => log(`weather: ${w.map((x) => `${x.zone}=${x.source === 'nws' ? `${x.condition}${x.tempC === null ? '' : ` ${x.tempC.toFixed(1)}C`} (${x.station ?? '?'})` : 'fallback'}`).join(', ')}`));
    weather.start();
  }

  const maxConnections = opts.maxConnections ?? (opts.maxPlayers ?? LIMITS.maxPlayers) * 2;
  const maxPerIp = opts.maxConnectionsPerIp ?? 16;
  const joinTimeoutMs = opts.joinTimeoutMs ?? 10_000;
  const trustProxy = Math.max(0, Math.floor(opts.trustProxy ?? 0));
  const perIp = new Map<string, number>();

  const http = createServer((req, res) => {
    try {
      const urlPath = urlPathOf(req.url);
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

  const wss = new WebSocketServer({ noServer: true, maxPayload: Math.max(LIMITS.maxMessageBytes, MINI_MAX_FRAME_BYTES), perMessageDeflate: false }); // base frames stay capped at LIMITS.maxMessageBytes in parseC2S; only mini:* (ghosts) may be larger
  const alive = new WeakMap<WebSocket, boolean>();

  http.on('upgrade', (req, socket, head) => {
    const urlPath = urlPathOf(req.url);
    if (urlPath !== WS_PATH) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    if (wss.clients.size >= maxConnections) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    const fwdHost = trustProxy > 0 ? req.headers['x-forwarded-host'] : undefined;
    if (!originAllowed(req.headers.origin, req.headers.host, opts.allowedOrigins, Array.isArray(fwdHost) ? fwdHost[0] : fwdHost)) {
      log(`ws: refused origin ${String(req.headers.origin).slice(0, 120)}`);
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const ip = clientAddress(req, trustProxy);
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
      // The transport limit (maxPayload) is sized for the ONE frame kind that may be large, a minigame submission
      // with its ghost. Every other frame keeps the strict LIMITS.maxMessageBytes: closed with 1009, as before.
      const size = Array.isArray(data) ? data.reduce((n, b) => n + b.length, 0) : (data as Buffer).byteLength;
      if (size > LIMITS.maxMessageBytes) {
        const head = (Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer)).subarray(0, MINI_SUBMIT_PREFIX.length).toString('latin1');
        if (head !== MINI_SUBMIT_PREFIX) { ws.close(1009, 'message too large'); return; }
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
    weather,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(snapTimer);
        clearInterval(heartbeatTimer);
        weather.stop(); detachWeather();
        store?.close();
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => {
          http.close(() => resolve());
          http.closeAllConnections();
        });
      }),
  };
}

/**
 * Bear Tag / Hide and Seek configs from the published world files (ucla.json + classrooms.json + pois.json):
 * looked for next to the classrooms file and in clientDist/world. Loaded lazily and retried while missing, so a
 * server started before the first client build still gets real configs once the files exist.
 */
/** world/tunnels.json for the Tunnel Maze Dash leaderboards (same directories as the quest data; lazy, retried while missing). */
function worldTunnels(opts: ServerOptions, log: (m: string) => void): () => TunnelFile | null {
  const dirs = [...(opts.classroomPaths ?? []).map((p) => path.dirname(p)), ...(opts.clientDist ? [path.join(opts.clientDist, 'world')] : [])];
  let file: TunnelFile | null = null;
  let lastTry = -Infinity;
  return () => {
    if (file || Date.now() - lastTry < 30_000) return file;
    lastTry = Date.now();
    for (const dir of dirs) {
      try {
        const f = JSON.parse(readFileSync(path.join(dir, 'tunnels.json'), 'utf8')) as TunnelFile;
        if (f && Array.isArray(f.nodes) && Array.isArray(f.segments)) { file = f; log(`minigames: tunnels from ${dir}`); break; }
      } catch { /* not there */ }
    }
    return file;
  };
}

function worldQuestConfigs(opts: ServerOptions, log: (m: string) => void): ActivityConfigs {
  const dirs = [...(opts.classroomPaths ?? []).map((p) => path.dirname(p)), ...(opts.clientDist ? [path.join(opts.clientDist, 'world')] : [])];
  let data: ReturnType<typeof loadQuestData> = null;
  let lastTry = -Infinity;
  return activityConfigsFromQuestData(() => {
    if (data || Date.now() - lastTry < 30_000) return data;
    lastTry = Date.now();
    for (const dir of dirs) { data = loadQuestData(dir); if (data) { log(`quests: world data from ${dir}`); break; } }
    if (!data) log('quests: no world data found - Bear Tag / Hide and Seek lobbies are unavailable');
    return data;
  });
}
