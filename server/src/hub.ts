// Player roster + protocol handling, independent of sockets. The transport hands in raw text
// frames and a `send` callback per connection; clock/random are injected.
import type { PlayerState, S2C } from '../../shared/types.ts';
import { ClassRush, type GameOptions, type GameUpdate } from './game.ts';
import { LIMITS, RateLimiter, assignColor, isTeleport, parseC2S } from './validation.ts';

export interface Transport {
  send(data: string): void;
  close(code: number, reason: string): void;
}

export interface Conn {
  readonly transport: Transport;
  player: PlayerState | null;
  hasState: boolean;
  lastStateAt: number;
  /** When zone / interior last changed (those changes are exempt from the speed check, so they are rate limited). */
  lastSpaceChangeAt: number;
  chat: RateLimiter;
  flood: RateLimiter;
}

export interface HubOptions extends GameOptions {
  maxPlayers?: number;
  /** Minimum time between two zone/interior changes of one player; faster ones are ignored. Default 0 (off). */
  spaceChangeMinMs?: number;
  /** A snapshot is sent every tick while anything changes, and at least this often when nothing does. Default 1000. */
  idleSnapMs?: number;
}

export class Hub {
  readonly game: ClassRush;
  private readonly now: () => number;
  private readonly maxPlayers: number;
  private readonly conns = new Set<Conn>();
  private readonly players = new Map<string, Conn>();
  private seq = 0;
  private readonly spaceChangeMinMs: number;
  private readonly idleSnapMs: number;
  private dirty = true;
  private lastSnapAt = -Infinity;
  private readonly joinHooks = new Set<(send: (msg: S2C) => void, player: PlayerState) => void>();

  constructor(opts: HubOptions) {
    this.now = opts.now;
    this.maxPlayers = opts.maxPlayers ?? LIMITS.maxPlayers;
    this.spaceChangeMinMs = opts.spaceChangeMinMs ?? 0;
    this.idleSnapMs = opts.idleSnapMs ?? 1000;
    this.game = new ClassRush(opts);
  }

  get playerCount(): number { return this.players.size; }
  roster(): PlayerState[] {
    const out: PlayerState[] = [];
    for (const c of this.players.values()) out.push(c.player!);
    return out;
  }

  connect(transport: Transport): Conn {
    const conn: Conn = {
      transport,
      player: null,
      hasState: false,
      lastStateAt: 0,
      lastSpaceChangeAt: -Infinity,
      chat: new RateLimiter(LIMITS.chatBurst, LIMITS.chatWindowMs),
      flood: new RateLimiter(LIMITS.floodBurst, LIMITS.floodWindowMs),
    };
    this.conns.add(conn);
    return conn;
  }

  disconnect(conn: Conn): void {
    if (!this.conns.delete(conn)) return;
    const p = conn.player;
    if (!p) return;
    conn.player = null;
    this.players.delete(p.id);
    this.dirty = true;
    this.game.removePlayer(p.id);
    this.broadcast({ t: 'left', id: p.id });
    if (this.players.size > 0) this.broadcast({ t: 'game', game: this.game.snapshot() });
  }

  /** Handle one inbound text frame. Never throws. */
  message(conn: Conn, raw: string): void {
    try {
      this.handle(conn, raw);
    } catch (err) {
      this.sendTo(conn, { t: 'error', message: 'internal error' });
      console.error('[hub] handler error', err);
    }
  }

  /**
   * Call at 10 Hz: advances the game and broadcasts a snapshot when any player state changed since
   * the last one (or as a keep-alive every idleSnapMs). No-op with zero players.
   */
  tick(): void {
    if (this.players.size === 0) return;
    for (const u of this.game.tick()) this.broadcastGame(u);
    const now = this.now();
    if (!this.dirty && now - this.lastSnapAt < this.idleSnapMs) return;
    this.dirty = false;
    this.lastSnapAt = now;
    this.broadcast({ t: 'snap', players: this.roster() });
  }

