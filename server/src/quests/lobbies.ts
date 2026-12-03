// Lobbies for the multiplayer activities (Bruin Bear Tag, Hide and Seek in Classrooms, the Hedrick Grand Prix).
// The rules live in the shared pure state machines (tagStep / hideSeekStep / hedrickRaceStep); this file owns the
// lobby table, membership, message fan-out, the extra server-side claim checks and cleanup. No I/O, no clock of its
// own: every entry point takes `now`.
import {
  ACTIVITY_IDS, HEDRICK_RACE_DEFAULTS, QUEST_LIMITS, createHedrickRaceState, createHideSeekState, createTagState,
  hedrickRaceStep, hideSeekOutcomeFor, hideSeekStep, hideSeekViewFor, tagOutcomeFor, tagStep,
  type ActivityId, type ActivityRanking, type LobbyActivity, type HedrickRaceConfig, type HedrickRaceEvent, type HedrickRaceInput,
  type HedrickRaceState, type HideSeekConfig, type HideSeekEvent, type HideSeekInput, type HideSeekState, type LobbyInfo,
  type RaceEngine, type S2CQuest, type TagConfig, type TagEvent, type TagInput, type TagState,
} from '../../../shared/quests.ts';
import type { ZoneId } from '../../../shared/types.ts';
import { sanitizeName } from '../validation.ts';
import { QUEST_SERVER_LIMITS } from './validation.ts';

/** What the lobbies need to know about a connected player (a subset of PlayerState). */
export interface QuestPlayerView {
  name: string;
  zone: ZoneId;
  interior: string | null;
  room: string | null;
  p: readonly [number, number, number];
}

/** Supplies the per-round configuration. A string result is the reason the activity cannot be set up. */
export interface ActivityConfigs {
  bearTag(seed: number): TagConfig | string;
  hideSeek(seed: number, buildingId?: string): HideSeekConfig | string;
}

export interface LobbyIO {
  send(playerId: string, msg: S2CQuest): void;
  getPlayer(id: string): QuestPlayerView | null;
  /** Deliver to every joined player (or those passing `filter`). Needed for the Hedrick Grand Prix invitation. */
  broadcast?(msg: S2CQuest, filter?: (playerId: string) => boolean): void;
  /** Players connected right now (all zones). A Grand Prix started by the only player skips the join window. */
  playerCount?(): number;
}

export interface LobbyOptions {
  maxLobbies?: number;
  idleCloseMs?: number;
  stateIntervalMs?: number;
  hideSeekFoundRadiusM?: number;
  /** Hide and Seek: a reported room only counts while the player's zone is 'ucla' and interior is the lobby's building. Default true. */
  strictInterior?: boolean;
  /** Hedrick Grand Prix timing overrides (tests); defaults: HEDRICK_RACE_DEFAULTS. */
  hedrickRace?: Partial<Omit<HedrickRaceConfig, 'engine'>>;
}

type ErrorCode = Extract<S2CQuest, { t: 'quest:error' }>['code'];
interface Base { id: string; lastActivityAt: number; lastStateAt: number; infoJson: string }
type TagLobby = Base & { activity: 'bear-tag'; state: TagState };
type HsLobby = Base & { activity: 'hide-seek'; state: HideSeekState };
/** `inviting`: the hr:invite broadcast is out and its hr:invite-end has not been sent yet. */
type HrLobby = Base & { activity: 'hedrick-race'; state: HedrickRaceState; inviting: boolean };
type Lobby = TagLobby | HsLobby | HrLobby;
type CommonInput = { t: 'join'; id: string } | { t: 'leave'; id: string } | { t: 'tick' } | { t: 'reset'; by: string };
interface Rejection { id: string; reason: string }

const isRunning = (l: Lobby): boolean => l.state.phase !== 'lobby' && l.state.phase !== 'ended';
/** Lobbies whose clock runs: started activities, and a Grand Prix whose join window is open. */
const isClocked = (l: Lobby): boolean => isRunning(l) || (l.activity === 'hedrick-race' && l.state.phase === 'lobby');
const finite3 = (p: readonly number[]): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);

