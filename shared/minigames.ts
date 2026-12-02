// ============================================================================================
// shared/minigames.ts - pure, deterministic SIMULATION CORES of the opt-in minigames, the activity
// catalogue and the additive leaderboard protocol. No DOM, no three.js, no Node APIs; seeded RNG only.
// The client presenters live in client/src/minigames/ (see its index.ts for the wiring); the server can
// import this file to sanity-check submitted scores and runs (validateSubmission / validateRun).
//
// DESIGN RULES (same as the quest core): everything is OPT-IN, can be abandoned at any time, lasts
// 1-3 minutes, works solo, and NOTHING is gated: rewards are cosmetic ids only (ActivityInfo.rewards).
//
// SECTIONS (search for the banner comments)
//   1. common            ActivityId, ACTIVITIES, MiniResult, medals for point games
//   2. free throws       simulateShot (sphere vs ring / backboard), FreeThrowGame, freeThrowBot
//   3. home-run derby    makePitch, pitchPosition, resolveSwing, simulateBattedBall, DerbyGame, derbyBot
//   4. field goals       FieldGoalGame on top of shared/quests/kick.ts (no duplicated physics), doinks, bot
//   5. time trials       TrialCourse, courseFromTrialObjective, validateRun (ghost + time plausibility)
//   6. scavenger hunt    buildClue (name masking), generateHunt, ScavengerHunt, proximity, hint ladder, daily seed
//   7. tunnel dash       TunnelGraph, shortest paths, generateDash, TunnelDash, FogOfWar, glow sticks
//   8. leaderboards      C2SMini / S2CMini, parseC2SMini, insertMiniEntry, validateSubmission
//
// CONVENTIONS: every game core has `update(dt)` (seconds) returning a REUSED array of events for the
// presenter (sfx / juice), a `done` flag and `result()`. All randomness comes from the seed.
// ============================================================================================
import type { Fact, FactFile, FactPlace, TunnelFile, TunnelNode, XZ, ZoneId } from './types.ts';
import type { GoalGeometry, Medal, MedalTimes, QuestObjective, TrialCheckpoint, Wind } from './quests/types.ts';
import { KICK, judgeKick, kickAtDistance, kickPosition, simulateKick, type KickFlight, type KickOutcome } from './quests/kick.ts';
import { hashSeed, mulberry32, type Rng } from './quests/rng.ts';
import { decodeGhost, ghostCheckpointTimes, GHOST_LIMITS, medalFor, type Checkpoint3, type Ghost } from './replay.ts';

export { hashSeed, mulberry32, medalFor };
export type { Rng, Medal, MedalTimes };

// ============================================================================================
// 1. COMMON
// ============================================================================================
export type ActivityId = 'free-throw' | 'home-run-derby' | 'field-goal' | 'swing-trial' | 'scavenger-hunt' | 'tunnel-dash';
export const ACTIVITY_IDS: readonly ActivityId[] = ['free-throw', 'home-run-derby', 'field-goal', 'swing-trial', 'scavenger-hunt', 'tunnel-dash'];

export interface ActivityInfo {
  id: ActivityId;
  title: string;
  blurb: string;
  /** Three short rule lines for the pre-game card. */
  rules: [string, string, string];
  where: { zone: ZoneId; landmarkId?: string; label: string };
  players: 'solo' | 'solo + ghosts';
  /** Typical length of one round, minutes. */
  estMinutes: [number, number];
  scoreKind: 'points' | 'time';
  /** Point thresholds (scoreKind 'points'); time games take MedalTimes from the course. */
  medalPoints?: { gold: number; silver: number; bronze: number };
  /** Cosmetic reward ids handed to host.reward() the first time each medal is earned. Never gates anything. */
  rewards: Partial<Record<Medal, string>>;
}

/** The catalogue the quest board lists. Titles and wording are original. */
export const ACTIVITIES: readonly ActivityInfo[] = [
  {
    id: 'free-throw', title: 'Pauley Free-Throw Shootout',
    blurb: 'Sixty seconds, one rack of balls. String makes together to heat up, then keep it going while the spot starts moving.',
    rules: ['Drag back and release (or hold Space) to shoot', 'Three makes in a row doubles your points', 'The aim line fades as your streak grows'],
    where: { zone: 'ucla', landmarkId: 'pauley-pavilion', label: 'Pauley Pavilion' }, players: 'solo', estMinutes: [1, 1.5], scoreKind: 'points',
    medalPoints: { gold: 90, silver: 55, bronze: 25 },
    rewards: { gold: 'mini-ft-gold-net-trail', silver: 'mini-ft-title-sharpshooter', bronze: 'mini-ft-wristband' },
  },
  {
    id: 'home-run-derby', title: 'Jackie Robinson Home-Run Derby',
    blurb: 'Ten pitches from the machine. Time the swing, find the ball, and send it over the wall at Steele Field.',
    rules: ['Move the bat ring onto the ball, swing as it arrives', 'Early pulls it left, late pushes it right', 'Clear the wall for a home run; 455 ft is a moonshot'],
    where: { zone: 'jrs', landmarkId: 'jackie-robinson-stadium', label: 'Jackie Robinson Stadium' }, players: 'solo', estMinutes: [1.5, 2.5], scoreKind: 'points',
    medalPoints: { gold: 1800, silver: 900, bronze: 350 },
    rewards: { gold: 'mini-hr-comet-trail', silver: 'mini-hr-title-slugger', bronze: 'mini-hr-batting-cap' },
  },
  {
    id: 'field-goal', title: 'Rose Bowl Field Goal Challenge',
    blurb: 'Five kicks, each one further back, in whatever wind Pasadena has today. The last one counts double.',
    rules: ['Aim into the wind, then stop the power meter', 'Stop the swinging needle in the middle for a straight kick', 'Kick five is the pressure kick: double points'],
    where: { zone: 'rosebowl', landmarkId: 'rose-bowl', label: 'Rose Bowl' }, players: 'solo', estMinutes: [1, 2], scoreKind: 'points',
    medalPoints: { gold: 1600, silver: 1000, bronze: 450 },
    rewards: { gold: 'mini-fg-golden-tee', silver: 'mini-fg-title-ice-cold', bronze: 'mini-fg-kicking-sock' },
  },
  {
    id: 'swing-trial', title: 'Swing Ghost Race',
    blurb: 'One fixed hoop course against the clock, your own ghost, or the fastest ghost on the board. (A new random course every run: the Hoop Dash quest.)',
    rules: ['Pass every ring in order', 'Splits show how far ahead or behind the ghost you are', 'Beat the medal times; your best run becomes your ghost'],
    where: { zone: 'ucla', label: 'Featured course across campus' }, players: 'solo + ghosts', estMinutes: [1, 3], scoreKind: 'time',
    rewards: { gold: 'mini-trial-ghost-line', silver: 'mini-trial-title-pacesetter', bronze: 'mini-trial-goggles' },
  },
  {
    id: 'scavenger-hunt', title: 'Fun-Fact Scavenger Hunt',
    blurb: 'Riddles built from verified campus facts. Work out the place, get there, read the plaque. Everyone gets the same daily hunt.',
    rules: ['Each clue describes a place without naming it', 'The meter warms up as you get closer', 'Hints cost points: area, then compass, then the name'],
    where: { zone: 'ucla', label: 'Campus-wide' }, players: 'solo', estMinutes: [2, 15], scoreKind: 'points',
    medalPoints: { gold: 0.85, silver: 0.6, bronze: 0.3 },   // fraction of the maximum (depends on the chain length)
    rewards: { gold: 'mini-hunt-lantern', silver: 'mini-hunt-title-fact-finder', bronze: 'mini-hunt-magnifier' },
  },
  {
    id: 'tunnel-dash', title: 'Tunnel Maze Dash',
    blurb: 'Dropped at a random hatch with a blank map. Find the stamp chambers and the way out before par. Glow sticks help.',
    rules: ['The map only shows tunnels you have seen', 'Drop glow sticks to mark where you have been', 'Lights Out: tiny lamp, bigger par, same exit'],
    where: { zone: 'ucla', label: 'Under campus (imagined tunnels)' }, players: 'solo + ghosts', estMinutes: [1, 3], scoreKind: 'time',
    rewards: { gold: 'mini-dash-glow-trail', silver: 'mini-dash-title-pathfinder', bronze: 'mini-dash-headlamp' },
  },
];

export function getActivity(id: ActivityId): ActivityInfo {
  const a = ACTIVITIES.find((x) => x.id === id);
  if (!a) throw new Error(`unknown activity ${id}`);
  return a;
}

export interface ResultStat { label: string; value: string }
/** What every minigame hands to the common results screen. */
export interface MiniResult {
  activityId: ActivityId;
  /** Leaderboard key: the activity id, or `${activityId}:${courseId}` for time games. */
  boardId: string;
  scoreKind: 'points' | 'time';
  /** Points (higher is better) for point games; for time games the run time in ms (lower is better). */
  score: number;
  medal: Medal | null;
  /** False when the round was abandoned or the run was not finished (nothing is submitted then). */
  completed: boolean;
  stats: ResultStat[];
  /** Encoded ghost of the run (time games). */
  ghost?: string;
  seed: number;
}

