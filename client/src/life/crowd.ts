// Deterministic campus-life crowd. Every NPC is a pure function of (seed, data, epoch time): "streams" emit trips
// along the real walk graph (A* is deterministic for a given graph) and "slots" are seats / spots that are occupied
// in time windows. Clients sharing the server clock therefore see the same crowd without networking any NPC. Only
// NPCs near the player are materialised (census every 0.5 s, hard cap per preset); everything else stays a hash.
// Local-only touches (dodging the player, glancing, waving back) are small offsets that never feed back into the
// deterministic state. No three.js, no DOM: tests drive it directly (tests/life/crowd.test.ts).

import { hash01, yawOf, angleDelta } from '../ambient/rng.ts';
import type { WalkGraph } from '../ambient/walkGraph.ts';
import type { XZ } from '../../../shared/types.ts';
import { modelledTrack } from '../world/tracks.ts';
import type { AcademicArea } from './areas.ts';
import type { Anchor, Places } from './places.ts';
import {
  classOutWave, classWave, coreShare, daylight, hillShare, isLateNight, lateShare, mealRush, type TermPhase,
} from './schedule.ts';

// ------------------------------------------------------------------ vocabulary

export const ROLES = ['student', 'resident', 'scrubs', 'whitecoat', 'staff', 'guide', 'tourist', 'skater', 'scooter', 'jogger',
  'musician', 'artist', 'dancer', 'film', 'tabler', 'athlete', 'ra'] as const;
export type Role = typeof ROLES[number];

export const ACTIVITIES = ['toClass', 'late', 'fromClass', 'stroll', 'sitLawn', 'sitBench', 'study', 'queue', 'waitBus', 'tour',
  'skate', 'jog', 'play', 'cart', 'laundry', 'moveIn', 'toDining', 'hangout', 'studyGroup', 'raRounds', 'medical', 'instrument',
  'portfolio', 'dance', 'film', 'tabling'] as const;
export type Activity = typeof ACTIVITIES[number];

/** Props drawn by the view (index = prop id). */
export const PROPS = ['none', 'box', 'laundry', 'case', 'portfolio', 'skateboard', 'scooter', 'coffee', 'cart', 'flyers', 'takeout',
  'camera', 'book', 'ball', 'clipboard', 'table', 'rcplane'] as const;
export type Prop = typeof PROPS[number];
const P = Object.fromEntries(PROPS.map((p, i) => [p, i])) as Record<Prop, number>;

/** Activities whose NPCs are in a hurry (no exchanges; only very short chatter). */
export const HURRIED: ReadonlySet<Activity> = new Set<Activity>(['late', 'toClass', 'skate', 'jog', 'cart']);

export interface CrowdBudget { cap: number; radius: number; }
/** Materialised NPCs per preset (in addition to the ambient module's random walkers). */
export const LIFE_BUDGETS: Record<'phone' | 'laptop' | 'desktop', CrowdBudget> = {
  phone: { cap: 18, radius: 70 },
  laptop: { cap: 60, radius: 115 },
  desktop: { cap: 120, radius: 150 },
};

// ------------------------------------------------------------------ npc record

export interface Npc {
  /** Deterministic identity (same on every client for the same trip / seat occupancy). */
  key: number;
  role: Role; activity: Activity; area: AcademicArea; prop: number;
  // look
  shirt: number; pants: number; skin: number; height: number; pack: boolean;
  // pose (written every frame)
  x: number; y: number; z: number; yaw: number;
  walk: number; sit: number; phase: number; wave: number; fade: number;
  /** Prop world pose (when the prop is not carried, e.g. a ball in play). */
  propFree: boolean; propX: number; propY: number; propZ: number;
  // local-only state
  ox: number; oz: number; glance: number; lastY: number; lastYX: number; lastYZ: number;
  /** Distance to the player (census). */
  dist: number;
  // source
  src: Source;
}

type Source =
  | { kind: 'trip'; path: PathRec; t0: number; speed: number; lane: number; backwards: boolean; dwell?: Dwell[] }
  | { kind: 'slot'; x: number; z: number; yaw: number; sit: number; t0: number; t1: number; motion: 0 | 1 | 2 | 3; cx: number; cz: number; r: number; w: number };
// motion: 0 still, 1 circling (play), 2 dancing, 3 loop path (jog: uses cx/cz/r as track params)

interface Dwell { s: number; wait: number }
export interface PathRec { xz: Float32Array; cum: Float32Array; len: number; loop?: boolean }

// ------------------------------------------------------------------ colours

const SHIRTS = [0x2774ae, 0xffd100, 0xd9534f, 0x4caf7a, 0xf2f2ee, 0x39404d, 0x8e6fc1, 0xf08a3c, 0x7fb4d9, 0x9aa37a, 0xe07a9f, 0x5c6bc0, 0x2f6f6a, 0xb5651d];
const PANTS = [0x2d3a52, 0x4a4f57, 0x6b5a45, 0x1f2430, 0x8a8f99, 0x3f5a78, 0xc8b99a];
export const SKINS = [0xf1c9a5, 0xe0ac86, 0xc68e63, 0x9a6a45, 0x6e4a30] as const;
const ROLE_LOOK: Partial<Record<Role, { shirt: number[]; pants: number[] }>> = {
  scrubs: { shirt: [0x3f8f9a, 0x2f4f7f, 0x6aa6c8, 0x5b4a8a], pants: [] },          // pants = same as shirt
  whitecoat: { shirt: [0xf4f4f0], pants: [0x2d3a52, 0x4a4f57, 0x1f2430] },
  staff: { shirt: [0x2f4f7f, 0x3a3f4a], pants: [0x6b5a45, 0x4a4f57] },
  guide: { shirt: [0x2774ae], pants: [0x2d3a52, 0x8a8f99] },
  dancer: { shirt: [0x1f2430, 0xe07a9f, 0x8e6fc1, 0xf2f2ee], pants: [0x1f2430] },
  film: { shirt: [0x1f2430, 0x39404d], pants: [0x1f2430, 0x4a4f57] },
  athlete: { shirt: [0x2774ae, 0xffd100, 0xf2f2ee, 0xd9534f], pants: [0x1f2430, 0x2774ae] },
  jogger: { shirt: [0xf08a3c, 0x4caf7a, 0xffd100, 0xf2f2ee, 0x7fb4d9], pants: [0x1f2430, 0x39404d] },
  ra: { shirt: [0xffd100, 0x2774ae], pants: [0x2d3a52] },
};

// ------------------------------------------------------------------ hashing

/** Deterministic hash of a few integers to [0, 1). */
export function h01(seed: number, a: number, b: number, c = 0): number {
  return hash01((Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ Math.imul(seed, 2654435761)) >>> 0);
}

// ------------------------------------------------------------------ streams and slots

type StreamKind = 'toClass' | 'fromClass' | 'stroll' | 'hill' | 'medical' | 'skate' | 'cart' | 'ra';
interface Stream { id: number; kind: StreamKind; anchor: Anchor; others: Anchor[]; period: number; }

type SlotKind = 'lawn' | 'bench' | 'table' | 'queue' | 'stop' | 'court' | 'plaza' | 'tabling' | 'music' | 'dance' | 'film' | 'portfolio' | 'dormDoor' | 'jog';
interface SlotGroup { id: number; kind: SlotKind; anchor: Anchor; seats: Array<{ x: number; z: number; yaw: number }>; period: number; }

