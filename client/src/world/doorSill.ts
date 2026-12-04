// Where does somebody who WALKS UP to a door stand? Pure (no three.js / DOM): the scene's ground probe, its
// collider and the controller's climb rule (player/climbRule.ts).
//
// The highest surface at the stand-off point in front of a door is not always that: a stair flight, a model's
// plinth or a bank may pass over or beside the doorstep (Boelter Hall door 0: the door is at the foot of a 10 m
// bank, a steep flight cut into the bank crosses the point 1.8 m in front of it at +3.4 m). The approach surface is
// the ground that is connected to the surroundings ON FOOT IN BOTH DIRECTIONS (every step climbable there and
// back: no ledge that can only be dropped off, no flight that can only be descended), nearest the stand-off point
// and within reach of the door's prompt.
//
// Method: 0.5 m grid centred on the stand-off point; flood inward from the rim of a box round it over cells free
// of solids, along edges canClimb accepts both ways (heights follow the walker: probe(x, z, fromY)).
import type { Building } from '../../../shared/types.ts';
import { canClimb, type GroundProbe } from '../player/climbRule.ts';
import { PLAYER_RADIUS } from '../player/playerConst.ts';
import type { Collider } from './collision.ts';
import { entranceFrame } from './entrances.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF } from './entranceRules.ts';

export interface DoorApproach {
  /** The spot (free of solids) and the height of the walkable surface there. */
  x: number; z: number; y: number;
  /** false: no ground within reach of the prompt is connected to the surroundings — (x, z) is the stand-off point, y the highest surface there. */
  connected: boolean;
  /** Distance of the spot from the stand-off point (m). */
  dist: number;
}

export interface DoorApproachOptions { /** Half size of the box searched (default 16 m). */ radius?: number; /** Grid step (default 0.5 m). */ step?: number }

type DoorBuilding = Pick<Building, 'footprint' | 'holes' | 'entrances'>;

export function doorApproach(b: DoorBuilding, entranceIndex: number, probe: GroundProbe, collider: Collider | null, opts: DoorApproachOptions = {}): DoorApproach {
  return finish(doorApproachSteps(b, entranceIndex, probe, collider, opts));
}

/** Runs a resumable search to its end. */
function finish<T>(it: Generator<void, T>): T {
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

/**
 * doorApproach() as a resumable search: yields after every grid cell (a rim cell, or a reached cell and its four
 * neighbours: a few dozen ground / collider queries), so a caller on a frame budget (courtyards/doorAccess.ts
 * checkCourtDoor) can spread it over frames. Same answer as doorApproach().
 */
export function* doorApproachSteps(b: DoorBuilding, entranceIndex: number, probe: GroundProbe, collider: Collider | null, opts: DoorApproachOptions = {}): Generator<void, DoorApproach> {
  const f = entranceFrame(b, b.entrances[entranceIndex]);
  const sx = f.x + f.nx * ENTRANCE_STANDOFF, sz = f.z + f.nz * ENTRANCE_STANDOFF;
  const step = opts.step ?? 0.5, half = Math.max(2, Math.ceil((opts.radius ?? 16) / step)), n = 2 * half + 1;
  const x0 = sx - half * step, z0 = sz - half * step;
  // 0 not seen, 1 reached, 2 blocked at the height it was first tried from
  const state = new Uint8Array(n * n), h = new Float32Array(n * n), queue = new Int32Array(n * n);
  const tmp = { x: 0, z: 0 };
  const free = (x: number, z: number, y: number): boolean => { tmp.x = x; tmp.z = z; return !collider?.resolveCircle(tmp, PLAYER_RADIUS, y); };
  const sub = Math.max(1, Math.round(step / 0.25));
  /** Walk a -> b in 0.25 m steps from feet height y; the height arrived at, or NaN when a step is refused. */
  const walk = (ax: number, az: number, bx: number, bz: number, y: number): number => {
    let px = ax, pz = az;
    for (let k = 1; k <= sub; k++) {
      const x = ax + ((bx - ax) * k) / sub, z = az + ((bz - az) * k) / sub;
      if (!canClimb(probe, px, pz, x, z, y)) return NaN;
      px = x; pz = z; y = probe(x, z, y);
    }
    return y;
  };
  let head = 0, tail = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (r !== 0 && c !== 0 && r !== n - 1 && c !== n - 1) continue;
    yield;
    const i = r * n + c, x = x0 + c * step, z = z0 + r * step, y = probe(x, z, Infinity);
    if (!Number.isFinite(y) || !free(x, z, y)) { state[i] = 2; continue; }
    state[i] = 1; h[i] = y; queue[tail++] = i;
  }
  while (head < tail) {
    yield;
    const i = queue[head++], c = i % n, r = (i - c) / n, ax = x0 + c * step, az = z0 + r * step;
    for (let k = 0; k < 4; k++) {
      const nc = c + (k === 0 ? 1 : k === 1 ? -1 : 0), nr = r + (k === 2 ? 1 : k === 3 ? -1 : 0);
      if (nc < 0 || nr < 0 || nc >= n || nr >= n) continue;
      const j = nr * n + nc;
      if (state[j] === 1) continue;
      const bx = x0 + nc * step, bz = z0 + nr * step, y = walk(ax, az, bx, bz, h[i]);
      // there and back: the same ground, on foot
      if (Number.isNaN(y) || !free(bx, bz, y)) continue;
      const back = walk(bx, bz, ax, az, y);
      if (Number.isNaN(back) || Math.abs(back - h[i]) > 0.05) continue;
      state[j] = 1; h[j] = y; queue[tail++] = j;
    }
  }
  let best = -1, bd = ENTRANCE_REACH;
  for (let i = 0; i < n * n; i++) {
    if (state[i] !== 1) continue;
    const d = Math.hypot(x0 + (i % n) * step - sx, z0 + Math.floor(i / n) * step - sz);
    if (d < bd - 1e-9) { bd = d; best = i; }
  }
  if (best < 0) return { x: sx, z: sz, y: probe(sx, sz, Infinity), connected: false, dist: 0 };
  return { x: x0 + (best % n) * step, z: z0 + Math.floor(best / n) * step, y: h[best], connected: true, dist: bd };
}

/** Height of the walkable surface a player reaches when walking up to entrance `entranceIndex` of `b` (see doorApproach). */
export function doorApproachY(b: DoorBuilding, entranceIndex: number, probe: GroundProbe, collider: Collider | null, opts?: DoorApproachOptions): number {
  return doorApproach(b, entranceIndex, probe, collider, opts).y;
}

/**
 * Where LEAVING a building by entrance `entranceIndex` puts the player (interior/index.ts exitBuilding): the approach
 * spot when ground connected to the surroundings lies within reach of the door, else null (the caller then uses
 * interior/doorKeys.ts exitSpot on the highest surface). Shared with scripts/world-sweep.ts.
 */
export function leaveSpot(b: DoorBuilding, entranceIndex: number, probe: GroundProbe, collider: Collider | null): { x: number; z: number; y: number } | null {
  return finish(leaveSpotSteps(b, entranceIndex, probe, collider));
}

/** leaveSpot() as a resumable search (doorApproachSteps: yields after every grid cell). */
export function* leaveSpotSteps(b: DoorBuilding, entranceIndex: number, probe: GroundProbe, collider: Collider | null): Generator<void, { x: number; z: number; y: number } | null> {
  const a = yield* doorApproachSteps(b, entranceIndex, probe, collider);
  return a.connected && a.dist < 8 ? { x: a.x, z: a.z, y: a.y } : null;
}
