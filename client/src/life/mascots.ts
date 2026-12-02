// Joe Bruin and Josie Bruin: the two costumed bear mascots as campus characters. Pure data + schedule, no three.js
// and no DOM (tests/life/mascots.test.ts); mascotView.ts draws them and app/features/mascots.ts wires them in.
//
// DETERMINISTIC like the rest of client/src/life: where they are is a function of (the stop list, built from the
// world data; the walk graph routes between stops, which A* finds the same on every client; the shared server clock).
// Two players see them at the same spot doing the same scheduled act. Only reactions to a player (turning to face
// them, the greeting bubble, the emote after E) are local.
//
// The tour: Bruin Bear statue (Bruin Plaza) -> Royce Quad -> Pauley Pavilion north plaza (by the John Wooden statue),
// walking the campus paths between them, then off to the Rose Bowl (the bus is not drawn), where they stand on the
// field in front of the UCLA student section, then back to the bear.

import type { XZ, ZoneId } from '../../../shared/types.ts';
import { hash01, yawOf } from '../ambient/rng.ts';
import type { WalkGraph } from '../ambient/walkGraph.ts';
import { pathFromPoints, sampleAt, type PathRec } from './crowd.ts';

export type MascotId = 'joe' | 'josie';
export interface MascotDef {
  id: MascotId;
  name: string;
  /** Prop GLB built by tools/blender/characters/bruin_mascots.py. */
  model: string;
  /** Where this one stands beside the other, seen from behind them: -1 left, +1 right. */
  side: -1 | 1;
  /** Fallback shirt colour when the model cannot load. */
  color: string;
}
export const MASCOTS: readonly MascotDef[] = [
  { id: 'joe', name: 'Joe Bruin', model: 'models/props/mascot/joe_bruin.glb', side: -1, color: '#2774ae' },
  { id: 'josie', name: 'Josie Bruin', model: 'models/props/mascot/josie_bruin.glb', side: 1, color: '#ffd100' },
];

export type StopId = 'bear' | 'royce' | 'pauley' | 'rosebowl';
export const STOP_ORDER: readonly StopId[] = ['bear', 'royce', 'pauley', 'rosebowl'];
export const STOP_LABEL: Record<StopId, string> = {
  bear: 'Bruin Plaza, by the Bruin Bear', royce: 'Royce Quad', pauley: 'Pauley Pavilion, north plaza', rosebowl: 'Rose Bowl, on the field by the student section',
};
/** Seconds spent at each stop per tour. */
export const DWELL: Record<StopId, number> = { bear: 300, royce: 240, pauley: 240, rosebowl: 360 };
/** Walking speed between stops (m/s): an easy costumed stroll. */
export const WALK_SPEED = 1.25;
/** Josie walks this far (m) behind Joe on the path, and this far to his side. */
export const FOLLOW_GAP = 1.6, FOLLOW_SIDE = 0.45;
/** Side by side at a stop: each stands this far (m) from the stop point. */
export const STAND_APART = 0.85;
/** Tour clock anchor (epoch s): only shifts where the tour is at t = 0. */
export const TOUR_EPOCH = 1_767_225_600;   // 2026-01-01 00:00 UTC

export interface MascotStop { id: StopId; zone: ZoneId; x: number; z: number; /** three.js yaw they face. */ yaw: number }

type Leg =
  | { kind: 'dwell'; stop: StopId; t0: number; t1: number }
  | { kind: 'walk'; from: StopId; to: StopId; path: PathRec; t0: number; t1: number };

export interface MascotPlan { stops: Record<StopId, MascotStop>; legs: Leg[]; period: number }

/** Acts they do on their own at a stop, on a shared schedule. 'high-five' only answers a player. */
export type MascotAct = 'idle' | 'walk' | 'wave' | 'cheer' | 'dance-bounce' | 'dance-shuffle' | 'eight-clap' | 'high-five';
export const ACT_SECONDS: Record<Exclude<MascotAct, 'idle' | 'walk'>, number> = {
  wave: 2.4, cheer: 2.4, 'dance-bounce': 6, 'dance-shuffle': 6, 'eight-clap': 12.5, 'high-five': 1.8,
};
/** Scheduled acts come in slots of this many seconds. */
export const ACT_SLOT = 16;

