// Player roster + protocol handling, independent of sockets. The transport hands in raw text
// frames and a `send` callback per connection; clock/random are injected.
import { isC2SQuestType } from '../../shared/quests/protocol.ts';
import { NET_FAR_MS, netNear, type PlayerMove, type PlayerState, type S2C, type ZoneId } from '../../shared/types.ts';
import { ClassRush, type GameOptions } from './game.ts';
import { QuestServer, fixtureActivityConfigs, type ActivityConfigs, type LobbyOptions } from './quests/index.ts';
import { SocialService, isC2SSocialType } from './social/index.ts';
import { MiniBoards, MINI_MAX_FRAME_BYTES, MINI_SUBMIT_PREFIX, isC2SMiniType, type MiniBoardsOptions } from './minigames/index.ts';
import { RELOCATION, applyVerdict, judgeSpaceChange, type RelocationMemory, type WorldAnchors } from './relocation.ts';
import type { ConnInfo, StatsTracker } from './stats/index.ts';
import { LIMITS, RateLimiter, assignColor, isTeleport, parseC2S, utf8Exceeds, utf8Length, validateParsed, type ParseResult } from './validation.ts';

export interface Transport {
  send(data: string): void;
  close(code: number, reason: string): void;
  /** What the socket layer knows about the client (address, browser, country): play statistics only. */
  info?: ConnInfo;
}

export interface Conn {
  readonly transport: Transport;
  player: PlayerState | null;
  hasState: boolean;
  lastStateAt: number;
  /** When zone / interior last changed (those changes are exempt from the speed check, so they are rate limited). */
  lastSpaceChangeAt: number;
  /** Server time of the last relocation (zone / interior change after the first report, or a refused teleport): minigame time boards. */
  lastRelocAt: number;
  /** Server time of the last teleport (an accepted explicit teleport, or a refused jump): quest runs across it earn no leaderboard entry. */
  lastTeleportAt: number;
  /** Bus / door bookkeeping of the relocation rules (relocation.ts). */
  reloc: RelocationMemory;
  /** Explicit teleports (state frames flagged tp): RELOCATION.teleportBurst per teleportWindowMs. */
  teleports: RateLimiter;
  flood: RateLimiter;
  /** This player's 'moves' entry, serialised; null after an accepted state report (rebuilt on the next tick). */
  moveJson: string | null;
  /** Equipped cosmetics changed: a 'look' goes to everybody on the next tick (at most one per tick and player). */
  lookDirty: boolean;
  /** Per player in this receiver's zone: the 'moves' entry it was last sent, and when. Absent = never sent. */
  sent: Map<string, { json: string; at: number }>;
}

export interface HubOptions extends GameOptions {
  maxPlayers?: number;
  /** Minimum time between two zone/interior changes of one player; faster ones are ignored. Default 0 (off). */
  spaceChangeMinMs?: number;
  /**
   * Opt-in quests (server/src/quests): per-round configs for Bear Tag / Hide and Seek (server.ts builds them
   * from the published world data; the default is a tiny fixture so the hub works without files) and lobby tuning.
   */
  quests?: LobbyOptions & { configs?: ActivityConfigs };
  /**
   * World data for the relocation rules (relocation.ts: bus stops, building entrances). Without it only the legacy
   * checks run (any change of space may relocate, once per spaceChangeMinMs) — unit tests of other things.
   */
  world?: WorldAnchors;
  /** Minigame leaderboards (server/src/minigames): world/tunnels.json loader for rebuilding dash courses. */
  minigames?: Pick<MiniBoardsOptions, 'tunnels'>;
  /** Play statistics (server/src/stats): visits, players online, what people do. Off when absent. */
  stats?: StatsTracker;
}