export function pointsMedal(score: number, t: { gold: number; silver: number; bronze: number }): Medal | null {
  if (!Number.isFinite(score)) return null;
  return score >= t.gold ? 'gold' : score >= t.silver ? 'silver' : score >= t.bronze ? 'bronze' : null;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clampFin = (v: number, lo: number, hi: number, fallback = lo): number => (Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
/** Standard normal from two uniforms (Box-Muller). */
export function gaussian(rng: Rng): number {
  const u = Math.max(1e-9, rng()), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export const M_TO_FT = 3.28084;

/** Event list handed to the presenter: reused between updates, delivered exactly once. */
class Outbox<T> {
  private readonly list: T[] = [];
  private delivered = 0;
  push(e: T): void { this.list.push(e); }
  /** Start of update(): forget what the previous update returned. */
  begin(): T[] { if (this.delivered > 0) this.list.splice(0, this.delivered); this.delivered = 0; return this.list; }
  end(): T[] { this.delivered = this.list.length; return this.list; }
}

// ============================================================================================
// 2. FREE THROWS
// Court frame: hoop centre at x = 0, z = 0, rim plane at y = RIM_Y; the backboard is at z < 0 and the
// shooter stands at z > 0. Metres, seconds.
// ============================================================================================
export const HOOP = {
  rimY: 3.05,
  rimRadius: 0.235,         // centre of the ring tube (a touch generous)
  tube: 0.011,
  ballRadius: 0.115,
  boardZ: -0.38,            // front face of the backboard
  boardHalfW: 0.915,
  boardBottom: 2.9,
  boardTop: 3.97,
  gravity: 9.81,
  releaseHeight: 2.15,
  elevationDeg: 53,
  rimRestitution: 0.52,
  boardRestitution: 0.62,
  floorRestitution: 0.6,
  /** Fraction of the shooter's sideways speed the ball inherits ('on the move' phase). */
  inherit: 0.12,
  /** Radians of yaw at aim = +-1. */
  maxAim: 0.085,
  /** Launch speed = ideal speed for the spot * (powerLo + power * powerSpan): power 0.5 is the pure swish. */
  powerLo: 0.87,
  powerSpan: 0.26,
} as const;

export interface ShotSpot { x: number; z: number; /** sideways speed of the shooter, m/s (+x) */ vx?: number; label?: string }
export type ShotEventKind = 'rim' | 'board' | 'made' | 'floor';
export interface ShotEvent { t: number; kind: ShotEventKind; x: number; y: number; z: number; /** impact speed along the normal, m/s */ hard: number }
export interface ShotSim {
  made: boolean;
  /** Made without touching rim or board. */
  swish: boolean;
  rimHits: number;
  boardHits: number;
  events: ShotEvent[];
  /** Seconds from release to the make, or to the first floor contact for a miss. */
  resolveT: number;
  /** x,y,z triples sampled at SHOT_PATH_HZ until `duration`. */
  path: Float32Array;
  duration: number;
  /** Highest total mechanical energy per unit mass seen after release divided by the initial one (<= 1 + eps). */
  energyRatio: number;
}
export const SHOT_PATH_HZ = 60;

/** A spot with finite, bounded numbers (junk input never reaches the integrator). Allocates: not for per-frame use. */
function cleanSpot(spot: ShotSpot): ShotSpot {
  const x = clampFin(spot.x, -40, 40, 0), z = clampFin(spot.z, -40, 40, 0), vx = clampFin(spot.vx ?? 0, -15, 15, 0);
  return x === spot.x && z === spot.z && vx === (spot.vx ?? 0) ? spot : { x, z, vx };
}

/** Launch speed that swishes from a stationary spot at the fixed elevation (closed form, no drag). */
export function idealShotSpeed(spot: ShotSpot): number {
  const d = Math.max(0.6, Math.hypot(clampFin(spot.x, -40, 40, 0), clampFin(spot.z, -40, 40, 0)));
  const th = (HOOP.elevationDeg * Math.PI) / 180;
  const h = HOOP.rimY - HOOP.releaseHeight;
  const denom = 2 * Math.cos(th) ** 2 * (d * Math.tan(th) - h);
  return Math.sqrt((HOOP.gravity * d * d) / Math.max(1e-6, denom));
}

/** Initial ball velocity for an input. power 0..1, aim -1..1 (positive = to the shooter's right). */
export function shotVelocity(spot: ShotSpot, power: number, aim: number): [number, number, number] {
  const p = clampFin(power, 0, 1, 0.5), a = clampFin(aim, -1, 1, 0);
  const sx = clampFin(spot.x, -40, 40, 0), sz = clampFin(spot.z, -40, 40, 0), svx = clampFin(spot.vx ?? 0, -15, 15, 0);
  const speed = idealShotSpeed(spot) * (HOOP.powerLo + HOOP.powerSpan * p);
  const th = (HOOP.elevationDeg * Math.PI) / 180;
  const d = Math.hypot(sx, sz);
  // unit vector toward the hoop (straight ahead, -z, when standing exactly under it), rotated by the aim yaw
  // (right of the shooter = clockwise seen from above)
  const ux = d > 1e-6 ? -sx / d : 0, uz = d > 1e-6 ? -sz / d : -1;
  const yaw = a * HOOP.maxAim;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const dx = ux * c - uz * s, dz = ux * s + uz * c;
  const h = speed * Math.cos(th);
  return [dx * h + svx * HOOP.inherit, speed * Math.sin(th), dz * h];
}

/** The input that sends the ball through the middle of the ring, accounting for the shooter's motion. */
export function idealShotInput(spot: ShotSpot): { power: number; aim: number } {
  spot = cleanSpot(spot);
  if (Math.hypot(spot.x, spot.z) < 1e-6) return { power: 0.5, aim: 0 };
  const th = (HOOP.elevationDeg * Math.PI) / 180;
  const h = HOOP.rimY - HOOP.releaseHeight;
  const ix = (spot.vx ?? 0) * HOOP.inherit;
  const base = idealShotSpeed(spot);
  // unknown flight time T: horizontal speed u(T) = |D / T - inherited|, and the ball must be at rim height at T
  const f = (T: number): number => Math.hypot(-spot.x / T - ix, -spot.z / T) * Math.tan(th) * T - 0.5 * HOOP.gravity * T * T - h;
  let lo = 0.25, hi = 3.5;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
  const T = (lo + hi) / 2;
  const ax = -spot.x / T - ix, az = -spot.z / T;
  const s = Math.hypot(ax, az) / Math.cos(th);
  const d = Math.max(1e-6, Math.hypot(spot.x, spot.z));
  const ux = -spot.x / d, uz = -spot.z / d;
  // signed angle from u to a (same rotation sense as shotVelocity)
  const yaw = Math.atan2(ux * az - uz * ax, ux * ax + uz * az);
  return { power: clamp((s / base - HOOP.powerLo) / HOOP.powerSpan, 0, 1), aim: clamp(yaw / HOOP.maxAim, -1, 1) };
}

/**
 * Ball flight from a spot: gravity, sphere vs ring (torus approximated by its centre circle + tube radius),
 * sphere vs backboard rectangle, floor. Fixed 1/240 s steps; deterministic.
 */
export function simulateShot(spot: ShotSpot, power: number, aim: number, maxT = 4.5): ShotSim {
  const H = HOOP;
  spot = cleanSpot(spot);
  const [vx0, vy0, vz0] = shotVelocity(spot, power, aim);
  let x = spot.x, y: number = H.releaseHeight, z = spot.z;
  let vx = vx0, vy = vy0, vz = vz0;
  const dt = 1 / 240;
  const every = 240 / SHOT_PATH_HZ;
  const e0 = 0.5 * (vx * vx + vy * vy + vz * vz) + H.gravity * y;
  let eMax = e0;
  const pts: number[] = [x, y, z];
  const events: ShotEvent[] = [];
  let made = false, rimHits = 0, boardHits = 0, resolveT = -1, floorHits = 0;
  const touch = H.ballRadius + H.tube;
  let t = 0, step = 0;
  const endAfterResolve = 0.9;
  while (t < maxT) {
    const py = y, pz = z;
    vy -= H.gravity * dt;
    x += vx * dt; y += vy * dt; z += vz * dt;
    t += dt; step++;

    // backboard (front face only; the ball always approaches from z > boardZ)
    const face = H.boardZ + H.ballRadius;
    if (vz < 0 && pz >= face && z < face && Math.abs(x) <= H.boardHalfW + H.ballRadius * 0.5 && y >= H.boardBottom - H.ballRadius * 0.5 && y <= H.boardTop + H.ballRadius * 0.5) {
      z = face;
      events.push({ t, kind: 'board', x, y, z, hard: -vz });
      vz = -vz * H.boardRestitution;
      vx *= 0.94; vy *= 0.97;
      boardHits++;
    }
    // ...and its back, for a ball that dropped behind it
    const rear = H.boardZ - 0.04 - H.ballRadius;
    if (vz > 0 && pz <= rear && z > rear && Math.abs(x) <= H.boardHalfW + H.ballRadius * 0.5 && y >= H.boardBottom - H.ballRadius * 0.5 && y <= H.boardTop + H.ballRadius * 0.5) {
      z = rear;
      events.push({ t, kind: 'board', x, y, z, hard: vz });
      vz = -vz * H.boardRestitution;
      boardHits++;
    }

    // ring
    if (!made || y > H.rimY - 0.3) {
      const hl = Math.hypot(x, z);
      if (hl > 1e-6) {
        const rx = (x / hl) * H.rimRadius, rz = (z / hl) * H.rimRadius;
        let nx = x - rx, ny = y - H.rimY, nz = z - rz;
        const dist = Math.hypot(nx, ny, nz);
        if (dist < touch && dist > 1e-6) {
          nx /= dist; ny /= dist; nz /= dist;
          const vn = vx * nx + vy * ny + vz * nz;
          if (vn < 0) {
            const j = -(1 + H.rimRestitution) * vn;
            vx += j * nx; vy += j * ny; vz += j * nz;
            // a little tangential loss (grip of the rim)
            vx *= 0.985; vz *= 0.985;
            if (events.length === 0 || events[events.length - 1]!.kind !== 'rim' || t - events[events.length - 1]!.t > 0.05) {
              events.push({ t, kind: 'rim', x, y, z, hard: -vn });
              rimHits++;
            }
          }
          const push = touch - dist;
          x += nx * push; y += ny * push; z += nz * push;
        }
      }
    }

    // through the ring, moving down
    if (!made && py >= H.rimY && y < H.rimY && vy < 0 && Math.hypot(x, z) < H.rimRadius - H.tube) {
      made = true;
      resolveT = t;
      events.push({ t, kind: 'made', x, y, z, hard: -vy });
      // the net: most of the sideways motion is absorbed
      vx *= 0.25; vz *= 0.25; vy *= 0.75;
    }

    // floor
    if (y < H.ballRadius && vy < 0) {
      y = H.ballRadius;
      events.push({ t, kind: 'floor', x, y, z, hard: -vy });
      vy = -vy * H.floorRestitution; vx *= 0.8; vz *= 0.8;
      floorHits++;
      if (resolveT < 0) resolveT = t;
    }

    const e = 0.5 * (vx * vx + vy * vy + vz * vz) + H.gravity * y;
    if (e > eMax) eMax = e;
    if (step % every === 0) pts.push(x, y, z);
    if (resolveT >= 0 && (t > resolveT + endAfterResolve || floorHits >= 3)) break;
  }
  if (resolveT < 0) resolveT = t;
  return { made, swish: made && rimHits === 0 && boardHits === 0, rimHits, boardHits, events, resolveT, path: new Float32Array(pts), duration: t, energyRatio: eMax / e0 };
}

/** Points on the launch arc for the aim preview (no collisions): fills `out` with up to n xyz triples, returns the count. */
export function shotPreview(spot: ShotSpot, power: number, aim: number, out: Float32Array, fraction = 1): number {
  const [vx, vy, vz] = shotVelocity(spot, power, aim);
  const ox = clampFin(spot.x, -40, 40, 0), oz = clampFin(spot.z, -40, 40, 0);
  const h = HOOP.rimY - HOOP.releaseHeight;
  const disc = vy * vy - 2 * HOOP.gravity * h;
  // until the rim plane on the way down, or until the apex when the shot is too weak to get there
  const T = (disc > 0 ? (vy + Math.sqrt(disc)) / HOOP.gravity : vy / HOOP.gravity) * clamp(fraction, 0, 1);
  const n = Math.floor(out.length / 3);
  for (let i = 0; i < n; i++) {
    const t = (T * i) / Math.max(1, n - 1);
    out[i * 3] = ox + vx * t; out[i * 3 + 1] = HOOP.releaseHeight + vy * t - 0.5 * HOOP.gravity * t * t; out[i * 3 + 2] = oz + vz * t;
  }
  return n;
}

export const FREE_THROW = {
  durationS: 60,
  cooldownS: 0.7,
  phaseS: 20,
  /** Streak (consecutive makes) needed for each multiplier tier. */
  heatAt: 3, fireAt: 6,
  spots: [
    { x: 0, z: 4.19, label: 'Free-throw line' },
    { x: -2.9, z: 3.6, label: 'Left elbow' }, { x: 2.9, z: 3.6, label: 'Right elbow' },
    { x: -4.6, z: 1.6, label: 'Left wing' }, { x: 4.6, z: 1.6, label: 'Right wing' },
    { x: 0, z: 6.4, label: 'Top of the arc' },
  ] as readonly ShotSpot[],
  /** Spots at least this far out are worth 3. */
  longRange: 5.8,
  slideZ: 4.6, slideAmp: 2.3, slidePeriodS: 7,
} as const;

export type FreeThrowPhase = 'line' | 'spots' | 'moving';
export const FREE_THROW_PHASE_LABEL: Record<FreeThrowPhase, string> = { line: 'Round 1: the line', spots: 'Round 2: spot up', moving: 'Round 3: on the move' };
export type HeatLevel = 0 | 1 | 2;
export const HEAT_LABEL = ['', 'Heating up', 'On fire'] as const;
export function heatLevel(streak: number): HeatLevel { return streak >= FREE_THROW.fireAt ? 2 : streak >= FREE_THROW.heatAt ? 1 : 0; }
/** How much of the aim arc is drawn at a given streak (1 = to the rim, shrinking to a stub). */
export function previewFraction(streak: number): number { return clamp(1 - 0.17 * Math.max(0, streak - 1), 0.15, 1); }

export type FreeThrowEvent =
  | { kind: 'phase'; phase: FreeThrowPhase }
  | { kind: 'shot'; id: number; sim: ShotSim; spot: ShotSpot }
  | { kind: 'bounce'; id: number; what: 'rim' | 'board' | 'floor'; hard: number }
  | { kind: 'made'; id: number; points: number; swish: boolean; streak: number; heat: HeatLevel; heatChanged: boolean }
  | { kind: 'miss'; id: number; streakLost: number }
  | { kind: 'countdown'; secondsLeft: number }
  | { kind: 'buzzer' };

interface PendingShot { id: number; sim: ShotSim; firedAt: number; next: number; long: boolean; settled: boolean }

export class FreeThrowGame {
  readonly seed: number;
  private readonly rng: Rng;
  t = 0;
  score = 0; shots = 0; made = 0; streak = 0; bestStreak = 0; swishes = 0;
  cooldown = 0;
  phase: FreeThrowPhase = 'line';
  /** Current spot (mutated in place during the moving phase). */
  readonly spot: ShotSpot = { x: 0, z: 4.19, vx: 0, label: 'Free-throw line' };
  private spotIndex = 0;
  private readonly pending: PendingShot[] = [];
  private readonly events = new Outbox<FreeThrowEvent>();
  private nextId = 1;
  private lastWhole: number = FREE_THROW.durationS;
  private buzzed = false;
  started = false;

  constructor(seed: number) { this.seed = seed >>> 0; this.rng = mulberry32(this.seed ^ 0x51ed270b); }

  get timeLeft(): number { return Math.max(0, FREE_THROW.durationS - this.t); }
  get canShoot(): boolean { return this.started && this.t < FREE_THROW.durationS && this.cooldown <= 0; }
  /** True once the clock has run out AND every ball in the air has landed (buzzer beaters count). */
  get done(): boolean { return this.buzzed && this.pending.length === 0; }
  get heat(): HeatLevel { return heatLevel(this.streak); }
  get multiplier(): number { return 1 + this.heat; }
  get accuracy(): number { return this.shots > 0 ? this.made / this.shots : 0; }
  get inFlight(): number { return this.pending.length; }

  start(): void {
    if (!this.started) { this.started = true; this.events.push({ kind: 'phase', phase: 'line' }); }
  }

  private placeSpot(): void {
    if (this.phase === 'line') { this.spot.x = 0; this.spot.z = FREE_THROW.spots[0]!.z; this.spot.vx = 0; this.spot.label = FREE_THROW.spots[0]!.label; }
    else if (this.phase === 'spots') {
      let i = this.spotIndex;
      while (i === this.spotIndex) i = 1 + Math.min(FREE_THROW.spots.length - 2, Math.floor(this.rng() * (FREE_THROW.spots.length - 1)));
      this.spotIndex = i;
      const s = FREE_THROW.spots[i]!;
      this.spot.x = s.x; this.spot.z = s.z; this.spot.vx = 0; this.spot.label = s.label;
    }
  }

  private slide(): void {
    const w = (2 * Math.PI) / FREE_THROW.slidePeriodS;
    const tt = this.t - 2 * FREE_THROW.phaseS;
    this.spot.x = FREE_THROW.slideAmp * Math.sin(w * tt);
    this.spot.vx = FREE_THROW.slideAmp * w * Math.cos(w * tt);
    this.spot.z = FREE_THROW.slideZ;
    this.spot.label = 'On the move';
  }

  /** Releases a ball. Returns the flight (for the presenter) or null while cooling down / after the buzzer. */
  shoot(power: number, aim: number): ShotSim | null {
    if (!this.canShoot) return null;
    const sim = simulateShot(this.spot, power, aim);
    const id = this.nextId++;
    this.shots++;
    this.cooldown = FREE_THROW.cooldownS;
    const long = Math.hypot(this.spot.x, this.spot.z) >= FREE_THROW.longRange;
    this.pending.push({ id, sim, firedAt: this.t, next: 0, long, settled: false });
    this.events.push({ kind: 'shot', id, sim, spot: { x: this.spot.x, z: this.spot.z, vx: this.spot.vx } });
    if (this.phase === 'spots') this.placeSpot();
    return sim;
  }

  /** Advances the clock. The returned array is reused: read it before the next call. */
  update(dt: number): FreeThrowEvent[] {
    // events queued by shoot()/start() since the last update are delivered now and dropped on the next call
    const ev = this.events.begin();
    if (!this.started || !(dt > 0) || !Number.isFinite(dt)) return this.events.end();
    dt = Math.min(dt, 0.25);
    this.t += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (!this.buzzed) {
      const phase: FreeThrowPhase = this.t < FREE_THROW.phaseS ? 'line' : this.t < 2 * FREE_THROW.phaseS ? 'spots' : 'moving';
      if (phase !== this.phase) { this.phase = phase; this.placeSpot(); ev.push({ kind: 'phase', phase }); }
      if (this.phase === 'moving') this.slide();
      const whole = Math.ceil(this.timeLeft);
      if (whole !== this.lastWhole) { this.lastWhole = whole; if (whole > 0 && whole <= 5) ev.push({ kind: 'countdown', secondsLeft: whole }); }
      if (this.t >= FREE_THROW.durationS) { this.buzzed = true; ev.push({ kind: 'buzzer' }); }
    }
    for (let i = 0; i < this.pending.length; i++) {
      const p = this.pending[i]!;
      const age = this.t - p.firedAt;
      while (p.next < p.sim.events.length && p.sim.events[p.next]!.t <= age) {
        const e = p.sim.events[p.next++]!;
        if (e.kind !== 'made') ev.push({ kind: 'bounce', id: p.id, what: e.kind, hard: e.hard });
      }
      if (!p.settled && age >= p.sim.resolveT) {
        p.settled = true;
        if (p.sim.made) {
          const before = this.heat;
          this.streak++; this.made++;
          if (p.sim.swish) this.swishes++;
          if (this.streak > this.bestStreak) this.bestStreak = this.streak;
          const heat = this.heat;
          const points = ((p.long ? 3 : 2) + (p.sim.swish ? 1 : 0)) * (1 + heat);
          this.score += points;
          ev.push({ kind: 'made', id: p.id, points, swish: p.sim.swish, streak: this.streak, heat, heatChanged: heat !== before });
        } else {
          ev.push({ kind: 'miss', id: p.id, streakLost: this.streak });
          this.streak = 0;
        }
      }
      if (p.settled && age >= p.sim.duration) { this.pending.splice(i, 1); i--; }
    }
    return this.events.end();
  }

  result(completed = this.done): MiniResult {
    const info = getActivity('free-throw');
    return {
      activityId: 'free-throw', boardId: 'free-throw', scoreKind: 'points', score: this.score, completed, seed: this.seed,
      medal: completed ? pointsMedal(this.score, info.medalPoints!) : null,
      stats: [
        { label: 'Made', value: `${this.made} / ${this.shots}` },
        { label: 'Accuracy', value: `${Math.round(this.accuracy * 100)}%` },
        { label: 'Best streak', value: String(this.bestStreak) },
        { label: 'Swishes', value: String(this.swishes) },
      ],
    };
  }
}

/** Upper bound on a free-throw score (server sanity check): every possible shot a long swish while on fire. */
export const FREE_THROW_MAX_SCORE = Math.ceil(FREE_THROW.durationS / FREE_THROW.cooldownS + 1) * 12;

export interface BotSkill { /** 0 = button masher, 1 = near perfect */ level: number }
const skillSd = (skill: number, worst: number, best: number): number => lerp(worst, best, clamp(skill, 0, 1));

/**
 * Autoplay for the shootout: call every frame; returns an input when the bot wants to shoot.
 * Aiming noise and the pause between shots shrink with skill.
 */
export function freeThrowBot(game: FreeThrowGame, skill: number, rng: Rng, state: { wait: number }, dt: number): { power: number; aim: number } | null {
  state.wait -= dt;
  if (!game.canShoot || state.wait > 0) return null;
  state.wait = lerp(1.5, 0.75, clamp(skill, 0, 1)) + rng() * 0.2;
  const ideal = idealShotInput(game.spot);
  return {
    power: clamp(ideal.power + gaussian(rng) * skillSd(skill, 0.2, 0.02), 0, 1),
    aim: clamp(ideal.aim + gaussian(rng) * skillSd(skill, 0.7, 0.07), -1, 1),
  };
}

// ============================================================================================
// 3. HOME-RUN DERBY
// Field frame: home plate at the origin, +z toward centre field, +x toward right field, y up.
// The presenter maps this to the world with (home, facing) from world/jrs-site.json.
// ============================================================================================
export interface BallparkDims {
  /** Wall distance down the lines and to dead centre, metres. */
  foulLineM: number;
  centerFieldM: number;
  wallHeightM: number;
}
export const DEFAULT_BALLPARK: BallparkDims = { foulLineM: 101.5, centerFieldM: 121.6, wallHeightM: 2.6 };

/** Shape of client/public/world/jrs-site.json that the derby reads (extra fields are ignored). */
export interface BallparkSite {
  home: XZ; facing: number; centerField?: XZ;
  centerFieldDistanceM?: number; foulLineLeftM?: number; foulLineRightM?: number;
}
export function ballparkFromSite(site: BallparkSite | null | undefined, wallHeightM = DEFAULT_BALLPARK.wallHeightM): BallparkDims {
  if (!site) return { ...DEFAULT_BALLPARK, wallHeightM };
  const cf = site.centerFieldDistanceM ?? (site.centerField ? Math.hypot(site.centerField[0] - site.home[0], site.centerField[1] - site.home[1]) : NaN);
  const fl = Math.min(site.foulLineLeftM ?? Infinity, site.foulLineRightM ?? Infinity);
  return {
    centerFieldM: clampFin(cf, 90, 135, DEFAULT_BALLPARK.centerFieldM),
    foulLineM: clampFin(fl, 85, 115, DEFAULT_BALLPARK.foulLineM),
    wallHeightM: clampFin(wallHeightM, 1, 12, DEFAULT_BALLPARK.wallHeightM),
  };
}

export const DERBY = {
  pitches: 10,
  moundM: 18.44,
  releaseHeight: 1.75,
  zone: { halfW: 0.3, low: 0.55, high: 1.15 },
  /** Seconds either side of the ball reaching the plate in which the bat can touch it. */
  timingWindowS: 0.105,
  /** Metres between the bat's sweet spot and the ball beyond which it is a whiff. */
  reachM: 0.26,
  gravity: 9.81,
  /** Quadratic drag coefficient k in a = -k |v| v (1/m). */
  drag: 0.0041,
  contactHeight: 0.9,
  moonshotM: 138.7,          // 455 ft
  fairDeg: 45,
  windupS: 1.6,
  resultS: 1.3,
  maxFlightShownS: 6.5,
} as const;

/** Original pitch names (no real-league terminology needed to read them). */
export type PitchType = 'floater' | 'heater' | 'dipper' | 'sidewinder' | 'wobbler';
export const PITCH_LABEL: Record<PitchType, string> = { floater: 'Floater', heater: 'Heater', dipper: 'Dipper', sidewinder: 'Sidewinder', wobbler: 'Wobbler' };
export interface Pitch {
  type: PitchType;
  /** Seconds from release to the plate. */
  T: number;
  speed: number;
  /** Where it crosses the plate (x right, y up). */
  cx: number; cy: number;
  /** Late movement in metres (already included in cx, cy). */
  bx: number; by: number;
  /** Extra lob height at mid-flight. */
  arc: number;
  /** 0..1 */
  difficulty: number;
}

const PITCH_BOOK: Record<PitchType, { speed: number; arc: number; bx: number; by: number; diff: number }> = {
  floater: { speed: 21, arc: 1.1, bx: 0, by: 0, diff: 0.1 },
  heater: { speed: 37, arc: 0.12, bx: 0.04, by: 0.03, diff: 0.45 },
  dipper: { speed: 30, arc: 0.3, bx: 0.05, by: -0.34, diff: 0.6 },
  sidewinder: { speed: 31, arc: 0.25, bx: 0.36, by: -0.06, diff: 0.7 },
  wobbler: { speed: 25, arc: 0.5, bx: 0.26, by: 0.26, diff: 0.85 },
};
/** Pitch type per pitch number: easy start, everything by the end. */
const PITCH_ORDER: PitchType[][] = [
  ['floater'], ['floater', 'heater'], ['heater'], ['floater', 'dipper'], ['heater', 'dipper'],
  ['sidewinder'], ['dipper', 'sidewinder'], ['heater', 'wobbler'], ['sidewinder', 'wobbler'], ['heater', 'dipper', 'sidewinder', 'wobbler'],
];

export function makePitch(index: number, rng: Rng): Pitch {
  const opts = PITCH_ORDER[clamp(Math.floor(index), 0, PITCH_ORDER.length - 1)]!;
  const type = opts[Math.min(opts.length - 1, Math.floor(rng() * opts.length))]!;
  const b = PITCH_BOOK[type];
  const speed = b.speed * (0.96 + rng() * 0.08);
  const sign = rng() < 0.5 ? -1 : 1;
  const z = DERBY.zone;
  const wob = type === 'wobbler';
  return {
    type, speed, T: DERBY.moundM / speed,
    cx: (rng() * 2 - 1) * z.halfW * 0.85, cy: lerp(z.low + 0.05, z.high - 0.05, rng()),
    bx: b.bx * sign * (wob ? rng() * 2 - 1 : 1), by: wob ? b.by * (rng() * 2 - 1) : b.by,
    arc: b.arc, difficulty: b.diff,
  };
}

/** Ball position during the pitch, field frame. u = t / T may exceed 1 (the ball carries on past the plate). */
export function pitchPosition(p: Pitch, t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const u = Math.max(0, t / p.T);
  const late = u * u * u;                                  // the break arrives late
  const sx = p.cx - p.bx, sy = p.cy - p.by;                // where it would cross without the break
  out[0] = sx * u + p.bx * late;
  out[1] = lerp(DERBY.releaseHeight, sy, u) + p.by * late + p.arc * 4 * u * (1 - u);
  out[2] = DERBY.moundM * (1 - u);
  return out;
}

/** Where the ball LOOKS like it will cross at time t (straight-line read; a breaking pitch moves it late). */
export function pitchRead(p: Pitch, t: number): { x: number; y: number } {
  const u = clamp(t / p.T, 0, 1);
  const late = u * u * u;
  return { x: p.cx - p.bx * (1 - late), y: p.cy - p.by * (1 - late) };
}

export type SwingKind = 'whiff' | 'foul' | 'in-play' | 'home-run' | 'take';
export interface Contact {
  /** 0..1 */
  quality: number;
  /** Seconds: negative = early. */
  timing: number;
  /** Metres between bat and ball at the plate. */
  miss: number;
  exitSpeed: number;
  launchDeg: number;
  /** Degrees from dead centre, negative = toward left field. */
  sprayDeg: number;
}

/**
 * Bat meets ball. `swingT` is seconds after the pitch was released; the bat's sweet spot is at (batX, batY)
 * in the plate plane. Returns null for a whiff. Early swings pull the ball to left field, late ones push it right;
 * swinging under the ball lifts it, over it drives it into the ground.
 */
export function resolveSwing(p: Pitch, swingT: number, batX: number, batY: number): Contact | null {
  if (![swingT, batX, batY].every(Number.isFinite)) return null;
  const timing = swingT - p.T;
  const miss = Math.hypot(batX - p.cx, batY - p.cy);
  if (Math.abs(timing) > DERBY.timingWindowS || miss > DERBY.reachM) return null;
  const qt = 1 - (timing / DERBY.timingWindowS) ** 2;
  const qa = 1 - (miss / DERBY.reachM) ** 2;
  return contactFromQuality(qt * qa, timing, miss, p.speed, p.cy - batY);
}

/** The batted-ball parameters for a given contact quality (exposed for tests and tuning). */
export function contactFromQuality(quality: number, timing = 0, miss = 0, pitchSpeed = 30, under = 0): Contact {
  const q = clampFin(quality, 0, 1, 0);
  return {
    quality: q, timing, miss,
    exitSpeed: 17 + (32 + 0.12 * pitchSpeed) * Math.pow(q, 0.85),
    launchDeg: clamp(29 + (under / DERBY.reachM) * 30, -12, 62),
    sprayDeg: clamp((timing / DERBY.timingWindowS) * 58, -70, 70),
  };
}

/** Wall distance in the direction `sprayDeg` (shortest down the lines, deepest in centre). */
export function wallDistance(dims: BallparkDims, sprayDeg: number): number {
  const k = clamp(Math.abs(sprayDeg) / DERBY.fairDeg, 0, 1);
  return dims.centerFieldM - (dims.centerFieldM - dims.foulLineM) * Math.pow(k, 1.6);
}

export interface BattedBall {
  kind: 'foul' | 'in-play' | 'home-run';
  contact: Contact;
  /** Where it first comes down (field frame), metres, and the distance from home in metres / feet. */
  landX: number; landZ: number;
  distanceM: number; distanceFt: number;
  apexM: number;
  hangTime: number;
  /** Height above the top of the wall as it passes over (negative = hit the wall / fell short). */
  wallClearM: number;
  moonshot: boolean;
  /** x,y,z triples at DERBY_PATH_HZ. A ball that hits the wall stops there and drops. */
  path: Float32Array;
}
export const DERBY_PATH_HZ = 30;

/** Flight with quadratic drag, fixed 1/120 s steps. */
export function simulateBattedBall(c: Contact, dims: BallparkDims = DEFAULT_BALLPARK): BattedBall {
  const el = (c.launchDeg * Math.PI) / 180, sp = (c.sprayDeg * Math.PI) / 180;
  let vx = c.exitSpeed * Math.cos(el) * Math.sin(sp), vy = c.exitSpeed * Math.sin(el), vz = c.exitSpeed * Math.cos(el) * Math.cos(sp);
  let x = 0, y: number = DERBY.contactHeight, z = 0;
  const dt = 1 / 120, every = 120 / DERBY_PATH_HZ;
  const fair = Math.abs(c.sprayDeg) <= DERBY.fairDeg;
  const wallD = wallDistance(dims, c.sprayDeg);
  const pts: number[] = [x, y, z];
  let apex = y, t = 0, step = 0, wallClear = -Infinity, passedWall = false, hitWall = false;
  while (t < 12) {
    const v = Math.hypot(vx, vy, vz);
    const k = DERBY.drag * v;
    vx -= k * vx * dt; vy -= (DERBY.gravity + k * vy) * dt; vz -= k * vz * dt;
    const pd = Math.hypot(x, z);
    x += vx * dt; y += vy * dt; z += vz * dt;
    t += dt; step++;
    if (y > apex) apex = y;
    const d = Math.hypot(x, z);
    if (fair && !passedWall && pd < wallD && d >= wallD) {
      passedWall = true;
      wallClear = y - dims.wallHeightM;
      if (wallClear < 0 && y > 0) {
        // off the wall: drops at its foot
        hitWall = true;
        const s = wallD / d; x *= s; z *= s;
        vx *= -0.15; vz *= -0.15; vy = Math.min(vy, 0);
      }
    }
    if (y <= 0) { y = 0; pts.push(x, y, z); break; }
    if (step % every === 0) pts.push(x, y, z);
  }
  const distanceM = Math.hypot(x, z);
  const homeRun = fair && passedWall && !hitWall && wallClear >= 0;
  return {
    kind: !fair ? 'foul' : homeRun ? 'home-run' : 'in-play',
    contact: c, landX: x, landZ: z, distanceM, distanceFt: distanceM * M_TO_FT, apexM: apex, hangTime: t,
    wallClearM: passedWall ? wallClear : -Infinity, moonshot: homeRun && distanceM >= DERBY.moonshotM,
    path: new Float32Array(pts),
  };
}

export function derbyPoints(b: BattedBall | null, hrStreak: number): number {
  if (!b || b.kind === 'foul') return 0;
  if (b.kind === 'in-play') return Math.round(b.distanceFt / 10);
  return 100 + Math.max(0, Math.round(b.distanceFt - 330)) + (b.moonshot ? 100 : 0) + Math.min(3, Math.max(0, hrStreak - 1)) * 25;
}
/** Server sanity bound: ten 600 ft moonshots back to back. */
export const DERBY_MAX_SCORE = DERBY.pitches * (100 + 270 + 100 + 75);

export type DerbyPhase = 'idle' | 'windup' | 'pitch' | 'flight' | 'result' | 'done';
export type DerbyEvent =
  | { kind: 'windup'; index: number; pitch: Pitch }
  | { kind: 'release'; index: number; pitch: Pitch }
  | { kind: 'swing'; contact: Contact | null }
  | { kind: 'hit'; ball: BattedBall }
  | { kind: 'take' }                                     // the ball went by without contact
  | { kind: 'landed'; ball: BattedBall; points: number; hrStreak: number }
  | { kind: 'finished' };

export class DerbyGame {
  readonly seed: number;
  readonly dims: BallparkDims;
  private readonly rng: Rng;
  phase: DerbyPhase = 'idle';
  /** Seconds inside the current phase. */
  phaseT = 0;
  index = -1;
  pitch: Pitch | null = null;
  ball: BattedBall | null = null;
  batX = 0; batY = 0.85;
  swung = false;
  score = 0; homeRuns = 0; hrStreak = 0; bestStreak = 0; longestFt = 0; moonshots = 0; contacts = 0;
  lastPoints = 0;
  lastKind: SwingKind | null = null;
  private readonly events = new Outbox<DerbyEvent>();

  constructor(seed: number, dims: BallparkDims = DEFAULT_BALLPARK) {
    this.seed = seed >>> 0; this.dims = dims; this.rng = mulberry32(this.seed ^ 0x2f6b1d3);
  }

  get done(): boolean { return this.phase === 'done'; }
  get pitchesLeft(): number { return DERBY.pitches - Math.max(0, this.index + (this.phase === 'windup' || this.phase === 'pitch' ? 0 : 1)); }
  /** Seconds since the current pitch was released (meaningful in phase 'pitch'). */
  get pitchT(): number { return this.phase === 'pitch' ? this.phaseT : 0; }

  start(): void { if (this.phase === 'idle') this.nextPitch(); }

  private nextPitch(): void {
    this.index++;
    if (this.index >= DERBY.pitches) { this.phase = 'done'; this.pitch = null; this.events.push({ kind: 'finished' }); return; }
    this.pitch = makePitch(this.index, this.rng);
    this.ball = null; this.swung = false; this.phase = 'windup'; this.phaseT = 0;
    this.events.push({ kind: 'windup', index: this.index, pitch: this.pitch });
  }

  /** Moves the bat's sweet spot (plate plane, metres). Clamped to a box a little larger than the zone. */
  setBat(x: number, y: number): void {
    const z = DERBY.zone;
    this.batX = clampFin(x, -z.halfW - 0.2, z.halfW + 0.2, this.batX);
    this.batY = clampFin(y, z.low - 0.2, z.high + 0.2, this.batY);
  }

  /** Swing now. One swing per pitch; swinging during the wind-up is ignored. */
  swing(): Contact | null {
    if (this.phase !== 'pitch' || this.swung || !this.pitch) return null;
    this.swung = true;
    const c = resolveSwing(this.pitch, this.phaseT, this.batX, this.batY);
    this.events.push({ kind: 'swing', contact: c });
    if (c) {
      this.contacts++;
      this.ball = simulateBattedBall(c, this.dims);
      this.phase = 'flight'; this.phaseT = 0;
      this.events.push({ kind: 'hit', ball: this.ball });
    }
    return c;
  }

  private settle(kind: SwingKind): void {
    const b = this.ball;
    if (b && b.kind === 'home-run') {
      this.homeRuns++; this.hrStreak++;
      if (this.hrStreak > this.bestStreak) this.bestStreak = this.hrStreak;
      if (b.moonshot) this.moonshots++;
    } else this.hrStreak = 0;
    if (b && b.kind !== 'foul' && b.distanceFt > this.longestFt) this.longestFt = b.distanceFt;
    this.lastPoints = derbyPoints(b, this.hrStreak);
    this.score += this.lastPoints;
    this.lastKind = kind;
    this.phase = 'result'; this.phaseT = 0;
    if (b) this.events.push({ kind: 'landed', ball: b, points: this.lastPoints, hrStreak: this.hrStreak });
  }

  update(dt: number): DerbyEvent[] {
    this.events.begin();
    if (!(dt > 0) || !Number.isFinite(dt) || this.phase === 'idle' || this.phase === 'done') return this.events.end();
    this.phaseT += Math.min(dt, 0.25);
    if (this.phase === 'windup' && this.phaseT >= DERBY.windupS) {
      this.phaseT -= DERBY.windupS; this.phase = 'pitch';
      this.events.push({ kind: 'release', index: this.index, pitch: this.pitch! });
    }
    if (this.phase === 'pitch' && this.pitch && this.phaseT > this.pitch.T + DERBY.timingWindowS + 0.25) {
      this.ball = null;
      this.events.push({ kind: 'take' });
      this.settle(this.swung ? 'whiff' : 'take');
    } else if (this.phase === 'flight' && this.ball && this.phaseT >= Math.min(this.ball.hangTime, DERBY.maxFlightShownS)) {
      this.settle(this.ball.kind);
    } else if (this.phase === 'result' && this.phaseT >= DERBY.resultS) {
      this.nextPitch();
    }
    return this.events.end();
  }

  result(completed = this.done): MiniResult {
    const info = getActivity('home-run-derby');
    return {
      activityId: 'home-run-derby', boardId: 'home-run-derby', scoreKind: 'points', score: this.score, completed, seed: this.seed,
      medal: completed ? pointsMedal(this.score, info.medalPoints!) : null,
      stats: [
        { label: 'Home runs', value: `${this.homeRuns} / ${DERBY.pitches}` },
        { label: 'Longest', value: this.longestFt > 0 ? `${Math.round(this.longestFt)} ft` : '-' },
        { label: 'Moonshots', value: String(this.moonshots) },
        { label: 'Best run', value: `${this.bestStreak} in a row` },
      ],
    };
  }
}

/**
 * Autoplay for the derby: call every frame. Tracks the pitch read with the bat and swings once, at the
 * arrival time plus a skill-dependent timing error.
 */
export function derbyBot(game: DerbyGame, skill: number, rng: Rng, state: { planned: number; swingAt: number; ox: number; oy: number }): void {
  const p = game.pitch;
  if (!p || (game.phase !== 'pitch' && game.phase !== 'windup')) return;
  if (state.planned !== game.index) {
    state.planned = game.index;
    // weaker players are fooled more by speed and break
    const sd = skillSd(skill, 0.085, 0.012) * (1 + 0.6 * p.difficulty * (1 - skill));
    state.swingAt = p.T + gaussian(rng) * sd;
    const aimSd = skillSd(skill, 0.2, 0.03);
    state.ox = gaussian(rng) * aimSd - p.bx * (1 - skill) * 0.7;
    state.oy = gaussian(rng) * aimSd - p.by * (1 - skill) * 0.7;
  }
  game.setBat(p.cx + state.ox, p.cy + state.oy);
  if (game.phase === 'pitch' && !game.swung && game.pitchT >= state.swingAt) game.swing();
}

// ============================================================================================
// 4. FIELD GOALS - a game around shared/quests/kick.ts. The flight, the wind and the judging come from
// simulateKick / kickAtDistance / judgeKick; this file only adds the meter, the doink and the scoring.
// ============================================================================================
export const FIELD_GOAL = {
  /** Kick distances in yards (line of scrimmage + 17 is how a broadcast would quote them; here it is the true distance). */
  yards: [20, 28, 36, 44, 52] as readonly number[],
  elevationDeg: 35,
  /** aimX added at accuracy = +-1 (hook / slice). */
  accuracySpread: 0.55,
  powerPeriodS: 1.5,
  /** Needle period at power 0 and at power 1: a big leg is harder to keep straight. */
  needlePeriodS: [1.7, 0.95] as readonly [number, number],
  pressureSpeedup: 1.3,
  postRadius: 0.08,
  resultS: 1.6,
  aimStep: 0.02,
} as const;
export const YD_TO_M = 0.9144;

export type FgOutcome = KickOutcome | 'doink-in' | 'doink-out';
export interface FgKick {
  index: number;
  yards: number;
  goal: GoalGeometry;
  wind: Wind;
  pressure: boolean;
  /** Smallest power that clears the crossbar with a straight kick in this wind (for the meter tick), 0..1. */
  minPower: number;
}
export interface FgAttempt {
  kick: FgKick;
  power: number; aim: number; accuracy: number;
  /** aimX actually passed to simulateKick. */
  aimX: number;
  flight: KickFlight;
  outcome: FgOutcome;
  good: boolean;
  /** Crossing point at the goal plane (null when short). */
  cross: { x: number; y: number; t: number } | null;
  points: number;
}

/** Converts a weather wind (speed, direction it comes FROM, degrees clockwise from north) into the kicker frame. */
export function windForKick(speedMs: number | null | undefined, fromDeg: number | null | undefined, kickYaw: number): Wind {
  const s = clampFin(speedMs ?? 0, 0, KICK.maxWind, 0);
  if (s === 0 || !Number.isFinite(fromDeg ?? NaN)) return { x: 0, z: 0 };
  const to = (((fromDeg as number) + 180) * Math.PI) / 180;         // direction the air moves toward
  const wx = Math.sin(to) * s, wz = -Math.cos(to) * s;               // world: x east, z south
  // kicker faces yaw (0 = north = -z); forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw)
  const fx = -Math.sin(kickYaw), fz = -Math.cos(kickYaw);
  return { x: wx * Math.cos(kickYaw) - wz * Math.sin(kickYaw), z: wx * fx + wz * fz };
}

/** Judges a flight including the posts: a ball that clips an upright or the crossbar doinks in or out. */
export function judgeWithDoink(f: KickFlight, goal: GoalGeometry): { outcome: FgOutcome; cross: { x: number; y: number; t: number } | null } {
  const cross = kickAtDistance(f, goal.distance);
  const base = judgeKick(f, goal);
  if (!cross) return { outcome: base, cross };
  const r = KICK.ballRadius + FIELD_GOAL.postRadius;
  const dx = cross.x - goal.centerX;
  const half = goal.width / 2;
  const top = goal.uprightHeight !== undefined ? goal.crossbarHeight + goal.uprightHeight : Infinity;
  // uprights (above the crossbar)
  if (cross.y > goal.crossbarHeight && cross.y < top && Math.abs(Math.abs(dx) - half) < r) {
    return { outcome: Math.abs(dx) < half ? 'doink-in' : 'doink-out', cross };
  }
  // crossbar (between the uprights)
  if (Math.abs(dx) < half && Math.abs(cross.y - goal.crossbarHeight) < r) {
    return { outcome: cross.y > goal.crossbarHeight ? 'doink-in' : 'doink-out', cross };
  }
  return { outcome: base, cross };
}

export function fgKickFlight(power: number, aimX: number, wind: Wind): KickFlight { return simulateKick(power, FIELD_GOAL.elevationDeg, aimX, wind); }

function fgMinPower(goal: GoalGeometry, wind: Wind): number {
  let lo = 0, hi = 1;
  const ok = (p: number): boolean => { const c = kickAtDistance(fgKickFlight(p, 0, { x: 0, z: wind.z }), goal.distance); return !!c && c.y > goal.crossbarHeight + KICK.ballRadius * 2; };
  if (!ok(1)) return 1;
  for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; }
  return hi;
}

/** The aimX (before the accuracy needle) that puts a kick of this power through the middle in this wind. */
export function fgIdealAim(kick: FgKick, power: number): number {
  let best = 0, bestErr = Infinity;
  for (let i = -50; i <= 50; i++) {
    const a = i / 50;
    const c = kickAtDistance(fgKickFlight(power, a, kick.wind), kick.goal.distance);
    const err = c ? Math.abs(c.x - kick.goal.centerX) : Infinity;
    if (err < bestErr) { bestErr = err; best = a; }
  }
  return best;
}

export function makeFgKicks(seed: number, wind: Wind, yards: readonly number[] = FIELD_GOAL.yards): FgKick[] {
  const rng = mulberry32((seed >>> 0) ^ 0x7a3c11);
  return yards.map((yd, index) => {
    // gusts: the injected wind wobbles a little from kick to kick
    const w: Wind = { x: clampFin(wind.x, -KICK.maxWind, KICK.maxWind, 0) * (0.8 + rng() * 0.4), z: clampFin(wind.z, -KICK.maxWind, KICK.maxWind, 0) * (0.8 + rng() * 0.4) };
    const goal: GoalGeometry = { distance: yd * YD_TO_M, centerX: 0, width: KICK.defaultGoal.width, crossbarHeight: KICK.defaultGoal.crossbarHeight, uprightHeight: 10.7 };
    return { index, yards: yd, goal, wind: w, pressure: index === yards.length - 1, minPower: fgMinPower(goal, w) };
  });
}

export function fgPoints(kick: FgKick, outcome: FgOutcome, streak: number): number {
  if (outcome !== 'good' && outcome !== 'doink-in') return 0;
  const base = 100 + kick.yards * 5 + Math.max(0, streak - 1) * 20;
  return base * (kick.pressure ? 2 : 1);
}
export const FIELD_GOAL_MAX_SCORE = FIELD_GOAL.yards.reduce((s, yd, i) => s + (100 + yd * 5 + i * 20) * (i === FIELD_GOAL.yards.length - 1 ? 2 : 1), 0);

export type FgPhase = 'idle' | 'aim' | 'power' | 'accuracy' | 'flight' | 'result' | 'done';
export type FgEvent =
  | { kind: 'setup'; kick: FgKick }
  | { kind: 'meter'; phase: 'power' | 'accuracy' }
  | { kind: 'kicked'; attempt: FgAttempt }
  | { kind: 'doink'; attempt: FgAttempt }
  | { kind: 'judged'; attempt: FgAttempt; streak: number }
  | { kind: 'finished' };

const tri = (phase: number): number => { const p = phase - Math.floor(phase); return p < 0.5 ? p * 2 : 2 - p * 2; };   // 0..1..0

export class FieldGoalGame {
  readonly seed: number;
  readonly kicks: FgKick[];
  phase: FgPhase = 'idle';
  phaseT = 0;
  index = -1;
  aim = 0;
  power = 0;
  accuracy = 0;
  attempt: FgAttempt | null = null;
  readonly attempts: FgAttempt[] = [];
  score = 0; made = 0; streak = 0; longest = 0;
  private doinked = false;
  private readonly events = new Outbox<FgEvent>();

  /** @param wind in the kicker frame (see windForKick); calm when omitted. */
  constructor(seed: number, wind: Wind = { x: 0, z: 0 }, yards: readonly number[] = FIELD_GOAL.yards) {
    this.seed = seed >>> 0;
    this.kicks = makeFgKicks(this.seed, wind, yards);
  }

  get done(): boolean { return this.phase === 'done'; }
  get kick(): FgKick | null { return this.kicks[this.index] ?? null; }
  /** Live meter values for the HUD. */
  get powerMeter(): number { return this.phase === 'power' ? tri(this.phaseT / FIELD_GOAL.powerPeriodS) : this.power; }
  get needle(): number {
    if (this.phase !== 'accuracy') return this.accuracy;
    return Math.sin((this.phaseT / this.needlePeriod()) * Math.PI * 2);
  }
  private needlePeriod(): number {
    const base = lerp(FIELD_GOAL.needlePeriodS[0], FIELD_GOAL.needlePeriodS[1], this.power);
    return this.kick?.pressure ? base / FIELD_GOAL.pressureSpeedup : base;
  }

  start(): void { if (this.phase === 'idle') this.next(); }

  private next(): void {
    this.index++;
    if (this.index >= this.kicks.length) { this.phase = 'done'; this.events.push({ kind: 'finished' }); return; }
    this.phase = 'aim'; this.phaseT = 0; this.aim = 0; this.power = 0; this.accuracy = 0; this.attempt = null; this.doinked = false;
    this.events.push({ kind: 'setup', kick: this.kicks[this.index]! });
  }

  /** Aim before the meter starts, -1..1. */
  setAim(aimX: number): void { if (this.phase === 'aim') this.aim = clampFin(aimX, -1, 1, this.aim); }
  nudgeAim(dir: number): void { this.setAim(this.aim + Math.sign(dir) * FIELD_GOAL.aimStep); }

  /** The one button: aim -> start power meter -> lock power -> lock accuracy (kicks). */
  press(): void {
    if (this.phase === 'aim') { this.phase = 'power'; this.phaseT = 0; this.events.push({ kind: 'meter', phase: 'power' }); }
    else if (this.phase === 'power') {
      if (this.phaseT < 0.12) return;                                  // swallow a double tap
      this.power = this.powerMeter; this.phase = 'accuracy'; this.phaseT = 0; this.events.push({ kind: 'meter', phase: 'accuracy' });
    } else if (this.phase === 'accuracy') {
      if (this.phaseT < 0.12) return;
      this.accuracy = this.needle;
      this.launch();
    }
  }

  private launch(): void {
    const kick = this.kick!;
    const aimX = clamp(this.aim + this.accuracy * FIELD_GOAL.accuracySpread, -1, 1);
    const flight = fgKickFlight(this.power, aimX, kick.wind);
    const { outcome, cross } = judgeWithDoink(flight, kick.goal);
    const good = outcome === 'good' || outcome === 'doink-in';
    this.attempt = { kick, power: this.power, aim: this.aim, accuracy: this.accuracy, aimX, flight, outcome, good, cross, points: 0 };
    this.phase = 'flight'; this.phaseT = 0;
    this.events.push({ kind: 'kicked', attempt: this.attempt });
  }

  update(dt: number): FgEvent[] {
    this.events.begin();
    if (!(dt > 0) || !Number.isFinite(dt) || this.phase === 'idle' || this.phase === 'done') return this.events.end();
    this.phaseT += Math.min(dt, 0.25);
    const a = this.attempt;
    if (this.phase === 'flight' && a) {
      const doink = a.outcome === 'doink-in' || a.outcome === 'doink-out';
      if (doink && !this.doinked && a.cross && this.phaseT >= a.cross.t) { this.doinked = true; this.events.push({ kind: 'doink', attempt: a }); }
      const end = a.cross ? Math.min(a.flight.flightTime, a.cross.t + 0.7) : a.flight.flightTime;
      if (this.phaseT >= end) {
        if (a.good) { this.made++; this.streak++; if (a.kick.yards > this.longest) this.longest = a.kick.yards; } else this.streak = 0;
        a.points = fgPoints(a.kick, a.outcome, this.streak);
        this.score += a.points;
        this.attempts.push(a);
        this.phase = 'result'; this.phaseT = 0;
        this.events.push({ kind: 'judged', attempt: a, streak: this.streak });
      }
    } else if (this.phase === 'result' && this.phaseT >= FIELD_GOAL.resultS) this.next();
    return this.events.end();
  }

  /**
   * Ball position for the presenter, kicker frame, `t` seconds after the kick. Follows the shared kick
   * flight; after a doink the ball deflects off the post (a visual, the outcome is already decided).
   */
  ballAt(t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
    const a = this.attempt;
    if (!a) { out[0] = out[1] = out[2] = 0; return out; }
    const doink = (a.outcome === 'doink-in' || a.outcome === 'doink-out') && a.cross;
    if (doink && t > a.cross!.t) {
      const c = a.cross!, s = t - c.t;
      const side = Math.sign(c.x - a.kick.goal.centerX) || 1;
      const inward = a.outcome === 'doink-in' ? 1 : -1;
      out[0] = c.x - side * inward * 2.2 * s;
      out[1] = Math.max(0, c.y + 1.5 * s - 0.5 * KICK.gravity * s * s);
      out[2] = a.kick.goal.distance + inward * 5 * s;
      return out;
    }
    const p = kickPosition(a.flight, t);
    out[0] = p[0]; out[1] = p[1]; out[2] = p[2];
    return out;
  }

  result(completed = this.done): MiniResult {
    const info = getActivity('field-goal');
    return {
      activityId: 'field-goal', boardId: 'field-goal', scoreKind: 'points', score: this.score, completed, seed: this.seed,
      medal: completed ? pointsMedal(this.score, info.medalPoints!) : null,
      stats: [
        { label: 'Good', value: `${this.made} / ${this.kicks.length}` },
        { label: 'Longest', value: this.longest > 0 ? `${this.longest} yd` : '-' },
        { label: 'Pressure kick', value: this.attempts.length === this.kicks.length ? (this.attempts[this.attempts.length - 1]!.good ? 'Nailed it' : 'Missed') : '-' },
      ],
    };
  }
}

export const FG_OUTCOME_TEXT: Record<FgOutcome, string> = {
  good: 'It is good!', short: 'Short', under: 'Under the bar', 'wide-left': 'Wide left', 'wide-right': 'Wide right',
  'doink-in': 'Doink... and in!', 'doink-out': 'Doink! No good',
};

/** Autoplay: reads the wind, picks a power above the minimum and stops the meters with skill-dependent error. */
export function fieldGoalBot(game: FieldGoalGame, skill: number, rng: Rng, state: { planned: number; power: number; acc: number; wait: number }, dt: number): void {
  const kick = game.kick;
  if (!kick) return;
  if (state.planned !== game.index) {
    state.planned = game.index;
    state.power = clamp(kick.minPower + 0.14 + gaussian(rng) * skillSd(skill, 0.2, 0.03), 0, 1);
    state.acc = clamp(gaussian(rng) * skillSd(skill, 0.55, 0.06) * (kick.pressure ? 1.25 : 1), -1, 1);
    state.wait = 0.5;
  }
  if (game.phase === 'aim') {
    state.wait -= dt;
    // weak players under-read the wind
    game.setAim(fgIdealAim(kick, state.power) * lerp(0.3, 1, clamp(skill, 0, 1)));
    if (state.wait <= 0) game.press();
  } else if (game.phase === 'power') {
    // rising edge only
    if (game.phaseT < FIELD_GOAL.powerPeriodS / 2 && game.powerMeter >= state.power) game.press();
    else if (game.phaseT >= FIELD_GOAL.powerPeriodS * 2) game.press();
  } else if (game.phase === 'accuracy') {
    const n = game.needle;
    if (game.phaseT > 0.15 && Math.abs(n - state.acc) < 0.09) game.press();
    else if (game.phaseT > 6) game.press();
  }
}

// ============================================================================================
// 5. TIME TRIALS - courses, plausibility checks. Ghost encoding / timing lives in shared/replay.ts.
// ============================================================================================
export interface TrialCourse {
  id: string;
  name: string;
  zone: ZoneId;
  /** Absolute positions (y in the same datum as player positions). Index 0 is the start gate. */
  checkpoints: Checkpoint3[];
  /** Shortest possible route through the checkpoints (centre to centre, or along the tunnels for a dash). */
  lengthM: number;
  medals: MedalTimes;
  /** Fastest a runner can possibly move on this course, m/s (default TRIAL_LIMITS.maxSpeed). */
  maxSpeed?: number;
}

export const TRIAL_LIMITS = {
  /** Top speed of the swing traversal, m/s. */
  maxSpeed: 38,
  /** Tolerance on speeds measured from a quantised 10 Hz ghost. */
  speedSlack: 1.12,
  maxMs: 20 * 60_000,
  /** Ghost finish time and submitted time must agree within this. */
  ghostTimeToleranceMs: 600,
  maxGhostChars: 40_000,
} as const;

type TrialObjective = Extract<QuestObjective, { kind: 'time-trial' }>;

/**
 * Turns a quest-core time-trial objective (checkpoint y = metres above local ground) into a course with
 * absolute heights. `heightAt` is Heightfield.heightAt for the zone (pass () => 0 on flat fixtures).
 */
export function courseFromTrialObjective(obj: Pick<TrialObjective, 'checkpoints' | 'zone' | 'medals' | 'label'>, heightAt: (x: number, z: number) => number, id?: string): TrialCourse {
  const cps: Checkpoint3[] = obj.checkpoints.map((c: TrialCheckpoint) => ({ pos: [c.pos[0], fin0(heightAt(c.pos[0], c.pos[1])) + c.y, c.pos[1]], radius: c.radius }));
  const key = obj.checkpoints.map((c) => `${c.pos[0]},${c.pos[1]},${c.y}`).join(';');
  return { id: id ?? `trial-${hashSeed(key).toString(36)}`, name: obj.label, zone: obj.zone, checkpoints: cps, lengthM: courseLength(cps), medals: obj.medals };
}
const fin0 = (v: number): number => (Number.isFinite(v) ? v : 0);

export function courseLength(cps: readonly Checkpoint3[]): number {
  let len = 0;
  for (let i = 1; i < cps.length; i++) len += Math.hypot(cps[i]!.pos[0] - cps[i - 1]!.pos[0], cps[i]!.pos[1] - cps[i - 1]!.pos[1], cps[i]!.pos[2] - cps[i - 1]!.pos[2]);
  return len;
}

/** The fastest believable time: the route (minus the ring radii, which can be clipped) at top speed. */
export function minPlausibleMs(course: TrialCourse): number {
  let slack = 0;
  for (let i = 0; i < course.checkpoints.length; i++) slack += course.checkpoints[i]!.radius * (i === 0 || i === course.checkpoints.length - 1 ? 1 : 2);
  const dist = Math.max(0, course.lengthM - slack);
  return Math.floor((dist / (course.maxSpeed ?? TRIAL_LIMITS.maxSpeed)) * 1000);
}

/**
 * Server-side (and client-side, before submitting) check of a timed run. Returns null when the run is
 * plausible, otherwise a short reason. With a ghost: it must decode, fit the size limit, never move faster
 * than the course allows (measured over 1 s windows), pass every checkpoint in order and finish at the
 * submitted time.
 */
export function validateRun(course: TrialCourse, run: { ms: unknown; ghost?: unknown }): string | null {
  const ms = run.ms;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'bad time';
  if (ms > TRIAL_LIMITS.maxMs) return 'run too long';
  if (course.checkpoints.length < 2) return 'course has no checkpoints';
  if (ms < minPlausibleMs(course)) return 'faster than possible';
  if (run.ghost === undefined) return null;
  if (typeof run.ghost !== 'string' || run.ghost.length > TRIAL_LIMITS.maxGhostChars) return 'ghost too large';
  if (run.ghost.length > 400 + (ms / 60_000) * GHOST_LIMITS.budgetBytesPerMinute * 1.6) return 'ghost too large for its length';
  const g = decodeGhost(run.ghost);
  if (!g) return 'ghost does not decode';
  return validateGhost(course, g, ms);
}

export function validateGhost(course: TrialCourse, g: Ghost, ms: number): string | null {
  if (g.count < 2) return 'ghost is empty';
  const span = ((g.count - 1) * 1000) / g.hz;
  if (span < ms - 1500 || span > ms + 5000) return 'ghost length does not match the time';
  const vmax = (course.maxSpeed ?? TRIAL_LIMITS.maxSpeed) * TRIAL_LIMITS.speedSlack;
  const win = g.hz;                                               // 1 second
  for (let i = win; i < g.count; i++) {
    const d = Math.hypot(g.x[i]! - g.x[i - win]!, g.y[i]! - g.y[i - win]!, g.z[i]! - g.z[i - win]!);
    if (d > vmax + 1) return 'ghost moves faster than possible';
  }
  // no single-sample teleports either
  for (let i = 1; i < g.count; i++) {
    if (Math.hypot(g.x[i]! - g.x[i - 1]!, g.y[i]! - g.y[i - 1]!, g.z[i]! - g.z[i - 1]!) > (vmax * 2.5) / g.hz + 1) return 'ghost teleports';
  }
  const times = ghostCheckpointTimes(g, course.checkpoints);
  if (times.length < course.checkpoints.length) return `ghost misses checkpoint ${times.length + 1}`;
  const runMs = times[times.length - 1]! - times[0]!;
  if (Math.abs(runMs - ms) > TRIAL_LIMITS.ghostTimeToleranceMs) return 'ghost time does not match';
  return null;
}

// ============================================================================================
// 6. FUN-FACT SCAVENGER HUNT
// Clues are built ONLY from verified text in world/facts.json (Fact.title / Fact.text) with the place name
// masked out; the fallback clue is a category + area phrase that states nothing but where to look.
// ============================================================================================
export const CLUE_MASK = '___';
const THIS_PLACE = 'this place';

/** Words of a place name that do not identify it (type words, function words). Deliberately short: masking too much is safe, too little is a leak. */
const GENERIC_NAME_WORDS = new Set([
  'the', 'of', 'and', 'for', 'at', 'in', 'on', 'to', 'a', 'an', 'de', 'la', 'ucla', 'hall', 'building', 'center', 'centre', 'library', 'court',
  'plaza', 'house', 'tower', 'apartments', 'suites', 'commons', 'garden', 'stadium', 'field', 'theater', 'theatre', 'museum', 'school', 'way',
  'campus', 'off', 'north', 'south', 'east', 'west', 'residence', 'residential', 'complex', 'student', 'students', 'university',
]);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stripParens = (s: string): string => s.replace(/\s*\([^)]*\)/g, '').trim();

/** The identifying words of a place name (lower case): everything that is not a generic type / function word. */
export function distinctiveNameTokens(name: string): string[] {
  const out: string[] = [];
  for (const raw of stripParens(name).split(/[^\p{L}\p{N}]+/u)) {
    const w = raw.toLowerCase();
    if (w.length < 2 || GENERIC_NAME_WORDS.has(w)) continue;
    if (w.length < 3 && !/^\d+$/.test(w)) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

/** Every spelling of the whole name that is replaced by "this place": as written, without parentheticals, without a leading "The". */
export function nameVariants(name: string): string[] {
  const set = new Set<string>();
  const add = (s: string): void => { const t = s.trim(); if (t.length >= 3) set.add(t); };
  const bare = stripParens(name);
  add(name); add(bare); add(bare.replace(/^the\s+/i, ''));
  return [...set].sort((a, b) => b.length - a.length);
}

/**
 * Removes every trace of the place name from `text`: whole-name matches become "this place", remaining
 * identifying words (also possessives and plurals, any case) become CLUE_MASK. `aliases` are extra names
 * to hide (e.g. a dorm's short name).
 */
export function maskPlaceName(text: string, placeName: string, aliases: readonly string[] = []): string {
  let out = String(text);
  const names = [placeName, ...aliases].filter((n) => typeof n === 'string' && n.trim().length > 0);
  const variants = [...new Set(names.flatMap(nameVariants))].sort((a, b) => b.length - a.length);
  for (const v of variants) {
    // an optional leading article is swallowed: "the Bruin Bear" -> "this place"
    out = out.replace(new RegExp(`(?:\\b[Tt]he\\s+)?(?<![\\p{L}\\p{N}])${escapeRe(v).replace(/\\?\s+/g, '\\s+')}(['’]s)?(?![\\p{L}\\p{N}])`, 'giu'), (_m, poss?: string) => (poss ? `${THIS_PLACE}'s` : THIS_PLACE));
  }
  const tokens = [...new Set(names.flatMap(distinctiveNameTokens))].sort((a, b) => b.length - a.length);
  for (const t of tokens) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?:['’]s|s|es)?(?![\\p{L}\\p{N}])`, 'giu'), CLUE_MASK);
  }
  // tidy: collapse repeated masks, capitalise sentence starts
  out = out.replace(new RegExp(`${CLUE_MASK}(?:[\\s-]+${CLUE_MASK})+`, 'g'), CLUE_MASK);
  out = out.replace(/(^|[.!?]\s+["“]?)this place/g, (_m, p: string) => `${p}This place`);
  return out;
}

/** True when `text` still contains the name or one of its identifying words. */
export function leaksPlaceName(text: string, placeName: string, aliases: readonly string[] = []): boolean {
  const lower = text.toLowerCase();
  for (const n of [placeName, ...aliases]) {
    for (const v of nameVariants(n)) if (lower.includes(v.toLowerCase())) return true;
    for (const t of distinctiveNameTokens(n)) if (new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}])`, 'iu').test(lower)) return true;
  }
  return false;
}

const ABBREV_END = /(?:\b(?:St|Dr|Mr|Mrs|Ms|Jr|Sr|Prof|Gen|Col|Lt|Sgt|No|vs|etc|Inc|Co|Ave|Blvd|Mt|Ft|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)|\b[A-Z])\.$/;
/** Sentence splitter that does not break after initials and common abbreviations ("St.", "I.M.", "Jan."). */
export function splitSentences(text: string): string[] {
  const raw = text.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z0-9])/u);
  const out: string[] = [];
  for (const part of raw) {
    const s = part.trim();
    if (!s) continue;
    if (out.length > 0 && ABBREV_END.test(out[out.length - 1]!)) out[out.length - 1] += ` ${s}`;
    else out.push(s);
  }
  return out;
}

const CATEGORY_PHRASE: Record<Fact['category'], string> = {
  history: 'a place with a story from the past', architecture: 'a place known for how it was built', sports: 'a place tied to Bruin sports',
  science: 'a place where discoveries were made', culture: 'a place of arts and culture', legend: 'a place wrapped in campus lore',
  housing: 'a place where Bruins live', olympics: 'a place with an Olympic connection',
};

export interface ZoneBounds { minX: number; maxX: number; minZ: number; maxZ: number }
/** Zone.bounds of world/ucla.json at the time of writing; pass the loaded zone's bounds where you have them. */
export const UCLA_BOUNDS: ZoneBounds = { minX: -1106.5, maxX: 645.5, minZ: -884.3, maxZ: 1215.9 };

/** "the north-west of campus", "the middle of campus", ... from a 3 x 3 grid over the zone bounds. */
export function areaHint(pos: XZ, b: ZoneBounds = UCLA_BOUNDS): string {
  const u = (pos[0] - b.minX) / Math.max(1, b.maxX - b.minX), v = (pos[1] - b.minZ) / Math.max(1, b.maxZ - b.minZ);
  const ew = u < 1 / 3 ? 'west' : u > 2 / 3 ? 'east' : '';
  const ns = v < 1 / 3 ? 'north' : v > 2 / 3 ? 'south' : '';
  if (!ew && !ns) return 'the middle of campus';
  return `the ${ns}${ns && ew ? '-' : ''}${ew} of campus`;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;
/** Compass word for the direction from `from` to `to` (north is -z). */
export function compassWord(from: XZ, to: XZ): string {
  const ang = Math.atan2(to[0] - from[0], -(to[1] - from[1]));       // 0 = north, clockwise
  return COMPASS[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8]!;
}

export interface Clue {
  factId: string;
  placeId: string;
  category: Fact['category'];
  /** Masked fact title. */
  title: string;
  /** One masked sentence of the fact, or the fallback phrase. */
  text: string;
  /** True when no sentence survived masking and the category + area fallback is shown instead. */
  fallback: boolean;
  /** Higher = a more telling clue (used to choose between a place's facts). */
  quality: number;
}

const maskCount = (s: string): number => (s.match(new RegExp(CLUE_MASK, 'g')) ?? []).length;
const wordCount = (s: string): number => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w) && !w.includes(CLUE_MASK)).length;

/**
 * Builds a riddle-style clue from one verified fact without revealing the place: the name is masked in the
 * title and the text, then the most distinctive surviving sentence is picked (numbers, years and length score
 * up; blanks score down). When nothing readable survives, the clue falls back to a category + area phrase.
 * Pure and deterministic.
 */
export function buildClue(fact: Fact, place: FactPlace, bounds: ZoneBounds = UCLA_BOUNDS, aliases: readonly string[] = []): Clue {
  const title = maskPlaceName(fact.title, place.name, aliases);
  const sentences = splitSentences(fact.text).map((s) => maskPlaceName(s, place.name, aliases));
  let best = '', bestScore = -Infinity;
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i]!;
    const words = wordCount(s), masks = maskCount(s);
    if (words < 6 || masks > 2 || masks / (words + masks) > 0.25 || s.length > 320) continue;
    let score = Math.min(words, 24) / 12 - masks * 1.2 - i * 0.15;
    if (/\d/.test(s)) score += 1;
    if (/^(It|He|She|They|Its|His|Her|Their|That|Those|These)\b/.test(s) && i > 0) score -= 0.8;   // leans on the previous sentence
    if (s.includes(THIS_PLACE) || s.includes('This place')) score += 0.4;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  const titleOk = maskCount(title) === 0 || wordCount(title) >= 3;
  if (!best) {
    const text = `Look for ${CATEGORY_PHRASE[fact.category] ?? 'a place worth finding'} in ${areaHint(place.pos, bounds)}.`;
    return { factId: fact.id, placeId: place.id, category: fact.category, title: titleOk ? title : 'Mystery spot', text, fallback: true, quality: -5 };
  }
  return { factId: fact.id, placeId: place.id, category: fact.category, title: titleOk ? title : 'Mystery spot', text: best, fallback: false, quality: bestScore };
}

export const HUNT = {
  lengths: [5, 10, 20] as readonly number[],
  /** Preferred distance between consecutive stops, metres. */
  legM: [110, 430] as readonly [number, number],
  /** Close enough to read the plaque. */
  readRadiusM: 18,
  stopPoints: 1000,
  basePoints: 500,
  /** Time bonus per stop decays linearly to zero over this long. */
  bonusWindowS: 180,
  hintCost: [0, 100, 150, 200] as readonly number[],
  minPoints: 50,
  proximityM: { burning: 25, hot: 70, warm: 160, cool: 320 },
} as const;

export interface HuntStop {
  index: number;
  placeId: string;
  /** Real name: shown only after solving, or by the last hint. */
  name: string;
  pos: XZ;
  clue: Clue;
  /** The fact the clue came from: its title/text/sourceUrl are shown on the plaque card once solved. */
  fact: Fact;
  /** Straight-line distance from the previous stop (0 for the first). */
  legM: number;
}
export interface HuntPlan { seed: number; length: number; zone: ZoneId; stops: HuntStop[]; totalM: number; /** Area the hints talk about (always contains every stop). */ bounds: ZoneBounds; /** 'YYYY-MM-DD' for a daily hunt */ daily?: string }

export interface HuntOptions { length?: number; zone?: ZoneId; bounds?: ZoneBounds; legM?: readonly [number, number]; daily?: string }

/** Places a hunt may send players to: in the zone, a real spot (not the off-campus bus-stop markers), with at least one fact. */
export function huntPlaces(file: FactFile, zone: ZoneId = 'ucla'): FactPlace[] {
  const withFacts = new Set(file.facts.map((f) => f.placeId));
  return file.places.filter((p) => p.zone === zone && withFacts.has(p.id) && !p.id.startsWith('place/off-campus') && !/\(off campus\)/i.test(p.name)
    && Array.isArray(p.pos) && Number.isFinite(p.pos[0]) && Number.isFinite(p.pos[1]));
}

/**
 * A chain of `length` places chosen by seed: each leg stays within a sensible walking / swinging distance of
 * the previous stop where the map allows it. The same (file, seed, options) always gives the same hunt.
 */
export function generateHunt(file: FactFile, seed: number, opts: HuntOptions = {}): HuntPlan | null {
  const zone = opts.zone ?? 'ucla';
  const places = huntPlaces(file, zone);
  // the hint area: the given bounds, grown where needed so that every candidate place is inside it
  const bounds: ZoneBounds = { ...(opts.bounds ?? UCLA_BOUNDS) };
  for (const p of places) { bounds.minX = Math.min(bounds.minX, p.pos[0]); bounds.maxX = Math.max(bounds.maxX, p.pos[0]); bounds.minZ = Math.min(bounds.minZ, p.pos[1]); bounds.maxZ = Math.max(bounds.maxZ, p.pos[1]); }
  const length = Math.min(Math.max(1, Math.floor(opts.length ?? 5)), places.length);
  if (places.length === 0) return null;
  const rng = mulberry32((seed >>> 0) ^ 0x4c7f9a1);
  const [legMin, legMax] = opts.legM ?? HUNT.legM;
  const factsBy = new Map<string, Fact[]>();
  for (const f of file.facts) { const l = factsBy.get(f.placeId); if (l) l.push(f); else factsBy.set(f.placeId, [f]); }
  const used = new Set<string>();
  const stops: HuntStop[] = [];
  let cur: FactPlace | null = null, totalM = 0;
  for (let i = 0; i < length; i++) {
    const free = places.filter((p) => !used.has(p.id));
    let pool = free;
    if (cur) {
      const here = cur.pos;
      const d = (p: FactPlace): number => Math.hypot(p.pos[0] - here[0], p.pos[1] - here[1]);
      const inRange = free.filter((p) => { const k = d(p); return k >= legMin && k <= legMax; });
      // nothing in the band: take the handful closest to it
      pool = inRange.length > 0 ? inRange : free.slice().sort((a, b) => Math.abs(d(a) - legMin) - Math.abs(d(b) - legMin)).slice(0, 3);
    }
    const place: FactPlace = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))]!;
    used.add(place.id);
    // the place's most telling fact, ties broken by seed
    const clues = (factsBy.get(place.id) ?? []).map((fact) => ({ fact, clue: buildClue(fact, place, bounds) }));
    clues.sort((a, b) => b.clue.quality - a.clue.quality || (a.fact.id < b.fact.id ? -1 : 1));
    const top = clues.filter((c) => c.clue.quality >= clues[0]!.clue.quality - 0.6);
    const chosen = top[Math.min(top.length - 1, Math.floor(rng() * top.length))]!;
    const legM = cur ? Math.hypot(place.pos[0] - cur.pos[0], place.pos[1] - cur.pos[1]) : 0;
    totalM += legM;
    stops.push({ index: i, placeId: place.id, name: place.name, pos: [place.pos[0], place.pos[1]], clue: chosen.clue, fact: chosen.fact, legM });
    cur = place;
  }
  const plan: HuntPlan = { seed: seed >>> 0, length: stops.length, zone, stops, totalM, bounds };
  if (opts.daily) plan.daily = opts.daily;
  return plan;
}

/** 'YYYY-MM-DD' in Los Angeles for an epoch time (inject Date.now() - or the server clock - at the call site). */
export function laDateString(epochMs: number): string {
  // clamped to years 1970..9999 so the answer always has the YYYY-MM-DD shape
  const d = new Date(clampFin(epochMs, 0, 253_402_200_000_000, 0));
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
    const s = `${get('year')}-${get('month')}-${get('day')}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  } catch { /* no time-zone data: fall through */ }
  return new Date(Math.max(0, d.getTime() - 8 * 3600_000)).toISOString().slice(0, 10);     // PST approximation
}
/** The seed everybody shares on a given Los Angeles date. */
export function dailySeed(laDate: string, salt = 'ucw-hunt'): number { return hashSeed(`${salt}:${laDate}`); }
export function generateDailyHunt(file: FactFile, laDate: string, opts: HuntOptions = {}): HuntPlan | null {
  return generateHunt(file, dailySeed(laDate) + (opts.length ?? 5), { ...opts, daily: laDate });
}

export type ProximityLevel = 'cold' | 'cool' | 'warm' | 'hot' | 'burning';
export interface Proximity { level: ProximityLevel; /** 0 (cold) .. 1 (on top of it) */ heat: number; trend: 'warmer' | 'colder' | 'steady'; meters: number }
export function proximityLevel(meters: number): ProximityLevel {
  const p = HUNT.proximityM;
  return meters <= p.burning ? 'burning' : meters <= p.hot ? 'hot' : meters <= p.warm ? 'warm' : meters <= p.cool ? 'cool' : 'cold';
}
export const PROXIMITY_TEXT: Record<ProximityLevel, string> = { cold: 'Cold', cool: 'Cool', warm: 'Warm', hot: 'Hot', burning: 'Burning!' };

export interface HuntHint { level: 1 | 2 | 3; kind: 'area' | 'compass' | 'building'; text: string; cost: number }
export type HuntEvent =
  | { kind: 'clue'; stop: HuntStop }
  | { kind: 'proximity'; level: ProximityLevel; previous: ProximityLevel }
  | { kind: 'hint'; hint: HuntHint }
  | { kind: 'wrong-plaque' }
  | { kind: 'solved'; stop: HuntStop; points: number; hintsUsed: number; seconds: number }
  | { kind: 'finished' };

export class ScavengerHunt {
  readonly plan: HuntPlan;
  readonly bounds: ZoneBounds;
  index = 0;
  score = 0;
  hintLevel = 0;
  hintsTotal = 0;
  /** Seconds on the current clue / in total. */
  stopT = 0; t = 0;
  started = false;
  readonly proximity: Proximity = { level: 'cold', heat: 0, trend: 'steady', meters: Infinity };
  /** Points earned per solved stop. */
  readonly solved: number[] = [];
  private trendRef = Infinity;
  private readonly events = new Outbox<HuntEvent>();

  constructor(plan: HuntPlan, bounds: ZoneBounds = plan.bounds ?? UCLA_BOUNDS) { this.plan = plan; this.bounds = bounds; }

  get done(): boolean { return this.index >= this.plan.stops.length; }
  get stop(): HuntStop | null { return this.plan.stops[this.index] ?? null; }
  get maxScore(): number { return this.plan.stops.length * HUNT.stopPoints; }
  /** Points the current clue is worth right now. */
  get stopValue(): number {
    let cost = 0;
    for (let i = 1; i <= this.hintLevel; i++) cost += HUNT.hintCost[i]!;
    const bonus = (HUNT.stopPoints - HUNT.basePoints) * clamp(1 - this.stopT / HUNT.bonusWindowS, 0, 1);
    return Math.max(HUNT.minPoints, Math.round(HUNT.basePoints + bonus - cost));
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (this.stop) this.events.push({ kind: 'clue', stop: this.stop });
  }

  /** Feed the player's position (any rate). Updates hot/cold and the clock. */
  update(dt: number, pos: XZ | null): HuntEvent[] {
    this.events.begin();
    const stop = this.stop;
    if (!this.started || !stop || !(dt >= 0) || !Number.isFinite(dt)) return this.events.end();
    const step = Math.min(dt, 1);
    this.t += step; this.stopT += step;
    if (pos && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) {
      const m = Math.hypot(pos[0] - stop.pos[0], pos[1] - stop.pos[1]);
      const pr = this.proximity;
      const level = proximityLevel(m);
      if (level !== pr.level) { this.events.push({ kind: 'proximity', level, previous: pr.level }); pr.level = level; }
      // trend against a reference that only moves when the change is real (5 m), so it does not flicker
      if (!Number.isFinite(this.trendRef)) this.trendRef = m;
      if (m < this.trendRef - 5) { pr.trend = 'warmer'; this.trendRef = m; }
      else if (m > this.trendRef + 5) { pr.trend = 'colder'; this.trendRef = m; }
      pr.meters = m;
      pr.heat = clamp(1 - Math.log(1 + m / 12) / Math.log(1 + 600 / 12), 0, 1);
    }
    return this.events.end();
  }

  canRead(pos: XZ): boolean {
    const s = this.stop;
    return !!s && Math.hypot(pos[0] - s.pos[0], pos[1] - s.pos[1]) <= HUNT.readRadiusM;
  }

  /** Next rung of the hint ladder: area -> compass (needs the player position) -> the building's name. */
  hint(pos: XZ | null): HuntHint | null {
    const s = this.stop;
    if (!this.started || !s || this.hintLevel >= 3) return null;
    this.hintLevel++; this.hintsTotal++;
    const level = this.hintLevel as 1 | 2 | 3;
    let h: HuntHint;
    if (level === 1) h = { level, kind: 'area', text: `It is in ${areaHint(s.pos, this.bounds)}.`, cost: HUNT.hintCost[1]! };
    else if (level === 2) {
      const text = pos ? `Head ${compassWord(pos, s.pos)}, about ${Math.max(10, Math.round(Math.hypot(pos[0] - s.pos[0], pos[1] - s.pos[1]) / 10) * 10)} m.` : `It is in ${areaHint(s.pos, this.bounds)}.`;
      h = { level, kind: 'compass', text, cost: HUNT.hintCost[2]! };
    } else h = { level, kind: 'building', text: `It is ${s.name}.`, cost: HUNT.hintCost[3]! };
    this.events.push({ kind: 'hint', hint: h });
    return h;
  }

  /**
   * The player read a plaque (interacted with the fact marker of `placeId`). Solves the current clue when it
   * is the right place; reading any other plaque costs nothing.
   */
  readPlaque(placeId: string): { ok: boolean; points: number; stop: HuntStop | null } {
    const s = this.stop;
    if (!this.started || !s) return { ok: false, points: 0, stop: null };
    if (placeId !== s.placeId) { this.events.push({ kind: 'wrong-plaque' }); return { ok: false, points: 0, stop: null }; }
    const points = this.stopValue;
    this.score += points;
    this.solved.push(points);
    this.events.push({ kind: 'solved', stop: s, points, hintsUsed: this.hintLevel, seconds: this.stopT });
    this.index++;
    this.hintLevel = 0; this.stopT = 0; this.trendRef = Infinity;
    this.proximity.level = 'cold'; this.proximity.trend = 'steady'; this.proximity.meters = Infinity; this.proximity.heat = 0;
    const next = this.stop;
    if (next) this.events.push({ kind: 'clue', stop: next }); else this.events.push({ kind: 'finished' });
    return { ok: true, points, stop: s };
  }

  result(completed = this.done): MiniResult {
    const frac = getActivity('scavenger-hunt').medalPoints!;
    const max = this.maxScore;
    return {
      activityId: 'scavenger-hunt', boardId: `scavenger-hunt:${this.plan.daily ?? 'free'}:${this.plan.length}`, scoreKind: 'points', score: this.score, completed, seed: this.plan.seed,
      medal: completed ? pointsMedal(this.score, { gold: max * frac.gold, silver: max * frac.silver, bronze: max * frac.bronze }) : null,
      stats: [
        { label: 'Found', value: `${this.solved.length} / ${this.plan.stops.length}` },
        { label: 'Hints used', value: String(this.hintsTotal) },
        { label: 'Time', value: `${Math.floor(this.t / 60)}:${String(Math.floor(this.t % 60)).padStart(2, '0')}` },
      ],
    };
  }
}

/**
 * Autoplay for the hunt: returns the direction to walk (unit XZ or [0,0]) and asks for hints / reads the
 * plaque itself. Low skill wanders and buys hints; high skill thinks briefly and walks straight there.
 */
export function huntBot(hunt: ScavengerHunt, pos: XZ, skill: number, rng: Rng, state: { stop: number; knowsAt: number; hints: number; wander: number; dir: XZ }, dt: number, out: XZ = [0, 0]): XZ {
  const s = hunt.stop;
  out[0] = 0; out[1] = 0;
  if (!s) return out;
  const k = clamp(skill, 0, 1);
  if (state.stop !== hunt.index) {
    state.stop = hunt.index;
    state.knowsAt = lerp(28, 2, k) * (0.7 + rng() * 0.6);
    state.hints = k > 0.85 ? 0 : k > 0.55 ? (rng() < 0.4 ? 1 : 0) : k > 0.25 ? 1 + Math.floor(rng() * 2) : 3;
    state.wander = 0;
  }
  if (hunt.hintLevel < state.hints && hunt.stopT > 1.5 + hunt.hintLevel * 3) hunt.hint(pos);
  if (hunt.canRead(pos)) { hunt.readPlaque(s.placeId); return out; }
  const knows = hunt.stopT >= state.knowsAt || hunt.hintLevel >= 3;
  if (knows) {
    const d = Math.hypot(s.pos[0] - pos[0], s.pos[1] - pos[1]) || 1;
    out[0] = (s.pos[0] - pos[0]) / d; out[1] = (s.pos[1] - pos[1]) / d;
  } else {
    // wandering: a new random heading every few seconds, biased by hot/cold (turn around when it gets colder)
    state.wander -= dt;
    if (state.wander <= 0 || hunt.proximity.trend === 'colder') {
      const a = rng() * Math.PI * 2;
      state.dir = [Math.sin(a), Math.cos(a)];
      state.wander = 2 + rng() * 3;
      hunt.proximity.trend = 'steady';
    }
    out[0] = state.dir[0]; out[1] = state.dir[1];
  }
  return out;
}

// ============================================================================================
// 7. TUNNEL MAZE DASH - on the graph of world/tunnels.json (procedural, imagined tunnels; see its disclaimer).
// ============================================================================================
export interface TunnelEdge { to: string; seg: number; length: number }
export interface TunnelPiece { seg: number; ax: number; az: number; bx: number; bz: number; half: number }
export interface TunnelGraph {
  nodes: Map<string, TunnelNode>;
  adj: Map<string, TunnelEdge[]>;
  /** Segments chopped into pieces of at most ~8 m (fog of war and collision work per piece). */
  pieces: TunnelPiece[];
  /** Polyline of each segment (index = TunnelEdge.seg), running a -> b. */
  lines: { a: string; b: string; points: XZ[]; length: number; width: number }[];
  stamps: { id: string; nodeId: string; name: string }[];
}

export function buildTunnelGraph(file: TunnelFile, pieceM = 8): TunnelGraph {
  const nodes = new Map<string, TunnelNode>();
  for (const n of file.nodes) nodes.set(n.id, n);
  const adj = new Map<string, TunnelEdge[]>();
  for (const id of nodes.keys()) adj.set(id, []);
  const pieces: TunnelPiece[] = [];
  const lines: TunnelGraph['lines'] = [];
  for (const s of file.segments) {
    if (!nodes.has(s.a) || !nodes.has(s.b) || !Array.isArray(s.points) || s.points.length < 2) continue;
    let length = 0;
    for (let i = 1; i < s.points.length; i++) length += Math.hypot(s.points[i]![0] - s.points[i - 1]![0], s.points[i]![1] - s.points[i - 1]![1]);
    const seg = lines.length;
    lines.push({ a: s.a, b: s.b, points: s.points, length, width: s.width });
    adj.get(s.a)!.push({ to: s.b, seg, length });
    adj.get(s.b)!.push({ to: s.a, seg, length });
    for (let i = 1; i < s.points.length; i++) {
      const p = s.points[i - 1]!, q = s.points[i]!;
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const n = Math.max(1, Math.ceil(len / pieceM));
      for (let k = 0; k < n; k++) {
        pieces.push({ seg, ax: lerp(p[0], q[0], k / n), az: lerp(p[1], q[1], k / n), bx: lerp(p[0], q[0], (k + 1) / n), bz: lerp(p[1], q[1], (k + 1) / n), half: Math.max(1, s.width / 2) });
      }
    }
  }
  return { nodes, adj, pieces, lines, stamps: file.stamps.filter((s) => nodes.has(s.nodeId)).map((s) => ({ id: s.id, nodeId: s.nodeId, name: s.name })) };
}

/** Dijkstra from one node: distance (metres along the tunnels) and predecessor for every reachable node. */
export function tunnelDistances(g: TunnelGraph, from: string): { dist: Map<string, number>; prev: Map<string, string> } {
  const dist = new Map<string, number>(), prev = new Map<string, string>();
  if (!g.nodes.has(from)) return { dist, prev };
  dist.set(from, 0);
  const open = new Set<string>([from]);
  const closed = new Set<string>();
  while (open.size > 0) {
    let u = '', best = Infinity;
    for (const id of open) { const d = dist.get(id)!; if (d < best || (d === best && id < u)) { best = d; u = id; } }
    open.delete(u); closed.add(u);
    for (const e of g.adj.get(u) ?? []) {
      if (closed.has(e.to)) continue;
      const nd = best + e.length;
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, u); open.add(e.to); }
    }
  }
  return { dist, prev };
}

export function shortestTunnelPath(g: TunnelGraph, from: string, to: string): { length: number; nodes: string[] } | null {
  const { dist, prev } = tunnelDistances(g, from);
  const length = dist.get(to);
  if (length === undefined) return null;
  const nodes = [to];
  let cur = to;
  while (cur !== from) { const p = prev.get(cur); if (p === undefined) return null; nodes.push(p); cur = p; }
  nodes.reverse();
  return { length, nodes };
}

/** The polyline (XZ points) that walks a node route through the graph. */
export function routePolyline(g: TunnelGraph, route: readonly string[]): XZ[] {
  const out: XZ[] = [];
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!, b = route[i]!;
    let bestEdge: TunnelEdge | null = null;
    for (const e of g.adj.get(a) ?? []) if (e.to === b && (!bestEdge || e.length < bestEdge.length)) bestEdge = e;
    if (!bestEdge) continue;
    const line = g.lines[bestEdge.seg]!;
    const pts = line.a === a ? line.points : line.points.slice().reverse();
    for (let k = out.length === 0 ? 0 : 1; k < pts.length; k++) out.push([pts[k]![0], pts[k]![1]]);
  }
  if (out.length === 0 && route.length === 1) { const n = g.nodes.get(route[0]!); if (n) out.push([n.pos[0], n.pos[1]]); }
  return out;
}

export const DASH = {
  /** Running speed of the built-in mover (the real game feeds real positions instead), m/s. */
  speed: 7,
  /** Fastest believable movement underground (server check), m/s. */
  maxSpeed: 13,
  reachM: 4.5,
  legM: [140, 420] as readonly [number, number],
  revealM: { normal: 30, 'lights-out': 11 },
  parFactor: { normal: 1, 'lights-out': 1.35 },
  glowSticks: 10,
  glowStickMinGapM: 6,
} as const;
export type DashVariant = 'normal' | 'lights-out';

export interface DashLeg { targetNode: string; kind: 'stamp' | 'exit'; label: string; pathM: number; route: string[] }
export interface DashPlan {
  seed: number;
  variant: DashVariant;
  startNode: string;
  startLabel: string;
  legs: DashLeg[];
  /** Shortest total route, metres. */
  totalM: number;
  medals: MedalTimes;
  /** Par = the gold time. */
  parMs: number;
  courseId: string;
}

export function dashMedals(totalM: number, variant: DashVariant): MedalTimes {
  const f = DASH.parFactor[variant];
  return {
    goldMs: Math.round((totalM / 6.2 + 4) * f * 1000),
    silverMs: Math.round((totalM / 4.6 + 8) * f * 1000),
    bronzeMs: Math.round((totalM / 3 + 12) * f * 1000),
  };
}

const nodeLabel = (n: TunnelNode): string => (n.label ?? (n.kind === 'access' ? 'Exit hatch' : 'Junction')).replace(/^[↑↓←→]\s*/u, '');

/**
 * A dash by seed: a random access point, `stamps` stamp chambers to visit in order (default 1), then a
 * different access point as the exit; every leg is within DASH.legM along the tunnels where the graph allows.
 * Par times come from the shortest route length.
 */
export function generateDash(g: TunnelGraph, seed: number, opts: { variant?: DashVariant; stamps?: number } = {}): DashPlan | null {
  const variant = opts.variant ?? 'normal';
  const rng = mulberry32((seed >>> 0) ^ 0x1d9e3f5);
  const access = [...g.nodes.values()].filter((n) => n.kind === 'access' && (g.adj.get(n.id)?.length ?? 0) > 0).map((n) => n.id).sort();
  if (access.length < 2) return null;
  const wantStamps = Math.max(0, Math.min(3, Math.floor(opts.stamps ?? 1)));
  const [legMin, legMax] = DASH.legM;
  const pickIn = (cands: { id: string; d: number }[]): { id: string; d: number } | null => {
    if (cands.length === 0) return null;
    const band = cands.filter((c) => c.d >= legMin && c.d <= legMax);
    const pool = band.length > 0 ? band : cands.slice().sort((a, b) => Math.abs(a.d - legMin) - Math.abs(b.d - legMin)).slice(0, 2);
    return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))]!;
  };
  for (let attempt = 0; attempt < 12; attempt++) {
    const startNode = access[Math.min(access.length - 1, Math.floor(rng() * access.length))]!;
    const legs: DashLeg[] = [];
    const visited = new Set<string>([startNode]);
    let cur = startNode, ok = true;
    for (let i = 0; i < wantStamps && ok; i++) {
      const { dist } = tunnelDistances(g, cur);
      const c = pickIn(g.stamps.filter((s) => !visited.has(s.nodeId) && dist.has(s.nodeId)).map((s) => ({ id: s.nodeId, d: dist.get(s.nodeId)! })));
      if (!c) { ok = false; break; }
      const path = shortestTunnelPath(g, cur, c.id)!;
      const stamp = g.stamps.find((s) => s.nodeId === c.id)!;
      legs.push({ targetNode: c.id, kind: 'stamp', label: stamp.name, pathM: path.length, route: path.nodes });
      visited.add(c.id); cur = c.id;
    }
    if (!ok && g.stamps.length > 0 && wantStamps > 0) continue;
    const { dist } = tunnelDistances(g, cur);
    const exit = pickIn(access.filter((id) => !visited.has(id) && dist.has(id)).map((id) => ({ id, d: dist.get(id)! })));
    if (!exit) continue;
    const path = shortestTunnelPath(g, cur, exit.id)!;
    legs.push({ targetNode: exit.id, kind: 'exit', label: nodeLabel(g.nodes.get(exit.id)!), pathM: path.length, route: path.nodes });
    const totalM = legs.reduce((s, l) => s + l.pathM, 0);
    if (totalM > 900 && attempt < 11) continue;                  // keep a round under about two minutes of running
    const medals = dashMedals(totalM, variant);
    return { seed: seed >>> 0, variant, startNode, startLabel: nodeLabel(g.nodes.get(startNode)!), legs, totalM, medals, parMs: medals.goldMs, courseId: `dash-${variant}-${(seed >>> 0).toString(36)}` };
  }
  return null;
}