  private handle(conn: Conn, raw: string): void {
    const now = this.now();
    if (!conn.flood.allow(now)) return;
    const parsed = parseC2S(raw);
    if (!parsed.ok) return this.sendTo(conn, { t: 'error', message: parsed.error });
    const msg = parsed.msg;

    if (msg.t === 'ping') return this.sendTo(conn, { t: 'pong', ts: msg.ts, serverTime: now });

    if (msg.t === 'join') {
      if (conn.player) return this.sendTo(conn, { t: 'error', message: 'already joined' });
      if (this.players.size >= this.maxPlayers) {
        this.sendTo(conn, { t: 'error', message: 'server full' });
        conn.transport.close(1013, 'server full');
        return;
      }
      const n = ++this.seq;
      const player: PlayerState = {
        id: `p${n.toString(36)}`,
        name: msg.name,
        color: msg.color || assignColor(n - 1),
        zone: 'ucla',
        interior: null,
        room: null,
        p: [0, 0, 0],
        yaw: 0,
        anim: 'idle',
      };
      conn.player = player;
      this.players.set(player.id, conn);
      this.dirty = true;
      const started = this.game.addPlayer(player.id);
      this.sendTo(conn, { t: 'welcome', id: player.id, players: this.roster(), game: this.game.snapshot(), serverTime: now });
      // per-player greetings of attached services (weather report ...), right after the welcome
      for (const cb of this.joinHooks) { try { cb((m) => this.sendTo(conn, m), player); } catch (err) { console.error('[hub] join hook error', err); } }
      this.broadcast({ t: 'joined', player }, conn);
      // Everyone else learns about the new score entry (and the round, if this join started one).
      this.broadcast({ t: 'game', game: this.game.snapshot(), ...(started?.event ? { event: started.event } : {}) }, conn);
      return;
    }

    const player = conn.player;
    if (!player) return this.sendTo(conn, { t: 'error', message: 'join first' });

    switch (msg.t) {
      case 'state': {
        if (conn.hasState && isTeleport(player, msg, now - conn.lastStateAt)) return; // ignored, not fatal
        if (conn.hasState && (player.zone !== msg.zone || player.interior !== msg.interior)) {
          // a zone/interior change may relocate the player anywhere, so it cannot be repeated every frame
          if (now - conn.lastSpaceChangeAt < this.spaceChangeMinMs) return; // ignored; the client keeps sending and it applies shortly
          conn.lastSpaceChangeAt = now;
        }
        if (!this.dirty && !(player.zone === msg.zone && player.interior === msg.interior && player.room === msg.room && player.anim === msg.anim
          && player.yaw === msg.yaw && player.p[0] === msg.p[0] && player.p[1] === msg.p[1] && player.p[2] === msg.p[2])) this.dirty = true;
        player.zone = msg.zone;
        player.interior = msg.interior;
        player.room = msg.room;
        player.p = msg.p;
        player.yaw = msg.yaw;
        player.anim = msg.anim;
        if (!conn.hasState) conn.lastSpaceChangeAt = now; // the first report counts as a change of space
        conn.hasState = true;
        conn.lastStateAt = now;
        return;
      }
      case 'chat': {
        if (!conn.chat.allow(now)) return this.sendTo(conn, { t: 'error', message: 'chat rate limit: max 5 messages per 5 s' });
        return this.broadcast({ t: 'chat', id: player.id, name: player.name, text: msg.text, ts: now });
      }
      case 'claim': {
        const res = this.game.claim(player.id, msg.classroomId, player);
        if (!res.ok) return this.sendTo(conn, { t: 'error', message: `claim rejected: ${res.reason}` });
        return this.broadcastGame(res.update);
      }
    }
  }

  /**
   * Run `cb` for every player right after their 'welcome'; `send` delivers to that player only.
   * Returns an unsubscribe function. Used by attached services (weather/attach.ts).
   */
  onJoin(cb: (send: (msg: S2C) => void, player: PlayerState) => void): () => void {
    this.joinHooks.add(cb);
    return () => { this.joinHooks.delete(cb); };
  }

  /** Send a server-originated message to every joined player (services such as weather). */
  broadcastAll(msg: S2C): void { this.broadcast(msg); }

  private broadcastGame(u: GameUpdate): void {
    this.broadcast(u.event ? { t: 'game', game: u.game, event: u.event } : { t: 'game', game: u.game });
  }

  private sendTo(conn: Conn, msg: S2C): void {
    try { conn.transport.send(JSON.stringify(msg)); } catch { /* socket gone */ }
  }

  /** Sends to every *joined* connection, serialising once. */
  private broadcast(msg: S2C, except?: Conn): void {
    const data = JSON.stringify(msg);
    for (const c of this.players.values()) {
      if (c === except) continue;
      try { c.transport.send(data); } catch { /* socket gone */ }
    }
  }
}