export class Hub {
  /** Class Rush rounds. Only players who opted in (C2S rush:opt, see quests/rush.ts) are registered with it. */
  readonly game: ClassRush;
  /** Opt-in quests: Class Rush opt-in policy, Tag / Hide-and-Seek lobbies, solo leaderboards. */
  readonly quests: QuestServer;
  /** Emotes, quick-chat pings, appearance and seats (server/src/social): validated, rate limited relay. */
  readonly social: SocialService;
  /** Minigame leaderboards + ghosts (server/src/minigames): mini:submit / mini:top / mini:ghost. */
  readonly mini: MiniBoards;
  private readonly now: () => number;
  private readonly maxPlayers: number;
  private readonly conns = new Set<Conn>();
  private readonly players = new Map<string, Conn>();
  private seq = 0;
  private readonly spaceChangeMinMs: number;
  private readonly world: WorldAnchors | null;
  /** Somebody changed zone since the last tick: the light global 'roster' goes out with the next tick. */
  private zonesDirty = false;
  private readonly joinHooks = new Set<(send: (msg: S2C) => void, player: PlayerState) => void>();
  private readonly stats: StatsTracker | null;

  constructor(opts: HubOptions) {
    this.now = opts.now;
    this.maxPlayers = opts.maxPlayers ?? LIMITS.maxPlayers;
    this.spaceChangeMinMs = opts.spaceChangeMinMs ?? 0;
    this.world = opts.world ?? null;
    this.stats = opts.stats ?? null;
    this.game = new ClassRush(opts);
    const { configs, ...lobbyOpts } = opts.quests ?? {};
    this.quests = new QuestServer({
      host: {
        send: (id, msg) => { const c = this.players.get(id); if (c) { this.stats?.observe(msg, id); this.sendTo(c, msg); } },
        broadcast: (msg, filter) => { this.stats?.observe(msg); this.broadcastWhere(msg, filter); },
        getPlayer: (id) => this.players.get(id)?.player ?? null,
        now: this.now, random: opts.random,
        playerCount: () => this.players.size,
        teleportedAt: (id) => this.players.get(id)?.lastTeleportAt ?? -Infinity,
      },
      configs: configs ?? fixtureActivityConfigs(),
      rush: this.game,
      ...lobbyOpts,
    });
    this.mini = new MiniBoards({ now: this.now, ...(opts.minigames ?? {}) });
    this.social = new SocialService({
      send: (id, msg) => { const c = this.players.get(id); if (c) this.sendTo(c, msg); },
      broadcast: (msg, filter) => { this.stats?.observe(msg); this.broadcastWhere(msg, filter); },
      getPlayer: (id) => this.players.get(id)?.player ?? null,
      now: this.now,
    });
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
      lastRelocAt: -Infinity,
      lastTeleportAt: -Infinity,
      reloc: { fix: null, doorInterior: null, boarded: false },
      teleports: new RateLimiter(RELOCATION.teleportBurst, RELOCATION.teleportWindowMs),
      flood: new RateLimiter(LIMITS.floodBurst, LIMITS.floodWindowMs),
      moveJson: null,
      lookDirty: false,
      sent: new Map(),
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
    for (const c of this.players.values()) c.sent.delete(p.id); // 'left' tells them; no 'gone' needed
    // lobbies, Class Rush opt-in (opted-in players get the updated rush:state) and rate limiters
    this.quests.onLeave(p.id);
    this.social.onLeave(p.id); // frees the seat
    this.mini.onLeave(p.id);
    this.stats?.leave(p.id);
    this.broadcast({ t: 'left', id: p.id });
  }

  /** Handle one inbound text frame. Never throws. `bytes`: its UTF-8 size when the transport already counted it. */
  message(conn: Conn, raw: string, bytes?: number): void {
    try {
      this.handle(conn, raw, bytes);
    } catch (err) {
      this.sendTo(conn, { t: 'error', message: 'internal error' });
      console.error('[hub] handler error', err);
    }
  }

