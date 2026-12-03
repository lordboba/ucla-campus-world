// Starship food delivery robots: little white six-wheeled robots with an orange flag on a whip antenna that roll
// along the real sidewalk walk graph the ambient students use (services 'ambient' -> life('ucla').walk.graph).
//   * pure logic (exported, unit-tested): path following, polite yielding, bump detection, respawn selection and
//     the deterministic delivery manifest built from world/dining.json + world/dorms.json;
//   * StarshipFleet: the view. One shared geometry / material set, drawn as one InstancedMesh per part (body, lid,
//     LED strip, antenna, flag, wheels), so the whole fleet costs six draw calls;
//   * StarshipSounds: the two-note "excuse me" chime and the polite bump beep (WebAudio, no-op when muted).
// Wired by app/features/starship.ts.
import * as THREE from 'three';
import type { PolyGraph } from '../ambient/walkGraph.ts';
import type { EngineLike } from './sounds.ts';

export const STARSHIP_COUNT = 8;
export const STARSHIP_MIN_SPEED = 1.5;
export const STARSHIP_MAX_SPEED = 2.2;
/** A robot farther than this from the player is respawned near them. */
export const STARSHIP_RESPAWN_DIST = 150;
/** Respawns land on a graph node in this ring around the player (out of the way, still close by). */
export const STARSHIP_SPAWN_MIN_R = 25;
export const STARSHIP_SPAWN_MAX_R = 95;
/** The player in front of a robot within this distance makes it stop. */
export const STARSHIP_YIELD_RANGE = 3.0;
export const STARSHIP_YIELD_HALF_WIDTH = 1.0;
/** Riding a bike / scooter at least this fast into a robot bumps it. */
export const STARSHIP_BUMP_MIN_SPEED = 4;
export const STARSHIP_BUMP_RADIUS = 0.95;

// ---------------------------------------------------------------- deterministic random

/** Small deterministic PRNG (mulberry32); returns a function yielding [0, 1). */
export function starshipRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- manifests

export interface ManifestVenue { id: string; name: string; shortName?: string; stations?: Array<{ dishes?: string[] }> }
export interface ManifestDorm { name: string; onHill?: boolean; inZone?: boolean }
export interface StarshipManifest { robot: number; label: string; venue: string; items: [string, string]; dorm: string; text: string }

/** Dishes short and plain enough to read in a one-line manifest ("burgers", "boba"), deduplicated, in file order. */
export function venueDishes(v: ManifestVenue): string[] {
  const out: string[] = [];
  for (const st of v.stations ?? []) for (const d of st.dishes ?? []) {
    const dish = d.trim();
    if (!dish || dish.length > 22 || /[:/]/.test(dish) || /\b(rotating|pre-packed|staples|items|sides|special|salsas)\b/i.test(dish)) continue;
    if (!out.includes(dish)) out.push(dish);
  }
  return out;
}

const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** "#04" for robot index 3. */
export const starshipLabel = (index: number): string => `#${String(index + 1).padStart(2, '0')}`;

/**
 * The delivery manifest of robot `index`: two dishes from one real dining venue to one real Hill residence hall,
 * deterministic per robot (same index and data -> same manifest). Null when the data has nothing to deliver.
 */
export function buildManifest(index: number, venues: readonly ManifestVenue[], dorms: readonly ManifestDorm[]): StarshipManifest | null {
  const kitchens = venues.filter((v) => venueDishes(v).length >= 2);
  const hill = dorms.filter((d) => d.onHill !== false && d.inZone !== false && d.name);
  if (!kitchens.length || !hill.length) return null;
  const rand = starshipRng(hash(`starship:${index}`));
  const venue = kitchens[(index + Math.floor(rand() * kitchens.length)) % kitchens.length];
  const dishes = venueDishes(venue);
  const a = Math.floor(rand() * dishes.length);
  const b = (a + 1 + Math.floor(rand() * (dishes.length - 1))) % dishes.length;
  const dorm = hill[Math.floor(rand() * hill.length)].name;
  const from = venue.shortName || venue.name;
  const label = starshipLabel(index);
  const items: [string, string] = [dishes[a], dishes[b]];
  return { robot: index, label, venue: from, items, dorm, text: `Starship ${label}: Delivering ${items[0]} and ${items[1]} from ${from} to ${dorm}!` };
}

