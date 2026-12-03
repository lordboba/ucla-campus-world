// Class Rush controller. The mode is OPT-IN: free roam is the default and nothing
// is shown until the player joins from the menu (or presses R). Once joined:
//   online  → follows the server's GameState ('net:game' / 'net:welcome'), sets the automatic
//             waypoint to the target classroom and sends 'claim' when the player is in it;
//   offline → runs the same round logic locally (game/rush.ts LocalRush).
// The server keeps running rounds for everybody (the protocol has no join message); joining
// only decides whether THIS client shows the banner, guides the player and claims.

import { roomsInEnterableBuildings } from '../../../shared/importance.ts';
import type { GameState, PlayerState } from '../../../shared/types.ts';
import { isEnterable } from '../data/campus.ts';
import type { Guidance } from './guidance.ts';
import { applyWaypoint, type GameplayCampus, type GameplayHost } from './host.ts';
import { LOCAL_PLAYER_ID, LocalRush, nextPhase, scoreRows, type RushEvent, type RushPhase, type ScoreRow } from './rush.ts';

const CLAIM_DWELL_MS = 350;   // let the 12 Hz state updates tell the server we are in the room first
const CLAIM_RETRY_MS = 1500;
const CLAIM_MAX_TRIES = 4;

export interface RushView {
  joined: boolean;
  online: boolean;
  phase: RushPhase;
  round: number;
  targetId: string | null;
  /** "Boelter Hall 3400" */
  targetTitle: string;
  /** "Floor 3 · 174 seats · Classroom" */
  targetSub: string;
  remainingMs: number;
  myScore: number;
  /** Player is standing in the target room right now. */
  inTarget: boolean;
  /** This round's points are already ours. */
  claimed: boolean;
  lastWinner: string | null;
}

export interface RushOptions { roundMs?: number; intermissionMs?: number; random?: () => number; }

export class RushMode {
  joined = false;
  phase: RushPhase = 'idle';
  private game: GameState | null = null;
  private local: LocalRush | null = null;
  private claimedRound = -1;
  private tries = 0;
  private nextTryAt = 0;
  private inRoomSince: number | null = null;
  private offs: Array<() => void> = [];
  private listeners = new Set<() => void>();

  constructor(private host: GameplayHost, private campus: GameplayCampus | null, private guidance: Guidance, private opts: RushOptions = {}) {
    const bus = host.bus;
    this.offs.push(bus.on('net:game', ({ game, event }) => { if (this.joined && !this.local) this.handle(game, event); }));
    this.offs.push(bus.on('net:welcome', ({ game }) => { if (this.joined) { this.dropLocal(); this.adopt(game, 'Connected. You are in the server\'s Class Rush now.'); } }));
    this.offs.push(bus.on('net:status', ({ status }) => { if (status === 'offline' && this.joined && !this.local) { this.game = null; this.phase = 'idle'; } }));
    this.offs.push(host.addSystem(() => this.frame()));
  }

  dispose(): void { this.leave(true); for (const off of this.offs) off(); }

  /** Subscribe to joined/left changes (menu button label). */
  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  // ------------------------------------------------------------------ join / leave
  join(quiet = false): void {
    if (this.joined) return;
    this.joined = true;
    this.claimedRound = -1; this.tries = 0;
    if (!quiet) this.host.bus.emit('ui:toast', { text: 'You joined Class Rush. Race to the target classroom! (R or the menu to leave)', ms: 3200 });
    if (this.host.net.online && this.host.state.game) this.adopt(this.host.state.game);
    else this.startLocal();
    this.changed();
  }

  leave(quiet = false): void {
    if (!this.joined) return;
    this.joined = false;
    this.dropLocal();
    this.game = null; this.phase = 'idle';
    if (this.host.state.waypoint?.rush) applyWaypoint(this.host, null);
    if (!quiet) this.host.bus.emit('ui:toast', { text: 'Left Class Rush. Back to free roam.', ms: 2200 });
    this.changed();
  }

  toggle(): void { if (this.joined) this.leave(); else this.join(); }

  private changed(): void { for (const fn of [...this.listeners]) fn(); }

  // ------------------------------------------------------------------ sources
  private targets(): { id: string; osmBuildingId?: string }[] {
    const c = this.campus;
    if (!c) return [];
    // every walk-in classroom is a possible target; hostOf is the building it is actually in, and that building must be
    // one the player can enter (THE ENTERABLE RULE: the same filter as the server's targets, shared/importance.ts)
    const rooms = c.classrooms.filter((r) => c.hostOf.has(r.id)).map((r) => ({ id: r.id, osmBuildingId: c.hostOf.get(r.id) }));
    return roomsInEnterableBuildings(rooms, (id) => { const b = c.buildingById.get(id); return b ? isEnterable(b) : undefined; });
  }

  private startLocal(): void {
    if (this.local) return;
    this.local = new LocalRush({ targets: () => this.targets(), roundMs: this.opts.roundMs, intermissionMs: this.opts.intermissionMs, random: this.opts.random });
    this.game = null; this.phase = 'idle'; this.claimedRound = -1;
    const up = this.local.start();
    if (up) this.handle(up.game, up.event);
  }

  private dropLocal(): void { this.local?.stop(); this.local = null; }

  /** Start following a game state we did not see the events of (join mid-round, reconnect). */
  private adopt(game: GameState, toast?: string): void {
    this.game = null; this.phase = 'idle'; this.claimedRound = -1;
    if (toast) this.host.bus.emit('ui:toast', { text: toast, ms: 2600 });
    this.handle(game, undefined);
  }

  get myId(): string | null { return this.local ? LOCAL_PLAYER_ID : this.host.state.playerId; }
  private now(): number { return this.local ? Date.now() : this.host.net.serverNow(); }