  /**
   * Call at 10 Hz: advances the opt-in activities and sends every receiver the movement it has not seen yet.
   * No-op with zero players.
   *
   * INTEREST MANAGEMENT ('moves', lazy): a receiver only hears about the players in its own zone (itself included),
   * and of those only what changed since it was last told:
   *   * near (netNear: same interior and room, within NET_NEAR_M): every tick while they move;
   *   * everybody else in the zone (far away, another building or room): at most once per NET_FAR_MS;
   *   * nobody who stands still: nothing at all until they move again;
   *   * players who leave the receiver's zone (or whose zone the receiver leaves) are listed once in `gone`.
   * Names and colours never ride along (welcome / joined carry them), cosmetics only in 'look' when they change.
   * Who exists at all stays global: 'welcome' / 'joined' / 'left' go to everybody, and a light 'roster' ({ id, zone }
   * per player) is broadcast whenever somebody changes zone, so names, scores and "where is X" work across zones.
   * Hide and Seek: the seeker's copy blanks unfound hiders (QuestServer.redactSnap); the blank entry is constant,
   * so the seeker is not even told when a hider moves.
   */
  tick(): void {
    if (this.players.size === 0) return;
    const now = this.now();
    this.stats?.tick();
    this.quests.tick(now);
    if (this.zonesDirty) {
      this.zonesDirty = false;
      this.broadcast({ t: 'roster', players: this.roster().map((p) => ({ id: p.id, zone: p.zone })) });
    }
    const byZone = new Map<ZoneId, { conns: Conn[]; states: PlayerState[]; ids: Set<string> }>();
    for (const c of this.players.values()) {
      const p = c.player!;
      if (c.lookDirty) { c.lookDirty = false; this.broadcast(p.cos ? { t: 'look', id: p.id, cos: p.cos } : { t: 'look', id: p.id }); }
      let z = byZone.get(p.zone);
      if (!z) byZone.set(p.zone, z = { conns: [], states: [], ids: new Set() });
      z.conns.push(c); z.states.push(p); z.ids.add(p.id);
    }
    for (const [id, c] of this.players) {
      const me = c.player!, z = byZone.get(me.zone)!;
      let gone: string[] | undefined;
      for (const sid of c.sent.keys()) if (!z.ids.has(sid)) { (gone ??= []).push(sid); c.sent.delete(sid); }
      const view = this.quests.redactSnap(id, z.states);
      const parts: string[] = [];
      for (let i = 0; i < z.states.length; i++) {
        const s = z.states[i]!, v = view[i]!;
        const json = v === s ? (z.conns[i]!.moveJson ??= JSON.stringify(toMove(s))) : JSON.stringify(toMove(v));
        const last = c.sent.get(s.id);
        if (last && (last.json === json || (now - last.at < NET_FAR_MS && !netNear(me, s)))) continue;
        c.sent.set(s.id, { json, at: now });
        parts.push(json);
      }
      if (!parts.length && !gone) continue;
      const data = `{"t":"moves","zone":${JSON.stringify(me.zone)},"players":[${parts.join(',')}]${gone ? `,"gone":${JSON.stringify(gone)}` : ''}}`;
      try { c.transport.send(data); } catch { /* socket gone */ }
    }
  }

