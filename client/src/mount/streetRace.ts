// HEDRICK GRAND PRIX — MARIO KART-STYLE SCOOTER STREET RACING (De Neve Dr & The Hill, zone 'ucla').
// Race a full pack of 5 AI NPC scooter opponents (6 racers total) around the paved Hill road loop
// on either an Electric (25 m/s) or 5-Speed V8 Gas (26 m/s) scooter, hitting Mario Kart boost pads
// and spinning "?" item boxes (Turbo Mushroom, Banana Peel trap, Star Boost)!
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { canvasTexture } from '../landmarks/_rooms_util.ts';
import { ScooterModel } from './vehicleModels.ts';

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
  scooterName: string;
  speed: number;
  variant: 'ucla' | 'lime' | 'slate';
  engine: 'electric' | 'v8';
  shirtColor: number;
  lane: number;
}

/** 5 AI NPC opponents: 1 slow rookie, 3 competitive mid-pack racers, and 1 fast V8 boss (6 racers total). */
export const STREET_RIVALS: readonly RaceRival[] = [
  { name: 'Freshman Phil', scooterName: 'Eco Rental', speed: 15.5, variant: 'lime', engine: 'electric', shirtColor: 0x38bdf8, lane: -2.4 },
  { name: 'De Neve Drift', scooterName: 'UCLA Electric', speed: 21.4, variant: 'ucla', engine: 'electric', shirtColor: 0xffd100, lane: 2.3 },
  { name: 'Rieber Rocket', scooterName: 'Slate V8', speed: 23.0, variant: 'slate', engine: 'v8', shirtColor: 0xd9534f, lane: -1.1 },
  { name: 'Hedrick Phantom', scooterName: 'Lime V8 Mod', speed: 24.6, variant: 'lime', engine: 'v8', shirtColor: 0x8e6fc1, lane: 1.2 },
  { name: 'Hill Kingpin', scooterName: 'Bruin V8 6-Speed', speed: 26.8, variant: 'ucla', engine: 'v8', shirtColor: 0xff4d5e, lane: 0.1 },
];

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
  root: THREE.Group;
  model: ScooterModel;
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

  private readonly totalLen = circuitLength();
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

  constructor(groundAt: (x: number, z: number) => number) {
    this.groundAt = groundAt;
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
      const pt = sampleCircuit(this.totalLen * f);
      const y = groundAt(pt.x, pt.z);
      const mesh = new THREE.Mesh(padGeo, padMat);
      mesh.position.set(pt.x, y + 0.06, pt.z);
      mesh.rotation.y = pt.yaw;
      this.trackPropsGroup.add(mesh);
      this.boostPads.push({ x: pt.x, z: pt.z, cd: 0, mesh });
    }

    const itemFracs = [0.16, 0.33, 0.51, 0.67, 0.83];
    for (const f of itemFracs) {
      const pt = sampleCircuit(this.totalLen * f);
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
      const model = new ScooterModel(spec.variant, spec.engine);
      const rider = buildAiRiderMesh(spec.shirtColor);
      const root = new THREE.Group();
      root.add(model.group, rider);
      const gx = sx + rx * spec.lane - fx * (i * 1.4);
      const gz = sz + rz * spec.lane - fz * (i * 1.4);
      root.position.set(gx, groundAt(gx, gz), gz);
      root.rotation.y = HEDRICK_RACE_HEADING;
      model.update(0, { speed: 0, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });
      this.group.add(root);
      this.aiRacers.push({ spec, root, model, dist: 0, spinT: 0, finished: false });
    }
  }

  hasHyperUnlocked(): boolean {
    return this.progress.slips > 0;
  }

  nextCheckpoint(): { name: string; pos: XZ } | null {
    return this.phase !== 'idle' ? (HEDRICK_CIRCUIT[this.cpIndex] ?? null) : null;
  }

  /** Starts a 6-racer Mario Kart-style street race from Hedrick Hall. */
  start(): { x: number; y: number; z: number; yaw: number; rival: RaceRival } {
    this.rival = STREET_RIVALS[STREET_RIVALS.length - 1]!;
    this.phase = 'countdown';
    this.countdown = 3.0;
    this.lastCountdownBeep = 4;
    this.elapsed = 0;
    this.cpIndex = 0;
    this.rivalDist = 0;
    this.heldItem = null;
    this.clearBananas();

    const [sx, sz] = HEDRICK_RACE_START;
    const sy = this.groundAt(sx, sz);
    const rx = Math.cos(HEDRICK_RACE_HEADING), rz = -Math.sin(HEDRICK_RACE_HEADING);
    const fx = -Math.sin(HEDRICK_RACE_HEADING), fz = -Math.cos(HEDRICK_RACE_HEADING);

    for (let i = 0; i < this.aiRacers.length; i++) {
      const ai = this.aiRacers[i]!;
      ai.dist = 0;
      ai.spinT = 0;
      ai.finished = false;
      const gx = sx + rx * ai.spec.lane - fx * ((i + 1) * 1.5);
      const gz = sz + rz * ai.spec.lane - fz * ((i + 1) * 1.5);
      ai.root.position.set(gx, this.groundAt(gx, gz), gz);
      ai.root.rotation.y = HEDRICK_RACE_HEADING;
    }
    for (const pad of this.boostPads) pad.cd = 0;
    for (const box of this.itemBoxes) { box.respawnT = 0; box.mesh.visible = true; }

    this.placeBeacon();
    this.beaconGroup.visible = true;
    this.trackPropsGroup.visible = true;

    return { x: sx - rx * 1.6, y: sy, z: sz - rz * 1.6, yaw: HEDRICK_RACE_HEADING, rival: this.rival };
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
    this.clearBananas();
    const [sx, sz] = HEDRICK_RACE_START;
    const rx = Math.cos(HEDRICK_RACE_HEADING), rz = -Math.sin(HEDRICK_RACE_HEADING);
    const fx = -Math.sin(HEDRICK_RACE_HEADING), fz = -Math.cos(HEDRICK_RACE_HEADING);
    for (let i = 0; i < this.aiRacers.length; i++) {
      const ai = this.aiRacers[i]!;
      const gx = sx + rx * ai.spec.lane - fx * (i * 1.4);
      const gz = sz + rz * ai.spec.lane - fz * (i * 1.4);
      ai.root.position.set(gx, this.groundAt(gx, gz), gz);
      ai.root.rotation.y = HEDRICK_RACE_HEADING;
    }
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

    // Advance all 5 AI NPC racers with gradual ramp + gentle Mario Kart rubber-banding
    const playerFrac = this.cpIndex / HEDRICK_CIRCUIT.length;
    const ramp = Math.min(1, this.elapsed / 4.5);
    let leadDist = 0;
    for (const ai of this.aiRacers) {
      if (ai.spinT > 0) {
        ai.spinT = Math.max(0, ai.spinT - dt);
        ai.root.rotation.y += dt * 11;
        ai.model.update(dt, { speed: 2, steer: 0.4, lean: 0.2, slope: 0, braking: true, pedalPhase: 0, mode: 'hyper', appear: 1 });
        leadDist = Math.max(leadDist, ai.dist);
        continue;
      }
      const aiFrac = Math.min(1, ai.dist / this.totalLen);
      const rubber = aiFrac < playerFrac - 0.08 ? 1.08 : aiFrac > playerFrac + 0.14 ? 0.90 : 1.0;
      const spd = ai.spec.speed * (0.35 + 0.65 * ramp) * rubber;
      ai.dist += spd * dt;
      const rs = sampleCircuit(ai.dist);
      if (rs.done) ai.finished = true;
      const rx = Math.cos(rs.yaw), rz = -Math.sin(rs.yaw);
      const ax = rs.x + rx * ai.spec.lane;
      const az = rs.z + rz * ai.spec.lane;
      const ay = this.groundAt(ax, az);
      ai.root.position.set(ax, ay, az);
      ai.root.rotation.y = rs.yaw;
      ai.model.update(dt, { speed: spd, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });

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
      leadDist = Math.max(leadDist, ai.dist);
    }
    this.rivalDist = leadDist;

    // Check player passing current checkpoint
    const cp = HEDRICK_CIRCUIT[this.cpIndex];
    if (cp && Math.hypot(playerX - cp.pos[0], playerZ - cp.pos[1]) <= 11.5) {
      this.cpIndex++;
      onBeep(1);
      if (this.cpIndex >= HEDRICK_CIRCUIT.length) {
        const finishedAhead = this.aiRacers.filter((a) => a.finished).length;
        const place = finishedAhead + 1;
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
        return { won, place, totalRacers: this.aiRacers.length + 1, time, rival: this.rival, newPinkSlip, slips: this.progress.slips };
      }
      this.placeBeacon();
      onCheckpoint(this.cpIndex, HEDRICK_CIRCUIT.length, HEDRICK_CIRCUIT[this.cpIndex]!.name);
    }

    // If all AI finished and leader is way past finish (> 14 s), end race
    if (this.rivalDist > this.totalLen + 22 * 14) {
      const place = this.aiRacers.filter((a) => a.dist >= this.totalLen).length + 1;
      const time = this.elapsed;
      this.cancel();
      return { won: false, place, totalRacers: this.aiRacers.length + 1, time, rival: this.rival, newPinkSlip: false, slips: this.progress.slips };
    }

    return null;
  }

  /** Live world positions of all 5 AI opponents (for the live race minimap radar). */
  racerPositions(): Array<{ x: number; z: number; color: string; name: string }> {
    return this.aiRacers.map((ai) => ({
      x: ai.root.position.x,
      z: ai.root.position.z,
      color: `#${ai.spec.shirtColor.toString(16).padStart(6, '0')}`,
      name: ai.spec.name,
    }));
  }

  /** Live player rank (1..6) in the 6-racer pack. */
  playerPlace(): number {
    const playerDist = (this.cpIndex / HEDRICK_CIRCUIT.length) * this.totalLen;
    let ahead = 0;
    for (const ai of this.aiRacers) {
      if (ai.dist > playerDist) ahead++;
    }
    return ahead + 1;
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