export class LobbyManager {
  private readonly lobbies = new Map<string, Lobby>();
  private readonly byPlayer = new Map<string, string>();
  private seq = 0;
  private readonly maxLobbies: number;
  private readonly idleCloseMs: number;
  private readonly stateIntervalMs: number;
  private readonly foundRadius: number;
  private readonly strictInterior: boolean;
  private readonly hedrickRace: Omit<HedrickRaceConfig, 'engine'>;

  constructor(private readonly io: LobbyIO, private readonly configs: ActivityConfigs, opts: LobbyOptions = {}) {
    this.maxLobbies = Math.min(opts.maxLobbies ?? QUEST_LIMITS.maxLobbies, QUEST_LIMITS.maxLobbies);
    this.idleCloseMs = opts.idleCloseMs ?? QUEST_LIMITS.lobbyIdleCloseMs;
    this.stateIntervalMs = opts.stateIntervalMs ?? QUEST_SERVER_LIMITS.stateIntervalMs;
    this.foundRadius = opts.hideSeekFoundRadiusM ?? QUEST_SERVER_LIMITS.hideSeekFoundRadiusM;
    this.strictInterior = opts.strictInterior ?? true;
    this.hedrickRace = { ...HEDRICK_RACE_DEFAULTS, ...opts.hedrickRace };
  }

  // ------------------------------------------------------------------ queries
  get lobbyCount(): number { return this.lobbies.size; }
  lobbyIdOf(playerId: string): string | null { return this.byPlayer.get(playerId) ?? null; }
  /** The quest board's lobbies (lobby:list). A Hedrick Grand Prix is joined from its invitation, not listed. */
  list(): LobbyInfo[] { return [...this.lobbies.values()].filter((l): l is TagLobby | HsLobby => l.activity !== 'hedrick-race').map((l) => this.info(l)); }
  infoOf(lobbyId: string): LobbyInfo | null { const l = this.lobbies.get(lobbyId); return l && l.activity !== 'hedrick-race' ? this.info(l) : null; }
  /** The authoritative state (tests / debugging). */
  stateOf(lobbyId: string): TagState | HideSeekState | null {
    const l = this.lobbies.get(lobbyId);
    return l && l.activity !== 'hedrick-race' ? l.state : null;
  }
  /** The authoritative Hedrick Grand Prix state (tests / debugging). */
  raceStateOf(lobbyId: string): HedrickRaceState | null {
    const l = this.lobbies.get(lobbyId);
    return l && l.activity === 'hedrick-race' ? l.state : null;
  }

  /** Send the open Grand Prix invitations to a player who just connected (they missed the broadcast). */
  sendOpenInvites(playerId: string, now: number): void {
    for (const l of this.lobbies.values()) {
      if (l.activity !== 'hedrick-race' || !l.inviting) continue;
      const msg = this.inviteMsg(l, now);
      if (msg && msg.hostId !== playerId) this.io.send(playerId, msg);
    }
  }

  /**
   * Ids whose whereabouts must be hidden from `viewerId` in the regular position snapshot: the unfound hiders
   * of a Hide and Seek round the viewer is seeking in. Null when nothing has to be hidden (the common case).
   */
  hiddenFrom(viewerId: string): string[] | null {
    const id = this.byPlayer.get(viewerId);
    if (id === undefined) return null;
    const l = this.lobbies.get(id);
    if (!l || l.activity !== 'hide-seek') return null;
    const s = l.state;
    if ((s.phase !== 'hiding' && s.phase !== 'seeking') || s.seekerId !== viewerId) return null;
    const out: string[] = [];
    for (const p of s.players) if (p.role === 'hider' && !p.found) out.push(p.id);
    return out.length > 0 ? out : null;
  }

