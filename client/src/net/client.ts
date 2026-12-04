// WebSocket client for the protocol in shared/types.ts. Translates S2C frames
// into bus events / LocalState updates and sends our state at SEND_HZ.
// Fully optional: when the socket cannot connect the game simply stays offline
// and keeps retrying in the background with exponential backoff.

import type { C2S, PlayerState, S2C } from '../../../shared/types.ts';
import { WS_PATH } from '../../../shared/types.ts';
import type { GameBus } from '../core/events.ts';
import type { LocalState } from '../core/state.ts';
import { backoffDelay } from './interp.ts';

/**
 * Clearly above the server's 10 Hz relay tick (server/src/room.ts tickMs) on purpose: at exactly 10 Hz our sends lock
 * in phase with the ticks, and with frame jitter a tick can get no fresh sample (a 200 ms gap, longer than
 * INTERP_DELAY_MS, so remote players stutter and tag checks see stale positions).
 */
export const SEND_HZ = 12;
const PING_MS = 4000;
/** While nothing changes, still send a keep-alive state this often. */
const IDLE_RESEND_MS = 1000;

const LS_VISITOR = 'ucw.vid';
/**
 * This browser's anonymous visitor id for the server's play statistics (how many different people play, and who
 * comes back). A random string kept in localStorage; it carries nothing about the player. Undefined without storage (private mode).
 */
export function visitorId(): string | undefined {
  try {
    let v = localStorage.getItem(LS_VISITOR);
    if (!v || !/^[A-Za-z0-9_-]{8,64}$/.test(v)) {
      // getRandomValues, not randomUUID: the latter needs a secure context (a LAN http:// dev server is not one)
      v = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(LS_VISITOR, v);
    }
    return v;
  } catch { return undefined; }
}

