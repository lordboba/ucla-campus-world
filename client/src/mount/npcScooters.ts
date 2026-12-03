// Ambient NPC students cruising around campus paths on Eco-mode e-scooters (4.8 - 7.8 m/s,
// strictly slower than ECO max speed of 10 m/s). Players may have to dodge them on walkways!
import * as THREE from 'three';
import type { PolyGraph } from '../ambient/walkGraph.ts';
import { PANTS_COLORS, SHIRT_COLORS, SKIN_TONES } from '../ambient/students.ts';
import { SCOOTER } from './tuning.ts';
import { SCOOTER_VARIANTS, ScooterModel } from './vehicleModels.ts';

export const NPC_SCOOTER_MIN_SPEED = 4.8;
/** Strictly below SCOOTER.SPEED_ECO (10 m/s) so NPC riders always cruise in Eco or slower. */
export const NPC_SCOOTER_MAX_SPEED = 7.8;
export const NPC_SCOOTER_COUNT = 6;
const SPAWN_MIN_R = 22;
const SPAWN_MAX_R = 85;
const DESPAWN_R = 118;
const HIT_RADIUS = 1.05;
const HORN_RADIUS = 7.5;

export interface NpcScooterHit {
  x: number;
  z: number;
  nx: number;
  nz: number;
  speed: number;
  riderIdx: number;
  variantIdx: number;
  yaw: number;
}

export interface NpcScooterStepResult {
  horn: boolean;
  hit: NpcScooterHit | null;
}

interface Rider {
  active: boolean;
  fromNode: number;
  toNode: number;
  segDist: number;
  segLen: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  cruiseSpeed: number;
  slowT: number;
  hornCd: number;
  hitCd: number;
  lane: number;
  scooter: ScooterModel;
  riderGroup: THREE.Group;
  root: THREE.Group;
}

function buildNpcRiderMesh(
  shirtHex: number,
  pantsHex: number,
  skinHex: number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[],
): THREE.Group {
  const g = new THREE.Group();
  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => { geos.push(geo); return geo; };
  const trackMat = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const shirt = trackMat(new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.78 }));
  const pants = trackMat(new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.85 }));
  const skin = trackMat(new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.72 }));
  const pack = trackMat(new THREE.MeshStandardMaterial({ color: 0x222731, roughness: 0.85 }));
  const hair = trackMat(new THREE.MeshStandardMaterial({ color: 0x231b15, roughness: 0.9 }));

  // Standing on scooter deck (deck top is ~0.14 m)
  const legGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.72, 0.13));
  const legL = new THREE.Mesh(legGeo, pants);
  legL.position.set(-0.08, 0.50, 0.08);
  g.add(legL);
  const legR = new THREE.Mesh(legGeo, pants);
  legR.position.set(0.08, 0.50, -0.06);
  g.add(legR);

  // Torso leaning slightly forward toward handlebars (-Z)
  const torso = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.34, 0.54, 0.21)), shirt);
  torso.position.set(0, 1.12, -0.02);
  torso.rotation.x = -0.12;
  g.add(torso);

  // Backpack
  const backpack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.36, 0.14)), pack);
  backpack.position.set(0, 1.13, 0.14);
  backpack.rotation.x = -0.12;
  g.add(backpack);

  // Arms reaching forward to handlebars (-Z)
  const armGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.09, 0.44));
  const armL = new THREE.Mesh(armGeo, shirt);
  armL.position.set(-0.21, 1.24, -0.22);
  armL.rotation.x = 0.28;
  g.add(armL);
  const armR = new THREE.Mesh(armGeo, shirt);
  armR.position.set(0.21, 1.24, -0.22);
  armR.rotation.x = 0.28;
  g.add(armR);

  // Head + hair cap
  const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.13, 10, 8)), skin);
  head.position.set(0, 1.54, -0.05);
  g.add(head);
  const cap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.138, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55)), hair);
  cap.position.set(0, 1.56, -0.04);
  g.add(cap);

  return g;
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/** Deterministic fast RNG for picking spawn nodes and speeds. */
function nextRand(seed: { v: number }): number {
  seed.v = (seed.v * 1664525 + 1013904223) >>> 0;
  return seed.v / 0x100000000;
}

