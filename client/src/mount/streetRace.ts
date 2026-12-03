// HEDRICK GRAND PRIX — MARIO KART-STYLE SCOOTER STREET RACING (De Neve Dr & The Hill, zone 'ucla').
// Race a full pack of 5 AI NPC scooter opponents (6 racers total) around the paved Hill road loop
// on either an Electric (25 m/s) or 6-Speed manual V8 Gas (31.5 m/s) scooter, hitting Mario Kart boost pads
// and spinning "?" item boxes (Turbo Mushroom, Banana Peel trap, Star Boost)!
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { canvasTexture } from '../landmarks/_rooms_util.ts';
import { ScooterModel } from './vehicleModels.ts';
import { findFastestRoadRoute, sampleRoadRoute, type RoadGraph, type RoadRoute } from '../bus/roadRouter.ts';
import { SCOOTER } from './tuning.ts';
import { createVehicleState, downshiftV8, placeVehicle, stepVehicle, upshiftV8, type ScooterEngine, type VehicleState } from './vehiclePhysics.ts';
import type { MountWorld } from './physics.ts';

/** Start/finish line on De Neve Drive right beside Hedrick Hall (clear of the Hedrick bus stop at -826.3, -272). */
export const HEDRICK_RACE_START: XZ = [-838.0, -292.0];
export const HEDRICK_RACE_HEADING = Math.atan2(-( -819.9 - -838.0 ), -( -161.5 - -292.0 ));

/** Paved road checkpoints looping around Hedrick Hall, Rieber, De Neve, and Charles E. Young Dr North. */
export const HEDRICK_CIRCUIT: readonly { name: string; pos: XZ }[] = [
  { name: 'Rieber Terrace Straight', pos: [-819.9, -161.5] },
  { name: 'Rieber Curve', pos: [-760.2, -52.2] },
  { name: 'De Neve Sweeper', pos: [-659.5, -10.0] },
  { name: 'Bruin Walk Junction', pos: [-511.9, -25.0] },
  { name: 'Sproul Climb', pos: [-512.9, -170.5] },
  { name: 'Young Drive Hairpin', pos: [-472.0, -243.9] },
  { name: 'Covel Ridge', pos: [-572.3, -437.8] },
  { name: 'Sunset Backstretch', pos: [-708.5, -529.1] },
  { name: 'Hitch Hairpin', pos: [-877.5, -500.5] },
  { name: 'Hedrick Summit Descent', pos: [-852.9, -362.4] },
  { name: 'Hedrick Finish Line', pos: [-838.0, -292.0] },
];

export type KartItem = 'mushroom' | 'banana' | 'star';

export interface RaceRival {
  name: string;
  variant: 'ucla' | 'lime' | 'slate';
  shirtColor: number;
  /** Grid lane offset (m) at the start; on the road they hold a smaller offset (racingLane). */
  lane: number;
  /**
   * Driving skill 0..1. Every rival rides the SAME scooter as the player (same engine, top speed, acceleration and
   * turning), so skill only changes how close to the limit they take corners and, on the V8, how late they shift.
   */
  skill: number;
}

/** 5 AI opponents (6 racers total): from a careful rookie to a boss who takes every corner at the limit. */
export const STREET_RIVALS: readonly RaceRival[] = [
  { name: 'Freshman Phil', variant: 'lime', shirtColor: 0x38bdf8, lane: -2.4, skill: 0.55 },
  { name: 'De Neve Drift', variant: 'ucla', shirtColor: 0xffd100, lane: 2.3, skill: 0.72 },
  { name: 'Rieber Rocket', variant: 'slate', shirtColor: 0xd9534f, lane: -1.1, skill: 0.8 },
  { name: 'Hedrick Phantom', variant: 'lime', shirtColor: 0x8e6fc1, lane: 1.2, skill: 0.88 },
  { name: 'Hill Kingpin', variant: 'ucla', shirtColor: 0xff4d5e, lane: 0.1, skill: 0.97 },
];

/** Total racers on the Hedrick grid (humans + AI); shared/quests/hedrickRace.ts HEDRICK_GRID_SIZE says the same. */
export const HEDRICK_GRID_RACERS = STREET_RIVALS.length + 1;
/** Grid columns sit this far left / right of the road centre line (m). */
export const HEDRICK_GRID_LANE = 1.6;
/** Each grid slot is this much further behind the start line than the one before (m). */
export const HEDRICK_GRID_GAP = 1.5;

/**
 * Where grid slot `slot` is: two staggered columns behind the start line, slot 0 (pole) on the left of the line.
 * Multiplayer races put the humans on slots 0..n-1 in join order and the AI rivals behind them.
 */