// ---------------------------------------------------------------- path following

/** True when adjacency slot k is a plain sidewalk edge (steps cost 1.5x their length: robots cannot climb them). */
export function isRollable(graph: PolyGraph, k: number): boolean {
  const len = graph.adjLen[k];
  return len > 0 && graph.adjCost[k] <= len * 1.01;
}

/**
 * Next node after arriving at `cur` from `prev`: prefers going roughly straight on, with a random nudge, never a
 * staircase, and only turns back at a dead end. -1 when `cur` has no rollable edge at all.
 */
export function pickNextNode(graph: PolyGraph, cur: number, prev: number, rand: () => number): number {
  let best = -1, bestScore = -Infinity, back = -1;
  let fx = 0, fz = 0;
  if (prev >= 0) {
    const dx = graph.x[cur] - graph.x[prev], dz = graph.z[cur] - graph.z[prev], d = Math.hypot(dx, dz) || 1;
    fx = dx / d; fz = dz / d;
  }
  for (let k = graph.adjStart[cur]; k < graph.adjStart[cur + 1]; k++) {
    if (!isRollable(graph, k)) continue;
    const nb = graph.adjNode[k];
    if (nb === prev) { back = nb; continue; }
    const dx = graph.x[nb] - graph.x[cur], dz = graph.z[nb] - graph.z[cur], d = Math.hypot(dx, dz) || 1;
    const score = (dx / d) * fx + (dz / d) * fz + rand() * 0.8;
    if (score > bestScore) { bestScore = score; best = nb; }
  }
  return best >= 0 ? best : back;
}

/** Where a robot is on the graph: rolling from node `from` to node `to`, `along` metres in. */
export interface PathCursor { from: number; to: number; along: number; len: number }

/** Move the cursor `dist` metres along the graph, choosing turns at nodes. Returns false when stuck (no way on). */
export function advanceCursor(graph: PolyGraph, c: PathCursor, dist: number, rand: () => number): boolean {
  c.along += dist;
  let guard = 0;
  while (c.along >= c.len && guard++ < 16) {
    const next = pickNextNode(graph, c.to, c.from, rand);
    if (next < 0) { c.along = c.len; return false; }
    c.along -= c.len;
    c.from = c.to; c.to = next;
    c.len = Math.max(0.05, Math.hypot(graph.x[c.to] - graph.x[c.from], graph.z[c.to] - graph.z[c.from]));
  }
  return true;
}

/** Position and three.js heading (forward = (-sin yaw, -cos yaw)) of a cursor, kept `lane` metres right of the line. */
export function cursorPose(graph: PolyGraph, c: PathCursor, lane: number, out: { x: number; z: number; yaw: number }): void {
  const ax = graph.x[c.from], az = graph.z[c.from], dx = graph.x[c.to] - ax, dz = graph.z[c.to] - az;
  const l = Math.hypot(dx, dz) || 1, fx = dx / l, fz = dz / l, t = Math.min(1, c.along / c.len);
  out.x = ax + dx * t - fz * lane;
  out.z = az + dz * t + fx * lane;
  out.yaw = Math.atan2(-fx, -fz);
}

export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Ease `yaw` toward `target` along the short way round; `rate` is 1/s. */
export function smoothYaw(yaw: number, target: number, rate: number, dt: number): number {
  return wrapAngle(yaw + wrapAngle(target - yaw) * Math.min(1, rate * dt));
}

// ---------------------------------------------------------------- yielding, bumps, respawn

/**
 * Should a robot at (rx, rz) facing `yaw` wait for the player at (px, pz)? Yes when the player stands in its lane
 * within `range` metres ahead. While already waiting the box grows a little, so it does not stutter at the edge.
 */
export function shouldYield(rx: number, rz: number, yaw: number, px: number, pz: number, waiting = false,
  range = STARSHIP_YIELD_RANGE, halfWidth = STARSHIP_YIELD_HALF_WIDTH): boolean {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), dx = px - rx, dz = pz - rz;
  const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
  const pad = waiting ? 0.4 : 0;
  return ahead > -0.2 && ahead < range + pad && side < halfWidth + pad;
}

export interface BumpHit { nx: number; nz: number; speed: number }

/**
 * A rider at (px, pz) moving (pvx, pvz) m/s hits a robot at (rx, rz): fast enough, close enough and moving toward
 * it. Returns the push direction (unit, away from the rider, leaning into the rider's travel) or null.
 */