export interface MascotState {
  id: MascotId;
  zone: ZoneId;
  x: number; z: number; yaw: number;
  /** m/s along the ground (0 at a stop). */
  speed: number;
  /** The stop they are at, or null while walking. */
  stop: StopId | null;
  /** Next stop (while walking) or this one. */
  next: StopId;
  act: MascotAct;
  /** Seconds into `act`. */
  actT: number;
}

/**
 * The tour as legs: dwell at each stop; walk the campus legs (bear -> royce -> pauley) on `route`; the hops to and from
 * the Rose Bowl are instant (they take the bus, which is not drawn). `route` returns null when no path exists: that
 * leg is then a straight line (only when the data is broken; tests require a real route).
 */
export function planTour(stops: Record<StopId, MascotStop>, route: (a: MascotStop, b: MascotStop) => PathRec | null): MascotPlan {
  const legs: Leg[] = [];
  let t = 0;
  for (let i = 0; i < STOP_ORDER.length; i++) {
    const id = STOP_ORDER[i], next = STOP_ORDER[(i + 1) % STOP_ORDER.length];
    legs.push({ kind: 'dwell', stop: id, t0: t, t1: (t += DWELL[id]) });
    const a = stops[id], b = stops[next];
    if (a.zone === 'ucla' && b.zone === 'ucla' && next !== 'bear') {
      const path = route(a, b) ?? pathFromPoints([[a.x, a.z], [b.x, b.z]]);
      legs.push({ kind: 'walk', from: id, to: next, path, t0: t, t1: (t += path.len / WALK_SPEED) });
    }
  }
  return { stops, legs, period: t };
}

/** Seconds into the current tour at epoch second `t`. */
export function tourTime(plan: MascotPlan, t: number): number {
  const p = plan.period, u = (t - TOUR_EPOCH) % p;
  return u < 0 ? u + p : u;
}

/** The leg running at tour time `u`. */
export function legAt(plan: MascotPlan, u: number): Leg {
  for (const l of plan.legs) if (u < l.t1) return l;
  return plan.legs[plan.legs.length - 1];
}

/** The scheduled act of a stop slot (same on every client): mostly standing about, sometimes a wave, cheer or dance. */
export function scheduledAct(stop: StopId, slot: number, id: MascotId): Exclude<MascotAct, 'walk' | 'high-five'> {
  // at the Rose Bowl they lead the 8-clap together every third slot
  if (stop === 'rosebowl' && slot % 3 === 0) return 'eight-clap';
  const r = hash01(((slot * 2654435761) ^ (id === 'joe' ? 0x51ed : 0x7a11) ^ (STOP_ORDER.indexOf(stop) * 97)) >>> 0);
  return r < 0.4 ? 'idle' : r < 0.6 ? 'wave' : r < 0.75 ? 'cheer' : r < 0.9 ? 'dance-bounce' : 'dance-shuffle';
}

/** Where mascot `id` is and what it is doing at epoch second `t`. */
export function mascotAt(plan: MascotPlan, def: Pick<MascotDef, 'id' | 'side'>, t: number, out?: MascotState): MascotState {
  const o = out ?? ({} as MascotState);
  const u = tourTime(plan, t), leg = legAt(plan, u);
  o.id = def.id;
  if (leg.kind === 'dwell') {
    const s = plan.stops[leg.stop];
    // side by side across the direction they face (yaw 0 = facing -z; their right is +x then)
    const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    o.zone = s.zone; o.x = s.x + rx * STAND_APART * def.side; o.z = s.z + rz * STAND_APART * def.side; o.yaw = s.yaw;
    o.speed = 0; o.stop = leg.stop; o.next = leg.stop;
    const into = u - leg.t0, slot = Math.floor(into / ACT_SLOT), act = scheduledAct(leg.stop, slot, def.id);
    const actT = into - slot * ACT_SLOT;
    // an act shorter than its slot ends early: they stand about for the rest of it
    if (act !== 'idle' && actT < ACT_SECONDS[act] && leg.t1 - leg.t0 - slot * ACT_SLOT >= ACT_SECONDS[act]) { o.act = act; o.actT = actT; }
    else { o.act = 'idle'; o.actT = actT; }
    return o;
  }
  const s = (u - leg.t0) * WALK_SPEED - (def.id === 'josie' ? FOLLOW_GAP : 0);
  const a = sampleAt(leg.path, Math.max(0, Math.min(leg.path.len, s)));
  const side = def.id === 'josie' ? FOLLOW_SIDE : 0;
  o.zone = 'ucla'; o.x = a.x - a.dz * side; o.z = a.z + a.dx * side; o.yaw = yawOf(a.dx, a.dz);
  o.speed = s > 0 && s < leg.path.len ? WALK_SPEED : 0;
  o.stop = null; o.next = leg.to; o.act = o.speed > 0 ? 'walk' : 'idle'; o.actT = u - leg.t0;
  return o;
}