/** The dash as a TrialCourse (for ghosts, splits and validateRun): start node, then each target, 1 m above the floor. */
export function dashCourse(g: TunnelGraph, plan: DashPlan): TrialCourse {
  const at = (id: string): Checkpoint3 => { const n = g.nodes.get(id)!; return { pos: [n.pos[0], n.y + 1, n.pos[1]], radius: DASH.reachM }; };
  return {
    id: plan.courseId, name: `Tunnel dash to ${plan.legs[plan.legs.length - 1]?.label ?? 'the exit'}`, zone: 'ucla',
    checkpoints: [at(plan.startNode), ...plan.legs.map((l) => at(l.targetNode))], lengthM: plan.totalM, medals: plan.medals, maxSpeed: DASH.maxSpeed,
  };
}

/** Nearest point on the tunnel network; returns the piece index and distance (-1 when the graph is empty). */
export function nearestTunnelPoint(g: TunnelGraph, x: number, z: number, out: { x: number; z: number; d: number; piece: number }): typeof out {
  let best = Infinity, bi = -1, bx = x, bz = z;
  const ps = g.pieces;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i]!;
    const dx = p.bx - p.ax, dz = p.bz - p.az;
    const l2 = dx * dx + dz * dz;
    let k = l2 > 0 ? ((x - p.ax) * dx + (z - p.az) * dz) / l2 : 0;
    k = k < 0 ? 0 : k > 1 ? 1 : k;
    const cx = p.ax + dx * k, cz = p.az + dz * k;
    const d = (x - cx) * (x - cx) + (z - cz) * (z - cz);
    if (d < best) { best = d; bi = i; bx = cx; bz = cz; }
  }
  out.x = bx; out.z = bz; out.d = Math.sqrt(best); out.piece = bi;
  return out;
}