  // ------------------------------------------------------------------ game messages
  private title(id: string | null): string {
    if (!id) return '-';
    const c = this.campus?.classroomById.get(id);
    return c ? `${c.buildingName} ${c.room}` : id;
  }

  private playerName(id: string | undefined): string {
    if (!id) return 'Somebody';
    if (id === this.myId) return 'You';
    return this.host.state.players.get(id)?.name ?? 'Somebody';
  }

  private handle(game: GameState, event?: RushEvent): void {
    const prev = this.game, me = this.myId, toast = (text: string, ms = 3600): void => this.host.bus.emit('ui:toast', { text, ms });
    const before = prev && me ? prev.scores[me] ?? 0 : null;
    const fresh = !prev || prev.round !== game.round || prev.targetClassroomId !== game.targetClassroomId;
    this.game = game;
    this.phase = nextPhase(this.phase, game, event);
    const after = me ? game.scores[me] ?? 0 : 0;
    const gained = before !== null && !fresh ? after - before : 0;
    if (gained > 0) { this.claimedRound = game.round; if (this.host.state.waypoint?.rush) applyWaypoint(this.host, null); }

    if (event === 'round-timeout') {
      toast(`Time's up. Nobody reached ${this.title(game.targetClassroomId)}`);
    } else if (event === 'round-won') {
      if (game.lastWinner === me) toast(`You won round ${game.round}! +${gained || 100} points`, 4200);
      else toast(`${this.playerName(game.lastWinner)} won round ${game.round}. Reach ${this.title(game.targetClassroomId)} before the next round for late points`, 4200);
    } else if (gained > 0) {
      toast(`+${gained} points. You made it to ${this.title(game.targetClassroomId)}`);
    }
    if (fresh) {
      this.tries = 0; this.nextTryAt = 0; this.inRoomSince = null;
      if (game.targetClassroomId) {
        const w = this.guidance.goTo(game.targetClassroomId, { rush: true, silent: true });
        const c = this.campus?.classroomById.get(game.targetClassroomId);
        toast(`Class Rush · round ${game.round}: get to ${this.title(game.targetClassroomId)}${w && c ? ` (floor ${w.floor})` : ''}!`, 4200);
      } else if (this.host.state.waypoint?.rush) applyWaypoint(this.host, null);
    }
  }

  // ------------------------------------------------------------------ per frame
  private frame(): void {
    if (!this.joined || !this.host.state.started) return;
    const { host } = this, s = host.state;
    // source switching: local rounds only while offline
    if (!host.net.online && !this.local) this.startLocal();
    if (this.local) for (const up of this.local.tick()) this.handle(up.game, up.event);

    const g = this.game, target = g?.targetClassroomId;
    if (!g || !target) return;
    const inTarget = s.zone === 'ucla' && s.room === target;
    if (!inTarget) { this.inRoomSince = null; return; }
    if (this.claimedRound === g.round) return;
    const t = performance.now();
    this.inRoomSince ??= t;
    if (this.local) {
      const up = this.local.claim(target, { zone: s.zone, room: s.room });
      if (up) this.handle(up.game, up.event); else this.claimedRound = g.round; // rejected (round over): do not spam
      return;
    }
    if (t - this.inRoomSince < CLAIM_DWELL_MS || t < this.nextTryAt || this.tries >= CLAIM_MAX_TRIES) return;
    this.tries++; this.nextTryAt = t + CLAIM_RETRY_MS;
    host.net.claim(target);
  }

  // ------------------------------------------------------------------ views
  view(): RushView {
    const g = this.game, s = this.host.state, me = this.myId;
    const c = g?.targetClassroomId ? this.campus?.classroomById.get(g.targetClassroomId) : undefined;
    const loc = this.host.state.waypoint?.rush ? this.host.state.waypoint : null;
    const floor = loc?.floor ?? c?.floor;
    const sub = c ? [floor !== undefined ? `Floor ${floor}` : '', c.capacity ? `${c.capacity} seats` : '', c.type ?? '',
      this.campus?.approximate.has(c.id) ? `in ${this.campus.hostBuilding(c.id)?.name ?? 'a nearby building'}` : ''].filter(Boolean).join(' · ') : '';
    return {
      joined: this.joined, online: !this.local && this.host.net.online, phase: this.phase, round: g?.round ?? 0,
      targetId: g?.targetClassroomId ?? null, targetTitle: this.title(g?.targetClassroomId ?? null), targetSub: sub,
      remainingMs: g ? g.endsAt - this.now() : 0, myScore: g && me ? g.scores[me] ?? 0 : 0,
      inTarget: !!g?.targetClassroomId && s.room === g.targetClassroomId, claimed: !!g && this.claimedRound === g.round,
      lastWinner: g?.lastWinner ? this.playerName(g.lastWinner) : null,
    };
  }

  /** Score table for the scoreboard: server scores when online, local ones in the offline fallback. */
  scores(): ScoreRow[] {
    const s = this.host.state;
    const where = (p: Pick<PlayerState, 'zone' | 'interior' | 'room'>): string => {
      if (p.zone === 'rosebowl') return 'Rose Bowl';
      if (p.room) return this.title(p.room);
      if (p.interior) return this.campus?.buildingById.get(p.interior)?.name ?? 'Indoors';
      return 'Campus';
    };
    if (this.local || !this.host.net.online) {
      const me = { id: LOCAL_PLAYER_ID, name: s.name, color: s.color, zone: s.zone, interior: s.interior, room: s.room };
      return scoreRows(this.local?.snapshot().scores ?? {}, [me], LOCAL_PLAYER_ID, where);
    }
    return scoreRows(s.game?.scores ?? {}, s.players.values(), s.playerId, where);
  }
}
