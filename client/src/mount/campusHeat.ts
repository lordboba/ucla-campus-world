// Campus Heat (1-3 Star Wanted System) & 3D UCPD / CSO Patrol Golf Carts.
// Carts patrol Bruin Walk, the Quad, and The Hill; if a UCPD officer witnesses you
// hijacking an NPC scooter, swiping a Quad student, or bowling over pedestrians,
// you gain stars and the carts light up their sirens and chase you!
import * as THREE from 'three';

export interface CampusHeatState {
  /** Continuous heat in [0, 3]; stars = Math.min(3, Math.floor(heat)). */
  heat: number;
  citations: number;
  /** True if the player gained heat while wearing the Banana Man costume. */
  inBananaWhenHeated: boolean;
}

export function createHeatState(): CampusHeatState {
  return { heat: 0, citations: 0, inBananaWhenHeated: false };
}

export function heatStars(st: CampusHeatState): 0 | 1 | 2 | 3 {
  const n = Math.min(3, Math.max(0, Math.floor(st.heat)));
  return n as 0 | 1 | 2 | 3;
}

export function addHeat(st: CampusHeatState, amount: number, wearingBanana = false): 0 | 1 | 2 | 3 {
  if (amount <= 0) return heatStars(st);
  st.heat = Math.min(3.0, st.heat + amount);
  if (wearingBanana) st.inBananaWhenHeated = true;
  return heatStars(st);
}

export function clearHeat(st: CampusHeatState): void {
  st.heat = 0;
  st.inBananaWhenHeated = false;
}

/** Switching out of the Banana Man costume drops 1.5 stars if heat was gained in disguise. */
export function dropHeatFromDisguise(st: CampusHeatState): boolean {
  if (!st.inBananaWhenHeated || st.heat <= 0) return false;
  st.heat = Math.max(0, st.heat - 1.5);
  st.inBananaWhenHeated = false;
  return true;
}

export function cartTargetSpeed(stars: number): number {
  if (stars >= 3) return 17.5;
  if (stars === 2) return 13.5;
  if (stars === 1) return 9.2;
  return 4.2; // calm patrol speed
}

interface PatrolCart {
  root: THREE.Group;
  redMat: THREE.MeshBasicMaterial;
  blueMat: THREE.MeshBasicMaterial;
  x: number;
  y: number;
  z: number;
  yaw: number;
  waypoints: readonly (readonly [number, number])[];
  wpIdx: number;
  catchTimer: number;
}

const PATROL_ROUTES: readonly (readonly (readonly [number, number])[])[] = [
  // Patrol 1: Bruin Plaza <-> Bruin Walk <-> Wooden / Pauley
  [[-82, 10], [-165, -8], [-255, 40], [-125, 100]],
  // Patrol 2: Dickson Court / Royce-Powell Quad <-> Janss
  [[118, -135], [175, -185], [185, -75], [95, -85]],
  // Patrol 3: The Hill (De Neve Plaza <-> Sproul <-> Rieber <-> Hedrick)
  [[-475, 15], [-525, -110], [-730, -115], [-815, -255]],
];