export interface CrowdClock {
  /** Epoch seconds (shared clock). */
  t: number;
  /** LA hour at `t` and weekday (0 Sun). */
  hour: number; weekday: number;
  phase: TermPhase;
  /** 0..1 rain amount (nobody lingers on lawns in the rain). */
  rain: number;
}

export interface CrowdOptions {
  seed?: number;
  budget: CrowdBudget;
  /** Seconds until the ambient bus opens its doors at the stop (0 = at the stop), null when the stop is not served. */
  busSeconds?: (stopId: string) => number | null;
  /** Stream density multiplier (benchmarks). */
  density?: number;
}

const MAX_TRIP_M = 380;
const PATH_BUF = 512;

export class LifeCrowd {
  readonly seed: number;
  readonly budget: CrowdBudget;
  readonly streams: Stream[] = [];
  readonly slots: SlotGroup[] = [];
  /** Materialised NPCs (sorted by distance at the last census). */
  readonly live: Npc[] = [];
  /** Counters of the last census. */
  readonly stats = { simulated: 0, candidates: 0, live: 0, paths: 0, pathQueries: 0, censusMs: 0, frameMs: 0 };
  /** Extra NPC providers (club eggs): called during the census; push candidates with `offer`. */
  readonly extras: Array<(c: LifeCrowd, clock: CrowdClock, px: number, pz: number) => void> = [];

  private readonly walk: WalkGraph;
  private readonly places: Places;
  private readonly busSeconds: (id: string) => number | null;
  private readonly density: number;
  private readonly pathCache = new Map<number, PathRec | null>();
  private readonly pathBuf = new Int32Array(PATH_BUF);
  private readonly cand: Npc[] = [];
  private readonly pool: Npc[] = [];
  private readonly byKey = new Map<number, Npc>();
  private readonly tmpA: Anchor[] = [];
  private queryBudget = 0;
  private frame = 0;
  private readonly knocked = new Map<number, { t: number; cd: number; ox: number; oz: number; vx: number; vz: number; yaw: number }>();
  private lastPx = Infinity; private lastPz = Infinity; private warm = 0;
  private phase: TermPhase = 'normal';
  private jogLoop: PathRec | null = null;
  private tourPath: { path: PathRec; dwell: Dwell[] } | null | undefined = undefined;

  constructor(walk: WalkGraph, places: Places, o: CrowdOptions) {
    this.walk = walk; this.places = places; this.seed = o.seed ?? 1919; this.budget = o.budget;
    this.busSeconds = o.busSeconds ?? (() => null);
    this.density = o.density ?? 1;
    if (this.density <= 0) return;   // an empty crowd (benchmarks)
    this.buildStreams();
    this.buildSlots();
    if (this.density < 1) for (let i = this.slots.length - 1; i >= 0; i--) if (h01(this.seed, i, 0, 98) >= this.density) this.slots.splice(i, 1);
  }

  // ---------------------------------------------------------------- build

  private buildStreams(): void {
    const A = this.places.anchors;
    const add = (kind: StreamKind, anchor: Anchor, others: Anchor[], period: number): void => {
      if (others.length) this.streams.push({ id: this.streams.length, kind, anchor, others: others.slice(0, 24), period: period / this.density });
    };
    const within = (a: Anchor, lo: number, hi: number, f: (b: Anchor) => boolean): Anchor[] =>
      this.places.near(a.x, a.z, hi, []).filter((b) => b !== a && f(b) && Math.hypot(b.x - a.x, b.z - a.z) >= lo && this.walk.graph.comp[b.node] === this.walk.graph.comp[a.node]);
    const origin = (b: Anchor): boolean => b.kind === 'stop' || b.kind === 'door' || b.kind === 'cafe' || b.kind === 'walk' || b.kind === 'lawn' || b.kind === 'dorm' || b.kind === 'plaza';
    for (const a of A) {
      if (a.kind === 'door' && a.teaching) {
        const o = within(a, 60, 320, origin);
        add('toClass', a, o, 16);
        add('fromClass', a, o, 22);
      }
      if (a.kind === 'door' && a.area === 'medicine') add('medical', a, within(a, 40, 300, (b) => b.kind === 'door' && b.area === 'medicine' || b.kind === 'stop'), 20);
      if (a.kind === 'door' && a.teaching && hash01(a.id * 977) < 0.25) add('cart', a, within(a, 60, 300, (b) => b.kind === 'door'), 140);
      if (a.kind === 'cafe' || a.kind === 'stop' || a.kind === 'plaza') add('stroll', a, within(a, 70, 300, (b) => b.kind === 'cafe' || b.kind === 'lawn' || b.kind === 'stop' || b.kind === 'walk' || b.kind === 'plaza'), 34);
      if (a.kind === 'dorm') {
        add('hill', a, within(a, 40, 330, (b) => b.kind === 'dining' || b.kind === 'dorm' || b.kind === 'plaza' || b.kind === 'court' || b.kind === 'stop'), 18);
        if (hash01(a.id * 131) < 0.5) add('ra', a, within(a, 30, 200, (b) => b.kind === 'dorm'), 120);
      }
    }
    // skaters / scooters along Bruin Walk (the polyline itself)
    const bw = this.places.bruinWalk;
    if (bw.length > 2) {
      const fwd = pathFromPoints(bw), rev = pathFromPoints([...bw].reverse());
      this.skatePaths = [fwd, rev];
      const mid = bw[Math.floor(bw.length / 2)];
      const pseudo: Anchor = { id: -1, kind: 'walk', name: 'Bruin Walk', area: 'general', x: mid[0], z: mid[1], node: -1 };
      this.streams.push({ id: this.streams.length, kind: 'skate', anchor: pseudo, others: [pseudo], period: 26 / this.density });
    }
  }
  private skatePaths: PathRec[] = [];