export function hedrickGridSlot(slot: number): { x: number; z: number; yaw: number } {
  const i = Math.max(0, Math.floor(slot));
  const [sx, sz] = HEDRICK_RACE_START;
  const rx = Math.cos(HEDRICK_RACE_HEADING), rz = -Math.sin(HEDRICK_RACE_HEADING);
  const fx = -Math.sin(HEDRICK_RACE_HEADING), fz = -Math.cos(HEDRICK_RACE_HEADING);
  const lane = i % 2 === 0 ? -HEDRICK_GRID_LANE : HEDRICK_GRID_LANE;
  const back = i * HEDRICK_GRID_GAP;
  return { x: sx + rx * lane - fx * back, z: sz + rz * lane - fz * back, yaw: HEDRICK_RACE_HEADING };
}

/** The AI rivals that fill a grid with `humans` human racers (6 racers in all): the strongest ones stay. */
export function aiRivalsFor(humans: number): readonly RaceRival[] {
  const n = Math.max(0, Math.min(STREET_RIVALS.length, HEDRICK_GRID_RACERS - Math.max(1, Math.floor(humans))));
  return STREET_RIVALS.slice(STREET_RIVALS.length - n);
}

/** A racer's standing for the live place: distance along the road line, and whether they crossed the line. */
export interface RacerProgress { dist: number; finished: boolean }

/** Live place (1 = leading) of `me` among `others` (AI and humans alike): finishers and anyone further down the road are ahead. */
export function racePlace(me: RacerProgress, others: readonly RacerProgress[]): number {
  if (me.finished) return 1 + others.filter((o) => o.finished).length;
  let ahead = 0;
  for (const o of others) if (o.finished || o.dist > me.dist) ahead++;
  return ahead + 1;
}

/**
 * The race line: the real roads (Zone.roads through the bus road router) from the start through every checkpoint
 * back to the finish. Without a road graph (tests) it falls back to straight lines between the checkpoints.
 */
export function buildRaceTrack(graph: RoadGraph | null): RoadRoute {
  const pts: XZ[] = [HEDRICK_RACE_START];
  let prev = HEDRICK_RACE_START;
  const push = (p: XZ): void => {
    const last = pts[pts.length - 1]!;
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.5) pts.push(p);
  };
  for (const cp of HEDRICK_CIRCUIT) {
    if (graph) {
      const leg = findFastestRoadRoute(graph, prev, cp.pos);
      const straight = Math.hypot(cp.pos[0] - prev[0], cp.pos[1] - prev[1]);
      // a detour far longer than the straight line means the road graph is broken here: drive the leg straight
      if (leg.totalMeters <= straight * 2.5 + 30) {
        // the router starts / ends at the nearest road node: skip one that sits right beside the checkpoint itself
        const near = (p: XZ, q: XZ): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) < 6;
        leg.points.forEach((p, i) => {
          if ((i === 0 && near(p, prev)) || (i === leg.points.length - 1 && near(p, cp.pos))) return;
          push(p);
        });
      }
    }
    push(cp.pos);
    prev = cp.pos;
  }
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  return { points: pts, cum, totalMeters: cum[cum.length - 1]!, etaSeconds: 0, streets: [] };
}

/** Distance along `track` of the point nearest (x, z), searched from `hint` - 15 m to `hint` + `ahead` m. */
export function projectOnTrack(track: RoadRoute, x: number, z: number, hint: number, ahead = 80): number {
  const { points, cum } = track;
  let best = hint, bestD2 = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    if (cum[i + 1]! < hint - 15) continue;
    if (cum[i]! > hint + ahead) break;
    const a = points[i]!, b = points[i + 1]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2));
    const px = a[0] + dx * t, pz = a[1] + dz * t;
    const d2 = (x - px) ** 2 + (z - pz) ** 2;
    if (d2 < bestD2) { bestD2 = d2; best = cum[i]! + Math.sqrt(len2) * t; }
  }
  return best;
}

function wrapPi(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Highest speed (m/s) the rider may carry right now so that every corner in the next ~70 m can be taken with the
 * scooter's own turn rate (SCOOTER.TURN_BASE / (1 + TURN_FALLOFF * v)) after braking at `brakeDecel`.
 * `margin` (0..1) scales the turn rate used: a cautious rider keeps more in reserve.
 */
export function cornerSpeedLimit(track: RoadRoute, dist: number, margin: number, brakeDecel: number): number {
  const T = SCOOTER.TURN_BASE * margin, F = SCOOTER.TURN_FALLOFF;
  const WIN = 14;
  let allowed = Infinity;
  for (let d = 0; d <= 70; d += 5) {
    const a = sampleRoadRoute(track, dist + d).yaw;
    const b = sampleRoadRoute(track, dist + d + WIN).yaw;
    const k = Math.abs(wrapPi(b - a)) / WIN; // curvature (rad / m)
    if (k < 1e-3) continue;
    // k v (1 + F v) = T  ->  F k v^2 + k v - T = 0
    const vSafe = (-k + Math.sqrt(k * k + 4 * F * k * T)) / (2 * F * k);
    allowed = Math.min(allowed, Math.sqrt(vSafe * vSafe + 2 * brakeDecel * d));
  }
  return allowed;
}

export interface PinkSlipProgress {
  slips: number;
  bestTime: number | null;
}

const STORAGE_KEY = 'ucw.pinkSlips';

export function loadPinkSlips(): PinkSlipProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { slips: 0, bestTime: null };
    const p = JSON.parse(raw) as Partial<PinkSlipProgress>;
    return {
      slips: typeof p.slips === 'number' && Number.isFinite(p.slips) ? Math.max(0, Math.floor(p.slips)) : 0,
      bestTime: typeof p.bestTime === 'number' && Number.isFinite(p.bestTime) ? p.bestTime : null,
    };
  } catch {
    return { slips: 0, bestTime: null };
  }
}