export function bumpCheck(rx: number, rz: number, px: number, pz: number, pvx: number, pvz: number,
  minSpeed = STARSHIP_BUMP_MIN_SPEED, radius = STARSHIP_BUMP_RADIUS): BumpHit | null {
  const speed = Math.hypot(pvx, pvz);
  if (speed < minSpeed) return null;
  const dx = rx - px, dz = rz - pz, d = Math.hypot(dx, dz);
  if (d > radius) return null;
  const ux = d > 1e-3 ? dx / d : pvx / speed, uz = d > 1e-3 ? dz / d : pvz / speed;
  if (ux * pvx + uz * pvz <= 0) return null;   // moving away: no hit
  const mx = ux + pvx / speed, mz = uz + pvz / speed, m = Math.hypot(mx, mz) || 1;
  return { nx: mx / m, nz: mz / m, speed };
}

/** True when a robot should be recycled near the player. */
export const needsRespawn = (rx: number, rz: number, px: number, pz: number, maxDist = STARSHIP_RESPAWN_DIST): boolean =>
  Math.hypot(rx - px, rz - pz) > maxDist;

/**
 * A graph node to (re)spawn on: in the ring [minR, maxR] around the player, on a component of at least `minComp`
 * nodes, with a rollable edge, and not within `spacing` metres of `taken` positions. -1 when nothing fits.
 */
export function pickRespawnNode(graph: PolyGraph, px: number, pz: number, rand: () => number,
  o: { minR?: number; maxR?: number; minComp?: number; spacing?: number; taken?: ReadonlyArray<{ x: number; z: number }>; tries?: number } = {}): number {
  const minR = o.minR ?? STARSHIP_SPAWN_MIN_R, maxR = o.maxR ?? STARSHIP_SPAWN_MAX_R, spacing = o.spacing ?? 12;
  const minComp = Math.min(o.minComp ?? 40, graph.compSize[0] ?? 0);
  for (let i = 0, n = o.tries ?? 24; i < n; i++) {
    const a = rand() * Math.PI * 2, r = minR + rand() * (maxR - minR);
    const node = graph.nearest(px + Math.cos(a) * r, pz + Math.sin(a) * r, 20, minComp);
    if (node < 0) continue;
    const x = graph.x[node], z = graph.z[node], d = Math.hypot(x - px, z - pz);
    if (d < minR * 0.8 || d > maxR + 20) continue;
    let ok = false;
    for (let k = graph.adjStart[node]; k < graph.adjStart[node + 1] && !ok; k++) ok = isRollable(graph, k);
    if (!ok) continue;
    if (o.taken?.some((t) => Math.hypot(t.x - x, t.z - z) < spacing)) continue;
    return node;
  }
  return -1;
}

// ---------------------------------------------------------------- the robot state

export interface StarshipRobot {
  index: number;
  active: boolean;
  cursor: PathCursor;
  cruise: number;
  speed: number;
  lane: number;
  x: number; y: number; z: number; yaw: number;
  waiting: boolean;
  wheel: number;
  /** Bump: sideways offset from the lane, its velocity, hop height / velocity, stun time left and a spin. */
  ox: number; oz: number; ovx: number; ovz: number; hop: number; hopV: number; stun: number; spin: number;
  /** Lid opening 0..1 (opens while its manifest is shown). */
  lid: number; lidOpenT: number;
  manifest: StarshipManifest | null;
}

export function makeRobot(index: number, manifest: StarshipManifest | null): StarshipRobot {
  const r = starshipRng(hash(`starship-speed:${index}`));
  return {
    index, active: false, cursor: { from: -1, to: -1, along: 0, len: 1 },
    cruise: STARSHIP_MIN_SPEED + r() * (STARSHIP_MAX_SPEED - STARSHIP_MIN_SPEED), speed: 0, lane: 0.55 + r() * 0.35,
    x: 0, y: 0, z: 0, yaw: 0, waiting: false, wheel: 0,
    ox: 0, oz: 0, ovx: 0, ovz: 0, hop: 0, hopV: 0, stun: 0, spin: 0, lid: 0, lidOpenT: 0, manifest,
  };
}