export class NpcScooterRiders {
  readonly group = new THREE.Group();
  private readonly riders: Rider[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly rng = { v: 202604 };
  private readonly count: number;

  constructor(count = NPC_SCOOTER_COUNT) {
    this.count = count;
    this.group.name = 'npc-scooter-riders';
    for (let i = 0; i < count; i++) {
      const variant = SCOOTER_VARIANTS[i % SCOOTER_VARIANTS.length];
      const scooter = new ScooterModel(variant);
      const riderGroup = buildNpcRiderMesh(
        SHIRT_COLORS[(i * 3 + 1) % SHIRT_COLORS.length],
        PANTS_COLORS[(i * 2) % PANTS_COLORS.length],
        SKIN_TONES[i % SKIN_TONES.length],
        this.geos,
        this.mats,
      );
      const root = new THREE.Group();
      root.visible = false;
      root.add(scooter.group);
      root.add(riderGroup);
      this.group.add(root);

      const speedFrac = nextRand(this.rng);
      const cruiseSpeed = Math.min(
        SCOOTER.SPEED_ECO - 0.5,
        NPC_SCOOTER_MIN_SPEED + speedFrac * (NPC_SCOOTER_MAX_SPEED - NPC_SCOOTER_MIN_SPEED),
      );
      this.riders.push({
        active: false,
        fromNode: -1,
        toNode: -1,
        segDist: 0,
        segLen: 1,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        yaw: 0,
        cruiseSpeed,
        slowT: 0,
        hornCd: 0,
        hitCd: 0,
        lane: (i % 2 === 0 ? 1 : -1) * 0.42,
        scooter,
        riderGroup,
        root,
      });
    }
  }

  /** Returns active rider snapshots (for tests and debug inspection). */
  snapshot(): Array<{ x: number; z: number; speed: number; active: boolean }> {
    return this.riders.map((r) => ({
      x: r.x,
      z: r.z,
      speed: r.active ? Math.hypot(r.vx, r.vz) : 0,
      active: r.active,
    }));
  }

  /** Finds the closest active NPC scooter rider within maxDist (m). */
  nearestRider(px: number, pz: number, maxDist: number): { index: number; x: number; z: number; yaw: number; variantIdx: number } | null {
    let bestD2 = maxDist * maxDist;
    let best: { index: number; x: number; z: number; yaw: number; variantIdx: number } | null = null;
    for (let i = 0; i < this.riders.length; i++) {
      const r = this.riders[i]!;
      if (!r.active) continue;
      const dx = r.x - px, dz = r.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = { index: i, x: r.x, z: r.z, yaw: r.yaw, variantIdx: i % SCOOTER_VARIANTS.length };
      }
    }
    return best;
  }

  /** Knocks an NPC off their scooter (for hijacking / colliding), returning the scooter's world pose. */
  knockOff(index: number): { x: number; z: number; yaw: number; variantIdx: number } | null {
    const r = this.riders[index];
    if (!r || !r.active) return null;
    const out = { x: r.x, z: r.z, yaw: r.yaw, variantIdx: index % SCOOTER_VARIANTS.length };
    r.active = false;
    r.root.visible = false;
    r.hitCd = 4.0;
    return out;
  }

  private pickNextNeighbor(graph: PolyGraph, cur: number, prev: number): number {
    const start = graph.adjStart[cur];
    const end = graph.adjStart[cur + 1];
    if (end <= start) return -1;
    if (end - start === 1) return graph.adjNode[start];

    const hasPrev = prev >= 0 && prev < graph.nodeCount;
    let pfx = 0, pfz = 0;
    if (hasPrev) {
      const dx = graph.x[cur] - graph.x[prev];
      const dz = graph.z[cur] - graph.z[prev];
      const d = Math.hypot(dx, dz) || 1;
      pfx = dx / d;
      pfz = dz / d;
    }

    let best = -1;
    let bestScore = -Infinity;
    for (let k = start; k < end; k++) {
      const nb = graph.adjNode[k];
      if (nb === prev) continue;
      let score = nextRand(this.rng) * 0.45;
      if (hasPrev) {
        const dx = graph.x[nb] - graph.x[cur];
        const dz = graph.z[nb] - graph.z[cur];
        const d = Math.hypot(dx, dz) || 1;
        const dot = (dx / d) * pfx + (dz / d) * pfz;
        score += dot;
      }
      if (score > bestScore) {
        bestScore = score;
        best = nb;
      }
    }
    return best >= 0 ? best : graph.adjNode[start];
  }