  // ------------------------------------------------------------------ lobby operations
  create(playerId: string, activity: LobbyActivity, seed: number, buildingId: string | undefined, now: number, engine?: RaceEngine): void {
    if (!Number.isFinite(now)) return this.error(playerId, 'rejected', 'this activity is not available right now'); // a broken clock must not leave a player-less lobby behind
    if (this.byPlayer.has(playerId)) return this.error(playerId, 'rejected', 'leave your current lobby first');
    if (this.lobbies.size >= this.maxLobbies) return this.error(playerId, 'rejected', 'too many open lobbies - join one instead');
    if (activity === 'hedrick-race') return this.createRace(playerId, engine ?? 'electric', now);
    let cfg: TagConfig | HideSeekConfig | string;
    try {
      cfg = activity === 'bear-tag' ? this.configs.bearTag(seed) : this.configs.hideSeek(seed, buildingId);
    } catch {
      cfg = 'this activity is not available right now';
    }
    if (typeof cfg === 'string') return this.error(playerId, 'rejected', cfg);
    // A config with a non-finite / non-positive duration would make a round that never ends (and a lobby that
    // is never idle-closed); a broken provider must not be able to do that.
    if (!configUsable(activity, cfg)) return this.error(playerId, 'rejected', 'this activity is not available right now');
    const maxPlayers = Math.max(2, Math.min(Math.floor(cfg.maxPlayers) || 2, QUEST_LIMITS.maxLobbyPlayers));
    const minPlayers = Math.max(2, Math.min(Math.floor(cfg.minPlayers) || 2, maxPlayers));
    const base: Base = { id: `L${(++this.seq).toString(36)}`, lastActivityAt: now, lastStateAt: now, infoJson: '' };
    const l: Lobby = activity === 'bear-tag'
      ? { ...base, activity, state: createTagState({ ...(cfg as TagConfig), minPlayers, maxPlayers }) }
      : { ...base, activity, state: createHideSeekState({ ...(cfg as HideSeekConfig), minPlayers, maxPlayers }) };
    this.lobbies.set(l.id, l);
    this.byPlayer.set(playerId, l.id);
    this.common(l, { t: 'join', id: playerId }, now);
    this.feedPosition(l, playerId, now);
  }

  /**
   * Hedrick Grand Prix: the host's race gathers for joinWindowMs while every other player is invited (hr:invite).
   * Only one race gathers at a time (one invitation banner on everybody's screen); the host alone on the server
   * skips the wait. The grid forms on the clock (tick); lobby:start from the host only cuts the window short.
   */
  private createRace(playerId: string, engine: RaceEngine, now: number): void {
    for (const o of this.lobbies.values()) {
      if (o.activity === 'hedrick-race' && o.state.phase === 'lobby') return this.error(playerId, 'rejected', 'a Grand Prix is already gathering: join that one');
    }
    const alone = (this.io.playerCount?.() ?? 2) <= 1;
    const cfg: HedrickRaceConfig = { ...this.hedrickRace, engine };
    const l: HrLobby = {
      id: `L${(++this.seq).toString(36)}`, lastActivityAt: now, lastStateAt: now, infoJson: '',
      activity: 'hedrick-race', state: createHedrickRaceState(cfg, now), inviting: false,
    };
    this.lobbies.set(l.id, l);
    this.byPlayer.set(playerId, l.id);
    this.hr(l, { t: 'join', id: playerId }, now);
    if (!this.lobbies.has(l.id)) return;
    if (alone || now >= l.state.joinClosesAt) {
      this.hr(l, { t: 'start', by: playerId }, now); // nobody to wait for: the grid forms right away
    } else {
      const msg = this.inviteMsg(l, now);
      if (msg && this.io.broadcast) {
        l.inviting = true;
        this.io.broadcast(msg, (id) => id !== playerId);
      }
    }
  }