  private handle(conn: Conn, raw: string, bytes?: number): void {
    const now = this.now();
    if (!conn.flood.allow(now)) return;
    // Each frame is JSON.parse'd at most once (routing peek and validation share it) and its UTF-8 size is counted
    // at most once (or taken from the transport, which already knows it).
    let size = bytes;
    const tooBig = (limit: number): boolean => {
      if (size !== undefined) return size > limit;
      if (!utf8Exceeds(raw, limit)) return false;
      size = utf8Length(raw);
      return size > limit;
    };
    let peeked = false;
    let peek: unknown; // undefined = invalid JSON (JSON.parse never returns undefined)
    const parseOnce = (): unknown => {
      if (!peeked) {
        peeked = true;
        try { peek = JSON.parse(raw); } catch { peek = undefined; }
      }
      return peek;
    };
    // Quest frames (rush:opt, lobby:*, tag:claim, hs:found, quest:done, quest:board) are validated and handled
    // by the QuestServer; validateParsed only knows the base protocol. Same size limit as there.
    // Minigame leaderboard frames (mini:submit / mini:top / mini:ghost): a submission carries a ghost, so these
    // alone may be larger than LIMITS.maxMessageBytes (bounded by MINI_MAX_FRAME_BYTES; still flood limited above).
    if (typeof raw === 'string' && raw.length <= MINI_MAX_FRAME_BYTES && raw.startsWith('{"t":"mini:') && (raw.length <= LIMITS.maxMessageBytes || raw.startsWith(MINI_SUBMIT_PREFIX))) {
      const m = parseOnce(); // invalid JSON falls through to the base path, which reports it
      if (m !== null && typeof m === 'object' && isC2SMiniType((m as { t?: unknown }).t)) {
        if (tooBig(MINI_MAX_FRAME_BYTES)) return this.sendTo(conn, { t: 'error', message: 'message too large' });
        if (!conn.player) return this.sendTo(conn, { t: 'error', message: 'join first' });
        const id = conn.player.id;
        return this.mini.onRaw(id, conn.player.name, m, conn.lastRelocAt, (o) => { this.stats?.observe(o, id); this.sendTo(conn, o); });
      }
    }
    if (typeof raw === 'string' && raw.length <= LIMITS.maxMessageBytes && raw.includes(':')) {
      const m = parseOnce();
      if (m !== null && typeof m === 'object' && isC2SQuestType((m as { t?: unknown }).t)) {
        if (tooBig(LIMITS.maxMessageBytes)) return this.sendTo(conn, { t: 'error', message: 'message too large' });
        if (!conn.player) return this.sendTo(conn, { t: 'error', message: 'join first' });
        const questId = (m as { t: string; questId?: unknown }).t === 'quest:done' ? (m as { questId?: unknown }).questId : undefined;
        if (typeof questId === 'string') this.stats?.event(conn.player.id, `quest:${questId}`);
        return this.quests.onRaw(conn.player.id, m);
      }
      // social frames (social:emote / ping / appearance / sit): same routing, handled by the SocialService
      if (m !== null && typeof m === 'object' && isC2SSocialType((m as { t?: unknown }).t)) {
        if (tooBig(LIMITS.maxMessageBytes)) return this.sendTo(conn, { t: 'error', message: 'message too large' });
        if (!conn.player) return this.sendTo(conn, { t: 'error', message: 'join first' });
        return this.social.onRaw(conn.player.id, m);
      }
    }
    // Base protocol: same checks and order as parseC2S (text, size, JSON, shape), reusing the parse from above.
    let parsed: ParseResult;
    if (typeof raw !== 'string') parsed = parseC2S(raw);
    else if (tooBig(LIMITS.maxMessageBytes)) parsed = { ok: false, error: 'message too large' };
    else {
      const v = parseOnce();
      parsed = v === undefined ? { ok: false, error: 'invalid JSON' } : validateParsed(v);
    }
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
      // No roster broadcast for a join: 'welcome' gives the newcomer everybody's zone and 'joined' gives everybody
      // the newcomer's. Zone changes still dirty it (the 'state' handler below).
      // Class Rush is opt-in: nobody is in the game on join, so welcome.game is the empty GameState
      // (round 0, no target). The client opts in with { t: 'rush:opt', in: true } and gets rush:state.
      this.stats?.join(player.id, player.name, msg.vid, conn.transport.info);
      this.sendTo(conn, { t: 'welcome', id: player.id, players: this.roster(), game: this.quests.gameFor(player.id), serverTime: now });
      // per-player greetings of attached services (weather report ...), right after the welcome
      for (const cb of this.joinHooks) { try { cb((m) => this.sendTo(conn, m), player); } catch (err) { console.error('[hub] join hook error', err); } }
      this.social.sendState(player.id); // everybody's look, seat and running looped emote
      this.quests.onJoin(player.id); // a Hedrick Grand Prix that is still gathering invites the newcomer too
      this.broadcast({ t: 'joined', player }, conn);
      return;
    }

    const player = conn.player;
    if (!player) return this.sendTo(conn, { t: 'error', message: 'join first' });