/** Keeps a point inside the tunnels: if it is further from the centre line than the tunnel is wide, it is pulled back. */
export function constrainToTunnels(g: TunnelGraph, pos: XZ, scratch = { x: 0, z: 0, d: 0, piece: -1 }): XZ {
  nearestTunnelPoint(g, pos[0], pos[1], scratch);
  if (scratch.piece < 0) return pos;
  const allow = Math.max(0.3, g.pieces[scratch.piece]!.half - 0.35);
  if (scratch.d > allow) {
    const k = allow / scratch.d;
    pos[0] = scratch.x + (pos[0] - scratch.x) * k; pos[1] = scratch.z + (pos[1] - scratch.z) * k;
  }
  return pos;
}

/** Which tunnel pieces the player has seen. */
export class FogOfWar {
  readonly seen: Uint8Array;
  seenCount = 0;
  private readonly g: TunnelGraph;
  constructor(g: TunnelGraph) { this.g = g; this.seen = new Uint8Array(g.pieces.length); }
  /** Reveals every piece with an end within `radius` of the point. Returns how many pieces were new. */
  reveal(x: number, z: number, radius: number): number {
    const r2 = radius * radius, ps = this.g.pieces;
    let fresh = 0;
    for (let i = 0; i < ps.length; i++) {
      if (this.seen[i]) continue;
      const p = ps[i]!;
      const mx = (p.ax + p.bx) / 2 - x, mz = (p.az + p.bz) / 2 - z;
      if (mx * mx + mz * mz <= r2) { this.seen[i] = 1; fresh++; }
    }
    this.seenCount += fresh;
    return fresh;
  }
  get fraction(): number { return this.seen.length ? this.seenCount / this.seen.length : 0; }
}