/** When the tour next reaches `stop` (seconds from epoch second `t`; 0 while they are there). */
export function untilStop(plan: MascotPlan, stop: StopId, t: number): number {
  const u = tourTime(plan, t);
  const leg = plan.legs.find((l) => l.kind === 'dwell' && l.stop === stop)!;
  if (u >= leg.t0 && u < leg.t1) return 0;
  return ((leg.t0 - u) % plan.period + plan.period) % plan.period;
}

// ------------------------------------------------------------------ stops from the world data

/** What the stops are built from: POIs and buildings of the UCLA zone, the Rose Bowl manifest frame. */
export interface StopData {
  pois: ReadonlyArray<{ id: string; name?: string; kind: string; pos: XZ; zone?: string }>;
  buildings: ReadonlyArray<{ code?: string; name?: string; centroid: XZ }>;
  /** Rose Bowl manifest frame (client/src/world/landmarks/rose_bowl.json `frame`): p = centre + u * U + v * V, U across the field. */
  roseBowl: { centre: XZ; u: XZ; v: XZ } | null;
  /** Width of the football field (m), rosebowl/model.ts FIELD_WID. */
  fieldWidth: number;
  /** Where the UCLA student section is, as (u, v) in the Rose Bowl frame, when the stadium data has one. */
  studentSection?: XZ | null;
}

/** First free spot (with `clear` m around it) on a spiral out from (x, z); null when none within 24 m. */
export function freeSpot(x: number, z: number, blocked: (x: number, z: number) => boolean, clear = 1.6): XZ | null {
  const ok = (px: number, pz: number): boolean => {
    if (blocked(px, pz)) return false;
    for (let k = 0; k < 8; k++) if (blocked(px + Math.cos(k * Math.PI / 4) * clear, pz + Math.sin(k * Math.PI / 4) * clear)) return false;
    return true;
  };
  for (let r = 0; r <= 24; r += 1) for (let k = 0; k < (r ? 16 : 1); k++) {
    const px = x + Math.cos((k / 16) * Math.PI * 2) * r, pz = z + Math.sin((k / 16) * Math.PI * 2) * r;
    if (ok(px, pz)) return [px, pz];
  }
  return null;
}

/**
 * The four stops, read from the data (nothing hard-coded): the Bruin Bear statue POI and Bruin Plaza, the Royce Hall
 * and Powell Library footprints (Royce Quad lies between them), Pauley Pavilion and the John Wooden statue at its north
 * entrance, and the Rose Bowl frame. `blocked` = buildings, landmark solids, stairs (the same test the club booths use).
 */