/** Put a robot on `node`, heading for a rollable neighbour. False when the node leads nowhere. */
export function placeRobot(r: StarshipRobot, graph: PolyGraph, node: number, rand: () => number): boolean {
  if (node < 0 || node >= graph.nodeCount) return false;
  const next = pickNextNode(graph, node, -1, rand);
  if (next < 0) return false;
  r.cursor.from = node; r.cursor.to = next; r.cursor.along = 0;
  r.cursor.len = Math.max(0.05, Math.hypot(graph.x[next] - graph.x[node], graph.z[next] - graph.z[node]));
  const pose = { x: 0, z: 0, yaw: 0 };
  cursorPose(graph, r.cursor, r.lane, pose);
  r.x = pose.x; r.z = pose.z; r.yaw = pose.yaw;
  r.active = true; r.speed = 0; r.waiting = false;
  r.ox = r.oz = r.ovx = r.ovz = r.hop = r.hopV = r.stun = r.spin = 0;
  return true;
}

export interface StepEvents { startedWaiting: boolean }
const scratchPose = { x: 0, z: 0, yaw: 0 };

/**
 * One simulation step of an active robot: yield check, speed easing, path following, bump recovery, heading
 * smoothing, wheel spin. `groundAt` gives the height it rolls on. Returns what happened (for sounds).
 */
export function stepRobot(r: StarshipRobot, graph: PolyGraph, dt: number, px: number, pz: number,
  groundAt: (x: number, z: number) => number, rand: () => number, out: StepEvents): void {
  out.startedWaiting = false;
  const wasWaiting = r.waiting;
  r.waiting = r.stun <= 0 && shouldYield(r.x, r.z, r.yaw, px, pz, wasWaiting);
  if (r.waiting && !wasWaiting) out.startedWaiting = true;
  const target = r.waiting || r.stun > 0 || r.lidOpenT > 0 ? 0 : r.cruise;
  const accel = target < r.speed ? 4 : 1.2;
  r.speed += Math.sign(target - r.speed) * Math.min(Math.abs(target - r.speed), accel * dt);
  if (r.speed > 0.001 && !advanceCursor(graph, r.cursor, r.speed * dt, rand)) r.speed = 0;
  cursorPose(graph, r.cursor, r.lane, scratchPose);

  // bump recovery: the offset flies out, the robot hops, then it rolls back into its lane
  if (r.stun > 0) r.stun = Math.max(0, r.stun - dt);
  r.ox += r.ovx * dt; r.oz += r.ovz * dt;
  const drag = Math.exp(-4 * dt);
  r.ovx *= drag; r.ovz *= drag;
  if (r.hop > 0 || r.hopV > 0) {
    r.hopV -= 9.8 * dt; r.hop += r.hopV * dt;
    if (r.hop <= 0) { r.hop = 0; r.hopV = r.hopV < -1.2 ? -r.hopV * 0.35 : 0; }
  }
  if (r.stun <= 0) { const k = Math.exp(-1.5 * dt); r.ox *= k; r.oz *= k; }
  r.spin *= Math.exp(-2.5 * dt);

  r.x = scratchPose.x + r.ox; r.z = scratchPose.z + r.oz;
  r.y = groundAt(r.x, r.z) + r.hop;
  if (r.speed > 0.05) r.yaw = smoothYaw(r.yaw, scratchPose.yaw, 5, dt);
  r.wheel -= (r.speed / WHEEL_R) * dt;
  if (r.lidOpenT > 0) r.lidOpenT = Math.max(0, r.lidOpenT - dt);
  const lidTarget = r.lidOpenT > 0 && r.speed < 0.2 ? 1 : 0;
  r.lid += (lidTarget - r.lid) * Math.min(1, dt * 4);
}

/** Apply a bump from `hit`: the robot skids away, hops and wobbles, then stays put for a moment. */
export function bumpRobot(r: StarshipRobot, hit: BumpHit): void {
  const push = Math.min(4.5, 1.5 + hit.speed * 0.25);
  r.ovx = hit.nx * push; r.ovz = hit.nz * push;
  r.hopV = Math.min(3.2, 1.6 + hit.speed * 0.12);
  r.hop = Math.max(r.hop, 0.01);
  r.spin = (hit.nx * Math.cos(r.yaw) - hit.nz * Math.sin(r.yaw) >= 0 ? 1 : -1) * 0.5;
  r.stun = 1.4;
  r.speed = 0;
}

// ---------------------------------------------------------------- model