export type DashEvent =
  | { kind: 'go'; leg: DashLeg }
  | { kind: 'reveal'; pieces: number }
  | { kind: 'glow-stick'; x: number; z: number; left: number }
  | { kind: 'reached'; leg: DashLeg; index: number; ms: number; last: boolean }
  | { kind: 'finished'; ms: number; medal: Medal };

export class TunnelDash {
  readonly g: TunnelGraph;
  readonly plan: DashPlan;
  readonly fog: FogOfWar;
  readonly pos: XZ;
  /**
   * Floor height under the player: blends from the last reached node's floor to the target's as the player
   * closes in (continuous, so a recorded ghost never "teleports" vertically between nodes at different depths).
   */
  y = 0;
  private fromY = 0;
  private legStartD = 1;
  yaw = 0;
  legIndex = 0;
  ms = 0;
  started = false;
  finishedMs: number | null = null;
  readonly splits: number[] = [];
  readonly glow: XZ[] = [];
  /** Metres travelled. */
  travelled = 0;
  private revealT = 0;
  private readonly scratch = { x: 0, z: 0, d: 0, piece: -1 };
  private readonly events = new Outbox<DashEvent>();

  constructor(g: TunnelGraph, plan: DashPlan) {
    this.g = g; this.plan = plan; this.fog = new FogOfWar(g);
    const n = g.nodes.get(plan.startNode)!;
    this.pos = [n.pos[0], n.pos[1]];
    this.y = this.fromY = fin0(n.y);
    this.beginLeg();
  }