  private inviteMsg(l: HrLobby, now: number): Extract<S2CQuest, { t: 'hr:invite' }> | null {
    const hostId = l.state.hostId;
    const host = hostId !== null ? this.io.getPlayer(hostId) : null;
    if (hostId === null || !host) return null;
    return {
      t: 'hr:invite', lobbyId: l.id, hostId, hostName: sanitizeName(host.name), hostZone: host.zone,
      engine: l.state.config.engine, closesAt: l.state.joinClosesAt, serverTime: now,
    };
  }

  private endInvite(l: Lobby, reason: 'started' | 'cancelled'): void {
    if (l.activity !== 'hedrick-race' || !l.inviting) return;
    l.inviting = false;
    this.io.broadcast?.({ t: 'hr:invite-end', lobbyId: l.id, reason });
  }

  /** Hedrick Grand Prix: a racer reports crossing the line `ms` after GO. */
  raceFinish(playerId: string, ms: number, now: number): void {
    const l = this.lobbyOf(playerId);
    if (!l || l.activity !== 'hedrick-race') return this.error(playerId, 'not-in-lobby', 'you are not in a Grand Prix');
    for (const r of this.hr(l, { t: 'finish', id: playerId, ms }, now)) {
      this.io.send(r.id, { t: 'hr:event', lobbyId: l.id, event: { t: 'rejected', id: r.id, reason: r.reason } });
    }
  }

  join(playerId: string, lobbyId: string, now: number): void {
    const current = this.byPlayer.get(playerId);
    const l = this.lobbies.get(lobbyId);
    if (current !== undefined) {
      if (current === lobbyId && l) {
        if (l.activity === 'hedrick-race') this.sendState(l, now); else this.io.send(playerId, { t: 'lobby:state', lobby: this.info(l) });
        return;
      }
      return this.error(playerId, 'rejected', 'leave your current lobby first');
    }
    if (!l) return this.error(playerId, 'lobby-closed', 'that lobby no longer exists');
    // A Grand Prix's window closes on the clock: apply it first, so a join after closesAt is refused even when
    // the server has not ticked since (and the joiner never sees the grid of a race they are not in).
    if (l.activity === 'hedrick-race') {
      this.hr(l, { t: 'tick' }, now);
      if (!this.lobbies.has(l.id)) return this.error(playerId, 'lobby-closed', 'that race is over');
    }
    if (l.state.phase !== 'lobby') return this.error(playerId, 'lobby-closed', 'a round is in progress - try again when it ends');
    if (l.state.players.length >= l.state.config.maxPlayers) return this.error(playerId, 'lobby-full', 'the lobby is full');
    this.byPlayer.set(playerId, l.id); // before the step so the 'joined' fan-out includes the newcomer
    const rejected = this.common(l, { t: 'join', id: playerId }, now);
    if (rejected.length > 0) {
      this.byPlayer.delete(playerId);
      return this.error(playerId, 'rejected', rejected[0]!.reason);
    }
    l.lastActivityAt = now;
    this.feedPosition(l, playerId, now);
  }

  /** lobby:leave and disconnects. `notify` false = the player is gone, send them nothing. */
  leave(playerId: string, now: number, notify = true): void {
    const l = this.lobbyOf(playerId);
    if (!l) { if (notify) this.error(playerId, 'not-in-lobby', 'you are not in a lobby'); return; }
    this.byPlayer.delete(playerId);
    if (notify) this.io.send(playerId, { t: 'lobby:state', lobby: null });
    this.common(l, { t: 'leave', id: playerId }, now);
    l.lastActivityAt = now;
    if (this.lobbies.has(l.id) && this.members(l).length === 0) { this.lobbies.delete(l.id); this.endInvite(l, 'cancelled'); }
  }

