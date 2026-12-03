// HEDRICK UNDERGROUND SCOOTER STREET RACING RING (De Neve Dr & The Hill, zone 'ucla').
// Race AI rivals on 40 m/s modded hyper-scooters around the real paved Hill road loop
// (Hedrick Hall -> Rieber -> De Neve Plaza -> Charles E. Young Dr North -> Covel / Sunset -> Hedrick Finish)
// for PINK SLIPS! Winning a pink slip permanently unlocks the 40 m/s HYPER drive mode on all campus e-scooters.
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

export interface RaceRival {
  name: string;
  scooterName: string;
  speed: number;
  variant: 'ucla' | 'lime' | 'slate';
}

export const STREET_RIVALS: readonly RaceRival[] = [
  { name: 'Rieber Rocket', scooterName: 'Modded Lime 40X', speed: 28.5, variant: 'lime' },
  { name: 'Hedrick Phantom', scooterName: 'Stealth Slate 40X', speed: 32.5, variant: 'slate' },
  { name: 'Hill Kingpin', scooterName: 'Bruin Hyper 40X', speed: 36.0, variant: 'ucla' },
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
  time: number;
  rival: RaceRival;
  newPinkSlip: boolean;
  slips: number;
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
    g.fillText('HEDRICK UNDERGROUND', 256, 38);
    g.fillStyle = '#ffd100';
    g.font = '700 18px system-ui, -apple-system, sans-serif';
    g.fillText('PINK SLIP SCOOTER RACING (40 m/s)', 256, 70);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.45, roughness: 0.4, side: THREE.DoubleSide });
  return new THREE.Mesh(new THREE.PlaneGeometry(8.8, 1.65), mat);
}

/** Manages the 3D Hedrick street racing ring, neon checkpoint beacons, AI rival hyper-scooter, and pink-slip state. */
export class HedrickStreetRace {
  readonly group = new THREE.Group();
  phase: RacePhase = 'idle';
  countdown = 0;
  elapsed = 0;
  cpIndex = 0;
  rivalDist = 0;
  progress: PinkSlipProgress = loadPinkSlips();
  rival: RaceRival = STREET_RIVALS[0]!;

  private readonly totalLen = circuitLength();
  private readonly rivalModel = new ScooterModel('ucla');
  private readonly beaconGroup = new THREE.Group();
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
      // Traffic cones lining the start grid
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

    // 2. Active checkpoint neon gate + tall vertical beacon (moved to current checkpoint during a race)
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