export function savePinkSlips(p: PinkSlipProgress): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

/** Pure helper: total length (m) of the closed Hedrick street circuit. */
export function circuitLength(): number {
  let prev = HEDRICK_RACE_START;
  let total = 0;
  for (const cp of HEDRICK_CIRCUIT) {
    total += Math.hypot(cp.pos[0] - prev[0], cp.pos[1] - prev[1]);
    prev = cp.pos;
  }
  return total;
}

/** Pure helper: sample position + heading at distance `s` (m) along the Hedrick street circuit. */
export function sampleCircuit(s: number): { x: number; z: number; yaw: number; done: boolean } {
  let rem = Math.max(0, s);
  let prev = HEDRICK_RACE_START;
  for (const cp of HEDRICK_CIRCUIT) {
    const dx = cp.pos[0] - prev[0], dz = cp.pos[1] - prev[1];
    const seg = Math.hypot(dx, dz) || 1;
    if (rem <= seg) {
      const t = rem / seg;
      return { x: prev[0] + dx * t, z: prev[1] + dz * t, yaw: Math.atan2(-dx, -dz), done: false };
    }
    rem -= seg;
    prev = cp.pos;
  }
  const last = HEDRICK_CIRCUIT[HEDRICK_CIRCUIT.length - 1]!.pos;
  return { x: last[0], z: last[1], yaw: HEDRICK_RACE_HEADING, done: true };
}

export type RacePhase = 'idle' | 'countdown' | 'racing';

export interface RaceFinishEvent {
  /** True when the player crossed the line; false when the race closed on them (20 s after the leader finished). */
  crossed: boolean;
  won: boolean;
  place: number;
  totalRacers: number;
  time: number;
  rival: RaceRival;
  newPinkSlip: boolean;
  slips: number;
}

function buildAiRiderMesh(shirtColor: number): THREE.Group {
  const g = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.72 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x242a38, roughness: 0.85 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.75 });
  const pack = new THREE.MeshStandardMaterial({ color: 0x1c202a, roughness: 0.85 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xdba882, roughness: 0.72 });
  const helmet = new THREE.MeshStandardMaterial({ color: 0x1a1e28, roughness: 0.35, metalness: 0.35 });
  const visor = new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00a8cc, emissiveIntensity: 0.6, roughness: 0.15 });

  // Standing legs + sneakers on the scooter deck
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.72, 0.13), pants);
  legL.position.set(-0.08, 0.50, 0.08);
  const legR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.72, 0.13), pants);
  legR.position.set(0.08, 0.50, -0.05);
  const shoeL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.22), shoe);
  shoeL.position.set(-0.08, 0.17, 0.06);
  const shoeR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.22), shoe);
  shoeR.position.set(0.08, 0.17, -0.07);
  // Torso + backpack
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.54, 0.22), shirt);
  torso.position.set(0, 1.12, -0.02);
  torso.rotation.x = -0.18;
  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.14), pack);
  backpack.position.set(0, 1.14, 0.14);
  backpack.rotation.x = -0.18;
  // Two arms reaching forward to grip handlebars (-Z)
  const armGeo = new THREE.BoxGeometry(0.09, 0.09, 0.46);
  const armL = new THREE.Mesh(armGeo, shirt);
  armL.position.set(-0.22, 1.24, -0.22);
  armL.rotation.x = 0.28;
  const armR = new THREE.Mesh(armGeo, shirt);
  armR.position.set(0.22, 1.24, -0.22);
  armR.rotation.x = 0.28;
  // Neck + helmeted head + glowing visor
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), helmet);
  head.position.set(0, 1.54, -0.08);
  const face = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.075, 0.06), visor);
  face.position.set(0, 1.55, -0.21);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 6), skin);
  neck.position.set(0, 1.40, -0.05);
  g.add(legL, legR, shoeL, shoeR, torso, backpack, armL, armR, neck, head, face);
  return g;
}

