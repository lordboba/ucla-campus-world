// QuestManager: the framework-free client brain of the opt-in quests. It owns at most one running solo quest,
// one multiplayer activity (Bruin Bear Tag / Hide and Seek, driven by the server lobby) and the Class Rush
// opt-in; turns game events into shared-reducer steps; applies the reducer's presentation effects through a
// small injected QuestHost; and persists cosmetics / best times / the running solo quest.
//
// Free roam is the default: a fresh manager shows nothing, starts nothing and sends nothing until the player
// asks for it. Every run can be dropped instantly (abandon() + undoAbandon()).
import type { GameState, ZoneId } from '../../../shared/types.ts';
import type { Waypoint } from '../core/events.ts';
import {
  abandonQuest, advanceQuest, classRushPlan, COSMETIC_REWARDS, currentObjective, generateBearTag, generateDormMoveIn,
  generateFinalsDelivery, generateFirstDay, generateGameDay, generateHideSeek, generateLandmarkTour, generatePhotoHunt,
  generateSwingTrial, generateTunnelSurvey, getQuestDef, getReward, hashSeed, indexQuestData, isQuestId, QUEST_DEFS,
  questDoneProblem, resolveLandmarks, startQuest, waypointFor,
} from '../../../shared/quests.ts';
import type {
  ActivityId, C2SQuest, CarryItem, KickSetup, CosmeticReward, CosmeticSlot, DeliveryOptions, FirstDayOptions, GameDayOptions, GenResult,
  Medal, MoveInOptions, PhotoHuntOptions, QuestBoardEntry, QuestData, QuestDef, QuestEffect, QuestEvent, QuestId,
  QuestInstance, QuestPlace, QuestPlan, S2CQuest, TourOptions, TunnelSurveyOptions, LobbyInfo,
} from '../../../shared/quests.ts';
import { betterMedal } from './format.ts';
import { resolveKick } from './kickModel.ts';
import type { KickResult } from './kickModel.ts';
import { dismissLobbyResult, initialLobbyState, reduceLobby, resetLobby } from './lobbyModel.ts';
import type { LobbyState } from './lobbyModel.ts';
import { photoLadder, requestNextHint } from './photoModel.ts';
import type { PhotoLadder } from './photoModel.ts';
import { loadSave, safeLocalStorage, writeSave } from './storage.ts';
import type { EquippedCosmetics, KeyValueStore, QuestRecord, QuestSave, SaveStatus } from './storage.ts';
import { saneServerFrame, usableObjective } from './validate.ts';

// ---------------------------------------------------------------- injected interfaces
export type ToastTone = 'info' | 'good' | 'warn';
export interface ToastOptions {
  tone?: ToastTone;
  /** Suggested lifetime in ms. */
  ms?: number;
  /** Optional inline button (the "Undo" of an abandon). Hosts that cannot show a button may ignore it. */
  action?: { label: string; run: () => void };
}

/** Structurally identical to `Waypoint` in client/src/core/events.ts (checked at compile time below). */
export interface QuestWaypoint {
  x: number; z: number; label: string; zone: ZoneId;
  buildingId?: string; classroomId?: string; floor?: number; room?: string; rush?: boolean;
}
/** Compile-time proof that a QuestWaypoint can be handed to Game.setWaypoint. */
export type WaypointCompatible = QuestWaypoint extends Waypoint ? true : never;

/**
 * Everything the manager asks of the game. Only `toast` and `setWaypoint` are required; every other hook is
 * optional and simply skipped when absent.
 */
export interface QuestHost {
  toast(text: string, opts?: ToastOptions): void;
  /**
   * Show / clear the quest waypoint. `place` is the raw QuestPlace (radius, and `y` = metres above local
   * ground for rings and seat sections) for beacons; null clears. Only called when the target changes, and
   * the manager only ever clears a waypoint it set itself.
   */
  setWaypoint(waypoint: QuestWaypoint | null, place: QuestPlace | null): void;
  /** A cosmetic was earned (`fresh` = not owned before). The manager has already stored it. */
  giveReward?(reward: CosmeticReward, fresh: boolean): void;
  /** Photo Hunt: the photo + hint ladder changed (null = no photo hunt running). */
  showPhoto?(photo: PhotoLadder | null): void;
  /** Carried prop on the avatar. */
  carry?: { attach(item: CarryItem, count: number): void; detach(): void };
  /** The equipped cosmetics changed (also called once after construction when anything is equipped). */
  applyCosmetics?(equipped: EquippedCosmetics, rewards: Partial<Record<CosmeticSlot, CosmeticReward>>): void;
  /** Send a quest frame to the server. Absent = offline: multiplayer cards say so, solo quests work normally. */
  send?(msg: C2SQuest): void;
  /** Class Rush: the player (opted in) walked into the target room; send the existing { t: 'claim' }. */
  claimRush?(classroomId: string): void;
  /** A run finished (the UI shows the results card from manager state; this is for sound / confetti). */
  onResult?(result: QuestResult): void;
  /** A field goal was kicked: fly the 3D ball along `kick.flight` (see sampleTrajectory). */
  onKick?(kick: KickResult): void;
}

export interface QuestGenOptions {
  firstDay?: FirstDayOptions; photoHunt?: PhotoHuntOptions; delivery?: DeliveryOptions; gameDay?: GameDayOptions;
  moveIn?: MoveInOptions; tour?: TourOptions; tunnel?: TunnelSurveyOptions;
}

export interface QuestManagerOptions {
  host: QuestHost;
  /** Defaults to localStorage (guarded). Pass null to disable persistence. */
  store?: KeyValueStore | null;
  storageKey?: string;
  /** Epoch-ms clock; defaults to Date.now. */
  now?: () => number;
  data?: QuestData;
  playerId?: string;
  /** Static generator options, or a function evaluated at every start (options that depend on live services). */
  genOptions?: QuestGenOptions | (() => QuestGenOptions);
  /**
   * Last word on a freshly generated solo plan before it starts (e.g. the integrator moves the time-trial rings
   * to the ground while the traversal feature is absent). Must return a usable plan; a throw / junk keeps the original.
   */
  transformPlan?: (plan: QuestPlan) => QuestPlan;
  /**
   * false: the game has its own Class Rush presentation (the integrated game's game/rushMode.ts: banner, waypoint,
   * claim, offline rounds). The manager then only holds the opt-in (board card, persistence, rush:opt, the
   * win cosmetic): no rush tracker instance, no rush waypoint, no rush toasts. Default true.
   */
  rushTracker?: boolean;
}

// ---------------------------------------------------------------- observable state
export type QuestSlot = 'solo' | 'activity' | 'rush';