export function defaultWsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${WS_PATH}`;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private wanted = false;
  private sendAcc = 0;
  private lastSent = '';
  private lastSentAt = 0;
  /** serverTime - Date.now(), smoothed. Use serverNow() to compare with GameState.endsAt. */
  private clockOffset = 0;
  /** Ids the server has placed in our zone: a 'moves' entry adds one, its `gone` and 'left' remove it. */
  private readonly here = new Set<string>();

  constructor(private bus: GameBus, private state: LocalState, private url: string = defaultWsUrl()) {}

  get online(): boolean { return this.state.netStatus === 'online'; }
  serverNow(): number { return Date.now() + this.clockOffset; }

  /** Start connecting (and keep reconnecting) until disconnect() is called. */
  connect(): void {
    this.wanted = true;
    this.open();
  }

  disconnect(): void {
    this.wanted = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
  }

  private setStatus(status: LocalState['netStatus']): void {
    if (this.state.netStatus === status) return;
    this.state.netStatus = status;
    this.bus.emit('net:status', { status });
  }

  private open(): void {
    if (!this.wanted || this.ws) return;
    this.setStatus('connecting');
    let ws: WebSocket;
    try { ws = new WebSocket(this.url); } catch { this.scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      const vid = visitorId();
      this.send(vid ? { t: 'join', name: this.state.name, color: this.state.color, vid } : { t: 'join', name: this.state.name, color: this.state.color });
      this.pingTimer = setInterval(() => this.send({ t: 'ping', ts: Date.now() }), PING_MS);
      this.send({ t: 'ping', ts: Date.now() });
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let msg: S2C;
      try { msg = JSON.parse(ev.data) as S2C; } catch { return; }
      this.handle(msg);
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.state.playerId = null; this.state.players.clear(); this.here.clear(); this.state.pingMs = -1;
      this.setStatus('offline');
      if (this.wanted) this.scheduleRetry();
    };
  }

  private scheduleRetry(): void {
    this.ws = null;
    this.setStatus('offline');
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.open(), backoffDelay(this.attempt++));
  }

  private handle(msg: S2C): void {
    const s = this.state;
    switch (msg.t) {
      case 'welcome':
        s.playerId = msg.id; s.game = msg.game;
        s.players.clear(); this.here.clear();
        for (const p of msg.players) s.players.set(p.id, p);
        this.clockOffset = msg.serverTime - Date.now();
        this.lastSent = '';
        this.setStatus('online');
        this.bus.emit('net:welcome', { id: msg.id, players: msg.players, game: msg.game });
        break;
      case 'joined':
        s.players.set(msg.player.id, msg.player);
        this.bus.emit('net:joined', { player: msg.player });
        break;
      case 'left': {
        const name = s.players.get(msg.id)?.name;
        s.players.delete(msg.id);
        this.here.delete(msg.id);
        this.bus.emit('net:left', { id: msg.id, name });
        break;
      }
      case 'moves': {
        // Interest management: movement of the players in OUR zone only, and only what changed (server/src/hub.ts
        // tick). Who exists at all comes from welcome / joined / left, other players' zones from 'roster'.
        if (!Array.isArray(msg.players)) break;
        const moved: PlayerState[] = [];
        for (const m of msg.players) {
          const old = s.players.get(m.id);
          const p: PlayerState = {
            id: m.id, name: old?.name ?? '', color: old?.color ?? '#888888', zone: msg.zone,
            interior: m.i ?? null, room: m.r ?? null, p: m.p, yaw: m.yaw, anim: m.anim,
          };
          if (m.g) p.g = m.g;
          if (m.m) p.m = m.m;
          if (old?.cos) p.cos = old.cos;
          s.players.set(p.id, p);
          this.here.add(p.id);
          moved.push(p);
        }
        if (Array.isArray(msg.gone)) for (const id of msg.gone) this.here.delete(id);
        const players: PlayerState[] = [];
        for (const id of this.here) { const p = s.players.get(id); if (p) players.push(p); }
        this.bus.emit('net:snap', { players, moved });
        break;
      }
      case 'look': {
        const old = s.players.get(msg.id);
        if (!old) break;
        const p: PlayerState = { ...old };
        if (Array.isArray(msg.cos) && msg.cos.length) p.cos = msg.cos; else delete p.cos;
        s.players.set(p.id, p);
        this.bus.emit('net:look', { player: p });
        break;
      }
      case 'roster':
        // everybody's zone (sent when somebody changes zone): keeps the scoreboard's "where" right across zones
        if (Array.isArray(msg.players)) {
          for (const r of msg.players) {
            const p = s.players.get(r.id);
            if (p && p.zone !== r.zone) s.players.set(r.id, { ...p, zone: r.zone, interior: null, room: null });
          }
        }
        break;
      case 'game': s.game = msg.game; this.bus.emit('net:game', { game: msg.game, event: msg.event }); break;
      case 'pong':
        s.pingMs = Math.max(0, Date.now() - msg.ts);
        this.clockOffset += (msg.serverTime + s.pingMs / 2 - Date.now() - this.clockOffset) * 0.3;
        break;
      case 'error': this.bus.emit('net:error', { message: msg.message }); break;
      case 'weather': if (Array.isArray(msg.weather)) this.bus.emit('net:weather', { weather: msg.weather }); break;
      // every other frame belongs to the opt-in quests protocol (rush:state, lobby:*, tag:*, hs:*, quest:*)
      // social:* frames (shared/social.ts) go to the social feature
      case 'social:emote': case 'social:ping': case 'social:appearance': case 'social:sit': case 'social:state': case 'social:denied':
        this.bus.emit('net:social', { msg }); break;
      // mini:* frames (shared/minigames.ts: leaderboards + ghosts) go to the minigames feature
      case 'mini:submitted': case 'mini:top': case 'mini:ghost': this.bus.emit('net:mini', { msg }); break;
      default: this.bus.emit('quest:server', { msg }); break;
    }
  }

  send(msg: C2S): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** "I am in the target classroom" (Class Rush). */
  claim(classroomId: string): boolean { return this.send({ t: 'claim', classroomId }); }

  /**
   * The player was just moved by an explicit teleport (the map's teleport, test helpers): our state reports carry
   * tp: 1 for a moment, so the server accepts the jump (rate limited; a quest / time-trial run across it earns no
   * leaderboard entry — server/src/relocation.ts). Without it a jump is ignored until it could have been walked.
   */
  markTeleport(ms = 2500): void { this.tpUntil = performance.now() + ms; this.lastSent = ''; }
  private tpUntil = 0;

  /** Send our state right now, bypassing the send rate and the duplicate filter (bus rides: see bus/travel.ts). */
  flush(): void { this.sendAcc = 1; this.lastSent = ''; this.update(0); }

  /** Call every frame; sends our state at SEND_HZ (and at 1 Hz while nothing changes). */
  update(dt: number): void {
    if (!this.online) return;
    this.sendAcc += dt;
    const period = 1 / SEND_HZ;
    if (this.sendAcc < period - 1e-6) return; // tolerance: float sums of whole frames (3 x 1/30 s - 1/12 s ...) land a hair short
    // keep the remainder so the rate is SEND_HZ at any frame rate (resetting to 0 rounds the period up to whole
    // frames: 30 fps could send 7.5 Hz); after a stall or a flush() never owe more than one period (no catch-up burst)
    this.sendAcc -= period;
    if (this.sendAcc >= period) this.sendAcc = 0;
    const s = this.state, r = (v: number): number => Math.round(v * 100) / 100;
    const payload = JSON.stringify({
      t: 'state', zone: s.zone, interior: s.interior, room: s.room,
      p: [r(s.pos[0]), r(s.pos[1]), r(s.pos[2])], yaw: r(s.yaw), anim: s.anim,
      ...(s.g && !s.interior ? { g: [r(s.g[0]), r(s.g[1]), r(s.g[2])] as [number, number, number] } : {}), // grapple anchor: others draw our line
      ...(s.cos && s.cos.length ? { cos: s.cos } : {}), // equipped quest cosmetics (title, trail ...), display only
      ...(s.m && !s.interior ? { m: s.m } : {}), // riding the mini Bruin Bear (mount feature), display only
      ...(performance.now() < this.tpUntil ? { tp: 1 as const } : {}),
    } satisfies C2S);
    const now = performance.now();
    if (payload === this.lastSent && now - this.lastSentAt < IDLE_RESEND_MS) return;
    this.lastSent = payload; this.lastSentAt = now;
    this.ws!.send(payload);
  }
}
