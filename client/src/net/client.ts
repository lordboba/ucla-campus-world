// WebSocket client for the protocol in shared/types.ts. Translates S2C frames
// into bus events / LocalState updates and sends our state at SEND_HZ.
// Fully optional: when the socket cannot connect the game simply stays offline
// and keeps retrying in the background with exponential backoff.

import type { C2S, S2C } from '../../../shared/types.ts';
import { WS_PATH } from '../../../shared/types.ts';
import type { GameBus } from '../core/events.ts';
import type { LocalState } from '../core/state.ts';
import { backoffDelay } from './interp.ts';

export const SEND_HZ = 12;
const PING_MS = 4000;
/** While nothing changes, still send a keep-alive state this often. */
const IDLE_RESEND_MS = 1000;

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

  constructor(private bus: GameBus, private state: LocalState, private url: string = defaultWsUrl()) {
    bus.on('chat:send', ({ text }) => this.send({ t: 'chat', text }));
  }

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
      this.send({ t: 'join', name: this.state.name, color: this.state.color });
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
      this.state.playerId = null; this.state.players.clear(); this.state.pingMs = -1;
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
        s.players.clear();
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
        this.bus.emit('net:left', { id: msg.id, name });
        break;
      }
      case 'snap':
        // Interest management: a snapshot lists the players in OUR zone only. Who exists at all comes from
        // welcome / joined / left, and other players' zones from 'roster' - so nobody is dropped here.
        for (const p of msg.players) s.players.set(p.id, p);
        this.bus.emit('net:snap', { players: msg.players });
        break;
      case 'roster':
        // everybody's zone (sent when somebody changes zone): keeps the scoreboard's "where" right across zones
        if (Array.isArray(msg.players)) {
          for (const r of msg.players) {
            const p = s.players.get(r.id);
            if (p && p.zone !== r.zone) s.players.set(r.id, { ...p, zone: r.zone, interior: null, room: null });
          }
        }
        break;
      case 'chat': this.bus.emit('net:chat', { id: msg.id, name: msg.name, text: msg.text, ts: msg.ts }); break;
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
    if (this.sendAcc < 1 / SEND_HZ) return;
    this.sendAcc = 0;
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