  private spawnRider(r: Rider, graph: PolyGraph, px: number, pz: number, groundAt: (x: number, z: number) => number): boolean {
    if (graph.nodeCount < 2) return false;
    const minComp = Math.min(20, graph.compSize[0] ?? 1);
    for (let attempt = 0; attempt < 14; attempt++) {
      const ang = nextRand(this.rng) * Math.PI * 2;
      const dist = SPAWN_MIN_R + nextRand(this.rng) * (SPAWN_MAX_R - SPAWN_MIN_R);
      const tx = px + Math.cos(ang) * dist;
      const tz = pz + Math.sin(ang) * dist;
      const node = graph.nearest(tx, tz, 24, minComp);
      if (node < 0) continue;
      const nb = this.pickNextNeighbor(graph, node, -1);
      if (nb < 0) continue;

      const ax = graph.x[node], az = graph.z[node];
      const bx = graph.x[nb], bz = graph.z[nb];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.2) continue;

      r.active = true;
      r.fromNode = node;
      r.toNode = nb;
      r.segDist = 0;
      r.segLen = len;
      r.x = ax;
      r.z = az;
      r.y = groundAt(ax, az);
      r.yaw = Math.atan2(-(bx - ax), -(bz - az));
      r.vx = ((bx - ax) / len) * r.cruiseSpeed;
      r.vz = ((bz - az) / len) * r.cruiseSpeed;
      r.slowT = 0;
      r.hornCd = 1.0;
      r.hitCd = 0;
      r.root.visible = true;
      r.root.position.set(r.x, r.y, r.z);
      r.root.rotation.y = r.yaw;
      return true;
    }
    return false;
  }

  update(
    dtRaw: number,
    graph: PolyGraph | null,
    px: number,
    pz: number,
    groundAt: (x: number, z: number) => number,
  ): NpcScooterStepResult {
    const res: NpcScooterStepResult = { horn: false, hit: null };
    if (!graph || graph.nodeCount < 2 || !Number.isFinite(px) || !Number.isFinite(pz)) return res;
    const dt = Math.max(0, Math.min(dtRaw, 0.1));

    for (let i = 0; i < this.count; i++) {
      const r = this.riders[i];
      if (!r.active) {
        this.spawnRider(r, graph, px, pz, groundAt);
        continue;
      }

      if (r.hornCd > 0) r.hornCd = Math.max(0, r.hornCd - dt);
      if (r.hitCd > 0) r.hitCd = Math.max(0, r.hitCd - dt);
      if (r.slowT > 0) r.slowT = Math.max(0, r.slowT - dt);

      // Recycle riders that moved far from the player
      if (Math.hypot(r.x - px, r.z - pz) > DESPAWN_R) {
        r.active = false;
        r.root.visible = false;
        this.spawnRider(r, graph, px, pz, groundAt);
        continue;
      }

      const speed = r.slowT > 0 ? r.cruiseSpeed * 0.42 : r.cruiseSpeed;
      r.segDist += speed * dt;

      let guard = 0;
      while (r.segDist >= r.segLen && guard++ < 6) {
        r.segDist -= r.segLen;
        const next = this.pickNextNeighbor(graph, r.toNode, r.fromNode);
        if (next < 0) {
          r.active = false;
          r.root.visible = false;
          break;
        }
        r.fromNode = r.toNode;
        r.toNode = next;
        const ax = graph.x[r.fromNode], az = graph.z[r.fromNode];
        const bx = graph.x[r.toNode], bz = graph.z[r.toNode];
        r.segLen = Math.max(0.25, Math.hypot(bx - ax, bz - az));
      }
      if (!r.active) continue;

      const ax = graph.x[r.fromNode], az = graph.z[r.fromNode];
      const bx = graph.x[r.toNode], bz = graph.z[r.toNode];
      const dx = bx - ax, dz = bz - az;
      const invLen = 1 / Math.max(0.001, Math.hypot(dx, dz));
      const fx = dx * invLen, fz = dz * invLen;
      // Right-hand lane perpendicular
      const rx = -fz, rz = fx;
      const t = Math.min(1, r.segDist / r.segLen);
      const nx = ax + dx * t + rx * r.lane;
      const nz = az + dz * t + rz * r.lane;
      const ny = groundAt(nx, nz);

      const targetYaw = Math.atan2(-fx, -fz);
      const dyaw = wrapAngle(targetYaw - r.yaw);
      r.yaw = wrapAngle(r.yaw + dyaw * Math.min(1, dt * 8));
      r.x = nx;
      r.y = ny;
      r.z = nz;
      r.vx = fx * speed;
      r.vz = fz * speed;

      r.root.position.set(r.x, r.y, r.z);
      r.root.rotation.y = r.yaw;
      r.scooter.update(dt, {
        speed,
        steer: Math.max(-0.45, Math.min(0.45, dyaw * 0.65)),
        lean: Math.max(-0.22, Math.min(0.22, -dyaw * 0.25)),
        slope: 0,
        braking: r.slowT > 0,
        pedalPhase: 0,
        mode: 'eco',
        appear: 1,
      });

      // Check proximity to player for horn warning & dodge collision
      const toPx = px - r.x, toPz = pz - r.z;
      const pDist = Math.hypot(toPx, toPz);
      if (pDist < HORN_RADIUS && pDist > HIT_RADIUS && r.hornCd <= 0) {
        const dot = (toPx / pDist) * fx + (toPz / pDist) * fz;
        if (dot > 0.58) {
          r.hornCd = 3.2;
          res.horn = true;
        }
      }
      if (pDist < HIT_RADIUS && r.hitCd <= 0) {
        r.hitCd = 2.2;
        r.slowT = 1.6;
        const pushLen = pDist > 0.01 ? pDist : 1;
        res.hit = {
          x: r.x,
          z: r.z,
          nx: pDist > 0.01 ? toPx / pushLen : rx,
          nz: pDist > 0.01 ? toPz / pushLen : rz,
          speed,
          riderIdx: i,
          variantIdx: i % SCOOTER_VARIANTS.length,
          yaw: r.yaw,
        };
      }
    }

    return res;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const r of this.riders) {
      r.scooter.dispose();
    }
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