  start(playerId: string, seekerId: string | undefined, now: number): void {
    const l = this.lobbyOf(playerId);
    if (!l) return this.error(playerId, 'not-in-lobby', 'you are not in a lobby');
    if (l.state.hostId !== playerId) return this.error(playerId, 'not-host', 'only the host can start');
    if (l.state.phase !== 'lobby') return this.error(playerId, 'rejected', 'already started');
    if (l.activity === 'hedrick-race') {
      const r = this.hr(l, { t: 'start', by: playerId }, now);
      if (r.length > 0) this.error(playerId, 'rejected', r[0]!.reason);
      return;
    }
    // Start from where everybody is right now, not from whatever they last reported before joining.
    for (const p of l.state.players) this.feedPosition(l, p.id, now);
    let rejected: Rejection[];
    if (l.activity === 'bear-tag') {
      rejected = this.tag(l, { t: 'start', by: playerId }, now);
    } else {
      if (seekerId !== undefined && !l.state.players.some((p) => p.id === seekerId)) return this.error(playerId, 'rejected', 'that seeker is not in this lobby');
      // The round is played in a campus building: nobody can hide (or seek) from another zone in the minute they
      // get, so Start waits until everybody is on campus (fun review r1: a round started from the Rose Bowl).
      const away = l.state.players.map((p) => this.io.getPlayer(p.id)).filter((st): st is QuestPlayerView => st !== null && st.zone !== 'ucla');
      if (away.length > 0) {
        const names = away.map((st) => st.name || 'A player').slice(0, 3).join(', ');
        return this.error(playerId, 'rejected', `Not started: ${names} ${away.length === 1 ? 'is' : 'are'} not on the UCLA campus yet. Hide and Seek is played in ${l.state.config.buildingName} - everyone takes the bus back first (the guide points to the building).`);
      }
      rejected = this.hs(l, seekerId !== undefined ? { t: 'start', by: playerId, seekerId } : { t: 'start', by: playerId }, now);
    }
    if (rejected.length > 0) return this.error(playerId, 'rejected', rejected[0]!.reason);
    l.lastActivityAt = now;
  }

  again(playerId: string, now: number): void {
    const l = this.lobbyOf(playerId);
    if (!l) return this.error(playerId, 'not-in-lobby', 'you are not in a lobby');
    if (l.state.hostId !== playerId) return this.error(playerId, 'not-host', 'only the host can restart');
    if (l.state.phase !== 'ended') return this.error(playerId, 'rejected', 'the round has not ended');
    if (l.activity === 'hedrick-race') return this.error(playerId, 'rejected', 'start a new Grand Prix at Hedrick');
    this.common(l, { t: 'reset', by: playerId }, now);
    l.lastActivityAt = now;
    this.sendState(l, now);
    this.syncInfo(l);
  }

  // ------------------------------------------------------------------ gameplay inputs
  /** Feed a player's accepted position report into their lobby's state machine (no-op when not in a lobby). */
  move(playerId: string, st: QuestPlayerView, now: number): void {
    const l = this.lobbyOf(playerId);
    if (l) this.applyMove(l, playerId, st, now);
  }

  tagClaim(playerId: string, targetId: string, now: number): void {
    const l = this.lobbyOf(playerId);
    if (!l || l.activity !== 'bear-tag') return this.error(playerId, 'not-in-lobby', 'you are not in a Bear Tag lobby');
    // Extra check the state machine cannot make (it only knows zone + position): interiors use their own
    // coordinate space, so "close" only means something when both players are in the same place.
    const a = this.io.getPlayer(playerId), b = this.io.getPlayer(targetId);
    if (l.state.phase === 'playing' && l.state.itId === playerId && a && b && this.byPlayer.get(targetId) === l.id
      && (a.zone !== b.zone || a.interior !== b.interior)) {
      this.io.send(playerId, { t: 'tag:event', lobbyId: l.id, event: { t: 'rejected', id: playerId, reason: 'too far away' } });
      return;
    }
    for (const r of this.tag(l, { t: 'claim', by: playerId, target: targetId }, now)) {
      this.io.send(r.id, { t: 'tag:event', lobbyId: l.id, event: { t: 'rejected', id: r.id, reason: r.reason } });
    }
  }