const WHEEL_R = 0.1;
const BODY_L = 0.7, BODY_W = 0.52, BODY_H = 0.34, BODY_Y = 0.1;
const LID_Y = BODY_Y + BODY_H;
const WHEEL_X = BODY_W / 2 + 0.025, WHEEL_Z = [-0.25, 0, 0.25];
const ANT_X = -0.17, ANT_Z = 0.27, ANT_H = 1.05;

/** Rounded rectangle side profile (in z / y), extruded across the width (x). */
function roundedSlab(length: number, height: number, width: number, radius: number): THREE.BufferGeometry {
  const s = new THREE.Shape(), l = length / 2, r = Math.min(radius, height / 2, l);
  s.moveTo(-l + r, 0); s.lineTo(l - r, 0); s.quadraticCurveTo(l, 0, l, r); s.lineTo(l, height - r);
  s.quadraticCurveTo(l, height, l - r, height); s.lineTo(-l + r, height); s.quadraticCurveTo(-l, height, -l, height - r);
  s.lineTo(-l, r); s.quadraticCurveTo(-l, 0, -l + r, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -width / 2);
  g.rotateY(Math.PI / 2);   // profile now in (z, y), extruded along x
  g.computeVertexNormals();
  return g;
}

/** Flag: a pennant triangle in the y / z plane, pointing backwards (+z) from the pole. */
function pennant(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.16, 0, 0, -0.08, 0.26], 3));
  g.computeVertexNormals();
  return g;
}

export interface StarshipParts { body: THREE.BufferGeometry; lid: THREE.BufferGeometry; led: THREE.BufferGeometry; antenna: THREE.BufferGeometry; flag: THREE.BufferGeometry; wheel: THREE.BufferGeometry }

/** The one geometry set every robot shares (local frame: front = -z, ground = y 0). */
export function buildStarshipParts(): StarshipParts {
  const wheel = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.07, 10);
  wheel.rotateZ(Math.PI / 2);
  const antenna = new THREE.CylinderGeometry(0.008, 0.012, ANT_H, 5);
  antenna.translate(0, ANT_H / 2, 0);
  const lid = roundedSlab(BODY_L - 0.06, 0.09, BODY_W - 0.06, 0.04);
  lid.translate(0, 0, -(BODY_L - 0.06) / 2);   // hinge at the back edge: the lid extends forward (-z)
  return {
    body: roundedSlab(BODY_L, BODY_H, BODY_W, 0.11),
    lid,
    led: new THREE.BoxGeometry(BODY_W * 0.7, 0.035, 0.03),
    antenna,
    flag: pennant(),
    wheel,
  };
}

/** Number of InstancedMesh draw calls the fleet adds. */
export const STARSHIP_DRAW_CALLS = 6;