export interface QuestResult {
  slot: QuestSlot;
  questId: QuestId;
  title: string;
  ms: number;
  score: number;
  medal?: Medal;
  mastery: boolean;
  rewards: { reward: CosmeticReward; fresh: boolean }[];
  newBest: boolean;
  previousBestMs?: number;
  at: number;
}

export interface RushState {
  optedIn: boolean;
  /** Opted-in players, as reported by the server (0 when unknown). */
  players: number;
  game: GameState | null;
  instance: QuestInstance | null;
  /** True once this player reached the current round's room. */
  arrived: boolean;
}

export interface QuestManagerState {
  /** Bumped on every change; the object itself is replaced, so `prev !== next` works too. */
  revision: number;
  /** World data has been supplied (quests can be generated). */
  ready: boolean;
  online: boolean;
  playerId: string | null;
  solo: QuestInstance | null;
  activity: QuestInstance | null;
  rush: RushState;
  carry: { item: CarryItem; count: number } | null;
  /** Set for a few seconds after abandon(): undoAbandon() restores the run with no time lost. */
  undo: { questId: QuestId; title: string; expiresAt: number } | null;
  lastResult: QuestResult | null;
  rewards: readonly string[];
  equipped: EquippedCosmetics;
  records: Partial<Record<QuestId, QuestRecord>>;
  /** Solo quests the loaded data cannot generate, with the generator's reason. */
  unavailable: Partial<Record<QuestId, string>>;
  lobby: LobbyState;
  boards: Partial<Record<QuestId, QuestBoardEntry[]>>;
  trackerMinimized: boolean;
  saveStatus: SaveStatus;
}

export type StartResult = { ok: true; instance: QuestInstance | null } | { ok: false; reason: string };

export const UNDO_MS = 8000;
const TICK_MS = 1000;
const POSITION_MS = 250;
const SOLO_GENERATED: readonly QuestId[] = ['first-day', 'photo-hunt', 'finals-delivery', 'game-day', 'dorm-move-in', 'swing-trials', 'landmark-tour', 'tunnel-survey'];

export interface PlayerPosition { zone: ZoneId; x: number; z: number; /** metres above local ground */ agl?: number; /** simulation clock, ms (sum of the frame steps): time trials are measured on it */ sim?: number }

/**
 * Wraps the injected host so that a throwing hook (a bug in the game's toast / waypoint / avatar code) is
 * logged and skipped instead of unwinding through the manager and leaving it half-updated.
 */
function guardHost(h: QuestHost): QuestHost {
  const safe = <A extends unknown[]>(name: string, fn: ((...a: A) => void) | undefined, self: unknown): ((...a: A) => void) | undefined => (fn
    ? (...a: A): void => { try { fn.apply(self, a); } catch (err) { console.error(`[quests] host.${name} threw`, err); } }
    : undefined);
  const out: QuestHost = { toast: safe('toast', h.toast, h)!, setWaypoint: safe('setWaypoint', h.setWaypoint, h)! };
  const giveReward = safe('giveReward', h.giveReward, h); if (giveReward) out.giveReward = giveReward;
  const showPhoto = safe('showPhoto', h.showPhoto, h); if (showPhoto) out.showPhoto = showPhoto;
  const applyCosmetics = safe('applyCosmetics', h.applyCosmetics, h); if (applyCosmetics) out.applyCosmetics = applyCosmetics;
  const send = safe('send', h.send, h); if (send) out.send = send;
  const claimRush = safe('claimRush', h.claimRush, h); if (claimRush) out.claimRush = claimRush;
  const onResult = safe('onResult', h.onResult, h); if (onResult) out.onResult = onResult;
  const onKick = safe('onKick', h.onKick, h); if (onKick) out.onKick = onKick;
  const carry = h.carry;
  if (carry) out.carry = { attach: safe('carry.attach', carry.attach, carry)!, detach: safe('carry.detach', carry.detach, carry)! };
  return out;
}

export class QuestManager {
  private readonly host: QuestHost;
  private readonly store: KeyValueStore | null;
  private readonly storageKey: string | undefined;
  private readonly clock: () => number;
  private readonly genOptions: () => QuestGenOptions;
  private readonly transformPlan: ((plan: QuestPlan) => QuestPlan) | undefined;
  private readonly rushTracker: boolean;
  private data: QuestData | null = null;
  private landmarkAlias = new Map<string, string[]>();

  private solo: QuestInstance | null = null;
  private activity: QuestInstance | null = null;
  private rush: RushState = { optedIn: false, players: 0, game: null, instance: null, arrived: false };
  private rushKey = '';
  private serverOffset = 0;
  private undo: { instance: QuestInstance; at: number; expiresAt: number } | null = null;
  private lastResult: QuestResult | null = null;
  private rewards: string[];
  private equipped: EquippedCosmetics;
  private records: Partial<Record<QuestId, QuestRecord>>;
  private unavailable: Partial<Record<QuestId, string>> = {};
  private lobby: LobbyState = initialLobbyState();
  private boards: Partial<Record<QuestId, QuestBoardEntry[]>> = {};
  private trackerMinimized: boolean;
  private readonly saveStatus: SaveStatus;
  private online = false;
  private playerId: string | null;
  private names = new Map<string, string>();

  private listeners = new Set<(s: QuestManagerState) => void>();
  private state: QuestManagerState;
  private revision = 0;
  private dirty = false;
  private saveDirty = false;
  private depth = 0;
  private waypointKey: string | null = null;
  private carryKey = '';
  private photoKey = '';
  private lastTick = -Infinity;
  private lastPos = -Infinity;
  private readonly posEvent: Extract<QuestEvent, { t: 'reached-point' }> = { t: 'reached-point', zone: 'ucla', pos: [0, 0] };
  private readonly nameOf = (id: string): string => this.names.get(id) ?? (id === this.playerId ? 'You' : 'Player');

  constructor(opts: QuestManagerOptions) {
    this.host = guardHost(opts.host);
    this.store = opts.store === undefined ? safeLocalStorage() : opts.store;
    this.storageKey = opts.storageKey;
    // a clock that returns NaN / Infinity (a bug elsewhere) must never end up in a start time or a deadline
    const rawClock = opts.now ?? Date.now;
    let lastGood = Date.now();
    this.clock = (): number => { const t = rawClock(); if (Number.isFinite(t)) lastGood = t; return lastGood; };
    const go = opts.genOptions;
    this.genOptions = typeof go === 'function' ? () => { try { return go() ?? {}; } catch (err) { console.error('[quests] genOptions threw', err); return {}; } } : () => go ?? {};
    this.transformPlan = opts.transformPlan;
    this.rushTracker = opts.rushTracker !== false;
    this.playerId = opts.playerId ?? null;
    const { save, status } = loadSave(this.store, this.storageKey);
    this.saveStatus = status;
    this.rewards = save.rewards;
    this.equipped = save.equipped;
    this.records = save.records;
    this.trackerMinimized = save.trackerMinimized;
    // Free roam is the default after a (re)load: the Class Rush opt-in is per session, and a run that was on a clock
    // (whole-run deadline, a timed objective, a started time trial) goes back to "available" instead of having its
    // clock run while the game was closed. Untimed runs resume where they were.
    if (save.rushOptIn) this.saveDirty = true;
    const a = save.active, cur = a ? a.objectives[a.index] : undefined;
    const timed = !!a && (a.deadline !== undefined || cur?.timeLimitMs !== undefined || (cur?.kind === 'time-trial' && a.progress.trialStartedAt > 0));
    if (a && !timed) this.solo = a;
    else if (a) this.saveDirty = true;
    this.state = this.snapshot();
    if (opts.data) this.setData(opts.data);
    this.begin();
    if (Object.keys(this.equipped).length > 0) this.host.applyCosmetics?.({ ...this.equipped }, this.equippedRewards());
    this.dirty = true;
    this.end();
  }