  private buildSlots(): void {
    const inside = (x: number, z: number): boolean => this.walk.buildings.inside(x, z);
    const doors = [...(this.places.byKind.get('door') ?? []), ...(this.places.byKind.get('dorm') ?? []), ...(this.places.byKind.get('dining') ?? [])];
    const clearOfDoors = (x: number, z: number, r = 4): boolean => { for (const d of doors) if (Math.abs(d.x - x) < r && Math.abs(d.z - z) < r) return false; return true; };
    const ring = (a: Anchor, n: number, r: number, face: 'in' | 'out' | number): Array<{ x: number; z: number; yaw: number }> => {
      const out: Array<{ x: number; z: number; yaw: number }> = [];
      const rot = hash01(a.id * 37 + 5) * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const ang = rot + (k / n) * Math.PI * 2, x = a.x + Math.cos(ang) * r, z = a.z + Math.sin(ang) * r;
        if (inside(x, z) || !clearOfDoors(x, z)) continue;
        const yaw = face === 'in' ? yawOf(a.x - x, a.z - z) : face === 'out' ? yawOf(x - a.x, z - a.z) : face;
        out.push({ x, z, yaw });
      }
      return out;
    };
    const add = (kind: SlotKind, anchor: Anchor, seats: Array<{ x: number; z: number; yaw: number }>, period: number): void => {
      if (seats.length) this.slots.push({ id: this.slots.length, kind, anchor, seats, period });
    };
    const g = this.walk.graph;
    const facePath = (a: Anchor): number => (a.node >= 0 ? yawOf(g.x[a.node] - a.x, g.z[a.node] - a.z) : 0);
    for (const a of this.places.anchors) {
      switch (a.kind) {
        case 'lawn': add('lawn', a, ring(a, 4, 1.3, 'in'), 900); break;
        case 'bench': if (clearOfDoors(a.x, a.z)) add('bench', a, [{ x: a.x, z: a.z, yaw: facePath(a) }], 600); break;
        case 'table': add('table', a, ring(a, 3, 0.9, 'in'), 800); break;
        case 'plaza': add('plaza', a, ring(a, 5, 1.6, 'in'), 700); break;
        case 'court': add('court', a, ring(a, 6, 4, 'in'), 1200); break;
        case 'cafe': {
          // queue: a line leading away from the counter along the path side
          const seats: Array<{ x: number; z: number; yaw: number }> = [];
          const ang = hash01(a.id * 53) * Math.PI * 2, dx = Math.cos(ang), dz = Math.sin(ang);
          for (let k = 0; k < 4; k++) {
            const x = a.x + dx * (1.5 + k * 0.85), z = a.z + dz * (1.5 + k * 0.85);
            if (inside(x, z)) break;
            seats.push({ x, z, yaw: yawOf(-dx, -dz) });
          }
          add('queue', a, seats, 150);
          break;
        }
        case 'stop': {
          // waiters stand 2.5 m behind the stop marker, side by side, never on the marker itself
          const seats = ring(a, 6, 2.6, 'in').slice(0, 5);
          add('stop', a, seats, 300);
          break;
        }
        case 'walk': if (hash01(a.id * 71) < 0.5) add('tabling', a, sideOf(a, g, 3.2, 2, inside), 1800); break;
        case 'stage':
          if (a.act === 'music') add('music', a, ring(a, 3, 1.4, 'in'), 900);
          else if (a.act === 'dance') add('dance', a, ring(a, 5, 2.6, 'in'), 1200);
          else if (a.act === 'film') add('film', a, ring(a, 4, 2.2, 'in'), 1200);
          else if (a.act === 'portfolio') add('portfolio', a, ring(a, 3, 1.4, 'in'), 900);
          break;
        case 'dorm': if (hash01(a.id * 17) < 0.6) add('dormDoor', a, ring(a, 3, 3.4, 'in'), 900); break;
        case 'track': add('jog', a, Array.from({ length: 8 }, (_, k) => ({ x: a.x, z: a.z, yaw: k })), 1200); break;
        default: break;
      }
    }
  }

  // ---------------------------------------------------------------- census

  /** Recompute which NPCs exist near the player (call ~2x per second). Deterministic apart from the cap ordering. */
  census(clock: CrowdClock, px: number, pz: number): void {
    const t0 = now();
    this.cand.length = 0;
    this.stats.simulated = 0;
    // A* budget per census; after a teleport / the first census a bigger one fills the surroundings at once (the
    // crowd is deterministic either way, a cold path cache only delays when far trips appear)
    const jumped = Math.abs(px - this.lastPx) + Math.abs(pz - this.lastPz) > 60;
    this.lastPx = px; this.lastPz = pz;
    this.queryBudget = jumped ? 160 : this.warm > 0 ? 60 : 16;
    if (jumped) this.warm = 4; else if (this.warm > 0) this.warm--;
    this.phase = clock.phase;
    const R = this.budget.radius;
    const near = this.places.near(px, pz, R + MAX_TRIP_M, this.tmpA);
    const streamsNear = this.streamIndex(near);
    for (const s of streamsNear) this.censusStream(s, clock, px, pz, R);
    for (const sl of this.slots) {
      const a = sl.anchor, dx = a.x - px, dz = a.z - pz;
      if (dx * dx + dz * dz > (R + 10) * (R + 10)) continue;
      this.censusSlot(sl, clock, px, pz);
    }
    this.censusTour(clock, px, pz, R);
    for (const f of this.extras) f(this, clock, px, pz);
    // keep the nearest `cap`
    const c = this.cand;
    this.stats.candidates = c.length;
    c.sort((a, b) => a.dist - b.dist || a.key - b.key);
    const keep = Math.min(c.length, this.budget.cap);
    const next = new Map<number, Npc>();
    this.live.length = 0;
    for (let i = 0; i < keep; i++) {
      const n = c[i], prev = this.byKey.get(n.key);
      if (prev) { // keep local state (offsets, smoothed yaw, cached ground) of an NPC that stays
        n.ox = prev.ox; n.oz = prev.oz; n.glance = prev.glance; n.yaw = prev.yaw; n.wave = prev.wave;
        n.lastY = prev.lastY; n.lastYX = prev.lastYX; n.lastYZ = prev.lastYZ;
      }
      next.set(n.key, n); this.live.push(n);
    }
    for (const [k, n] of this.byKey) if (!next.has(k)) this.pool.push(n);
    for (let i = keep; i < c.length; i++) this.pool.push(c[i]);
    this.byKey.clear(); for (const [k, n] of next) this.byKey.set(k, n);
    this.stats.live = this.live.length; this.stats.paths = this.pathCache.size;
    this.stats.censusMs = now() - t0;
  }

  private streamCells: Map<number, Stream[]> | null = null;
  private streamIndex(near: Anchor[]): Stream[] {
    if (!this.streamCells) {
      this.streamCells = new Map();
      for (const s of this.streams) { const l = this.streamCells.get(s.anchor.id); if (l) l.push(s); else this.streamCells.set(s.anchor.id, [s]); }
    }
    const out: Stream[] = [];
    for (const a of near) { const l = this.streamCells.get(a.id); if (l) for (const s of l) out.push(s); }
    const sk = this.streamCells.get(-1); if (sk) for (const s of sk) out.push(s);
    return out;
  }

  /** Probability that a stream emits a trip in a cycle starting at `hour`. */
  private rate(s: Stream, clock: CrowdClock, hour: number): number {
    const wd = clock.weekday, rainK = 1 - 0.5 * clock.rain;
    switch (s.kind) {
      case 'toClass': return coreShare(hour, wd) * (0.12 + 1.4 * classWave(hour, wd)) * rainK;
      case 'fromClass': return coreShare(hour, wd) * (0.1 + 1.5 * classOutWave(hour, wd)) * rainK;
      case 'stroll': return coreShare(hour, wd) * 0.55 * rainK;
      case 'hill': return hillShare(hour, wd) * (0.35 + 0.9 * mealRush(hour).amount) * (clock.phase === 'move-in' ? 1.4 : 1);
      case 'medical': return 0.08 + 0.6 * coreShare(hour, wd);   // hospitals never sleep, but nights are quiet
      case 'skate': return coreShare(hour, wd) * 0.7 * (1 - clock.rain);
      case 'cart': return wd === 0 || wd === 6 ? 0 : 0.6 * daylight(hour);
      case 'ra': return hour >= 19 && hour < 23.5 ? 0.8 : 0;
    }
  }

  private censusStream(s: Stream, clock: CrowdClock, px: number, pz: number, R: number): void {
    const t = clock.t, P = s.period;
    const vMin = s.kind === 'skate' ? 3.2 : s.kind === 'cart' ? 0.95 : 1.15;
    const span = s.kind === 'skate' ? (this.skatePaths[0]?.len ?? 0) / vMin : (MAX_TRIP_M * 1.5) / vMin;
    const c1 = Math.floor(t / P), c0 = Math.floor((t - span) / P);
    for (let c = c0; c <= c1; c++) {
      const tc = c * P + h01(this.seed, s.id, c, 1) * P;   // start time of the trip of this cycle
      if (tc > t) continue;
      const hour = wrap24(clock.hour - (t - tc) / 3600);
      if (h01(this.seed, s.id, c, 2) >= this.rate(s, clock, hour)) continue;
      // who and where to
      const r3 = h01(this.seed, s.id, c, 3);
      let from: Anchor, to: Anchor;
      let path: PathRec | null = null;
      if (s.kind === 'skate') {
        path = this.skatePaths[r3 < 0.5 ? 0 : 1];
        from = to = s.anchor;
      } else {
        let other = s.others[Math.floor(r3 * s.others.length)];
        if (s.kind === 'hill') {   // at meal times most Hill trips are to / from a dining hall
          const meal = mealRush(hour).amount;
          if (meal > 0 && h01(this.seed, s.id, c, 12) < 0.75 * meal) { const dn = s.others.filter((o) => o.kind === 'dining'); if (dn.length) other = dn[Math.floor(r3 * dn.length)]; }
        }
        const out = s.kind === 'fromClass' || s.kind === 'medical' || s.kind === 'cart' || s.kind === 'ra' || (s.kind === 'hill' && h01(this.seed, s.id, c, 4) < 0.5);
        from = out ? s.anchor : other; to = out ? other : s.anchor;
        if (s.kind === 'stroll') { from = s.anchor; to = other; }
      }
      const late = s.kind === 'toClass' && h01(this.seed, s.id, c, 5) < lateShare(hour, clock.weekday);
      const speed = s.kind === 'skate' ? 3.4 + h01(this.seed, s.id, c, 6) * 1.6 : s.kind === 'cart' ? 0.95
        : late ? 2.7 + h01(this.seed, s.id, c, 6) * 0.6
        : (1.15 + h01(this.seed, s.id, c, 6) * 0.4) * (s.kind === 'toClass' ? 1 + 0.15 * classWave(hour, clock.weekday) : 1);
      if (!path) {
        // cheap rejection before any A*: estimated duration and closeness of the straight segment to the player
        const est = Math.hypot(to.x - from.x, to.z - from.z);
        if (est > MAX_TRIP_M) continue;
        if (tc + (est * 1.6) / speed < t) continue;
        if (segDist(px, pz, from.x, from.z, to.x, to.z) > R + 60) continue;
        path = this.pathBetween(from.node, to.node, from, to);
        if (!path) continue;
      }
      const dur = path.len / speed;
      if (t >= tc + dur) continue;
      this.stats.simulated++;
      const sAt = (t - tc) * speed;
      const p = sampleAt(path, sAt);
      const dx = p.x - px, dz = p.z - pz, d = Math.hypot(dx, dz);
      if (d > R) continue;
      const key = (s.id * 131071 + c) | 0;
      const n = this.alloc(key, d);
      const act = this.tripActivity(s, to, late, c);
      // they talk about the building their class is in (to class or out of it), else about where they are going
      const area = s.kind === 'skate' ? this.places.areaAt(p.x, p.z) : s.kind === 'toClass' || s.kind === 'fromClass' || s.kind === 'medical' ? s.anchor.area : to.area;
      this.dress(n, act.role, act.activity, area, act.prop, key);
      n.src = { kind: 'trip', path, t0: tc, speed, lane: (h01(this.seed, s.id, c, 7) - 0.5) * 1.6, backwards: false };
      this.cand.push(n);
    }
  }

  private tripActivity(s: Stream, to: Anchor, late: boolean, c: number): { role: Role; activity: Activity; prop: number } {
    const r = h01(this.seed, s.id, c, 8);
    switch (s.kind) {
      case 'skate': return r < 0.6 ? { role: 'skater', activity: 'skate', prop: P.skateboard } : { role: 'scooter', activity: 'skate', prop: P.scooter };
      case 'cart': return { role: 'staff', activity: 'cart', prop: P.cart };
      case 'ra': return { role: 'ra', activity: 'raRounds', prop: P.clipboard };
      case 'medical': return r < 0.45 ? { role: 'scrubs', activity: 'medical', prop: r < 0.15 ? P.coffee : 0 } : r < 0.75 ? { role: 'whitecoat', activity: 'medical', prop: r < 0.6 ? P.clipboard : 0 } : r < 0.85 ? { role: 'staff', activity: 'medical', prop: 0 } : { role: 'student', activity: 'medical', prop: 0 };
      case 'hill': {
        if (to.kind === 'dining' || s.anchor.kind === 'dining') return { role: 'resident', activity: 'toDining', prop: r < 0.3 ? P.takeout : 0 };
        const move = r < (this.phase === 'move-in' ? 0.25 : 0.012);
        if (move) return { role: 'resident', activity: 'moveIn', prop: P.box };
        if (r < 0.22) return { role: 'resident', activity: 'laundry', prop: P.laundry };
        return { role: 'resident', activity: 'stroll', prop: r < 0.3 ? P.coffee : 0 };
      }
      default: {
        const area = to.area;
        if (area === 'music' && r < 0.5) return { role: 'musician', activity: 'instrument', prop: P.case };
        if (area === 'arts' && r < 0.3) return { role: 'artist', activity: 'portfolio', prop: P.portfolio };
        if (area === 'medicine' && r < 0.4) return { role: r < 0.2 ? 'scrubs' : 'whitecoat', activity: 'medical', prop: 0 };
        const activity: Activity = late ? 'late' : s.kind === 'toClass' ? 'toClass' : s.kind === 'fromClass' ? 'fromClass' : 'stroll';
        return { role: 'student', activity, prop: !late && r > 0.85 ? P.coffee : r > 0.8 ? P.book : 0 };
      }
    }
  }

  private censusSlot(sl: SlotGroup, clock: CrowdClock, px: number, pz: number): void {
    const t = clock.t, Pd = sl.period, hour = clock.hour, wd = clock.weekday, rain = clock.rain;
    const core = coreShare(hour, wd), hill = hillShare(hour, wd), day = daylight(hour);
    const onHill = sl.anchor.area === 'hill';
    let p = 0;
    switch (sl.kind) {
      case 'lawn': p = (onHill ? hill : core) * 0.6 * day * (1 - rain); break;
      case 'bench': p = (onHill ? hill : core) * 0.7 * (1 - 0.8 * rain); break;
      case 'table': p = (onHill ? hill : core) * 0.6 * (1 - 0.6 * rain) * (clock.phase === 'finals' || clock.phase === 'midterms' ? 1.4 : 1); break;
      case 'queue': p = Math.max(core, onHill ? hill : 0) * (0.3 + 0.7 * mealRush(hour).amount); break;
      case 'plaza': p = (onHill ? hill * (isLateNight(hour) ? 1.4 : 0.8) : core * 0.5) * (1 - 0.7 * rain); break;
      case 'court': p = day * (wd === 0 || wd === 6 ? 0.85 : 0.5) * (hour > 15 ? 1.3 : 0.6) * (1 - rain); break;
      case 'stop': p = Math.max(core, 0.15); break;
      case 'tabling': p = wd === 0 || wd === 6 ? 0 : hour >= 10 && hour < 15 ? 0.85 * (1 - rain) : 0; break;
      case 'music': p = core * 0.7; break;
      case 'dance': p = day * (hour >= 9 && hour < 18 ? 0.7 : 0) * (1 - rain); break;
      case 'film': p = day * 0.55 * (1 - rain); break;
      case 'portfolio': p = core * 0.6; break;
      case 'dormDoor': p = hill * 0.6 * (1 - 0.5 * rain); break;
      case 'jog': p = (hour >= 6 && hour < 9 ? 0.9 : hour >= 16 && hour < 20 ? 0.9 : 0.35 * day) * (1 - 0.7 * rain); break;
    }
    if (p <= 0.01) return;
    // the whole group shares an occupancy window (people come and go together), seats fill by hash
    const off = h01(this.seed, sl.id, 0, 9) * Pd, c = Math.floor((t + off) / Pd);
    const t0 = c * Pd - off, t1 = t0 + Pd;
    const group = h01(this.seed, sl.id, c, 10) < p;
    if (!group && sl.kind !== 'stop') return;
    const busS = sl.kind === 'stop' && sl.anchor.stopId ? this.busSeconds(sl.anchor.stopId) : null;
    for (let k = 0; k < sl.seats.length; k++) {
      let present = h01(this.seed, sl.id, c, 20 + k) < 0.35 + 0.65 * p;
      if (sl.kind === 'queue') present = k < Math.round(p * sl.seats.length + h01(this.seed, sl.id, c, 11) - 0.3);
      let st0 = t0 + h01(this.seed, sl.id, c, 40 + k) * 20, st1 = t1 - h01(this.seed, sl.id, c, 60 + k) * 20;
      if (sl.kind === 'stop') {
        if (busS !== null) {
          // the crowd grows as the bus approaches and boards when it is at the stop
          present = busS > 0 && busS < (k + 1) * 55 && h01(this.seed, sl.id, Math.floor(t / 600), 30 + k) < 0.4 + p;
          st0 = t - 10; st1 = t + Math.max(1, busS);
        } else present = h01(this.seed, sl.id, c, 20 + k) < 0.3 * p;
      }
      if (!present) continue;
      const s = sl.seats[k], d = Math.hypot(s.x - px, s.z - pz);
      if (d > this.budget.radius) continue;
      this.stats.simulated++;
      const key = (0x40000000 + sl.id * 4099 + k * 97 + c * 7919) | 0;
      const n = this.alloc(key, d);
      const look = this.slotLook(sl, k, c, hour);
      this.dress(n, look.role, look.activity, sl.anchor.area, look.prop, key);
      const motion: 0 | 1 | 2 | 3 = sl.kind === 'court' ? 1 : sl.kind === 'dance' ? 2 : sl.kind === 'jog' ? 3 : 0;
      n.src = { kind: 'slot', x: s.x, z: s.z, yaw: s.yaw, sit: look.sit, t0: st0, t1: st1, motion, cx: sl.anchor.x, cz: sl.anchor.z,
        r: motion === 1 ? 2 + h01(this.seed, sl.id, k, 12) * 3 : 0, w: (h01(this.seed, sl.id, k, 13) < 0.5 ? -1 : 1) * (0.25 + h01(this.seed, sl.id, k, 14) * 0.3) };
      if (motion === 3) { // jogger on the track loop: lane and speed
        const loop = this.trackLoop(sl.anchor);
        if (!loop) continue;
        n.src = { kind: 'trip', path: loop, t0: c * Pd - off - h01(this.seed, sl.id, k, 15) * loop.len / 3, speed: 2.6 + h01(this.seed, sl.id, k, 16) * 1.2, lane: (k % 4) * 1.1 - 1.6, backwards: false };
      }
      this.cand.push(n);
    }
  }

  private slotLook(sl: SlotGroup, k: number, c: number, hour: number): { role: Role; activity: Activity; prop: number; sit: number } {
    const r = h01(this.seed, sl.id, c, 50 + k), hill = sl.anchor.area === 'hill';
    switch (sl.kind) {
      case 'lawn': return isLateNight(hour) || r < 0.35 ? { role: hill ? 'resident' : 'student', activity: 'study', prop: P.book, sit: 1 } : { role: hill ? 'resident' : 'student', activity: 'sitLawn', prop: 0, sit: 1 };
      case 'bench': return { role: hill ? 'resident' : 'student', activity: 'sitBench', prop: r < 0.3 ? P.coffee : r < 0.5 ? P.book : 0, sit: 1 };
      case 'table': return { role: hill ? 'resident' : 'student', activity: 'study', prop: P.book, sit: 1 };
      case 'queue': return { role: hill ? 'resident' : r < 0.1 ? 'staff' : 'student', activity: 'queue', prop: 0, sit: 0 };
      case 'stop': return { role: hill ? 'resident' : 'student', activity: 'waitBus', prop: r < 0.2 ? P.coffee : 0, sit: 0 };
      case 'plaza': return isLateNight(hour) ? { role: 'resident', activity: 'studyGroup', prop: P.book, sit: 1 } : { role: hill ? 'resident' : 'student', activity: 'hangout', prop: r < 0.2 ? P.coffee : 0, sit: 0 };
      case 'court': return { role: 'athlete', activity: 'play', prop: k === 0 ? P.ball : 0, sit: 0 };
      case 'tabling': return { role: 'tabler', activity: 'tabling', prop: k === 0 ? P.table : P.flyers, sit: 0 };
      case 'music': return { role: 'musician', activity: 'instrument', prop: P.case, sit: 0 };
      case 'dance': return { role: 'dancer', activity: 'dance', prop: 0, sit: 0 };
      case 'film': return { role: 'film', activity: 'film', prop: k === 0 ? P.camera : k === 1 ? P.clipboard : 0, sit: 0 };
      case 'portfolio': return { role: 'artist', activity: 'portfolio', prop: P.portfolio, sit: 0 };
      case 'dormDoor': return { role: 'resident', activity: 'hangout', prop: r < 0.25 ? P.laundry : r < 0.35 ? P.takeout : 0, sit: 0 };
      case 'jog': return { role: 'jogger', activity: 'jog', prop: 0, sit: 0 };
    }
  }

  /** Tour group: guide walking backwards + followers, Bruin Bear -> Janss Steps -> Powell -> Royce, weekdays 10-16. */
  private censusTour(clock: CrowdClock, px: number, pz: number, R: number): void {
    if (this.density <= 0 || clock.weekday === 0 || clock.weekday === 6 || clock.hour < 10 || clock.hour > 16.5) return;
    const sp = this.places.spots;
    if (this.tourPath === undefined) {
      const stops = [sp.bear, sp.janss, sp.powell, sp.royce].filter(Boolean) as XZ[];
      this.tourPath = null;
      if (stops.length >= 3) {
        const pts: XZ[] = [], dwell: Dwell[] = [];
        let ok = true;
        for (let i = 0; i + 1 < stops.length && ok; i++) {
          const g = this.walk.graph;
          const a = g.nearest(stops[i][0], stops[i][1], 40, this.walk.minComp), b = g.nearest(stops[i + 1][0], stops[i + 1][1], 40, this.walk.minComp);
          const len = a >= 0 && b >= 0 ? g.findPath(a, b, this.pathBuf, 0, PATH_BUF, 20000, 1) : 0;
          if (len < 2) { ok = false; break; }
          const startLen = pts.length ? pathFromPoints(pts).len : 0;
          dwell.push({ s: startLen, wait: 75 });
          for (let k = pts.length ? 1 : 0; k < len; k++) pts.push([g.x[this.pathBuf[k]], g.z[this.pathBuf[k]]]);
        }
        if (ok && pts.length > 2) { const path = pathFromPoints(pts); dwell.push({ s: path.len, wait: 75 }); this.tourPath = { path, dwell }; }
      }
    }
    const tp = this.tourPath;
    if (!tp) return;
    const period = 1500, c = Math.floor(clock.t / period), t0 = c * period;
    const total = tp.path.len / 1.0 + tp.dwell.reduce((a, d) => a + d.wait, 0);
    if (clock.t > t0 + total) return;
    const followers = Math.min(6 + Math.floor(h01(this.seed, 999, c, 1) * 5), Math.max(3, Math.floor(this.budget.cap / 4)));
    for (let k = 0; k <= followers; k++) {
      const lag = k === 0 ? 0 : 2.2 + (k % 3) * 0.9 + Math.floor(k / 3) * 0.6;
      const s = tourS(tp.dwell, clock.t - t0, 1.0) - lag;
      const p = sampleAt(tp.path, Math.max(0, s));
      const d = Math.hypot(p.x - px, p.z - pz);
      if (d > R) continue;
      this.stats.simulated++;
      const key = (0x50000000 + c * 64 + k) | 0;
      const n = this.alloc(key, d);
      this.dress(n, k === 0 ? 'guide' : 'tourist', 'tour', this.places.areaAt(p.x, p.z), 0, key);
      n.src = { kind: 'trip', path: tp.path, t0, speed: 1.0, lane: k === 0 ? 0 : ((k % 3) - 1) * 0.9, backwards: k === 0, dwell: tp.dwell };
      (n as Npc & { lag?: number }).lag = lag;
      this.cand.push(n);
    }
  }

  /** Allocate a candidate (pooled). */
  alloc(key: number, dist: number): Npc {
    const n = this.pool.pop() ?? newNpc();
    n.key = key; n.dist = dist; n.ox = 0; n.oz = 0; n.glance = 0; n.wave = 0; n.lastY = NaN; n.yaw = NaN; n.propFree = false;
    (n as Npc & { lag?: number }).lag = 0;
    return n;
  }
  /** Push a materialised candidate (extras providers). */
  offer(n: Npc): void { this.cand.push(n); }

  /** Looks from the key (deterministic): role palettes, skin, height, backpack. */
  dress(n: Npc, role: Role, activity: Activity, area: AcademicArea, prop: number, key: number): void {
    n.role = role; n.activity = activity; n.area = area; n.prop = prop;
    const look = ROLE_LOOK[role];
    const r = (m: number): number => h01(this.seed, key, m, 77);
    n.shirt = look ? look.shirt[Math.floor(r(1) * look.shirt.length)] : SHIRTS[Math.floor(r(1) * SHIRTS.length)];
    n.pants = role === 'scrubs' ? n.shirt : look?.pants.length ? look.pants[Math.floor(r(2) * look.pants.length)] : PANTS[Math.floor(r(2) * PANTS.length)];
    n.skin = SKINS[Math.floor(r(3) * SKINS.length)];
    n.height = 0.92 + r(4) * 0.16;
    n.pack = (role === 'student' || role === 'resident') && prop !== P.laundry && prop !== P.box && r(5) < 0.7;
  }

  // ---------------------------------------------------------------- per frame

  /**
   * Pose every live NPC at shared time t (seconds) and apply the local-only touches: dodge the player (more for a
   * fast mover, e.g. the rideable bear), keep apart from each other, glance at a close player.
   */
  pose(t: number, dt: number, px: number, pz: number, playerSpeed: number, groundAt: (x: number, z: number) => number): void {
    const f0 = now();
    this.frame = (this.frame + 1) | 0;
    const inside = (x: number, z: number): boolean => this.walk.buildings.inside(x, z);
    for (const n of this.live) {
      const src = n.src;
      let bx: number, bz: number, dirX = 0, dirZ = 0, moving = false;
      if (src.kind === 'trip') {
        const lag = (n as Npc & { lag?: number }).lag ?? 0;
        let s = src.dwell ? tourS(src.dwell, t - src.t0, src.speed) - lag : (t - src.t0) * src.speed;
        if (src.path.loop) s = ((s % src.path.len) + src.path.len) % src.path.len;
        s = Math.max(0, Math.min(src.path.len, s));
        const p = sampleAt(src.path, s);
        dirX = p.dx; dirZ = p.dz;
        bx = p.x - dirZ * src.lane; bz = p.z + dirX * src.lane;
        if (inside(bx, bz)) { bx = p.x; bz = p.z; }
        const prev = src.dwell ? tourS(src.dwell, t - src.t0 - 0.25, src.speed) - lag : s - 1;
        moving = !src.dwell || Math.abs(s - prev) > 0.05;
        const end = src.path.loop || src.dwell ? Infinity : src.path.len / src.speed;
        const age = t - src.t0;
        n.fade = Math.max(0, Math.min(1, age / 1.2, (end - age) / 1.2));
        n.walk = moving ? 1 : 0; n.sit = n.activity === 'skate' ? 0.12 : 0;
        n.phase = n.activity === 'skate' ? 0 : s * (src.speed > 2.2 ? 3.3 : 4.3) * (src.backwards ? -1 : 1);
        if (n.activity === 'skate') n.walk = 0;
        if (moving) { const want = yawOf(dirX, dirZ) + (src.backwards ? Math.PI : 0); n.yaw = Number.isNaN(n.yaw) ? want : n.yaw + angleDelta(n.yaw, want) * Math.min(1, dt * 8); }
        else if (src.backwards) { // guide at a stop: face the group
          const want = yawOf(-dirX, -dirZ); n.yaw = Number.isNaN(n.yaw) ? want : n.yaw + angleDelta(n.yaw, want) * Math.min(1, dt * 4);
        } else { const want = yawOf(dirX, dirZ); if (Number.isNaN(n.yaw)) n.yaw = want; }
      } else {
        bx = src.x; bz = src.z;
        n.fade = Math.max(0, Math.min(1, (t - src.t0) / 1.5, (src.t1 - t) / 1.5));
        n.sit = src.sit; n.walk = 0; n.phase = 0;
        let want = src.yaw;
        if (src.motion === 1) { // circling on the court
          const a = src.w * t + (n.key & 1023);
          bx = src.cx + Math.cos(a) * src.r; bz = src.cz + Math.sin(a) * src.r;
          if (inside(bx, bz)) { bx = src.x; bz = src.z; }
          dirX = -Math.sin(a) * Math.sign(src.w); dirZ = Math.cos(a) * Math.sign(src.w);
          want = yawOf(dirX, dirZ); n.walk = 1; n.phase = t * 6.5 + (n.key & 7); moving = true;
          if (n.prop === P.ball) { // the ball arcs across the court between players
            const u = (t * 0.7 + (n.key & 15)) % 1, a2 = src.w * t * 0.5;
            n.propFree = true; n.propX = src.cx + Math.cos(a2) * 3 * (1 - 2 * u); n.propZ = src.cz + Math.sin(a2) * 3 * (1 - 2 * u); n.propY = 1 + 3 * u * (1 - u) * 4;
          }
        } else if (src.motion === 2) { // dancing in place
          n.walk = 0.55; n.phase = t * 7 + (n.key & 7); n.wave = 0.8;
          want = src.yaw + Math.sin(t * 1.3 + (n.key & 31)) * 0.9;
        }
        if (Number.isNaN(n.yaw)) n.yaw = want;
        const g = n.glance;
        const gx = px - bx, gz = pz - bz, gd = Math.hypot(gx, gz);
        if (gd < 4 && n.walk < 0.5) n.glance = Math.min(1, g + dt * 2); else n.glance = Math.max(0, g - dt);
        if (n.glance > 0) want = want + angleDelta(want, yawOf(gx, gz)) * 0.6 * n.glance;
        n.yaw += angleDelta(n.yaw, want) * Math.min(1, dt * 5);
      }
      // dodge the player: sidestep perpendicular to the walking direction (a fast mover gets a wider berth)
      const fast = playerSpeed > 5, rad = fast ? 4.5 : 1.8;
      const ddx = bx + n.ox - px, ddz = bz + n.oz - pz, dd = Math.hypot(ddx, ddz);
      if (dd < rad && moving) {
        let sx = -dirZ, sz = dirX;
        if (ddx * sx + ddz * sz < 0) { sx = -sx; sz = -sz; }
        const push = (rad - dd) / rad * (fast ? 6 : 2.5) * dt;
        n.ox += sx * push; n.oz += sz * push;
      } else { const k = Math.max(0, 1 - dt * 0.8); n.ox *= k; n.oz *= k; }
      const lim = fast ? 3.5 : 1.6, ol = Math.hypot(n.ox, n.oz);
      if (ol > lim) { n.ox *= lim / ol; n.oz *= lim / ol; }
      let x = bx + n.ox, z = bz + n.oz;
      if (inside(x, z)) { n.ox = n.oz = 0; x = bx; z = bz; }
      n.x = x; n.z = z;
      const kd = this.knocked.get(n.key);
      if (kd) {
        kd.cd = Math.max(0, kd.cd - dt);
        if (kd.t > 0) {
          kd.t = Math.max(0, kd.t - dt);
          const nx = n.x + kd.ox + kd.vx * dt, nz = n.z + kd.oz + kd.vz * dt;
          if (!inside(nx, nz)) { kd.ox += kd.vx * dt; kd.oz += kd.vz * dt; }
          const drag = Math.exp(-5.5 * dt);
          kd.vx *= drag; kd.vz *= drag;
          n.x += kd.ox; n.z += kd.oz;
          n.yaw = kd.yaw;
          const amt = kd.t > 2.25 ? (2.6 - kd.t) / 0.35 : kd.t < 0.45 ? kd.t / 0.45 : 1;
          n.sit = -Math.max(0, Math.min(1, amt));
          n.walk = 0;
        } else {
          kd.ox *= Math.exp(-3 * dt); kd.oz *= Math.exp(-3 * dt);
          if (kd.cd <= 0 && Math.abs(kd.ox) + Math.abs(kd.oz) < 0.05) this.knocked.delete(n.key);
        }
      }
      n.dist = Math.hypot(n.x - px, n.z - pz);
      if (n.wave > 0 && n.activity !== 'dance') n.wave = Math.max(0, n.wave - dt);
      // ground (cached while the NPC moves less than 0.5 m)
      // (and re-sampled every ~2 s anyway: terrain / landmark surfaces stream in after a teleport)
      if (Number.isNaN(n.lastY) || Math.abs(x - n.lastYX) + Math.abs(z - n.lastYZ) > 0.5 || ((this.frame + n.key) & 127) === 0) { n.lastY = groundAt(x, z); n.lastYX = x; n.lastYZ = z; }
      n.y = n.lastY + (n.activity === 'skate' ? 0.11 : 0);
    }
    // keep apart: O(n^2) over at most `cap` (120) NPCs, only moving ones are nudged
    const L = this.live;
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const a = L[i], b = L[j], dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
      if (d2 > 0.55 || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), push = (0.75 - d) * 0.5 / d;
      if (a.walk > 0.5 && !inside(a.x - dx * push, a.z - dz * push)) { a.x -= dx * push; a.z -= dz * push; }
      if (b.walk > 0.5 && !inside(b.x + dx * push, b.z + dz * push)) { b.x += dx * push; b.z += dz * push; }
    }
    this.stats.frameMs = now() - f0;
  }

  /** Drop slot groups of `kind` (default every kind) whose anchor is within r of (x, z) - e.g. generic tabling at a club booth. */
  removeSlotsNear(x: number, z: number, r: number, kind?: SlotKind): void {
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const sl = this.slots[i];
      if ((!kind || sl.kind === kind) && Math.hypot(sl.anchor.x - x, sl.anchor.z - z) < r) this.slots.splice(i, 1);
    }
  }
  insideBuilding(x: number, z: number): boolean { return this.walk.buildings.inside(x, z); }

  /** NPCs within r of the player wave (the social emote hook). Returns how many. */
  waveBack(px: number, pz: number, r = 10): number {
    let c = 0;
    for (const n of this.live) if (n.dist < r && n.fade > 0.5 && n.activity !== 'dance') { n.wave = 1.6 + (n.key & 3) * 0.2; c++; }
    return c;
  }

  /** Knocks down campus-life NPCs within `radius` of a speeding bike/scooter; returns the knocked NPC keys. */
  knockdown(px: number, pz: number, vx: number, vz: number, radius = 1.2): number[] {
    const out: number[] = [];
    const spd = Math.hypot(vx, vz) || 1;
    const nx = vx / spd, nz = vz / spd;
    for (const n of this.live) {
      if (n.fade < 0.4) continue;
      const existing = this.knocked.get(n.key);
      if (existing && existing.cd > 0) continue;
      const dx = n.x - px, dz = n.z - pz;
      if (dx * dx + dz * dz > radius * radius) continue;
      const d = Math.hypot(dx, dz) || 1;
      this.knocked.set(n.key, {
        t: 2.6,
        cd: 3.4,
        ox: 0,
        oz: 0,
        vx: nx * Math.min(6.5, spd * 0.42) + (dx / d) * 1.4,
        vz: nz * Math.min(6.5, spd * 0.42) + (dz / d) * 1.4,
        yaw: yawOf(-nx, -nz),
      });
      out.push(n.key);
    }
    return out;
  }

  // ---------------------------------------------------------------- paths

  private pathBetween(a: number, b: number, fa: Anchor, fb: Anchor): PathRec | null {
    if (a < 0 || b < 0 || a === b) return null;
    const key = a * 1048576 + b;
    const hit = this.pathCache.get(key);
    if (hit !== undefined) return hit;
    if (this.queryBudget <= 0) return null;   // try again at the next census (the trip then pops in a little later)
    this.queryBudget--; this.stats.pathQueries++;
    const g = this.walk.graph;
    const len = g.findPath(a, b, this.pathBuf, 0, PATH_BUF, 6000, 1.2);
    let rec: PathRec | null = null;
    if (len >= 2 && this.pathBuf[len - 1] === b) {
      // the hop between an anchor (doorstep, bench) and its path node is kept only when it does not cut a footprint
      const clear = (ax: number, az: number, bx: number, bz: number): boolean => {
        for (let k = 1; k < 12; k++) if (this.walk.buildings.inside(ax + (bx - ax) * k / 12, az + (bz - az) * k / 12)) return false;
        return true;
      };
      const pts: XZ[] = [];
      const n0 = this.pathBuf[0], n1 = this.pathBuf[len - 1];
      if (clear(fa.x, fa.z, g.x[n0], g.z[n0])) pts.push([fa.x, fa.z]);
      for (let k = 0; k < len; k++) pts.push([g.x[this.pathBuf[k]], g.z[this.pathBuf[k]]]);
      if (clear(g.x[n1], g.z[n1], fb.x, fb.z)) pts.push([fb.x, fb.z]);
      rec = pathFromPoints(pts);
    }
    if (this.pathCache.size > 600) { const first = this.pathCache.keys().next().value as number; this.pathCache.delete(first); }
    this.pathCache.set(key, rec);
    return rec;
  }

  /** Joggers keep this far (m) inside the outer edge of a modelled track: with their lane offsets (-1.6 .. +1.7 m) that is its outer four lanes. */
  private static readonly JOG_LANES_IN = 2.3;
  /** Stadium-shaped loop around the track: the modelled track's outer lanes, else a 400 m oval at the anchor. */
  private trackLoop(a: Anchor): PathRec | null {
    if (this.jogLoop) return this.jogLoop;
    // a 400 m oval (two 84 m straights, 36.5 m bends) around the track POI, long axis north-south as at Drake Stadium;
    // joggers use the outer lanes (+1.5 m)
    // (where the track is a landmark model — Drake Stadium — the loop follows ITS outer lanes: world/venues.ts)
    const modelled = modelledTrack(a.x, a.z);
    const half = modelled ? (modelled.zSouth - modelled.zNorth) / 2 : 42, r = modelled ? modelled.outer - LifeCrowd.JOG_LANES_IN : 36.5 + 1.5, pts: XZ[] = [];
    const cx = modelled ? modelled.cx : a.x, cz = modelled ? (modelled.zNorth + modelled.zSouth) / 2 : a.z;
    for (let k = 0; k <= 12; k++) pts.push([cx + r, cz + half - (2 * half * k) / 12]);                                   // east straight, northwards
    for (let k = 1; k <= 16; k++) { const ang = (Math.PI * k) / 16; pts.push([cx + Math.cos(ang) * r, cz - half - Math.sin(ang) * r]); }   // north bend
    for (let k = 1; k <= 12; k++) pts.push([cx - r, cz - half + (2 * half * k) / 12]);                                   // west straight, southwards
    for (let k = 1; k <= 16; k++) { const ang = Math.PI + (Math.PI * k) / 16; pts.push([cx + Math.cos(ang) * r, cz + half - Math.sin(ang) * r]); } // south bend
    const p = pathFromPoints(pts);
    p.loop = true;
    this.jogLoop = p;
    return p;
  }
}