function buildGantryBanner(): THREE.Mesh | null {
  const tex = canvasTexture(512, 96, (g) => {
    g.fillStyle = '#12151f';
    g.fillRect(0, 0, 512, 96);
    g.fillStyle = '#f038ff';
    g.fillRect(0, 0, 512, 8);
    g.fillStyle = '#00e5ff';
    g.fillRect(0, 88, 512, 8);
    g.fillStyle = '#ffffff';
    g.font = '900 30px system-ui, -apple-system, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('HEDRICK GRAND PRIX', 256, 38);
    g.fillStyle = '#ffd100';
    g.font = '700 18px system-ui, -apple-system, sans-serif';
    g.fillText('6-RACER ELECTRIC & V8 SCOOTER CUP (25 m/s)', 256, 70);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.45, roughness: 0.4, side: THREE.DoubleSide });
  return new THREE.Mesh(new THREE.PlaneGeometry(8.8, 1.65), mat);
}

interface AiRacer {
  spec: RaceRival;
  /** On the grid this race (a multiplayer race leaves the weakest rivals out to make room for the humans). */
  active: boolean;
  root: THREE.Group;
  model: ScooterModel;
  /** Same physics state as the player's scooter (vehiclePhysics.stepVehicle). */
  vs: VehicleState;
  dist: number;
  spinT: number;
  finished: boolean;
}

interface TrackBoostPad {
  x: number;
  z: number;
  cd: number;
  mesh: THREE.Mesh;
}

interface TrackItemBox {
  x: number;
  z: number;
  respawnT: number;
  mesh: THREE.Mesh;
}

interface DroppedBanana {
  x: number;
  z: number;
  mesh: THREE.Mesh;
}

/** Manages the 6-racer Mario Kart-style Hedrick Grand Prix, boost pads, item boxes, and pink-slip state. */
export class HedrickStreetRace {
  readonly group = new THREE.Group();
  phase: RacePhase = 'idle';
  countdown = 0;
  elapsed = 0;
  cpIndex = 0;
  rivalDist = 0;
  heldItem: KartItem | null = null;
  progress: PinkSlipProgress = loadPinkSlips();
  rival: RaceRival = STREET_RIVALS[STREET_RIVALS.length - 1]!;

  /** The race line on the real roads (buildRaceTrack). */
  readonly track: RoadRoute;
  private readonly totalLen: number;
  private playerDist = 0;
  private leaderFinishedAt: number | null = null;
  private engine: ScooterEngine = 'electric';
  private readonly aiWorld: MountWorld;
  private readonly aiRacers: AiRacer[] = [];
  private readonly boostPads: TrackBoostPad[] = [];
  private readonly itemBoxes: TrackItemBox[] = [];
  private readonly bananas: DroppedBanana[] = [];
  private readonly beaconGroup = new THREE.Group();
  private readonly trackPropsGroup = new THREE.Group();
  private readonly beaconRing: THREE.Mesh;
  private readonly beaconBeam: THREE.Mesh;
  private readonly groundAt: (x: number, z: number) => number;
  private lastCountdownBeep = 4;
  /** Other human racers (multiplayer join-in), with their distance along the road line. */
  private remotes: Array<{ id: string; x: number; z: number; dist: number; finished: boolean }> = [];