export function mascotStops(d: StopData, blocked: (x: number, z: number) => boolean): Record<StopId, MascotStop> | null {
  const poi = (re: RegExp, kind?: string) => d.pois.find((p) => (p.zone ?? 'ucla') === 'ucla' && (!kind || p.kind === kind) && re.test(p.name ?? ''));
  const bld = (code: string, re: RegExp) => d.buildings.find((b) => b.code === code) ?? d.buildings.find((b) => re.test(b.name ?? ''));
  const bear = poi(/^Bruin Bear$/, 'statue'), plaza = poi(/^Bruin Plaza$/);
  const royce = bld('ROYCE', /^Royce Hall$/), powell = bld('POWELL', /^Powell Library$/);
  const pauley = bld('PAULEY', /Pauley Pavilion/) ?? (() => { const p = poi(/Pauley Pavilion/); return p ? { centroid: p.pos } : undefined; })();
  const wooden = poi(/Wooden$/, 'statue');
  if (!bear || !royce || !powell || !pauley || !d.roseBowl) return null;
  const toward = (from: XZ, to: XZ, dist: number): XZ => {
    const dx = to[0] - from[0], dz = to[1] - from[1], l = Math.hypot(dx, dz) || 1;
    return [from[0] + (dx / l) * dist, from[1] + (dz / l) * dist];
  };
  const at = (id: StopId, target: XZ, face: XZ): MascotStop | null => {
    const p = freeSpot(target[0], target[1], blocked);
    return p ? { id, zone: 'ucla', x: p[0], z: p[1], yaw: yawOf(face[0] - p[0], face[1] - p[1]) } : null;
  };
  // Bruin Plaza: in front of the statue on the plaza side, facing the plaza (photos with the bear behind them)
  const plazaC = plaza?.pos ?? toward(bear.pos, [bear.pos[0] + 1, bear.pos[1]], 20);
  const sBear = at('bear', toward(bear.pos, plazaC, 7), plazaC);
  // Royce Quad: the lawn between Royce Hall (north) and Powell Library (south), facing Royce
  const quad: XZ = [(royce.centroid[0] + powell.centroid[0]) / 2, (royce.centroid[1] + powell.centroid[1]) / 2];
  const sRoyce = at('royce', quad, royce.centroid);
  // Pauley north plaza: past the Wooden statue, away from the arena, facing the arena's doors
  const north: XZ = wooden ? toward(wooden.pos, pauley.centroid, -6) : toward(pauley.centroid, [pauley.centroid[0], pauley.centroid[1] - 1], 60);
  const sPauley = at('pauley', north, pauley.centroid);
  if (!sBear || !sRoyce || !sPauley) return null;
  return { bear: sBear, royce: sRoyce, pauley: sPauley, rosebowl: roseBowlStop(d.roseBowl, d.fieldWidth, d.studentSection ?? null) };
}

/**
 * On the field at the Rose Bowl, facing the stands: in front of the UCLA student section when the stadium data names
 * one, else midfield on the west sideline (3 m outside the sideline, inside the field wall).
 */
export function roseBowlStop(f: { centre: XZ; u: XZ; v: XZ }, fieldWidth: number, studentSection: XZ | null): MascotStop {
  const toWorld = (u: number, v: number): XZ => [f.centre[0] + u * f.u[0] + v * f.v[0], f.centre[1] + u * f.u[1] + v * f.v[1]];
  const half = fieldWidth / 2 + 3;
  // the sideline in front of the section: its side of the field, level with it along the field (clamped to the field)
  const su = studentSection ? Math.sign(studentSection[0]) || -1 : -1;
  const sv = studentSection ? Math.max(-40, Math.min(40, studentSection[1])) : 0;
  const [x, z] = toWorld(su * half, sv), [fx, fz] = toWorld(su * (half + 20), sv);
  return { id: 'rosebowl', zone: 'rosebowl', x, z, yaw: yawOf(fx - x, fz - z) };
}

/**
 * Walk-graph route between two stops (the paths every campus NPC walks, which keep out of building footprints): the
 * hop between a stop and its nearest path node is kept only when it cuts no footprint. Null when there is no route.
 */
export function routeBetween(walk: Pick<WalkGraph, 'graph' | 'buildings' | 'minComp'>, a: Pick<MascotStop, 'x' | 'z'>, b: Pick<MascotStop, 'x' | 'z'>): PathRec | null {
  const g = walk.graph;
  const na = g.nearest(a.x, a.z, 40, walk.minComp), nb = g.nearest(b.x, b.z, 40, walk.minComp);
  if (na < 0 || nb < 0) return null;
  const buf = new Int32Array(4096);
  const len = g.findPath(na, nb, buf, 0, buf.length);
  if (len < 1 || buf[len - 1] !== nb) return null;
  const clear = (ax: number, az: number, bx: number, bz: number): boolean => {
    const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
    for (let k = 1; k < n; k++) if (walk.buildings.inside(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n)) return false;
    return true;
  };
  const pts: XZ[] = [];
  if (clear(a.x, a.z, g.x[buf[0]], g.z[buf[0]])) pts.push([a.x, a.z]);
  for (let k = 0; k < len; k++) pts.push([g.x[buf[k]], g.z[buf[k]]]);
  if (clear(g.x[buf[len - 1]], g.z[buf[len - 1]], b.x, b.z)) pts.push([b.x, b.z]);
  return pts.length >= 2 ? pathFromPoints(pts) : null;
}