/** The fleet view: one InstancedMesh per part, matrices rebuilt from the robot states each frame. */
export class StarshipFleet {
  readonly group = new THREE.Group();
  private readonly parts = buildStarshipParts();
  private readonly mats: THREE.Material[];
  private readonly body: THREE.InstancedMesh; private readonly lid: THREE.InstancedMesh; private readonly led: THREE.InstancedMesh;
  private readonly antenna: THREE.InstancedMesh; private readonly flag: THREE.InstancedMesh; private readonly wheels: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4(); private readonly root = new THREE.Matrix4(); private readonly local = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion(); private readonly e = new THREE.Euler(); private readonly v = new THREE.Vector3(); private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(readonly capacity: number) {
    const white = new THREE.MeshStandardMaterial({ color: 0xf1f2f4, roughness: 0.45, metalness: 0.05 });
    const lidMat = new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x24272d, roughness: 0.85 });
    const led = new THREE.MeshBasicMaterial({ color: 0xcdf2ff });
    const orange = new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.6, side: THREE.DoubleSide, emissive: 0x3a1400 });
    this.mats = [white, lidMat, dark, led, orange];
    const mk = (g: THREE.BufferGeometry, mat: THREE.Material, n: number, name: string): THREE.InstancedMesh => {
      const im = new THREE.InstancedMesh(g, mat, n);
      im.name = `starship:${name}`; im.count = 0; im.visible = false; im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
      return im;
    };
    this.body = mk(this.parts.body, white, capacity, 'body');
    this.lid = mk(this.parts.lid, lidMat, capacity, 'lid');
    this.led = mk(this.parts.led, led, capacity, 'led');
    this.antenna = mk(this.parts.antenna, dark, capacity, 'antenna');
    this.flag = mk(this.parts.flag, orange, capacity, 'flag');
    this.wheels = mk(this.parts.wheel, dark, capacity * 6, 'wheels');
    this.body.castShadow = true;
    this.group.name = 'starship-robots';
  }

  private put(im: THREE.InstancedMesh, i: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.q.setFromEuler(this.e.set(rx, ry, rz));
    this.local.compose(this.v.set(x, y, z), this.q, this.one);
    this.m.multiplyMatrices(this.root, this.local);
    im.setMatrixAt(i, this.m);
  }

  /** Rebuild the instance matrices from the robots (inactive ones are skipped). `t` drives the flag flutter. */
  sync(robots: readonly StarshipRobot[], t: number): void {
    let n = 0;
    for (const r of robots) {
      if (!r.active || n >= this.capacity) continue;
      const tilt = r.hop > 0 ? Math.min(0.35, r.hop * 1.5) : 0;
      this.q.setFromEuler(this.e.set(-tilt * 0.6, r.yaw + r.spin, tilt * Math.sign(r.spin || 1), 'YXZ'));
      this.root.compose(this.v.set(r.x, r.y, r.z), this.q, this.one);
      this.put(this.body, n, 0, BODY_Y, 0);
      this.put(this.lid, n, 0, LID_Y, BODY_L / 2 - 0.05, r.lid * 1.05);
      this.put(this.led, n, 0, BODY_Y + BODY_H * 0.62, -BODY_L / 2 - 0.02);
      const sway = Math.sin(t * 3.1 + r.index) * 0.05 - r.speed * 0.03;
      this.put(this.antenna, n, ANT_X, LID_Y, ANT_Z, sway);
      // the flag hangs off the tip of the swaying whip and flutters
      const tipY = LID_Y + Math.cos(sway) * ANT_H, tipZ = ANT_Z + Math.sin(sway) * ANT_H;
      this.put(this.flag, n, ANT_X, tipY, tipZ, 0, Math.sin(t * 7 + r.index * 1.7) * 0.35);
      for (let w = 0; w < 6; w++) this.put(this.wheels, n * 6 + w, w < 3 ? -WHEEL_X : WHEEL_X, WHEEL_R, WHEEL_Z[w % 3], r.wheel);
      n++;
    }
    // (none out: hidden, a zero-instance InstancedMesh still costs the renderer a draw)
    for (const im of [this.body, this.lid, this.led, this.antenna, this.flag]) { im.count = n; im.visible = n > 0; im.instanceMatrix.needsUpdate = true; }
    this.wheels.count = n * 6; this.wheels.visible = n > 0; this.wheels.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const im of this.group.children as THREE.InstancedMesh[]) im.dispose();
    for (const g of Object.values(this.parts)) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}

// ---------------------------------------------------------------- sounds

/** The robots' voice: a cute two-note "excuse me" chime and a polite descending beep when bumped. */
export class StarshipSounds {
  played = 0;
  constructor(private readonly getEngine: () => EngineLike | null) {}

  private tones(notes: ReadonlyArray<readonly [delay: number, freq: number, dur: number]>, level: number, type: OscillatorType): void {
    const e = this.getEngine();
    if (!e || e.muted || !e.context || !e.output) return;
    const vol = e.getVolume('master') * e.getVolume('sfx');
    if (vol <= 0.001) return;
    const c = e.context, t = c.currentTime;
    for (const [delay, freq, dur] of notes) {
      const osc = c.createOscillator(), gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t + delay);
      gain.gain.setValueAtTime(0.0001, t + delay);
      gain.gain.exponentialRampToValueAtTime(level * vol, t + delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      osc.connect(gain).connect(e.output);
      osc.start(t + delay); osc.stop(t + delay + dur + 0.02);
    }
    this.played++;
  }

  /** Two rising notes (E6 then A6): "excuse me!" */
  chime(): void { this.tones([[0, 1318.5, 0.2], [0.16, 1760, 0.3]], 0.07, 'sine'); }
  /** Polite "oops" after a bump: two short falling beeps. */
  beep(): void { this.tones([[0, 988, 0.1], [0.12, 740, 0.16]], 0.08, 'triangle'); }
}