  hsFound(playerId: string, targetId: string, now: number): void {
    const l = this.lobbyOf(playerId);
    if (!l || l.activity !== 'hide-seek') return this.error(playerId, 'not-in-lobby', 'you are not in a Hide and Seek lobby');
    // Apply the clock first: the checks below read the phase, and a claim that arrives just after the
    // hiding -> seeking boundary (before the next tick) must not skip them.
    if (isRunning(l)) this.hs(l, { t: 'tick' }, now);
    const s = l.state;
    const a = this.io.getPlayer(playerId), b = this.io.getPlayer(targetId);
    const target = s.players.find((p) => p.id === targetId);
    // The state machine compares room ids; additionally require the two reported positions to agree with that.
    if (s.phase === 'seeking' && s.seekerId === playerId && target?.role === 'hider' && !target.found && a && b) {
      const near = a.zone === b.zone && a.interior === b.interior && finite3(a.p) && finite3(b.p)
        && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) <= this.foundRadius;
      if (!near || (this.strictInterior && a.interior !== s.config.buildingId)) {
        this.io.send(playerId, { t: 'hs:event', lobbyId: l.id, event: { t: 'rejected', id: playerId, reason: 'they are not in this room' } });
        return;
      }
    }
    for (const r of this.hs(l, { t: 'claim', by: playerId, target: targetId }, now)) {
      this.io.send(r.id, { t: 'hs:event', lobbyId: l.id, event: { t: 'rejected', id: r.id, reason: r.reason } });
    }
  }

  /** Advance every running activity, re-broadcast state about once a second, close idle lobbies. */
  tick(now: number): void {
    if (this.lobbies.size === 0 || !Number.isFinite(now)) return;
    let idle: Lobby[] | null = null;
    for (const l of this.lobbies.values()) {
      if (isClocked(l)) {
        this.common(l, { t: 'tick' }, now);
        if (this.lobbies.has(l.id) && isClocked(l) && now - l.lastStateAt >= this.stateIntervalMs) this.sendState(l, now);
      } else if (now - l.lastActivityAt >= this.idleCloseMs) {
        (idle ??= []).push(l);
      }
    }
    if (idle) for (const l of idle) this.close(l, 'the lobby was closed after sitting idle');
  }

  // ------------------------------------------------------------------ internals
  /** Ids of the players this lobby's messages go to: those still in it (a racer who left a running Grand Prix stays in its standings). */
  private members(l: Lobby): string[] {
    const out: string[] = [];
    for (const p of l.state.players) if (this.byPlayer.get(p.id) === l.id) out.push(p.id);
    return out;
  }

  private lobbyOf(playerId: string): Lobby | null {
    const id = this.byPlayer.get(playerId);
    return id === undefined ? null : this.lobbies.get(id) ?? null;
  }

  private info(l: TagLobby | HsLobby): LobbyInfo {
    const s = l.state;
    const info: LobbyInfo = {
      id: l.id, activity: l.activity, hostId: s.hostId ?? '', playerIds: s.players.map((p) => p.id),
      maxPlayers: s.config.maxPlayers, phase: s.phase === 'lobby' || s.phase === 'ended' ? s.phase : 'running',
    };
    if (l.activity === 'hide-seek') { info.buildingId = l.state.config.buildingId; info.buildingName = l.state.config.buildingName; }
    return info;
  }

  private error(playerId: string, code: ErrorCode, message: string): void {
    this.io.send(playerId, { t: 'quest:error', code, message });
  }

  private close(l: Lobby, message: string): void {
    this.lobbies.delete(l.id);
    this.endInvite(l, 'cancelled');
    for (const id of this.members(l)) {
      this.byPlayer.delete(id);
      this.io.send(id, { t: 'lobby:state', lobby: null });
      this.error(id, 'lobby-closed', message);
    }
  }

  /** A finished Grand Prix: the result is out, so the racers are free again (no idle lobby to leave by hand). */
  private dissolve(l: Lobby): void {
    if (!this.lobbies.has(l.id)) return;
    this.lobbies.delete(l.id);
    this.endInvite(l, 'cancelled');
    for (const id of this.members(l)) {
      this.byPlayer.delete(id);
      this.io.send(id, { t: 'lobby:state', lobby: null });
    }
  }

  private feedPosition(l: Lobby, playerId: string, now: number): void {
    const st = this.io.getPlayer(playerId);
    if (st) this.applyMove(l, playerId, st, now);
  }

  private applyMove(l: Lobby, playerId: string, st: QuestPlayerView, now: number): void {
    if (l.activity === 'hedrick-race') return; // racers report their own finish; positions are not judged here
    if (l.activity === 'bear-tag') {
      if (!finite3(st.p)) return;
      const input: TagInput = { t: 'move', id: playerId, zone: st.zone, p: [st.p[0], st.p[1], st.p[2]] };
      if (st.interior === null) { this.tag(l, input, now); return; }
      // Interior coordinates are not campus coordinates: a player indoors must never earn (or keep) plinth
      // safety because their room-local x/z happens to coincide with the statue. The position itself is still
      // fed, so a later claim inside the same building compares current positions, not stale outdoor ones.
      const before = l.state.players.find((p) => p.id === playerId);
      const r = tagStep(l.state, input, now);
      const me = r.state.players.find((p) => p.id === playerId);
      if (me) { me.safeUntil = 0; me.safeReadyAt = before?.safeReadyAt ?? 0; } // r.state is a fresh copy: safe to patch
      l.state = r.state;
      this.after(l, r.events.filter((e) => !(e.t === 'safe' && e.id === playerId)), now);
      return;
    }
    const s = l.state;
    const inside = !this.strictInterior || (st.zone === 'ucla' && st.interior === s.config.buildingId);
    const interior = st.interior, room = inside ? st.room : null;
    // Position reports arrive many times a second; only a change of interior/room (or a pending phase
    // boundary, which the step applies first) can alter the hide-and-seek state.
    const me = s.players.find((p) => p.id === playerId);
    if (me && me.interior === interior && me.room === room && !(isRunning(l) && now >= s.phaseEndsAt)) return;
    this.hs(l, { t: 'move', id: playerId, interior, room }, now);
  }

  private common(l: Lobby, input: CommonInput, now: number): Rejection[] {
    if (l.activity === 'hedrick-race') return input.t === 'reset' ? NONE : this.hr(l, input, now);
    return l.activity === 'bear-tag' ? this.tag(l, input, now) : this.hs(l, input, now);
  }

  private hr(l: HrLobby, input: HedrickRaceInput, now: number): Rejection[] {
    const r = hedrickRaceStep(l.state, input, now);
    l.state = r.state;
    return this.after(l, r.events, now);
  }

  private tag(l: TagLobby, input: TagInput, now: number): Rejection[] {
    const r = tagStep(l.state, input, now);
    l.state = r.state;
    return this.after(l, r.events, now);
  }

  private hs(l: HsLobby, input: HideSeekInput, now: number): Rejection[] {
    const r = hideSeekStep(l.state, input, now);
    l.state = r.state;
    return this.after(l, r.events, now);
  }

  /** Fan out the events of one step: events, then state, then lobby:state (if it changed), then the result. */
  private after(l: Lobby, events: readonly (TagEvent | HideSeekEvent | HedrickRaceEvent)[], now: number): Rejection[] {
    if (events.length === 0) return NONE;
    const rejected: Rejection[] = [];
    let changed = false, ended = false, grid = false;
    const to = this.members(l);
    for (const ev of events) {
      if (ev.t === 'rejected') { rejected.push({ id: ev.id, reason: ev.reason }); continue; }
      changed = true;
      if (ev.t === 'ended') ended = true;
      if (ev.t === 'grid') grid = true;
      const msg: S2CQuest = l.activity === 'bear-tag'
        ? { t: 'tag:event', lobbyId: l.id, event: ev as TagEvent }
        : l.activity === 'hide-seek'
          ? { t: 'hs:event', lobbyId: l.id, event: ev as HideSeekEvent }
          : { t: 'hr:event', lobbyId: l.id, event: ev as HedrickRaceEvent };
      for (const id of to) this.io.send(id, msg);
    }
    if (grid || (ended && l.activity === 'hedrick-race')) this.endInvite(l, grid ? 'started' : 'cancelled');
    if (changed) {
      this.sendState(l, now);
      this.syncInfo(l);
    }
    if (ended) {
      l.lastActivityAt = now;
      // the Grand Prix's standings are in its final hr:state / hr:event 'ended'; the race then frees its racers
      if (l.activity === 'hedrick-race') this.dissolve(l); else this.sendResult(l);
    }
    return rejected;
  }

  private sendState(l: Lobby, now: number): void {
    l.lastStateAt = now;
    if (l.activity === 'bear-tag') {
      const msg: S2CQuest = { t: 'tag:state', lobbyId: l.id, state: l.state, serverTime: now };
      for (const id of this.members(l)) this.io.send(id, msg);
    } else if (l.activity === 'hedrick-race') {
      const msg: S2CQuest = { t: 'hr:state', lobbyId: l.id, state: l.state, serverTime: now };
      for (const id of this.members(l)) this.io.send(id, msg);
    } else {
      for (const id of this.members(l)) {
        this.io.send(id, { t: 'hs:state', lobbyId: l.id, state: hideSeekViewFor(l.state, id), serverTime: now });
      }
    }
  }

  private syncInfo(l: Lobby): void {
    if (l.activity === 'hedrick-race') return; // its racers follow hr:state
    const info = this.info(l);
    const json = JSON.stringify(info);
    if (json === l.infoJson) return;
    l.infoJson = json;
    const msg: S2CQuest = { t: 'lobby:state', lobby: info };
    for (const id of this.members(l)) this.io.send(id, msg);
  }

  private sendResult(l: TagLobby | HsLobby): void {
    const name = (id: string): string => sanitizeName(this.io.getPlayer(id)?.name);
    let ranking: ActivityRanking[];
    if (l.activity === 'bear-tag') {
      const s = l.state;
      ranking = (s.ranking ?? []).map((r) => ({ id: r.id, name: name(r.id), ...tagOutcomeFor(s, r.id) }));
    } else {
      const s = l.state;
      ranking = s.players.map((p, i) => ({ i, r: { id: p.id, name: name(p.id), ...hideSeekOutcomeFor(s, p.id) } }))
        .sort((a, b) => b.r.points - a.r.points || a.i - b.i).map((x) => x.r);
    }
    const msg: S2CQuest = { t: 'activity:result', lobbyId: l.id, activity: l.activity, ranking };
    for (const id of this.members(l)) this.io.send(id, msg);
  }
}

const NONE: Rejection[] = [];

const pos = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v > 0;
const nonNeg = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;
function configUsable(activity: ActivityId, cfg: TagConfig | HideSeekConfig): boolean {
  if (activity === 'bear-tag') {
    const c = cfg as TagConfig;
    return pos(c.durationMs) && nonNeg(c.countdownMs) && nonNeg(c.itFreezeMs) && nonNeg(c.safeMs) && nonNeg(c.safeCooldownMs)
      && pos(c.tagRadius) && nonNeg(c.plinthRadius) && Array.isArray(c.bearPos) && Number.isFinite(c.bearPos[0]) && Number.isFinite(c.bearPos[1]);
  }
  const c = cfg as HideSeekConfig;
  return nonNeg(c.hideMs) && pos(c.seekMs) && Array.isArray(c.classroomIds) && c.classroomIds.length > 0
    && typeof c.buildingId === 'string' && c.buildingId.length > 0;
}