// ------------------------------------------------------------------ helpers

function newNpc(): Npc {
  return { key: 0, role: 'student', activity: 'stroll', area: 'general', prop: 0, shirt: 0, pants: 0, skin: 0, height: 1, pack: false,
    x: 0, y: 0, z: 0, yaw: NaN, walk: 0, sit: 0, phase: 0, wave: 0, fade: 0, propFree: false, propX: 0, propY: 0, propZ: 0,
    ox: 0, oz: 0, glance: 0, lastY: NaN, lastYX: 0, lastYZ: 0, dist: 0,
    src: { kind: 'slot', x: 0, z: 0, yaw: 0, sit: 0, t0: 0, t1: 0, motion: 0, cx: 0, cz: 0, r: 0, w: 0 } };
}

export function pathFromPoints(pts: readonly XZ[]): PathRec {
  const xz = new Float32Array(pts.length * 2), cum = new Float32Array(pts.length);
  let L = 0;
  for (let i = 0; i < pts.length; i++) {
    xz[i * 2] = pts[i][0]; xz[i * 2 + 1] = pts[i][1];
    if (i) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum[i] = L;
  }
  return { xz, cum, len: L };
}

const SAMPLE = { x: 0, z: 0, dx: 0, dz: 1 };
/** Point and unit direction at arc length s (binary search; returns a shared object). */
export function sampleAt(p: PathRec, s: number): { x: number; z: number; dx: number; dz: number } {
  const n = p.cum.length;
  if (n < 2) { SAMPLE.x = p.xz[0]; SAMPLE.z = p.xz[1]; return SAMPLE; }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p.cum[m] <= s) lo = m; else hi = m; }
  // skip zero-length segments for the direction
  let a = lo, b = hi;
  while (b < n - 1 && p.cum[b] - p.cum[a] < 1e-3) b++;
  while (a > 0 && p.cum[b] - p.cum[a] < 1e-3) a--;
  const seg = p.cum[b] - p.cum[a] || 1, u = Math.max(0, Math.min(1, (s - p.cum[a]) / seg));
  const ax = p.xz[a * 2], az = p.xz[a * 2 + 1], bx = p.xz[b * 2], bz = p.xz[b * 2 + 1];
  SAMPLE.x = ax + (bx - ax) * u; SAMPLE.z = az + (bz - az) * u;
  const l = Math.hypot(bx - ax, bz - az) || 1; SAMPLE.dx = (bx - ax) / l; SAMPLE.dz = (bz - az) / l;
  return SAMPLE;
}