function buildUcpdCartMesh(geos: THREE.BufferGeometry[], mats: THREE.Material[]): {
  root: THREE.Group;
  redMat: THREE.MeshBasicMaterial;
  blueMat: THREE.MeshBasicMaterial;
} {
  const tg = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const tm = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const root = new THREE.Group();
  const whiteMat = tm(new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.45 }));
  const blueStripe = tm(new THREE.MeshStandardMaterial({ color: 0x1d4e89, roughness: 0.45 }));
  const darkMat = tm(new THREE.MeshStandardMaterial({ color: 0x1c2028, roughness: 0.8 }));
  const glassMat = tm(new THREE.MeshStandardMaterial({ color: 0x9bd7f2, roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.65 }));
  const uniformMat = tm(new THREE.MeshStandardMaterial({ color: 0x162238, roughness: 0.78 }));
  const skinMat = tm(new THREE.MeshStandardMaterial({ color: 0xdca884, roughness: 0.72 }));
  const redMat = tm(new THREE.MeshBasicMaterial({ color: 0xff2a3c }));
  const blueMat = tm(new THREE.MeshBasicMaterial({ color: 0x248bff }));

  // Lower cart body + Bruin Blue UCPD stripe
  const body = new THREE.Mesh(tg(new THREE.BoxGeometry(1.32, 0.56, 2.35)), whiteMat);
  body.position.set(0, 0.55, 0);
  root.add(body);
  const stripe = new THREE.Mesh(tg(new THREE.BoxGeometry(1.36, 0.14, 2.38)), blueStripe);
  stripe.position.set(0, 0.62, 0);
  root.add(stripe);

  // 4 golf-cart wheels
  const wGeo = tg(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 10));
  for (const [wx, wz] of [[-0.68, -0.78], [0.68, -0.78], [-0.68, 0.78], [0.68, 0.78]] as const) {
    const wh = new THREE.Mesh(wGeo, darkMat);
    wh.rotation.z = Math.PI / 2;
    wh.position.set(wx, 0.24, wz);
    root.add(wh);
  }

  // Canopy roof + 4 pillars + windshield
  const pillarGeo = tg(new THREE.CylinderGeometry(0.03, 0.03, 1.05, 6));
  for (const [px, pz] of [[-0.58, -0.68], [0.58, -0.68], [-0.58, 0.75], [0.58, 0.75]] as const) {
    const p = new THREE.Mesh(pillarGeo, darkMat);
    p.position.set(px, 1.32, pz);
    root.add(p);
  }
  const roof = new THREE.Mesh(tg(new THREE.BoxGeometry(1.36, 0.09, 1.75)), whiteMat);
  roof.position.set(0, 1.88, 0.04);
  root.add(roof);
  const shield = new THREE.Mesh(tg(new THREE.BoxGeometry(1.16, 0.72, 0.05)), glassMat);
  shield.position.set(0, 1.28, -0.68);
  shield.rotation.x = 0.12;
  root.add(shield);

  // Roof lightbar (flashing red & blue beacons)
  const barBase = new THREE.Mesh(tg(new THREE.BoxGeometry(0.76, 0.08, 0.2)), darkMat);
  barBase.position.set(0, 1.96, -0.32);
  root.add(barBase);
  const redLight = new THREE.Mesh(tg(new THREE.BoxGeometry(0.32, 0.12, 0.18)), redMat);
  redLight.position.set(-0.2, 1.99, -0.32);
  root.add(redLight);
  const blueLight = new THREE.Mesh(tg(new THREE.BoxGeometry(0.32, 0.12, 0.18)), blueMat);
  blueLight.position.set(0.2, 1.99, -0.32);
  root.add(blueLight);

  // Seated UCPD / CSO officer driver
  const torso = new THREE.Mesh(tg(new THREE.BoxGeometry(0.38, 0.48, 0.24)), uniformMat);
  torso.position.set(-0.22, 1.12, 0.08);
  root.add(torso);
  const head = new THREE.Mesh(tg(new THREE.SphereGeometry(0.13, 8, 8)), skinMat);
  head.position.set(-0.22, 1.48, 0.08);
  root.add(head);
  const cap = new THREE.Mesh(tg(new THREE.CylinderGeometry(0.14, 0.14, 0.07, 8)), uniformMat);
  cap.position.set(-0.22, 1.58, 0.06);
  root.add(cap);

  return { root, redMat, blueMat };
}

export interface UcpdUpdateResult {
  siren: boolean;
  caught: boolean;
  minDist: number;
}

