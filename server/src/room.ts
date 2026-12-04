// The socket side of the Cloudflare Durable Object (worker.ts), kept free of Cloudflare APIs so it runs in Node tests.
// It does for Web-standard WebSockets what server.ts does for the `ws` package: admission checks (connection cap,
// origin, per-IP cap), the join timeout, the per-frame size rule, and the 10 Hz Hub tick. The tick only runs while
// someone is connected, so an empty room has no timers and Cloudflare can unload it.
import type { Hub } from './hub.ts';
import type { ConnInfo } from './stats/index.ts';
import { MINI_MAX_FRAME_BYTES, MINI_SUBMIT_PREFIX } from './minigames/index.ts';
import { originAllowed } from './origin.ts';
import { LIMITS, utf8Length } from './validation.ts';

/** The parts of a server-side WebSocket the room uses (Cloudflare's WebSocket after accept(); fakes in tests). */
export interface RoomSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'message', cb: (ev: { data: unknown }) => void): void;
  addEventListener(type: 'close' | 'error', cb: () => void): void;
}

export interface RoomOptions {
  hub: Hub;
  /** Total sockets (default: twice LIMITS.maxPlayers, like server.ts). */
  maxConnections?: number;
  /** Sockets per client address (default 16, like server.ts). */
  maxConnectionsPerIp?: number;
  /** A socket that has not sent a valid 'join' after this long is closed (default 10 s). */
  joinTimeoutMs?: number;
  /**
   * A socket that sent nothing for this long is closed (default 2 min). Stands in for server.ts's ping/pong
   * heartbeat: the client sends a ping every 4 s and its state at least every second, and a hidden browser tab
   * still runs its timers about once a minute.
   */
  idleMs?: number;
  tickMs?: number;
  /** Extra origins allowed besides same-origin and localhost (see originAllowed). */
  allowedOrigins?: readonly string[];
  /** Called with true when the first socket arrives and false when the last one leaves (weather polling). */
  onActive?: (active: boolean) => void;
  log?: (m: string) => void;
}

export class Room {
  private readonly hub: Hub;
  private readonly maxConnections: number;
  private readonly maxPerIp: number;
  private readonly joinTimeoutMs: number;
  private readonly idleMs: number;
  private readonly tickMs: number;
  private readonly allowedOrigins: readonly string[];
  private readonly onActive: (active: boolean) => void;
  private readonly log: (m: string) => void;
  private readonly perIp = new Map<string, number>();
  /** Open sockets: when each last sent a frame, and how to take it out of the game. */
  private readonly sockets = new Map<RoomSocket, { lastHeard: number; leave: () => void }>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: RoomOptions) {
    this.hub = opts.hub;
    this.maxConnections = opts.maxConnections ?? LIMITS.maxPlayers * 2;
    this.maxPerIp = opts.maxConnectionsPerIp ?? 16;
    this.joinTimeoutMs = opts.joinTimeoutMs ?? 10_000;
    this.idleMs = opts.idleMs ?? 120_000;
    this.tickMs = opts.tickMs ?? 100;
    this.allowedOrigins = opts.allowedOrigins ?? [];
    this.onActive = opts.onActive ?? (() => {});
    this.log = opts.log ?? (() => {});
  }

  get connections(): number { return this.sockets.size; }
  /** True while the tick runs (someone is connected). */
  get running(): boolean { return this.tickTimer !== null; }

  /** The HTTP status to refuse a new socket with, or null to let it in. Same order and codes as server.ts. */
  refusal(req: { origin: string | undefined; host: string | undefined; ip: string }): 503 | 403 | 429 | null {
    if (this.sockets.size >= this.maxConnections) return 503;
    if (!originAllowed(req.origin, req.host, this.allowedOrigins)) {
      this.log(`ws: refused origin ${String(req.origin).slice(0, 120)}`);
      return 403;
    }
    if ((this.perIp.get(req.ip) ?? 0) >= this.maxPerIp) return 429;
    return null;
  }

  /** Take an accepted socket into the game. Call refusal() first. `info` feeds the play statistics only. */
  accept(ws: RoomSocket, ip: string, info: Omit<ConnInfo, 'ip'> = {}): void {
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);
    let open = true;
    const conn = this.hub.connect({
      send: (data) => { if (open) { try { ws.send(data); } catch { /* closing */ } } },
      // A socket we close leaves the game at once: a vanished client may never answer with a 'close' event.
      // (Deferred, because the Hub may call this in the middle of handling a frame.)
      close: (code, reason) => {
        try { ws.close(code, reason); } catch { /* already closed */ }
        queueMicrotask(leave);
      },
      info: { ...info, ip },
    });
    // idle sockets that never join must not hold a connection slot
    const joinTimer = setTimeout(() => { if (open && !conn.player) conn.transport.close(1008, 'join timeout'); }, this.joinTimeoutMs);

    const leave = (): void => {
      if (!open) return;
      open = false;
      clearTimeout(joinTimer);
      this.hub.disconnect(conn);
      this.sockets.delete(ws);
      const n = (this.perIp.get(ip) ?? 1) - 1;
      if (n > 0) this.perIp.set(ip, n); else this.perIp.delete(ip);
      if (this.sockets.size === 0) this.stop();
    };
    const entry = { lastHeard: Date.now(), leave };
    this.sockets.set(ws, entry);
    if (this.sockets.size === 1) this.start();

    ws.addEventListener('message', (ev) => {
      if (!open) return;
      entry.lastHeard = Date.now();
      const data = ev.data;
      if (typeof data !== 'string') {
        try { ws.send(JSON.stringify({ t: 'error', message: 'text frames only' })); } catch { /* closing */ }
        return;
      }
      // Same rule as server.ts: only a minigame submission (with its ghost) may be larger than LIMITS.maxMessageBytes.
      const size = utf8Length(data);
      if (size > MINI_MAX_FRAME_BYTES || (size > LIMITS.maxMessageBytes && !data.startsWith(MINI_SUBMIT_PREFIX))) {
        conn.transport.close(1009, 'message too large');
        return;
      }
      this.hub.message(conn, data, size); // counted once here, reused by the Hub's size checks
    });
    ws.addEventListener('close', () => {
      leave();
      try { ws.close(); } catch { /* the runtime already answered the close */ }
    });
    ws.addEventListener('error', leave);
  }

  private start(): void {
    this.tickTimer = setInterval(() => {
      try { this.hub.tick(); } catch (err) { this.log(`tick error: ${String(err)}`); }
    }, this.tickMs);
    this.idleTimer = setInterval(() => this.closeIfIdle(), Math.max(1_000, Math.floor(this.idleMs / 4)));
    this.onActive(true);
  }

  private stop(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.tickTimer = this.idleTimer = null;
    this.onActive(false);
  }

  /** Close sockets that went silent (a vanished client whose close never arrived). */
  private closeIfIdle(): void {
    const cutoff = Date.now() - this.idleMs;
    for (const [ws, { lastHeard, leave }] of [...this.sockets]) {
      if (lastHeard >= cutoff) continue;
      try { ws.close(1001, 'idle'); } catch { /* already closed */ }
      leave();
    }
  }
}