  private beginLeg(): void {
    const leg = this.leg, t = leg ? this.g.nodes.get(leg.targetNode) : undefined;
    this.fromY = this.y;
    this.legStartD = t ? Math.max(DASH.reachM + 1, Math.hypot(t.pos[0] - this.pos[0], t.pos[1] - this.pos[1])) : 1;
  }

  get done(): boolean { return this.finishedMs !== null; }
  get leg(): DashLeg | null { return this.plan.legs[this.legIndex] ?? null; }
  get revealRadius(): number { return DASH.revealM[this.plan.variant]; }
  get glowLeft(): number { return DASH.glowSticks - this.glow.length; }
  /** Position of the current target node. */
  targetPos(out: XZ = [0, 0]): XZ {
    const n = this.leg ? this.g.nodes.get(this.leg.targetNode) : undefined;
    if (n) { out[0] = n.pos[0]; out[1] = n.pos[1]; }
    return out;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.fog.reveal(this.pos[0], this.pos[1], this.revealRadius);
    if (this.leg) this.events.push({ kind: 'go', leg: this.leg });
  }

  /** Built-in mover: walk in direction (dx, dz) (any length <= 1 scales the speed) for dt seconds, staying in the tunnels. */
  move(dx: number, dz: number, dt: number): void {
    if (!this.started || this.done || !Number.isFinite(dx) || !Number.isFinite(dz) || !(dt > 0)) return;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const k = (Math.min(1, len) / len) * DASH.speed * Math.min(dt, 0.1);
    const ox = this.pos[0], oz = this.pos[1];
    this.pos[0] += dx * k; this.pos[1] += dz * k;
    constrainToTunnels(this.g, this.pos, this.scratch);
    this.travelled += Math.hypot(this.pos[0] - ox, this.pos[1] - oz);
    this.yaw = Math.atan2(-dx, -dz);
  }