  // ------------------------------------------------------------ observation
  getState(): QuestManagerState { return this.state; }
  /** Subscribe to state changes; returns the unsubscribe function. Not called for the current state. */
  subscribe(fn: (s: QuestManagerState) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  now(): number { return this.clock(); }
  /** The simulation clock (ms) of the latest update(): time trials are measured on it, so their stopwatch shows it. Undefined until a position carried one. */
  simNow(): number | undefined { return this.sim; }
  private sim: number | undefined;
  /** Display name of a player id (from setPlayers / upsertPlayer). */
  playerName(id: string): string { return this.nameOf(id); }
  /** The quest board entries, in catalogue order. */
  defs(): readonly QuestDef[] { return QUEST_DEFS; }
  /** True when any quest, activity or Class Rush round is running for this player. */
  isBusy(): boolean { return this.solo !== null || this.activity !== null || this.rush.instance !== null; }
  photo(now = this.clock()): PhotoLadder | null { return photoLadder(this.solo, now); }
  equippedRewards(): Partial<Record<CosmeticSlot, CosmeticReward>> {
    const out: Partial<Record<CosmeticSlot, CosmeticReward>> = {};
    for (const [slot, id] of Object.entries(this.equipped) as [CosmeticSlot, string][]) {
      const r = getReward(id);
      if (r) out[slot] = r;
    }
    return out;
  }

  // ------------------------------------------------------------ wiring inputs
  /** Supply (or replace) the world data. Build a NEW QuestData when a file arrives later; do not mutate. */
  setData(data: QuestData): void {
    this.begin();
    this.data = data;
    this.unavailable = {};
    for (const id of SOLO_GENERATED) {
      const g = this.generate(id, 1);
      if (!g.quest) this.unavailable[id] = g.reason;
    }
    this.landmarkAlias = new Map();
    for (const m of resolveLandmarks(data).values()) {
      for (const key of [m.buildingId, m.poiId, m.classroomId]) {
        if (key === undefined || key === m.id) continue;
        const list = this.landmarkAlias.get(key);
        if (list) list.push(m.id); else this.landmarkAlias.set(key, [m.id]);
      }
    }
    // a Class Rush round that was announced before the world data arrived gets its tracker now (no second toast)
    if (this.rush.optedIn && this.rush.game && !this.rush.instance && !this.rush.arrived) {
      this.rushKey = '';
      this.applyRush(true, this.rush.players, this.rush.game, 'resync', this.clock());
    }
    this.dirty = true;
    this.end();
  }

  setPlayerId(id: string | null): void {
    if (this.playerId === id) return;
    this.begin(); this.playerId = id; this.dirty = true; this.end();
  }
  /** Names for the lobby lists. Cheap to call often: only unknown / renamed ids cause a state change. */
  setPlayers(players: readonly { id: string; name: string }[]): void {
    let changed = false;
    for (const p of players) if (this.names.get(p.id) !== p.name) { this.names.set(p.id, p.name); changed = true; }
    if (changed && this.lobby.lobby) { this.begin(); this.dirty = true; this.end(); }
  }
  upsertPlayer(id: string, name: string): void { this.setPlayers([{ id, name }]); }
  /** serverNow - Date.now() (e.g. game.net.serverNow() - Date.now()); used for Class Rush deadlines. */
  setServerOffset(ms: number): void { if (Number.isFinite(ms)) this.serverOffset = ms; }

  /** Connection state. Going online re-sends the Class Rush opt-in if the player had opted in earlier. */
  setOnline(online: boolean): void {
    if (this.online === online) return;
    this.begin();
    this.online = online;
    if (online) {
      if (this.rush.optedIn) this.host.send?.({ t: 'rush:opt', in: true });
    } else {
      this.lobby = resetLobby(this.lobby);
      this.activity = null;
      this.rush = { ...this.rush, game: null, instance: null, players: 0, arrived: false };
      this.rushKey = '';
    }
    this.dirty = true;
    this.end();
  }

  // ------------------------------------------------------------ solo quests
  /**
   * Start a quest from the board. Solo quests are generated from the loaded data with `seed` (default: a
   * hash of player id, quest id and the clock). A running solo quest is replaced (dropping a run never costs
   * anything). For convenience 'class-rush' opts in and 'bear-tag' / 'hide-seek' create a lobby.
   */
  start(questId: QuestId, seed?: number): StartResult {
    if (!isQuestId(questId)) return { ok: false, reason: 'Unknown quest.' };
    const def = getQuestDef(questId);
    if (def.mode === 'collection') return { ok: false, reason: `${def.title} is always on - there is nothing to start.` };
    if (questId === 'class-rush') { this.setRushOptIn(true); return { ok: true, instance: null }; }
    if (questId === 'bear-tag' || questId === 'hide-seek') {
      return this.createLobby(questId) ? { ok: true, instance: null } : { ok: false, reason: 'Multiplayer needs a connection.' };
    }
    if (!this.data) return { ok: false, reason: 'The campus is still loading.' };
    const now = this.clock();
    const s = seed ?? hashSeed(`${this.playerId ?? 'local'}:${questId}:${now}`);
    const g = this.generate(questId, s);
    if (!g.quest) return { ok: false, reason: g.reason };
    this.begin();
    this.undo = null;
    this.lastResult = null;
    const step = startQuest(g.quest, now);
    this.solo = step.instance;
    this.saveDirty = true;
    this.applyEffects(step.effects, 'solo', now);
    this.settle('solo');
    this.dirty = true;
    this.end();
    return { ok: true, instance: step.instance };
  }

  /** Start from a ready-made plan (tests, special events). Same rules as start(). */
  startPlan(plan: QuestPlan): StartResult {
    if (typeof plan !== 'object' || plan === null || !isQuestId(plan.questId) || !Array.isArray(plan.objectives) || !plan.objectives.every(usableObjective)) {
      return { ok: false, reason: 'That quest plan is not usable.' };
    }
    const now = this.clock();
    this.begin();
    this.undo = null;
    this.lastResult = null;
    const step = startQuest(plan, now);
    this.solo = step.instance;
    this.saveDirty = true;
    this.applyEffects(step.effects, 'solo', now);
    this.settle('solo');
    this.dirty = true;
    this.end();
    return { ok: true, instance: step.instance };
  }

  /**
   * Drop the running solo quest. Instant, never asks, never costs anything; a toast offers Undo for UNDO_MS.
   * Returns false when no solo quest is running.
   */
  abandon(): boolean {
    const inst = this.solo;
    if (!inst) return false;
    const now = this.clock();
    this.begin();
    abandonQuest(inst, now); // the reducer agrees it is always allowed; its effects are replaced by the undo toast
    this.solo = null;
    this.undo = { instance: inst, at: now, expiresAt: now + UNDO_MS };
    this.saveDirty = true;
    this.dirty = true;
    this.host.toast(`${inst.title} dropped. No penalty.`, { tone: 'info', ms: UNDO_MS, action: { label: 'Undo', run: () => { this.undoAbandon(); } } });
    this.end();
    return true;
  }

  /** Put the dropped run back exactly where it was; the time spent dropped does not count against any clock. */
  undoAbandon(): boolean {
    const u = this.undo;
    const now = this.clock();
    if (!u || now > u.expiresAt || this.solo) { if (u && now > u.expiresAt) { this.begin(); this.undo = null; this.dirty = true; this.end(); } return false; }
    const shift = Math.max(0, now - u.at);
    const inst: QuestInstance = { ...u.instance, startedAt: u.instance.startedAt + shift, objectiveStartedAt: u.instance.objectiveStartedAt + shift, progress: { ...u.instance.progress } };
    if (inst.deadline !== undefined) inst.deadline += shift;
    if (inst.progress.trialStartedAt > 0) inst.progress.trialStartedAt += shift;
    this.begin();
    this.undo = null;
    this.solo = inst;
    this.saveDirty = true;
    this.dirty = true;
    this.host.toast(`Back on: ${inst.title}`, { tone: 'good' });
    this.end();
    return true;
  }

  /** Skip the current objective when it is optional (tour bus legs). */
  skipOptional(): boolean {
    const obj = this.solo ? currentObjective(this.solo) : null;
    if (!obj || obj.optional !== true) return false;
    this.feed({ t: 'skip' });
    return true;
  }

  /** Photo Hunt "Hint" button: unlock the next hint now (costs what a timed unlock costs). */
  requestHint(): boolean {
    if (!this.solo) return false;
    const now = this.clock();
    const shifted = requestNextHint(this.solo, now);
    if (!shifted) return false;
    this.begin();
    this.solo = shifted;
    this.step('solo', { t: 'tick' }, now);
    this.dirty = true;
    this.saveDirty = true;
    this.end();
    return true;
  }

  /** The field-goal attempt that is up next, or null when the current objective is not the kicking contest. */
  kickSetup(): { index: number; total: number; good: number; needed: number; setup: KickSetup } | null {
    const obj = this.solo ? currentObjective(this.solo) : null;
    if (!this.solo || !obj || obj.kind !== 'kick-field-goal') return null;
    const setup = obj.kicks[this.solo.progress.kicksTaken];
    if (!setup) return null;
    return { index: this.solo.progress.kicksTaken, total: obj.kicks.length, good: this.solo.progress.kicksGood, needed: obj.needed, setup };
  }

  /** Kick with the given meter values. Runs the shared physics, advances the quest, returns the flight. */
  kick(power: number, angle: number, aimX: number): KickResult | null {
    const k = this.kickSetup();
    if (!k) return null;
    const result = resolveKick(k.setup, k.index, power, angle, aimX);
    this.host.onKick?.(result);
    this.feed({ t: 'kicked', power, angle, aimX });
    return result;
  }

  // ------------------------------------------------------------ events
  /** Feed one QuestEvent to everything that is running. Cheap no-op when nothing is. */
  feed(ev: QuestEvent, now = this.clock()): void {
    if (!this.isBusy()) return;
    this.begin();
    this.step('solo', ev, now);
    this.step('activity', ev, now);
    this.step('rush', ev, now);
    this.end();
  }

  /**
   * The player used an interactable (plaque, counter, cart, POI...). Feeds { t: 'interacted', targetId } and,
   * when the id is the building / POI / classroom of a known landmark, the landmark id as well (tour stops
   * complete on the landmark id, while fact plaques are keyed by place id).
   */
  feedInteraction(targetId: string, now = this.clock()): void {
    if (!this.isBusy()) return;
    this.begin();
    this.feed({ t: 'interacted', targetId }, now);
    const alias = this.landmarkAlias.get(targetId);
    if (alias) for (const id of alias) this.feed({ t: 'interacted', targetId: id }, now);
    this.end();
  }

  /**
   * Call every frame (or at least a few times a second). Internally throttled: a 1 Hz `tick` and a 4 Hz
   * `reached-point`. Does nothing at all while free-roaming.
   */
  update(pos?: PlayerPosition | null, now = this.clock()): void {
    if (pos && pos.sim !== undefined && Number.isFinite(pos.sim)) this.sim = pos.sim; // every call: the live stopwatch reads it
    if (this.undo && now > this.undo.expiresAt) { this.begin(); this.undo = null; this.dirty = true; this.end(); }
    if (!this.isBusy() || !Number.isFinite(now)) return;
    // the wall clock was set back (NTP, manual change, sleep): do not wait for it to catch up
    if (now < this.lastTick) this.lastTick = -Infinity;
    if (now < this.lastPos) this.lastPos = -Infinity;
    const tick = now - this.lastTick >= TICK_MS;
    const move = pos !== undefined && pos !== null && now - this.lastPos >= POSITION_MS && Number.isFinite(pos.x) && Number.isFinite(pos.z);
    if (!tick && !move) return;
    this.begin();
    if (move) {
      this.lastPos = now;
      const ev = this.posEvent;
      ev.zone = pos!.zone; ev.pos[0] = pos!.x; ev.pos[1] = pos!.z;
      if (pos!.agl !== undefined && Number.isFinite(pos!.agl)) ev.agl = pos!.agl; else delete ev.agl;
      if (pos!.sim !== undefined && Number.isFinite(pos!.sim)) ev.sim = pos!.sim; else delete ev.sim;
      this.step('solo', ev, now); this.step('activity', ev, now); this.step('rush', ev, now);
    }
    if (tick) {
      this.lastTick = now;
      const ev: QuestEvent = { t: 'tick' };
      this.step('solo', ev, now); this.step('activity', ev, now); this.step('rush', ev, now);
    }
    this.end();
  }

  /** Apply effects produced elsewhere (e.g. collectStamps of the stamp book) through the same host. */
  applyExternalEffects(effects: readonly QuestEffect[]): void {
    this.begin();
    this.applyEffects(effects, 'solo', this.clock());
    this.end();
  }

  // ------------------------------------------------------------ cosmetics
  /** Add a cosmetic to the wardrobe (idempotent). Returns true when it was new. */
  grantReward(rewardId: string): boolean {
    this.begin();
    const g = this.grant(rewardId);
    this.end();
    return g !== null && g.fresh;
  }
  private grant(rewardId: string): { reward: CosmeticReward; fresh: boolean } | null {
    const reward = getReward(rewardId);
    if (!reward) return null;
    const fresh = !this.rewards.includes(rewardId);
    if (fresh) { this.rewards = [...this.rewards, rewardId]; this.saveDirty = true; this.dirty = true; }
    this.host.giveReward?.(reward, fresh);
    return { reward, fresh };
  }
  /** Equip an owned cosmetic in its slot. Cosmetic only. */
  equip(rewardId: string): boolean {
    const reward = getReward(rewardId);
    if (!reward || !this.rewards.includes(rewardId)) return false;
    if (this.equipped[reward.slot] === rewardId) return true;
    this.begin();
    this.equipped = { ...this.equipped, [reward.slot]: rewardId };
    this.cosmeticsChanged();
    this.end();
    return true;
  }
  unequip(slot: CosmeticSlot): void {
    if (this.equipped[slot] === undefined) return;
    this.begin();
    const next = { ...this.equipped };
    delete next[slot];
    this.equipped = next;
    this.cosmeticsChanged();
    this.end();
  }
  private cosmeticsChanged(): void {
    this.saveDirty = true;
    this.dirty = true;
    this.host.applyCosmetics?.({ ...this.equipped }, this.equippedRewards());
  }

  // ------------------------------------------------------------ small UI state
  dismissResult(): void {
    if (!this.lastResult && !this.lobby.result) return;
    this.begin(); this.lastResult = null; this.lobby = dismissLobbyResult(this.lobby); this.dirty = true; this.end();
  }
  setTrackerMinimized(min: boolean): void {
    if (this.trackerMinimized === min) return;
    this.begin(); this.trackerMinimized = min; this.saveDirty = true; this.dirty = true; this.end();
  }

  // ------------------------------------------------------------ Class Rush (opt-in)
  /** Opt in to / out of Class Rush. Opted out (the default) nothing about Class Rush is shown or tracked. */
  setRushOptIn(on: boolean): void {
    if (this.rush.optedIn === on) return;
    this.begin();
    this.rush = on ? { ...this.rush, optedIn: true } : { optedIn: false, players: 0, game: null, instance: null, arrived: false };
    if (!on) this.rushKey = '';
    this.saveDirty = true;
    this.dirty = true;
    this.host.send?.({ t: 'rush:opt', in: on });
    if (this.rushTracker) this.host.toast(on ? 'Class Rush is on. You will get a room to race to each round.' : 'Class Rush is off.', { tone: 'info' });
    this.end();
  }

  /**
   * Round state from a server that predates rush:state (the existing 'game' frame / bus 'net:game').
   * Ignored entirely unless the player opted in.
   */
  handleLegacyGame(game: GameState, event?: 'round-start' | 'round-won' | 'round-timeout'): void {
    if (!this.rush.optedIn) return;
    this.begin();
    this.applyRush(true, this.rush.players, game, event, this.clock());
    this.end();
  }

  private applyRush(optedIn: boolean, players: number, game: GameState | null, event: string | undefined, now: number): void {
    this.dirty = true;
    if (!optedIn) {
      if (this.rush.optedIn) this.saveDirty = true;
      this.rush = { optedIn: false, players: 0, game: null, instance: null, arrived: false };
      this.rushKey = '';
      return;
    }
    if (!this.rush.optedIn) this.saveDirty = true;
    const next: RushState = { ...this.rush, optedIn: true, players: typeof players === 'number' && Number.isFinite(players) ? Math.max(0, Math.floor(players)) : 0, game };
    const target = game?.targetClassroomId ?? null;
    const key = game && target !== null ? `${game.round}:${target}` : '';
    if (!this.rushTracker) {
      // the game presents Class Rush itself: keep the opt-in and the head count, grant the win cosmetic, nothing else
      if (event === 'round-won' && game && game.lastWinner !== undefined && game.lastWinner === this.playerId) this.grant(getQuestDef('class-rush').rewardId);
      this.rush = { ...next, instance: null, arrived: false };
      return;
    }
    if (key !== this.rushKey) {
      this.rushKey = key;
      next.instance = null;
      next.arrived = false;
      if (game && target !== null && this.data) {
        const g = classRushPlan(this.data, target, game.endsAt, now + this.serverOffset);
        if (g.quest) {
          next.instance = startQuest(g.quest, now).instance;
          if (event === 'round-start' || event === undefined) this.host.toast(`Class Rush: ${g.quest.summary}`, { tone: 'info' });
        }
      }
    }
    if (event === 'round-won' && game) {
      if (game.lastWinner !== undefined && game.lastWinner === this.playerId) {
        this.host.toast('You won the Class Rush round!', { tone: 'good' });
        this.grant(getQuestDef('class-rush').rewardId);
      } else if (game.lastWinner !== undefined) {
        this.host.toast(`Class Rush: ${this.nameOf(game.lastWinner)} got there first.`, { tone: 'info' });
      }
    } else if (event === 'round-timeout') {
      this.host.toast('Class Rush: nobody made it this round.', { tone: 'info' });
    }
    this.rush = next;
  }

  // ------------------------------------------------------------ multiplayer lobby
  private sendNet(msg: C2SQuest): boolean {
    if (!this.host.send || !this.online) {
      this.host.toast('Multiplayer needs a connection. Solo quests still work.', { tone: 'warn' });
      return false;
    }
    this.host.send(msg);
    return true;
  }
  refreshLobbies(): boolean { return this.online && this.host.send !== undefined ? (this.host.send({ t: 'lobby:list' }), true) : false; }
  createLobby(activity: ActivityId, opts: { buildingId?: string; seed?: number } = {}): boolean {
    const msg: C2SQuest = { t: 'lobby:create', activity, seed: opts.seed ?? hashSeed(`${this.playerId ?? 'local'}:${activity}:${this.clock()}`) };
    if (opts.buildingId !== undefined) msg.buildingId = opts.buildingId;
    return this.sendNet(msg);
  }
  joinLobby(lobbyId: string): boolean { return this.sendNet({ t: 'lobby:join', lobbyId }); }
  /** Leave the lobby or the running round. Always allowed, no penalty. */
  leaveLobby(): boolean { return this.lobby.lobby !== null && this.sendNet({ t: 'lobby:leave' }); }
  startLobby(seekerId?: string): boolean { return this.sendNet(seekerId !== undefined ? { t: 'lobby:start', seekerId } : { t: 'lobby:start' }); }
  playAgain(): boolean { return this.sendNet({ t: 'lobby:again' }); }
  /** Bear Tag: "I am it and I touched targetId" (the server validates distance). */
  claimTag(targetId: string): boolean { return this.sendNet({ t: 'tag:claim', targetId }); }
  /** Hide and Seek: "I am the seeker and targetId is in the room I am standing in". */
  claimFound(targetId: string): boolean { return this.sendNet({ t: 'hs:found', targetId }); }
  requestBoard(questId: QuestId): boolean { return this.online && this.host.send !== undefined ? (this.host.send({ t: 'quest:board', questId }), true) : false; }

  /** Feed every S2CQuest frame from the socket here. Unknown frames are ignored. */
  handleServer(msg: S2CQuest, now = this.clock()): void {
    if (!saneServerFrame(msg)) return; // frames of other protocols and malformed quest frames are ignored
    this.begin();
    try { this.applyServer(msg, now); } catch (err) { console.error('[quests] server frame dropped', err); }
    this.end();
  }

  private applyServer(msg: S2CQuest, now: number): void {
    const prev = this.lobby;
    this.lobby = reduceLobby(prev, msg, now, this.nameOf);
    if (this.lobby !== prev) this.dirty = true;
    const me = this.playerId;
    switch (msg.t) {
      case 'rush:state':
        this.applyRush(msg.optedIn === true, msg.players, msg.optedIn === true ? msg.game ?? null : null, msg.event, now);
        break;
      case 'quest:error':
        this.host.toast(this.lobby.error ?? 'That did not work.', { tone: 'warn' });
        break;
      case 'lobby:state':
        this.syncActivity(prev.lobby, this.lobby.lobby, now);
        break;
      case 'tag:state': case 'hs:state':
        if (this.lobby !== prev && msg.state.phase !== 'lobby' && msg.state.phase !== 'ended') this.skipGather(now);
        break;
      case 'tag:event': {
        if (this.lobby === prev) break;
        const ev = msg.event;
        if (ev.t === 'tagged' && ev.by === me) { this.skipGather(now); this.step('activity', { t: 'tagged', targetId: ev.target }, now); this.host.toast(`Tagged ${this.nameOf(ev.target)}!`, { tone: 'good' }); }
        else if (ev.t === 'tagged' && ev.target === me) this.host.toast('Tagged! You are "it" now.', { tone: 'warn' });
        else if (ev.t === 'started') this.host.toast(ev.itId === me ? 'You are "it"! Count to three, then chase.' : `${this.nameOf(ev.itId)} is "it". Run!`, { tone: ev.itId === me ? 'warn' : 'info' });
        else if (ev.t === 'safe' && ev.id === me) this.host.toast('Safe on the plinth for 5 seconds.', { tone: 'good' });
        else if (ev.t === 'rejected' && ev.id === me) this.host.toast(`Not counted: ${ev.reason}.`, { tone: 'info' });
        break;
      }
      case 'hs:event': {
        if (this.lobby === prev) break;
        const ev = msg.event;
        if (ev.t === 'hiding') this.host.toast(ev.seekerId === me ? 'You are the seeker. Give them a moment to hide.' : `${this.nameOf(ev.seekerId)} is seeking. Hide in a classroom!`, { tone: 'info' });
        else if (ev.t === 'seeking' && this.lobby.hs?.seekerId === me) this.host.toast('Ready or not - go find them!', { tone: 'good' });
        else if (ev.t === 'found' && ev.id === me) this.host.toast(ev.reason === 'found' ? 'You were found!' : ev.reason === 'no-room' ? 'You were not in a classroom in time.' : 'You left your hiding room.', { tone: 'warn' });
        else if (ev.t === 'rejected' && ev.id === me) this.host.toast(`Not counted: ${ev.reason}.`, { tone: 'info' });
        break;
      }
      case 'activity:result': {
        if (this.lobby === prev) break;
        const mine = msg.ranking.find((r) => r.id === me);
        if (mine && this.activity) {
          this.skipGather(now);
          this.step('activity', { t: 'match-ended', outcome: mine.outcome, points: mine.points }, now);
        }
        break;
      }
      case 'quest:board':
        if (isQuestId(msg.questId) && Array.isArray(msg.entries)) { this.boards = { ...this.boards, [msg.questId]: msg.entries.slice() }; this.dirty = true; }
        break;
      default: break;
    }
  }

  private skipGather(now: number): void {
    const obj = this.activity ? currentObjective(this.activity) : null;
    if (obj && obj.optional === true) {
      const r = advanceQuest(this.activity!, { t: 'skip' }, now);
      this.activity = r.instance; // silent: the round starting is not a "skipped" objective worth a toast
      this.dirty = true;
    }
  }

  private syncActivity(prev: LobbyInfo | null, lobby: LobbyInfo | null, now: number): void {
    if (!lobby) {
      if (this.activity && this.activity.status === 'active') this.host.toast('Left the lobby. No penalty.', { tone: 'info' });
      if (this.activity) { this.activity = null; this.dirty = true; }
      return;
    }
    const fresh = !prev || prev.id !== lobby.id || (prev.phase !== 'lobby' && lobby.phase === 'lobby') || (!this.activity && lobby.phase === 'lobby');
    if (!fresh) return;
    const seed = hashSeed(lobby.id);
    let plan: QuestPlan | null = null;
    if (this.data) {
      const g = lobby.activity === 'bear-tag' ? generateBearTag(this.data, seed)
        : generateHideSeek(this.data, seed, lobby.buildingId !== undefined ? { buildingId: lobby.buildingId } : {});
      plan = g.quest;
    }
    if (!plan) {
      const def = getQuestDef(lobby.activity);
      plan = {
        questId: lobby.activity, seed, title: def.title, summary: def.blurb,
        objectives: [lobby.activity === 'bear-tag'
          ? { kind: 'tag-player', id: 'play', label: 'Play Bruin Bear Tag', activity: 'bear-tag' }
          : { kind: 'hide-seek-role', id: 'play', label: `Hide and Seek${lobby.buildingName !== undefined ? ` in ${lobby.buildingName}` : ''}`, activity: 'hide-seek', buildingId: lobby.buildingId ?? '' }],
      };
    }
    const step = startQuest(plan, now);
    this.activity = step.instance;
    this.dirty = true;
    this.applyEffects(step.effects, 'activity', now);
  }

  // ------------------------------------------------------------ internals
  private generate(id: QuestId, seed: number): GenResult {
    const g = this.generateRaw(id, seed);
    if (!g.quest || !this.transformPlan) return g;
    try {
      const plan = this.transformPlan(g.quest);
      if (plan && plan.questId === g.quest.questId && Array.isArray(plan.objectives) && plan.objectives.length > 0 && plan.objectives.every(usableObjective)) return { quest: plan };
    } catch (err) { console.error('[quests] transformPlan threw', err); }
    return g;
  }

  private generateRaw(id: QuestId, seed: number): GenResult {
    const d = this.data;
    if (!d) return { quest: null, reason: 'The campus is still loading.' };
    const o = this.genOptions();
    switch (id) {
      case 'first-day': return generateFirstDay(d, seed, o.firstDay);
      case 'photo-hunt': return generatePhotoHunt(d, seed, o.photoHunt);
      case 'finals-delivery': return generateFinalsDelivery(d, seed, o.delivery);
      case 'game-day': return generateGameDay(d, seed, o.gameDay);
      case 'dorm-move-in': return generateDormMoveIn(d, seed, o.moveIn);
      case 'swing-trials': return generateSwingTrial(d, seed);
      case 'landmark-tour': return generateLandmarkTour(d, seed, o.tour);
      case 'tunnel-survey': return generateTunnelSurvey(d, seed, o.tunnel);
      default: return { quest: null, reason: 'This quest is not started from here.' };
    }
  }

  private get(slot: QuestSlot): QuestInstance | null { return slot === 'solo' ? this.solo : slot === 'activity' ? this.activity : this.rush.instance; }
  private set(slot: QuestSlot, inst: QuestInstance | null): void {
    if (slot === 'solo') { this.solo = inst; this.saveDirty = true; }
    else if (slot === 'activity') this.activity = inst;
    else this.rush = { ...this.rush, instance: inst };
    this.dirty = true;
  }

  private step(slot: QuestSlot, ev: QuestEvent, now: number): void {
    const inst = this.get(slot);
    if (!inst || inst.status !== 'active') return;
    let r: ReturnType<typeof advanceQuest>;
    try { r = advanceQuest(inst, ev, now); } catch (err) { this.dropBroken(slot, err); return; }
    if (r.instance === inst) return;
    if (r.effects.length === 0 && sameProgress(inst, r.instance)) return; // nothing happened: keep the old object
    this.set(slot, r.instance);
    if (slot === 'rush') {
      for (const fx of r.effects) if (fx.t === 'toast' && r.instance.status === 'active') this.host.toast(fx.text, fx.tone !== undefined ? { tone: fx.tone } : undefined);
      if (r.instance.status === 'completed') {
        const obj = r.instance.objectives[0];
        if (obj && obj.kind === 'enter-classroom') this.host.claimRush?.(obj.classroomId);
        this.host.toast('Class Rush: you made it to the room!', { tone: 'good' });
        this.rush = { ...this.rush, instance: null, arrived: true };
      } else if (r.instance.status !== 'active') {
        this.rush = { ...this.rush, instance: null };
      }
      return;
    }
    this.applyEffects(r.effects, slot, now);
    this.settle(slot);
  }

  /**
   * Last line of defence: a run the reducer cannot process (a plan from startPlan / a save that slipped past
   * validation) is dropped instead of throwing out of the game loop every frame.
   */
  private dropBroken(slot: QuestSlot, err: unknown): void {
    console.error('[quests] dropping a run that could not be processed', err);
    const title = this.get(slot)?.title ?? 'The quest';
    this.set(slot, null);
    if (slot !== 'rush') this.host.toast(`${title} could not continue and was dropped. Nothing lost.`, { tone: 'warn' });
  }

  /** Clears a slot whose run has ended (the result, if any, has been recorded by applyEffects). */
  private settle(slot: QuestSlot): void {
    const inst = this.get(slot);
    if (inst && inst.status !== 'active') this.set(slot, null);
  }

  private applyEffects(effects: readonly QuestEffect[], slot: QuestSlot, now: number): void {
    const earned: { reward: CosmeticReward; fresh: boolean }[] = [];
    for (const fx of effects) {
      switch (fx.t) {
        case 'toast': this.host.toast(fx.text, fx.tone !== undefined ? { tone: fx.tone } : undefined); break;
        case 'reward': { const g = this.grant(fx.rewardId); if (g) earned.push(g); break; }
        case 'complete': this.recordResult(fx, slot, now, earned); break;
        // waypoint / carry / objective / hint are DERIVED from the instances in sync(), which makes them
        // idempotent and correct after a reload or an undo; 'ended' is handled by settle().
        default: break;
      }
    }
  }

  private recordResult(fx: Extract<QuestEffect, { t: 'complete' }>, slot: QuestSlot, now: number, earned: { reward: CosmeticReward; fresh: boolean }[]): void {
    const prev = this.records[fx.questId];
    const timed = slot === 'solo';
    const newBest = timed && (prev?.bestMs === undefined || fx.ms < prev.bestMs);
    const rec: QuestRecord = { completions: (prev?.completions ?? 0) + 1, lastAt: now };
    const bestMs = prev?.bestMs === undefined ? fx.ms : Math.min(prev.bestMs, fx.ms);
    if (timed) rec.bestMs = bestMs; else if (prev?.bestMs !== undefined) rec.bestMs = prev.bestMs;
    rec.bestScore = Math.max(prev?.bestScore ?? 0, fx.score);
    const medal = betterMedal(prev?.bestMedal, fx.medal);
    if (medal !== undefined) rec.bestMedal = medal;
    this.records = { ...this.records, [fx.questId]: rec };
    const result: QuestResult = {
      slot, questId: fx.questId, title: this.get(slot)?.title ?? getQuestDef(fx.questId).title, ms: fx.ms, score: fx.score,
      mastery: fx.mastery, rewards: earned.slice(), newBest: newBest && prev?.bestMs !== undefined, at: now,
    };
    if (fx.medal !== undefined) result.medal = fx.medal;
    if (prev?.bestMs !== undefined) result.previousBestMs = prev.bestMs;
    this.lastResult = result;
    this.saveDirty = true;
    this.dirty = true;
    const def = getQuestDef(fx.questId);
    if (slot === 'solo' && def.kind === 'solo' && def.mode === 'quest' && this.online && this.host.send) {
      const done: Extract<C2SQuest, { t: 'quest:done' }> = { t: 'quest:done', questId: fx.questId, ms: Math.round(fx.ms), score: fx.score, seed: (this.get(slot)?.seed ?? 0) >>> 0 };
      if (fx.medal !== undefined) done.medal = fx.medal;
      if (questDoneProblem(done) === null) this.host.send(done);
    }
    this.host.onResult?.(result);
  }

  private begin(): void { this.depth++; }
  private end(): void {
    if (--this.depth > 0) return;
    if (!this.dirty && !this.saveDirty) return;
    this.syncDerived();
    if (this.saveDirty) {
      this.saveDirty = false;
      const save: QuestSave = {
        v: 1, rewards: this.rewards, equipped: this.equipped, records: this.records, active: this.solo,
        rushOptIn: this.rush.optedIn, trackerMinimized: this.trackerMinimized,
      };
      writeSave(this.store, save, this.storageKey);
    }
    this.dirty = false;
    this.state = this.snapshot();
    for (const fn of [...this.listeners]) {
      try { fn(this.state); } catch (err) { console.error('[quests] listener threw', err); }
    }
  }

  /** Waypoint, carried prop and photo are functions of the instances: recompute and tell the host on change. */
  private syncDerived(): void {
    try { this.syncDerivedUnsafe(); } catch (err) {
      // a run whose current objective cannot even be described: drop whichever slot is broken and resync
      for (const slot of ['activity', 'solo', 'rush'] as const) {
        const inst = this.get(slot);
        if (!inst) continue;
        try { waypointFor(inst); if (slot === 'solo') { photoLadder(inst, this.clock()); this.toWaypoint(inst, { zone: 'ucla', pos: [0, 0], radius: 1, label: '' }, slot); } } catch { this.dropBroken(slot, err); }
      }
      try { this.syncDerivedUnsafe(); } catch { this.solo = null; this.activity = null; this.rush = { ...this.rush, instance: null }; this.saveDirty = true; }
    }
  }

  private syncDerivedUnsafe(): void {
    // waypoint: running activity first (gather point), then the solo quest, then Class Rush
    let place: QuestPlace | null = null;
    let wp: QuestWaypoint | null = null;
    for (const slot of ['activity', 'solo', 'rush'] as const) {
      const inst = this.get(slot);
      const p = inst ? waypointFor(inst) : null;
      if (inst && p) {
        wp = this.toWaypoint(inst, p, slot);
        place = p;
        if (currentObjective(inst)?.kind === 'photo-identify') {
          // the raw place names the room and its floor: the host only gets what the unlocked hints gave away
          const { floor: _floor, ...rest } = p;
          void _floor;
          place = wp.floor !== undefined ? { ...rest, label: wp.label, floor: wp.floor } : { ...rest, label: wp.label };
        }
        break;
      }
    }
    const key = wp ? JSON.stringify([wp, place!.y ?? null, place!.radius]) : null;
    if (key !== this.waypointKey) {
      this.waypointKey = key;
      this.host.setWaypoint(wp, place);
    }
    // carried prop
    const obj = this.solo ? currentObjective(this.solo) : null;
    const carrying = this.solo && obj && obj.kind === 'carry' && this.solo.progress.carrying > 0 ? { item: obj.item, count: this.solo.progress.carrying } : null;
    const ck = carrying ? `${carrying.item.id}:${carrying.count}` : '';
    if (ck !== this.carryKey) {
      this.carryKey = ck;
      if (carrying) this.host.carry?.attach(carrying.item, carrying.count); else this.host.carry?.detach();
    }
    // photo hunt
    const ladder = this.host.showPhoto ? photoLadder(this.solo, this.clock()) : null;
    const pk = ladder ? `${ladder.photo}:${ladder.unlocked}` : '';
    if (pk !== this.photoKey) {
      this.photoKey = pk;
      this.host.showPhoto?.(ladder);
    }
  }

  private toWaypoint(inst: QuestInstance, place: QuestPlace, slot: QuestSlot): QuestWaypoint {
    const wp: QuestWaypoint = { x: place.pos[0], z: place.pos[1], label: place.label, zone: place.zone };
    if (place.buildingId !== undefined) wp.buildingId = place.buildingId;
    const obj = currentObjective(inst);
    let classroomId: string | undefined;
    if (obj?.kind === 'enter-classroom') classroomId = obj.classroomId;
    else if (obj?.kind === 'carry') {
      const t = inst.progress.carrying > 0 ? obj.dropoff : obj.pickup;
      if (t.kind === 'classroom') classroomId = t.classroomId;
      else if (t.kind === 'dorm-room') wp.room = t.room;
    }
    if (obj?.kind === 'photo-identify') {
      // never leak more than the unlocked hints say: the floor only once the floor hint is out, never the room
      const floorOut = obj.hints.slice(0, inst.progress.hintsUnlocked).some((h) => h.level === 'floor');
      if (floorOut && place.floor !== undefined) wp.floor = place.floor;
      const room = this.data ? indexQuestData(this.data).roomById.get(obj.classroomId) : undefined;
      wp.label = room ? room.buildingName : place.label.replace(/\s+\S+$/, '');
    } else if (place.floor !== undefined) wp.floor = place.floor;
    if (classroomId !== undefined) {
      wp.classroomId = classroomId;
      const room = this.data ? indexQuestData(this.data).roomById.get(classroomId) : undefined;
      if (room) wp.room = room.room;
    }
    if (slot === 'rush') wp.rush = true;
    return wp;
  }

  private snapshot(): QuestManagerState {
    const obj = this.solo ? currentObjective(this.solo) : null;
    return {
      revision: ++this.revision,
      ready: this.data !== null, online: this.online, playerId: this.playerId,
      solo: this.solo, activity: this.activity, rush: this.rush,
      carry: this.solo && obj && obj.kind === 'carry' && this.solo.progress.carrying > 0 ? { item: obj.item, count: this.solo.progress.carrying } : null,
      undo: this.undo ? { questId: this.undo.instance.questId, title: this.undo.instance.title, expiresAt: this.undo.expiresAt } : null,
      lastResult: this.lastResult,
      rewards: this.rewards, equipped: this.equipped, records: this.records, unavailable: this.unavailable,
      lobby: this.lobby, boards: this.boards, trackerMinimized: this.trackerMinimized, saveStatus: this.saveStatus,
    };
  }
}

function sameProgress(a: QuestInstance, b: QuestInstance): boolean {
  if (a.index !== b.index || a.status !== b.status || a.score !== b.score || a.hintsUsed !== b.hintsUsed || a.lateCount !== b.lateCount) return false;
  const p = a.progress, q = b.progress;
  return p.carrying === q.carrying && p.delivered === q.delivered && p.cart === q.cart && p.hintsUnlocked === q.hintsUnlocked
    && p.checkpoint === q.checkpoint && p.trialStartedAt === q.trialStartedAt && p.kicksTaken === q.kicksTaken && p.kicksGood === q.kicksGood
    && p.collected.length === q.collected.length && p.tags === q.tags && p.lateNotified === q.lateNotified;
}

/** Every cosmetic that exists, for the wardrobe. */
export const ALL_REWARDS: readonly CosmeticReward[] = COSMETIC_REWARDS;