/** Arc length of a tour at time `age` (walk at `speed`, wait at each dwell point). */
export function tourS(dwell: readonly Dwell[], age: number, speed: number): number {
  let t = age, s = 0;
  for (const d of dwell) {
    const walkT = (d.s - s) / speed;
    if (t < walkT) return s + t * speed;
    t -= walkT; s = d.s;
    if (t < d.wait) return s;
    t -= d.wait;
  }
  return s;
}

function sideOf(a: Anchor, g: WalkGraph['graph'], off: number, n: number, inside: (x: number, z: number) => boolean): Array<{ x: number; z: number; yaw: number }> {
  // tabling: a spot beside Bruin Walk (perpendicular to the local path direction), people face the walk
  const node = a.node;
  let dx = 1, dz = 0;
  if (node >= 0) {
    const s = g.adjStart[node], e = g.adjStart[node + 1];
    if (e > s) { const m = g.adjNode[s]; dx = g.x[m] - g.x[node]; dz = g.z[m] - g.z[node]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
  }
  for (const side of [1, -1]) {
    const nx = -dz * side, nz = dx * side, out: Array<{ x: number; z: number; yaw: number }> = [];
    for (let k = 0; k < n; k++) {
      const x = a.x + nx * off + dx * (k - (n - 1) / 2) * 1.1, z = a.z + nz * off + dz * (k - (n - 1) / 2) * 1.1;
      if (inside(x, z)) break;
      out.push({ x, z, yaw: yawOf(-nx, -nz) });
    }
    if (out.length === n) return out;
  }
  return [];
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const u = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return Math.hypot(px - ax - dx * u, pz - az - dz * u);
}
export function wrap24(h: number): number { return ((h % 24) + 24) % 24; }
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