  /** For the real game: the player's actual position in the tunnel level. */
  setPosition(x: number, z: number, yaw = this.yaw): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    this.travelled += Math.min(50, Math.hypot(x - this.pos[0], z - this.pos[1]));
    this.pos[0] = x; this.pos[1] = z; this.yaw = yaw;
  }

  /** Drops a glow stick where the player stands (limited supply, not on top of another one). */
  dropGlowStick(): boolean {
    if (!this.started || this.done || this.glowLeft <= 0) return false;
    for (const s of this.glow) if (Math.hypot(s[0] - this.pos[0], s[1] - this.pos[1]) < DASH.glowStickMinGapM) return false;
    this.glow.push([this.pos[0], this.pos[1]]);
    this.events.push({ kind: 'glow-stick', x: this.pos[0], z: this.pos[1], left: this.glowLeft });
    return true;
  }

  update(dt: number): DashEvent[] {
    this.events.begin();
    if (!this.started || this.done || !(dt > 0) || !Number.isFinite(dt)) return this.events.end();
    this.ms += Math.min(dt, 0.25) * 1000;
    this.revealT -= dt;
    if (this.revealT <= 0) {
      this.revealT = 0.2;
      const n = this.fog.reveal(this.pos[0], this.pos[1], this.revealRadius);
      if (n > 0) this.events.push({ kind: 'reveal', pieces: n });
    }
    const leg = this.leg;
    if (leg) {
      const t = this.g.nodes.get(leg.targetNode)!;
      const dist = Math.hypot(t.pos[0] - this.pos[0], t.pos[1] - this.pos[1]);
      this.y = lerp(this.fromY, fin0(t.y), clamp(1 - (dist - DASH.reachM) / (this.legStartD - DASH.reachM), 0, 1));
      if (dist <= DASH.reachM) {
        const ms = Math.round(this.ms);
        this.splits.push(ms);
        this.y = fin0(t.y);
        const last = this.legIndex === this.plan.legs.length - 1;
        this.events.push({ kind: 'reached', leg, index: this.legIndex, ms, last });
        this.legIndex++;
        this.beginLeg();
        if (last) { this.finishedMs = ms; this.events.push({ kind: 'finished', ms, medal: medalFor(ms, this.plan.medals) }); }
        else this.events.push({ kind: 'go', leg: this.leg! });
      }
    }
    return this.events.end();
  }

  result(ghost?: string): MiniResult {
    const completed = this.done;
    const ms = this.finishedMs ?? Math.round(this.ms);
    const r: MiniResult = {
      activityId: 'tunnel-dash', boardId: `tunnel-dash:${this.plan.courseId}`, scoreKind: 'time', score: ms, completed, seed: this.plan.seed,
      medal: completed ? medalFor(ms, this.plan.medals) : null,
      stats: [
        { label: 'Par', value: `${(this.plan.parMs / 1000).toFixed(1)} s` },
        { label: 'Shortest route', value: `${Math.round(this.plan.totalM)} m` },
        { label: 'You ran', value: `${Math.round(this.travelled)} m` },
        { label: 'Map explored', value: `${Math.round(this.fog.fraction * 100)}%` },
      ],
    };
    if (ghost && completed) r.ghost = ghost;
    return r;
  }
}