export class UcpdPatrolSystem {
  readonly group = new THREE.Group();
  private readonly carts: PatrolCart[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private flashClock = 0;
  private sirenCd = 0;

  constructor() {
    this.group.name = 'ucpd-patrol-carts';
    for (const route of PATROL_ROUTES) {
      const built = buildUcpdCartMesh(this.geos, this.mats);
      const start = route[0]!;
      built.root.position.set(start[0], 0, start[1]);
      this.group.add(built.root);
      this.carts.push({
        root: built.root,
        redMat: built.redMat,
        blueMat: built.blueMat,
        x: start[0],
        y: 0,
        z: start[1],
        yaw: 0,
        waypoints: route,
        wpIdx: 1 % route.length,
        catchTimer: 0,
      });
    }
  }

  /** True if any patrolling UCPD officer/cart is within `range` metres of (x, z). */
  isWitnessed(x: number, z: number, range = 65): boolean {
    const r2 = range * range;
    for (const c of this.carts) {
      const dx = c.x - x, dz = c.z - z;
      if (dx * dx + dz * dz <= r2) return true;
    }
    return false;
  }

  /** Brings the closest patrol cart within chase range when a chase starts far from patrol loops. */
  dispatchNearest(px: number, pz: number, groundAt: (x: number, z: number) => number): void {
    let best = this.carts[0]!;
    let bestD = Infinity;
    for (const c of this.carts) {
      const d = Math.hypot(c.x - px, c.z - pz);
      if (d < bestD) { bestD = d; best = c; }
    }
    if (bestD > 42) {
      const ang = Math.atan2(best.z - pz, best.x - px);
      best.x = px + Math.cos(ang) * 34;
      best.z = pz + Math.sin(ang) * 34;
      best.y = groundAt(best.x, best.z);
      best.root.position.set(best.x, best.y, best.z);
    }
  }

  update(
    dtRaw: number,
    stars: 0 | 1 | 2 | 3,
    px: number,
    pz: number,
    groundAt: (x: number, z: number) => number,
    resolve?: (p: { x: number; z: number }, r: number, y: number) => boolean,
  ): UcpdUpdateResult {
    const dt = Math.max(0, Math.min(dtRaw, 0.1));
    this.flashClock += dt;
    if (this.sirenCd > 0) this.sirenCd = Math.max(0, this.sirenCd - dt);

    const flashPhase = Math.floor(this.flashClock * 7) % 2 === 0;
    const chasing = stars > 0;
    const speed = cartTargetSpeed(stars);
    let minDist = Infinity;
    let caught = false;
    let siren = false;

    for (let i = 0; i < this.carts.length; i++) {
      const c = this.carts[i]!;
      const activeChase = chasing && i < Math.max(1, stars);

      // Lightbar flashing when chasing, dim standby when patrolling
      if (activeChase) {
        c.redMat.color.setHex(flashPhase ? 0xff2a3c : 0x3a0c12);
        c.blueMat.color.setHex(flashPhase ? 0x0d2142 : 0x248bff);
      } else {
        c.redMat.color.setHex(0x4a161b);
        c.blueMat.color.setHex(0x163154);
      }

      let tx: number, tz: number;
      if (activeChase) {
        tx = px;
        tz = pz;
      } else {
        const wp = c.waypoints[c.wpIdx]!;
        tx = wp[0];
        tz = wp[1];
        if (Math.hypot(tx - c.x, tz - c.z) < 4.0) {
          c.wpIdx = (c.wpIdx + 1) % c.waypoints.length;
        }
      }

      const dx = tx - c.x, dz = tz - c.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.3) {
        const step = Math.min(dist, speed * dt);
        const p = { x: c.x + (dx / dist) * step, z: c.z + (dz / dist) * step };
        if (resolve) resolve(p, 0.9, c.y);
        c.x = p.x;
        c.z = p.z;
        c.yaw = Math.atan2(-dx, -dz);
      }
      c.y = groundAt(c.x, c.z);
      c.root.position.set(c.x, c.y, c.z);
      c.root.rotation.y = c.yaw;

      const pDist = Math.hypot(px - c.x, pz - c.z);
      if (pDist < minDist) minDist = pDist;

      if (activeChase) {
        if (pDist < 28 && this.sirenCd <= 0) {
          this.sirenCd = 2.4;
          siren = true;
        }
        if (pDist <= 2.4) {
          c.catchTimer += dt;
          if (c.catchTimer >= 0.45) {
            caught = true;
            c.catchTimer = 0;
          }
        } else {
          c.catchTimer = Math.max(0, c.catchTimer - dt * 2);
        }
      } else {
        c.catchTimer = 0;
      }
    }

    return { siren, caught, minDist };
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