    switch (msg.t) {
      case 'state': {
        let jumped = false; // statistics: this report is a relocation, not a step
        if (conn.hasState && isTeleport(player, msg, now - conn.lastStateAt)) {
          // a jump inside one space: only as an explicit teleport outdoors (relocation.ts rule (c)), else ignored, not
          // fatal — and noted: no minigame time board / quest leaderboard entry for a run across it
          conn.lastRelocAt = now; conn.lastTeleportAt = now;
          if (!(msg.tp && msg.interior === null && conn.teleports.allow(now))) return;
          jumped = true;
          this.stats?.event(player.id, 'teleport');
        } else if (conn.hasState && (player.zone !== msg.zone || player.interior !== msg.interior)) {
          // a change of space cannot be repeated every frame ...
          if (now - conn.lastSpaceChangeAt < this.spaceChangeMinMs) return; // ignored; the client keeps sending and it applies shortly
          // ... and relocates the player only as a bus ride, through a door, within reach, or as an explicit teleport
          if (this.world) {
            const v = judgeSpaceChange(player, msg, conn.reloc, this.world, now, !!msg.tp, () => conn.teleports.allow(now));
            if (!v.ok) { // ignored; a legitimate client's next reports are judged again
              if (globalThis.process?.env?.RELOCATION_DEBUG) console.log(`[relocation] ${player.name}: ${v.reason} (${player.zone}/${player.interior ?? 'outdoors'} ${player.p[0]},${player.p[2]} -> ${msg.zone}/${msg.interior ?? 'outdoors'} ${msg.p[0]},${msg.p[2]})`);
              return;
            }
            applyVerdict(conn.reloc, msg, v);
            if (v.teleport) conn.lastTeleportAt = now;
            if (v.kind === 'bus' || v.kind === 'teleport') this.stats?.event(player.id, v.kind);
          }
          jumped = true;
          conn.lastSpaceChangeAt = now;
          conn.lastRelocAt = now; // a bus ride / door / tunnel hatch: a timed minigame run across it is not eligible
        }
        const zoneChanged = player.zone !== msg.zone;
        if (zoneChanged) this.zonesDirty = true;
        player.zone = msg.zone;
        player.interior = msg.interior;
        player.room = msg.room;
        player.p = msg.p;
        player.yaw = msg.yaw;
        player.anim = msg.anim;
        conn.moveJson = null; // the next tick re-serialises; receivers compare it with what they were last sent
        // equipped cosmetics (display only; ids are shape-checked in validation.ts): a 'look' frame when they change
        if (msg.cos) { if (player.cos?.join() !== msg.cos.join()) conn.lookDirty = true; player.cos = msg.cos; }
        else if (player.cos) { delete player.cos; conn.lookDirty = true; }
        // grapple anchor (traversal): rides along in 'moves' while a line is attached
        if (msg.g) player.g = msg.g; else delete player.g;
        // riding the mini Bruin Bear (display only; speed-capped by state in isTeleport)
        if (msg.m) player.m = msg.m; else delete player.m;
        if (!conn.hasState) conn.lastSpaceChangeAt = now; // the first report counts as a change of space
        if (msg.interior === null) conn.reloc.fix = { zone: msg.zone, x: msg.p[0], z: msg.p[2], at: now }; // last accepted outdoor position
        this.stats?.move(player.id, player, jumped || !conn.hasState);
        conn.hasState = true;
        conn.lastStateAt = now;
        this.quests.onPlayerState(player.id, player); // tag / hide-and-seek positions and rooms
        if (zoneChanged) this.social.sendState(player.id); // emote starts are zone-scoped: catch up on arrival
        return;
      }
      case 'claim': {
        // opted-in players only; a valid claim is announced to every opted-in player as rush:state
        const res = this.quests.onRushClaim(player.id, msg.classroomId);
        if (!res.ok) this.sendTo(conn, { t: 'error', message: `claim rejected: ${res.reason}` });
        return;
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

  /** Sends to the joined players for which `filter(playerId)` holds (all of them without a filter). */
  private broadcastWhere(msg: S2C, filter?: (playerId: string) => boolean): void {
    const data = JSON.stringify(msg);
    for (const [id, c] of this.players) {
      if (filter && !filter(id)) continue;
      try { c.transport.send(data); } catch { /* socket gone */ }
    }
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

/** A player's 'moves' entry: the fields that change while walking, null / off fields left out. */
export function toMove(p: PlayerState): PlayerMove {
  const m: PlayerMove = { id: p.id, p: p.p, yaw: p.yaw, anim: p.anim };
  if (p.interior !== null) m.i = p.interior;
  if (p.room !== null) m.r = p.room;
  if (p.g) m.g = p.g;
  if (p.m) m.m = p.m;
  return m;
}