/**
 * Autoplay for the dash. Walks node to node; at each node a skilled bot takes the shortest-route hop, an
 * unskilled one often picks a random branch (preferring ones it has not tried). Returns the walk direction.
 */
export function dashBot(dash: TunnelDash, skill: number, rng: Rng, state: { at: string; path: XZ[]; visits: Map<string, number> }, out: XZ = [0, 0]): XZ {
  out[0] = 0; out[1] = 0;
  const leg = dash.leg;
  if (!leg) return out;
  if (!state.at) state.at = dash.plan.startNode;
  while (state.path.length > 0 && Math.hypot(state.path[0]![0] - dash.pos[0], state.path[0]![1] - dash.pos[1]) < 0.6) state.path.shift();
  if (state.path.length === 0) {
    const g = dash.g;
    if (state.at === leg.targetNode) return out;
    const sp = shortestTunnelPath(g, state.at, leg.targetNode);
    const edges = g.adj.get(state.at) ?? [];
    if (!sp || sp.nodes.length < 2 || edges.length === 0) return out;
    let next = sp.nodes[1]!;
    const k = clamp(skill, 0, 1);
    if (rng() > 0.25 + 0.75 * k && edges.length > 1) {
      // lost: least-visited neighbour, random tie-break
      let best = Infinity;
      for (const e of edges) { const v = (state.visits.get(e.to) ?? 0) + rng() * 0.9; if (v < best) { best = v; next = e.to; } }
    }
    state.visits.set(state.at, (state.visits.get(state.at) ?? 0) + 1);
    state.path = routePolyline(g, [state.at, next]).slice(1);
    state.at = next;
    if (rng() < 0.15 + 0.3 * (1 - k)) dash.dropGlowStick();
  }
  const p = state.path[0];
  if (!p) return out;
  const d = Math.hypot(p[0] - dash.pos[0], p[1] - dash.pos[1]) || 1;
  out[0] = (p[0] - dash.pos[0]) / d; out[1] = (p[1] - dash.pos[1]) / d;
  return out;
}

// ============================================================================================
// 8. LEADERBOARDS - additive wire protocol (merge C2SMini / S2CMini into C2S / S2C at integration time)
// and the server-side helpers. Board ids: the activity id for point games ('free-throw'), or
// `${activityId}:${courseId}` for time games ('swing-trial:trial-abc', 'tunnel-dash:dash-normal-1x2').
// ============================================================================================
export interface MiniBoardEntry {
  name: string;
  /** Points, or ms for time boards. */
  score: number;
  medal?: Medal;
  /** Epoch ms. */
  at: number;
  /** True when a ghost is stored for this entry (fetch it with mini:ghost). */
  hasGhost?: boolean;
}

/**
 * A swing-trial course as it travels with a submission (the server has no terrain, so it cannot regenerate the
 * rings): checkpoints [x, y, z, radius] in absolute zone coordinates (0.01 m) + [gold, silver, bronze] ms. The
 * board id is `swing-trial:<courseWireId(wire)>`, so a board and its rings cannot be separated: everybody on a
 * board flew the same course, and validateRun checks the ghost against exactly those rings.
 */
export interface MiniCourseWire { cps: [number, number, number, number][]; medals: [number, number, number] }
export const COURSE_WIRE_LIMITS = { minCps: 2, maxCps: 40, minLengthM: 40, minRadius: 2, maxRadius: 40, maxCoord: 50_000 } as const;
const q2 = (v: number): number => Math.round(v * 100) / 100 + 0;
export function courseToWire(course: Pick<TrialCourse, 'checkpoints' | 'medals'>): MiniCourseWire {
  return {
    cps: course.checkpoints.map((c) => [q2(c.pos[0]), q2(c.pos[1]), q2(c.pos[2]), q2(c.radius)]),
    medals: [Math.round(course.medals.goldMs), Math.round(course.medals.silverMs), Math.round(course.medals.bronzeMs)],
  };
}
/** Course id bound to the wire content ("c" + base-36 hash). */
export function courseWireId(w: MiniCourseWire): string { return `c${hashSeed(JSON.stringify([w.cps, w.medals])).toString(36)}`; }
/** Strict decoder: a clean wire copy or null (shape, counts, finite bounded numbers, increasing medal times). */
export function parseCourseWire(raw: unknown): MiniCourseWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { cps?: unknown; medals?: unknown };
  const L = COURSE_WIRE_LIMITS;
  if (!Array.isArray(r.cps) || r.cps.length < L.minCps || r.cps.length > L.maxCps || !Array.isArray(r.medals) || r.medals.length !== 3) return null;
  const cps: [number, number, number, number][] = [];
  for (const c of r.cps) {
    if (!Array.isArray(c) || c.length !== 4 || !c.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= L.maxCoord)) return null;
    if (c[3] < L.minRadius || c[3] > L.maxRadius) return null;
    cps.push([q2(c[0]), q2(c[1]), q2(c[2]), q2(c[3])]);
  }
  const m = r.medals as unknown[];
  if (!m.every((v) => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= TRIAL_LIMITS.maxMs) || !((m[0] as number) <= (m[1] as number) && (m[1] as number) <= (m[2] as number))) return null;
  return { cps, medals: [m[0] as number, m[1] as number, m[2] as number] };
}
/** The TrialCourse of a wire (id = courseWireId). Null when the course is degenerate (too short to be a race). */
export function courseFromWire(w: MiniCourseWire, name = 'Swing time trial', zone: ZoneId = 'ucla'): TrialCourse | null {
  const checkpoints: Checkpoint3[] = w.cps.map((c) => ({ pos: [c[0], c[1], c[2]], radius: c[3] }));
  const lengthM = courseLength(checkpoints);
  if (!(lengthM >= COURSE_WIRE_LIMITS.minLengthM)) return null;
  return { id: courseWireId(w), name, zone, checkpoints, lengthM, medals: { goldMs: w.medals[0], silverMs: w.medals[1], bronzeMs: w.medals[2] } };
}

export type C2SMini =
  | { t: 'mini:submit'; boardId: string; score: number; seed?: number; ghost?: string; course?: MiniCourseWire }
  | { t: 'mini:top'; boardId: string; n?: number }
  | { t: 'mini:ghost'; boardId: string; name: string };
export type S2CMini =
  | { t: 'mini:submitted'; boardId: string; accepted: boolean; rank?: number; best?: number; reason?: string }
  | { t: 'mini:top'; boardId: string; scoreKind: 'points' | 'time'; entries: MiniBoardEntry[]; you?: { rank: number; score: number } }
  | { t: 'mini:ghost'; boardId: string; name: string; ghost: string | null };

export const MINI_LIMITS = {
  boardSize: 50,
  topDefault: 10,
  topMax: 50,
  boardIdMaxLen: 80,
  nameMaxLen: 24,
  /** Ghosts are kept for this many leading entries of a time board. */
  ghostsKept: 10,
  submitCooldownMs: 3_000,
  maxBoards: 400,
  maxHuntScore: 20 * HUNT.stopPoints,
} as const;

export function isC2SMiniType(t: unknown): t is C2SMini['t'] { return t === 'mini:submit' || t === 'mini:top' || t === 'mini:ghost'; }

/** `${activityId}` or `${activityId}:${rest}` -> the activity, or null for an unknown board. */
export function boardActivity(boardId: unknown): ActivityId | null {
  if (typeof boardId !== 'string' || boardId.length === 0 || boardId.length > MINI_LIMITS.boardIdMaxLen || !/^[a-z0-9:._-]+$/i.test(boardId)) return null;
  const id = boardId.split(':')[0] as ActivityId;
  return ACTIVITY_IDS.includes(id) ? id : null;
}
export function boardScoreKind(boardId: string): 'points' | 'time' | null {
  const a = boardActivity(boardId);
  return a ? getActivity(a).scoreKind : null;
}

/** Strict decoder for client -> server frames: a clean copy (unknown fields dropped) or null. */
export function parseC2SMini(raw: unknown): C2SMini | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (!isC2SMiniType(m.t) || boardActivity(m.boardId) === null) return null;
  const boardId = m.boardId as string;
  if (m.t === 'mini:top') {
    if (m.n !== undefined && !(typeof m.n === 'number' && Number.isInteger(m.n) && m.n >= 1 && m.n <= MINI_LIMITS.topMax)) return null;
    return m.n === undefined ? { t: 'mini:top', boardId } : { t: 'mini:top', boardId, n: m.n as number };
  }
  if (m.t === 'mini:ghost') {
    if (typeof m.name !== 'string' || m.name.length === 0 || m.name.length > MINI_LIMITS.nameMaxLen) return null;
    return { t: 'mini:ghost', boardId, name: m.name };
  }
  if (typeof m.score !== 'number' || !Number.isFinite(m.score) || m.score < 0) return null;
  const out: C2SMini = { t: 'mini:submit', boardId, score: m.score };
  if (m.seed !== undefined) { if (typeof m.seed !== 'number' || !Number.isInteger(m.seed) || m.seed < 0 || m.seed > 0xffffffff) return null; out.seed = m.seed; }
  if (m.ghost !== undefined) { if (typeof m.ghost !== 'string' || m.ghost.length > TRIAL_LIMITS.maxGhostChars) return null; out.ghost = m.ghost; }
  if (m.course !== undefined) { const c = parseCourseWire(m.course); if (!c) return null; out.course = c; }
  return out;
}

/** Highest score a hunt board can hold: `scavenger-hunt:<daily|free>:<stops>` -> stops * HUNT.stopPoints (0 for a malformed id). */
export function huntBoardMaxScore(boardId: string): number {
  const m = /^scavenger-hunt:[a-z0-9-]+:(\d{1,2})$/i.exec(boardId);
  const stops = m ? Number(m[1]) : 0;
  return stops >= 1 && stops <= HUNT.lengths[HUNT.lengths.length - 1]! ? stops * HUNT.stopPoints : 0;
}

/**
 * Sanity check of a submission. Point games: an integer within what the rules can possibly produce. Time
 * games: pass the course (the server looks it up / regenerates it from the board id) and the run goes through
 * validateRun; without a course only the global limits apply. Returns null when acceptable.
 */
export function validateSubmission(msg: Extract<C2SMini, { t: 'mini:submit' }>, course?: TrialCourse | null): string | null {
  const a = boardActivity(msg.boardId);
  if (!a) return 'unknown board';
  const info = getActivity(a);
  if (info.scoreKind === 'time') {
    if (course) return validateRun(course, { ms: msg.score, ghost: msg.ghost });
    if (!(msg.score >= 1000) || msg.score > TRIAL_LIMITS.maxMs) return 'implausible time';
    if (msg.ghost !== undefined && !decodeGhost(msg.ghost)) return 'ghost does not decode';
    return null;
  }
  if (msg.ghost !== undefined) return 'this board takes no ghost';
  if (!Number.isInteger(msg.score)) return 'score must be a whole number';
  if (!(msg.score > 0)) return 'no points scored'; // a scoreless round is not a board entry (it used to rank "1st" on an empty board)
  const max = a === 'free-throw' ? FREE_THROW_MAX_SCORE : a === 'home-run-derby' ? DERBY_MAX_SCORE : a === 'field-goal' ? FIELD_GOAL_MAX_SCORE : huntBoardMaxScore(msg.boardId);
  if (msg.score > max) return 'score higher than the rules allow';
  return null;
}

/**
 * Inserts an entry (best first: high points / low time; one entry per name; capped). Returns the new list and
 * the 1-based rank of the name afterwards (0 when it did not make the board).
 */
export function insertMiniEntry(entries: readonly MiniBoardEntry[], entry: MiniBoardEntry, kind: 'points' | 'time'): { entries: MiniBoardEntry[]; rank: number; improved: boolean } {
  const better = (a: number, b: number): boolean => (kind === 'time' ? a < b : a > b);
  const name = String(entry.name).slice(0, MINI_LIMITS.nameMaxLen);
  const prev = entries.find((e) => e.name === name);
  let list = entries.slice();
  let improved = false;
  if (!prev || better(entry.score, prev.score)) {
    improved = true;
    list = list.filter((e) => e.name !== name);
    list.push({ ...entry, name });
    list.sort((a, b) => (kind === 'time' ? a.score - b.score : b.score - a.score) || a.at - b.at);
    list = list.slice(0, MINI_LIMITS.boardSize);
    if (kind === 'time') list = list.map((e, i) => (i >= MINI_LIMITS.ghostsKept && e.hasGhost ? { ...e, hasGhost: false } : e));
  }
  return { entries: list, rank: list.findIndex((e) => e.name === name) + 1, improved };
}

/** The slice of a board for the results screen: the top `n` plus the player's own row when it is further down. */
export function boardSnippet(entries: readonly MiniBoardEntry[], me: string, n = 5): { rank: number; entry: MiniBoardEntry; me: boolean }[] {
  const out = entries.slice(0, n).map((entry, i) => ({ rank: i + 1, entry, me: entry.name === me }));
  const mine = entries.findIndex((e) => e.name === me);
  if (mine >= n) out.push({ rank: mine + 1, entry: entries[mine]!, me: true });
  return out;
}