    // 3. AI rival hyper-scooter idling on the start grid
    this.rivalModel.group.position.set(sx + 1.8, sy, sz);
    this.rivalModel.group.rotation.y = HEDRICK_RACE_HEADING;
    this.rivalModel.update(0, { speed: 0, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });
    this.group.add(this.rivalModel.group);
  }

  hasHyperUnlocked(): boolean {
    return this.progress.slips > 0;
  }

  nextCheckpoint(): { name: string; pos: XZ } | null {
    return this.phase !== 'idle' ? (HEDRICK_CIRCUIT[this.cpIndex] ?? null) : null;
  }

  /** Starts a pink-slip street race from Hedrick Hall. Returns the player's starting spot. */
  start(): { x: number; y: number; z: number; yaw: number; rival: RaceRival } {
    const tier = Math.min(STREET_RIVALS.length - 1, this.progress.slips);
    this.rival = STREET_RIVALS[tier]!;
    this.phase = 'countdown';
    this.countdown = 3.0;
    this.lastCountdownBeep = 4;
    this.elapsed = 0;
    this.cpIndex = 0;
    this.rivalDist = 0;

    const [sx, sz] = HEDRICK_RACE_START;
    const sy = this.groundAt(sx, sz);
    const rx = Math.cos(HEDRICK_RACE_HEADING), rz = -Math.sin(HEDRICK_RACE_HEADING);
    this.rivalModel.group.position.set(sx + rx * 2.0, sy, sz + rz * 2.0);
    this.rivalModel.group.rotation.y = HEDRICK_RACE_HEADING;
    this.placeBeacon();
    this.beaconGroup.visible = true;

    return { x: sx - rx * 1.6, y: sy, z: sz - rz * 1.6, yaw: HEDRICK_RACE_HEADING, rival: this.rival };
  }

  cancel(): void {
    this.phase = 'idle';
    this.beaconGroup.visible = false;
    const [sx, sz] = HEDRICK_RACE_START;
    this.rivalModel.group.position.set(sx + 1.8, this.groundAt(sx + 1.8, sz), sz);
    this.rivalModel.group.rotation.y = HEDRICK_RACE_HEADING;
  }

  private placeBeacon(): void {
    const cp = HEDRICK_CIRCUIT[this.cpIndex];
    if (!cp) return;
    const y = this.groundAt(cp.pos[0], cp.pos[1]);
    this.beaconGroup.position.set(cp.pos[0], y, cp.pos[1]);
    const prev = this.cpIndex === 0 ? HEDRICK_RACE_START : HEDRICK_CIRCUIT[this.cpIndex - 1]!.pos;
    this.beaconGroup.rotation.y = Math.atan2(-(cp.pos[0] - prev[0]), -(cp.pos[1] - prev[1]));
  }

  /** Steps countdown, AI rival scooter, and checkpoint triggers. */
  update(
    dt: number,
    playerX: number,
    playerZ: number,
    onBeep: (tier: 0 | 1 | 2) => void,
    onCheckpoint: (idx: number, total: number, name: string) => void,
  ): RaceFinishEvent | null {
    if (this.phase === 'idle') {
      this.rivalModel.update(dt, { speed: 0, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });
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

    // Advance AI rival hyper-scooter along the road spline
    const ramp = Math.min(1, this.elapsed / 1.8);
    const rivalSpeed = this.rival.speed * ramp;
    this.rivalDist += rivalSpeed * dt;
    const rs = sampleCircuit(this.rivalDist);
    const ry = this.groundAt(rs.x, rs.z);
    this.rivalModel.group.position.set(rs.x, ry, rs.z);
    this.rivalModel.group.rotation.y = rs.yaw;
    this.rivalModel.update(dt, { speed: rivalSpeed, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });

    // Check player passing current checkpoint (generous 11 m road-width gate for 40 m/s racing)
    const cp = HEDRICK_CIRCUIT[this.cpIndex];
    if (cp && Math.hypot(playerX - cp.pos[0], playerZ - cp.pos[1]) <= 11.5) {
      this.cpIndex++;
      onBeep(1);
      if (this.cpIndex >= HEDRICK_CIRCUIT.length) {
        const won = !rs.done;
        const time = this.elapsed;
        let newPinkSlip = false;
        if (won) {
          this.progress.slips++;
          newPinkSlip = true;
          if (this.progress.bestTime === null || time < this.progress.bestTime) this.progress.bestTime = time;
          savePinkSlips(this.progress);
        }
        this.cancel();
        return { won, time, rival: this.rival, newPinkSlip, slips: this.progress.slips };
      }
      this.placeBeacon();
      onCheckpoint(this.cpIndex, HEDRICK_CIRCUIT.length, HEDRICK_CIRCUIT[this.cpIndex]!.name);
    }

    // If rival finishes and player is way behind (> 12 s after rival finished), end as loss
    if (rs.done && this.rivalDist > this.totalLen + this.rival.speed * 12) {
      const time = this.elapsed;
      this.cancel();
      return { won: false, time, rival: this.rival, newPinkSlip: false, slips: this.progress.slips };
    }

    return null;
  }

  /** True if player is currently ahead of the AI rival. */
  isPlayerAhead(): boolean {
    const playerFrac = this.cpIndex / HEDRICK_CIRCUIT.length;
    const rivalFrac = Math.min(1, this.rivalDist / this.totalLen);
    return playerFrac >= rivalFrac;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.rivalModel.dispose();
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