  constructor(groundAt: (x: number, z: number) => number, roads: RoadGraph | null = null) {
    this.groundAt = groundAt;
    this.track = buildRaceTrack(roads);
    this.totalLen = this.track.totalMeters;
    // The rivals ride on the road line itself, so they need the ground but no building collision.
    this.aiWorld = { probe: (x, z) => groundAt(x, z), resolve: () => false, bounds: null };
    this.group.name = 'vehicles:hedrick-race';

    // 1. Start / finish neon gantry arch across De Neve Drive beside Hedrick Hall
    const [sx, sz] = HEDRICK_RACE_START;
    const sy = groundAt(sx, sz);
    const gantry = new THREE.Group();
    gantry.position.set(sx, sy, sz);
    gantry.rotation.y = HEDRICK_RACE_HEADING;

    const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e222a, roughness: 0.5, metalness: 0.6 });
    const neonPink = new THREE.MeshStandardMaterial({ color: 0xf038ff, emissive: 0xf038ff, emissiveIntensity: 2.0, roughness: 0.2 });
    const neonCyan = new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00e5ff, emissiveIntensity: 1.8, roughness: 0.2 });
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6b1a, roughness: 0.6 });

    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 5.4, 0.32), steelMat);
      post.position.set(side * 4.8, 2.7, 0);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 4.8, 0.36), side < 0 ? neonPink : neonCyan);
      strip.position.set(side * 4.62, 2.6, 0);
      gantry.add(post, strip);
      for (let c = 0; c < 4; c++) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.62, 8), coneMat);
        cone.position.set(side * 4.3, 0.31, 2.2 - c * 2.4);
        gantry.add(cone);
      }
    }
    const cross = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.36, 0.36), steelMat);
    cross.position.set(0, 5.4, 0);
    gantry.add(cross);

    const banner = buildGantryBanner();
    if (banner) {
      banner.position.set(0, 4.55, 0);
      gantry.add(banner);
    }
    this.group.add(gantry);

    // 2. Active checkpoint neon gate + tall vertical beacon
    this.beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(4.2, 0.18, 10, 28),
      new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00e5ff, emissiveIntensity: 2.2, roughness: 0.2 }),
    );
    this.beaconRing.position.y = 3.2;
    this.beaconBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 1.4, 34, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xf038ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.beaconBeam.position.y = 17;
    this.beaconGroup.add(this.beaconRing, this.beaconBeam);
    this.beaconGroup.visible = false;
    this.group.add(this.beaconGroup);

    // 3. Mario Kart Boost Pads & Spinning Item Boxes along the circuit
    const padMat = new THREE.MeshBasicMaterial({ color: 0x39ff7a });
    const padGeo = new THREE.BoxGeometry(3.0, 0.08, 4.8);
    const boxMat = new THREE.MeshStandardMaterial({ color: 0xffd100, emissive: 0xff9900, emissiveIntensity: 0.9, roughness: 0.25, metalness: 0.3 });
    const boxGeo = new THREE.BoxGeometry(1.15, 1.15, 1.15);

    const boostFracs = [0.09, 0.24, 0.42, 0.58, 0.74, 0.90];
    for (const f of boostFracs) {
      const pt = sampleRoadRoute(this.track, this.totalLen * f);
      const y = groundAt(pt.x, pt.z);
      const mesh = new THREE.Mesh(padGeo, padMat);
      mesh.position.set(pt.x, y + 0.06, pt.z);
      mesh.rotation.y = pt.yaw;
      this.trackPropsGroup.add(mesh);
      this.boostPads.push({ x: pt.x, z: pt.z, cd: 0, mesh });
    }

    const itemFracs = [0.16, 0.33, 0.51, 0.67, 0.83];
    for (const f of itemFracs) {
      const pt = sampleRoadRoute(this.track, this.totalLen * f);
      const y = groundAt(pt.x, pt.z);
      const mesh = new THREE.Mesh(boxGeo, boxMat);
      mesh.position.set(pt.x, y + 1.35, pt.z);
      this.trackPropsGroup.add(mesh);
      this.itemBoxes.push({ x: pt.x, z: pt.z, respawnT: 0, mesh });
    }
    this.trackPropsGroup.visible = false;
    this.group.add(this.trackPropsGroup);

    // 4. 5 AI NPC opponents idling on the staggered start grid
    const rx = Math.cos(HEDRICK_RACE_HEADING), rz = -Math.sin(HEDRICK_RACE_HEADING);
    const fx = -Math.sin(HEDRICK_RACE_HEADING), fz = -Math.cos(HEDRICK_RACE_HEADING);
    for (let i = 0; i < STREET_RIVALS.length; i++) {
      const spec = STREET_RIVALS[i]!;
      const model = new ScooterModel(spec.variant, 'electric');
      const rider = buildAiRiderMesh(spec.shirtColor);
      const root = new THREE.Group();
      root.add(model.group, rider);
      const gx = sx + rx * spec.lane - fx * (i * 1.4);
      const gz = sz + rz * spec.lane - fz * (i * 1.4);
      root.position.set(gx, groundAt(gx, gz), gz);
      root.rotation.y = HEDRICK_RACE_HEADING;
      model.update(0, { speed: 0, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });
      this.group.add(root);
      const vs = createVehicleState('scooter', 'electric');
      vs.scooterMode = 'hyper';
      placeVehicle(vs, gx, groundAt(gx, gz), gz, HEDRICK_RACE_HEADING);
      this.aiRacers.push({ spec, active: true, root, model, vs, dist: 0, spinT: 0, finished: false });
    }
  }

  hasHyperUnlocked(): boolean {
    return this.progress.slips > 0;
  }

  nextCheckpoint(): { name: string; pos: XZ } | null {
    return this.phase !== 'idle' ? (HEDRICK_CIRCUIT[this.cpIndex] ?? null) : null;
  }

  /**
   * Starts a 6-racer street race from Hedrick Hall; every rival rides the same scooter (`engine`) as the player.
   * Multiplayer: `humans` racers share the grid (the player on `slot`), AI rivals fill the rest, and `countdown`
   * is the seconds left until GO on the server clock (setCountdown keeps it in step afterwards).
   */
  start(engine: ScooterEngine = 'electric', opts: { slot?: number; humans?: number; countdown?: number } = {}): { x: number; y: number; z: number; yaw: number; rival: RaceRival } {
    if (engine !== this.engine) {
      this.engine = engine;
      for (const ai of this.aiRacers) {
        ai.model.group.removeFromParent();
        ai.model.dispose();
        ai.model = new ScooterModel(ai.spec.variant, engine);
        ai.root.add(ai.model.group);
      }
    }
    this.playerDist = 0;
    this.leaderFinishedAt = null;
    this.remotes = [];
    const field = aiRivalsFor(opts.humans ?? 1);
    for (const ai of this.aiRacers) { ai.active = field.includes(ai.spec); ai.root.visible = ai.active; }
    this.rival = STREET_RIVALS[STREET_RIVALS.length - 1]!;
    this.phase = 'countdown';
    this.countdown = opts.countdown !== undefined && Number.isFinite(opts.countdown) ? Math.max(0, opts.countdown) : 3.0;
    this.lastCountdownBeep = 4;
    this.elapsed = 0;
    this.cpIndex = 0;
    this.rivalDist = 0;
    this.heldItem = null;
    this.clearBananas();

    const humans = HEDRICK_GRID_RACERS - field.length;
    let next = humans;
    for (const ai of this.aiRacers) {
      ai.dist = 0;
      ai.spinT = 0;
      ai.finished = false;
      if (!ai.active) continue;
      const g = hedrickGridSlot(next++);
      const gx = g.x, gz = g.z;
      const gy = this.groundAt(gx, gz);
      ai.vs = createVehicleState('scooter', engine);
      ai.vs.scooterMode = 'hyper';
      placeVehicle(ai.vs, gx, gy, gz, HEDRICK_RACE_HEADING);
      ai.root.position.set(gx, gy, gz);
      ai.root.rotation.y = HEDRICK_RACE_HEADING;
    }
    for (const pad of this.boostPads) pad.cd = 0;
    for (const box of this.itemBoxes) { box.respawnT = 0; box.mesh.visible = true; }

    this.placeBeacon();
    this.beaconGroup.visible = true;
    this.trackPropsGroup.visible = true;

    const me = hedrickGridSlot(opts.slot ?? 0);
    return { x: me.x, y: this.groundAt(me.x, me.z), z: me.z, yaw: me.yaw, rival: this.rival };
  }

  /** Multiplayer: seconds left until GO on the server clock (keeps every racer's 3-2-1 in step). */
  setCountdown(seconds: number): void {
    if (this.phase === 'countdown' && Number.isFinite(seconds)) this.countdown = Math.max(0, seconds);
  }

  /** Multiplayer: where the other human racers are now (`finished`: the server has their finish). */
  setRemoteRacers(list: readonly { id: string; x: number; z: number; finished: boolean }[]): void {
    const prev = new Map(this.remotes.map((r) => [r.id, r.dist]));
    this.remotes = list.map((r) => ({ ...r, dist: projectOnTrack(this.track, r.x, r.z, prev.get(r.id) ?? 0) }));
  }

  /** Racers in this race, the player included. */
  racerCount(): number {
    return 1 + this.aiRacers.filter((a) => a.active).length + this.remotes.length;
  }

  private others(): RacerProgress[] {
    const out: RacerProgress[] = [];
    for (const ai of this.aiRacers) if (ai.active) out.push({ dist: ai.dist, finished: ai.finished });
    for (const r of this.remotes) out.push({ dist: r.dist, finished: r.finished });
    return out;
  }

  private clearBananas(): void {
    for (const b of this.bananas) {
      b.mesh.removeFromParent();
      b.mesh.geometry.dispose();
      (b.mesh.material as THREE.Material).dispose();
    }
    this.bananas.length = 0;
  }

  /** Uses the currently held Mario Kart item ('mushroom' | 'banana' | 'star'). Returns the item used or null. */
  useItem(px: number, pz: number, yaw: number): KartItem | null {
    if (this.phase !== 'racing' || !this.heldItem) return null;
    const used = this.heldItem;
    this.heldItem = null;
    if (used === 'banana') {
      const bx = px + Math.sin(yaw) * 2.2;
      const bz = pz + Math.cos(yaw) * 2.2;
      const by = this.groundAt(bx, bz);
      const mesh = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.48, 8),
        new THREE.MeshStandardMaterial({ color: 0xffe135, emissive: 0x554400, emissiveIntensity: 0.4, roughness: 0.4 }),
      );
      mesh.position.set(bx, by + 0.24, bz);
      this.group.add(mesh);
      this.bananas.push({ x: bx, z: bz, mesh });
    }
    return used;
  }

  cancel(): void {
    this.phase = 'idle';
    this.beaconGroup.visible = false;
    this.trackPropsGroup.visible = false;
    this.heldItem = null;
    this.remotes = [];
    this.clearBananas();
    const [sx, sz] = HEDRICK_RACE_START;
    const rx = Math.cos(HEDRICK_RACE_HEADING), rz = -Math.sin(HEDRICK_RACE_HEADING);
    const fx = -Math.sin(HEDRICK_RACE_HEADING), fz = -Math.cos(HEDRICK_RACE_HEADING);
    for (let i = 0; i < this.aiRacers.length; i++) {
      const ai = this.aiRacers[i]!;
      ai.active = true;
      ai.root.visible = true;
      const gx = sx + rx * ai.spec.lane - fx * (i * 1.4);
      const gz = sz + rz * ai.spec.lane - fz * (i * 1.4);
      const gy = this.groundAt(gx, gz);
      placeVehicle(ai.vs, gx, gy, gz, HEDRICK_RACE_HEADING);
      ai.root.position.set(gx, gy, gz);
      ai.root.rotation.y = HEDRICK_RACE_HEADING;
    }
  }

  /** One rival: steer at a point ahead on the road line, brake for corners, shift the V8 like a good rider. */
  private stepRival(ai: AiRacer, dt: number): void {
    const vs = ai.vs;
    const t = this.track;
    ai.dist = projectOnTrack(t, vs.x, vs.z, ai.dist);
    if (ai.dist >= t.totalMeters - 3) ai.finished = true;
    const spd = vs.groundSpeed;
    const tgt = sampleRoadRoute(t, Math.min(t.totalMeters, ai.dist + 3.5 + spd * 0.25));
    // hold a small lane offset on the road (half the grid offset, at most 1.2 m) so the pack doesn't stack up
    const lane = Math.max(-1.2, Math.min(1.2, ai.spec.lane * 0.5));
    const tx = tgt.x + Math.cos(tgt.yaw) * lane, tz = tgt.z - Math.sin(tgt.yaw) * lane;
    let dx = tx - vs.x, dz = tz - vs.z;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    let throttle = 1, brake = 0;
    if (ai.finished || ai.spinT > 0) {
      throttle = 0; brake = ai.finished ? 0.35 : 1;
    } else {
      const margin = 0.7 + 0.28 * ai.spec.skill;
      const limit = cornerSpeedLimit(t, ai.dist, margin, SCOOTER.BRAKE * 0.55);
      if (spd > limit + 1.2) { throttle = 0; brake = 1; }
      else if (spd > limit) throttle = 0;
    }
    if (vs.engineType === 'v8') {
      const shiftAt = 0.8 + 0.16 * ai.spec.skill;
      if (vs.rpm >= shiftAt && vs.gear < SCOOTER.V8_GEARS.length) upshiftV8(vs);
      else if (vs.rpm < 0.4 && vs.gear > 1) downshiftV8(vs);
    }
    stepVehicle(vs, { dirX: dx, dirZ: dz, jump: false, pedalTap: false, throttle, brake }, this.aiWorld, dt, () => 1);
    ai.root.position.set(vs.x, vs.y, vs.z);
    if (ai.spinT > 0) {
      ai.spinT = Math.max(0, ai.spinT - dt);
      ai.root.rotation.y += dt * 11;
    } else {
      ai.root.rotation.y = vs.yaw;
    }
    ai.model.update(dt, { speed: vs.groundSpeed, steer: vs.steer, lean: vs.lean, slope: vs.slope, braking: vs.braking, pedalPhase: 0, mode: 'hyper', appear: 1 });
  }

  private placeBeacon(): void {
    const cp = HEDRICK_CIRCUIT[this.cpIndex];
    if (!cp) return;
    const y = this.groundAt(cp.pos[0], cp.pos[1]);
    this.beaconGroup.position.set(cp.pos[0], y, cp.pos[1]);
    const prev = this.cpIndex === 0 ? HEDRICK_RACE_START : HEDRICK_CIRCUIT[this.cpIndex - 1]!.pos;
    this.beaconGroup.rotation.y = Math.atan2(-(cp.pos[0] - prev[0]), -(cp.pos[1] - prev[1]));
  }

  /** Steps countdown, 5 AI NPC racers, boost pads, item boxes, banana traps, and checkpoints. */
  update(
    dt: number,
    playerX: number,
    playerZ: number,
    onBeep: (tier: 0 | 1 | 2) => void,
    onCheckpoint: (idx: number, total: number, name: string) => void,
    onBoost?: () => void,
    onItemPickup?: (item: KartItem) => void,
  ): RaceFinishEvent | null {
    if (this.phase === 'idle') {
      for (const ai of this.aiRacers) {
        ai.model.update(dt, { speed: 0, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });
      }
      return null;
    }

    if (this.phase === 'countdown') {
      this.countdown -= dt;
      const ceil = Math.ceil(this.countdown);
      if (ceil < this.lastCountdownBeep && ceil >= 1) {
        this.lastCountdownBeep = ceil;
        onBeep(0);
      }
      if (this.countdown <= 0) {
        this.phase = 'racing';
        onBeep(2);
      }
      return null;
    }

    // Active race
    this.elapsed += dt;
    this.beaconRing.rotation.z += dt * 1.4;

    // Step Boost Pads
    for (const pad of this.boostPads) {
      if (pad.cd > 0) pad.cd = Math.max(0, pad.cd - dt);
      if (pad.cd <= 0 && Math.hypot(playerX - pad.x, playerZ - pad.z) <= 3.4) {
        pad.cd = 2.0;
        onBoost?.();
      }
    }

    // Step Spinning Item Boxes
    for (const box of this.itemBoxes) {
      box.mesh.rotation.y += dt * 2.6;
      box.mesh.rotation.x += dt * 1.3;
      if (box.respawnT > 0) {
        box.respawnT = Math.max(0, box.respawnT - dt);
        if (box.respawnT <= 0) box.mesh.visible = true;
      } else if (Math.hypot(playerX - box.x, playerZ - box.z) <= 3.1) {
        box.respawnT = 6.0;
        box.mesh.visible = false;
        if (!this.heldItem) {
          const items: readonly KartItem[] = ['mushroom', 'banana', 'star'];
          const picked = items[Math.floor(Math.random() * items.length)]!;
          this.heldItem = picked;
          onItemPickup?.(picked);
        }
      }
    }

    // Advance the 5 rivals with the same scooter physics as the player, driving the road line
    let leadDist = 0;
    for (const ai of this.aiRacers) {
      if (!ai.active) continue;
      this.stepRival(ai, dt);
      const ax = ai.vs.x, az = ai.vs.z;
      // Check banana traps dropped by the player!
      for (let bi = this.bananas.length - 1; bi >= 0; bi--) {
        const b = this.bananas[bi]!;
        if (Math.hypot(ax - b.x, az - b.z) <= 2.4) {
          ai.spinT = 2.2;
          b.mesh.removeFromParent();
          b.mesh.geometry.dispose();
          (b.mesh.material as THREE.Material).dispose();
          this.bananas.splice(bi, 1);
          break;
        }
      }
      if (ai.finished && this.leaderFinishedAt === null) this.leaderFinishedAt = this.elapsed;
      leadDist = Math.max(leadDist, ai.dist);
    }
    for (const r of this.remotes) {
      if (r.finished && this.leaderFinishedAt === null) this.leaderFinishedAt = this.elapsed;
      leadDist = Math.max(leadDist, r.dist);
    }
    this.playerDist = projectOnTrack(this.track, playerX, playerZ, this.playerDist);
    this.rivalDist = leadDist;

    // Check player passing current checkpoint
    const cp = HEDRICK_CIRCUIT[this.cpIndex];
    if (cp && Math.hypot(playerX - cp.pos[0], playerZ - cp.pos[1]) <= 11.5) {
      this.cpIndex++;
      onBeep(1);
      if (this.cpIndex >= HEDRICK_CIRCUIT.length) {
        const total = this.racerCount();
        const place = racePlace({ dist: this.playerDist, finished: true }, this.others());
        const won = place === 1;
        const time = this.elapsed;
        let newPinkSlip = false;
        if (won) {
          this.progress.slips++;
          newPinkSlip = true;
          if (this.progress.bestTime === null || time < this.progress.bestTime) this.progress.bestTime = time;
          savePinkSlips(this.progress);
        }
        this.cancel();
        return { crossed: true, won, place, totalRacers: total, time, rival: this.rival, newPinkSlip, slips: this.progress.slips };
      }
      this.placeBeacon();
      onCheckpoint(this.cpIndex, HEDRICK_CIRCUIT.length, HEDRICK_CIRCUIT[this.cpIndex]!.name);
    }

    // The race closes 20 s after the first rival crosses the line
    if (this.leaderFinishedAt !== null && this.elapsed - this.leaderFinishedAt > 20) {
      const place = racePlace({ dist: this.playerDist, finished: true }, this.others());
      const total = this.racerCount();
      const time = this.elapsed;
      this.cancel();
      return { crossed: false, won: false, place, totalRacers: total, time, rival: this.rival, newPinkSlip: false, slips: this.progress.slips };
    }

    return null;
  }

  /** Live world positions of all 5 AI opponents (for the live race minimap radar). */
  racerPositions(): Array<{ x: number; z: number; color: string; name: string }> {
    return this.aiRacers.filter((ai) => ai.active).map((ai) => ({
      x: ai.vs.x,
      z: ai.vs.z,
      color: `#${ai.spec.shirtColor.toString(16).padStart(6, '0')}`,
      name: ai.spec.name,
    }));
  }

  /** Current ground speeds (m/s) of the 5 rivals. */
  rivalSpeeds(): number[] {
    return this.aiRacers.filter((ai) => ai.active).map((ai) => ai.vs.groundSpeed);
  }

  /** Live player rank (1..6): rivals further along the road line (or already finished) are ahead. */
  playerPlace(): number {
    return racePlace({ dist: this.playerDist, finished: false }, this.others());
  }

  /** Where the other human racers are (for the race radar). */
  remoteRacerPositions(): Array<{ x: number; z: number; id: string }> {
    return this.remotes.map((r) => ({ x: r.x, z: r.z, id: r.id }));
  }

  /** True if player is currently in 1st place. */
  isPlayerAhead(): boolean {
    return this.playerPlace() === 1;
  }

  dispose(): void {
    this.clearBananas();
    this.group.removeFromParent();
    for (const ai of this.aiRacers) ai.model.dispose();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry?.dispose();
        const mat = m.material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      }
    });
  }
}
