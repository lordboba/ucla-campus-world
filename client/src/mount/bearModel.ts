// The rideable mini Bruin Bear: an ORIGINAL, friendly, pony-sized grizzly built from primitives in the statue's
// bronze look (the statue model is a static mesh; this one is articulated so legs, spine, head and jaw animate).
// Grizzly read: shoulder hump, low-carried broad head with a short snout and round ears, heavy forelegs, stub tail.
// Faces -z, feet at y = 0. Geometry and materials are shared by every bear (local + remote).
import * as THREE from 'three';
import { advanceGait, createGait, legPose, type GaitState, type LegPose } from './gait.ts';
import { BODY } from './tuning.ts';

export type BearVariant = 'bronze' | 'gold' | 'blanket';
export const BEAR_VARIANTS: readonly BearVariant[] = ['bronze', 'gold', 'blanket'];
export const VARIANT_LABEL: Record<BearVariant, string> = { bronze: 'Bronze (like the statue)', gold: 'Gold', blanket: 'Bronze with a blue-and-gold blanket' };

interface Shared {
  sphere: THREE.SphereGeometry; capsule: THREE.CapsuleGeometry; blanket: THREE.CylinderGeometry; trim: THREE.CylinderGeometry;
  shadowGeo: THREE.PlaneGeometry; shadowMat: THREE.MeshBasicMaterial;
  dark: THREE.MeshStandardMaterial; blue: THREE.MeshStandardMaterial; gold: THREE.MeshStandardMaterial;
  bodies: Record<'bronze' | 'gold', THREE.MeshStandardMaterial>;
}
let shared: Shared | null = null;

function shadowTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)'); grad.addColorStop(0.6, 'rgba(0,0,0,0.3)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function getShared(): Shared {
  if (shared) return shared;
  const shadowGeo = new THREE.PlaneGeometry(1, 1); shadowGeo.rotateX(-Math.PI / 2);
  const tex = shadowTexture();
  const blanket = new THREE.CylinderGeometry(0.44, 0.44, 0.62, 18, 1, true, -1.25, 2.5); blanket.rotateX(Math.PI / 2); blanket.rotateZ(Math.PI / 2);
  const trim = new THREE.CylinderGeometry(0.435, 0.435, 0.7, 18, 1, true, -1.32, 2.64); trim.rotateX(Math.PI / 2); trim.rotateZ(Math.PI / 2);
  shared = {
    sphere: new THREE.SphereGeometry(1, 18, 12),
    capsule: new THREE.CapsuleGeometry(1, 1, 4, 10),
    blanket, trim, shadowGeo,
    shadowMat: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: tex ? 1 : 0.3, map: tex, depthWrite: false }),
    dark: new THREE.MeshStandardMaterial({ color: '#1d140d', roughness: 0.35, metalness: 0.4 }),
    blue: new THREE.MeshStandardMaterial({ color: '#2774ae', roughness: 0.8, metalness: 0, side: THREE.DoubleSide }),
    gold: new THREE.MeshStandardMaterial({ color: '#ffd100', roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide }),
    bodies: {
      bronze: new THREE.MeshStandardMaterial({ color: '#8a5a32', roughness: 0.48, metalness: 0.45 }),
      gold: new THREE.MeshStandardMaterial({ color: '#ffc629', roughness: 0.3, metalness: 0.5, emissive: '#5a3c00', emissiveIntensity: 0.35 }),
    },
  };
  return shared;
}

const blob = (mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.Mesh => {
  const m = new THREE.Mesh(getShared().sphere, mat);
  m.scale.set(sx, sy, sz); m.position.set(x, y, z);
  m.castShadow = true;
  return m;
};
/** A capsule segment hanging down from its pivot: radius r, total length len. */
const seg = (mat: THREE.Material, r: number, len: number, y: number): THREE.Mesh => {
  const m = new THREE.Mesh(getShared().capsule, mat);
  m.scale.set(r, len / 3, r); m.position.y = y - len / 2; // the unit capsule is 3 tall (r 1 + 1 + 1)
  m.castShadow = true;
  return m;
};

interface Leg { root: THREE.Group; knee: THREE.Group; fore: boolean }

export interface BearCue {
  /** Ground speed (m/s) and whether the paws are on the ground. */
  speed: number; grounded: boolean;
  /** Vertical speed (airborne stretch). */
  vy: number;
  /** Lean into the turn (rad, + = right side down) and slope pitch (rad, + = nose up). */
  lean: number; slope: number;
  dash: boolean; skid: boolean;
  /** 0..1: roar (jaw open, head up). */
  roar: number;
  /** 0..1: summon pop-in scale (1 = full size). */
  appear: number;
}

export class BearModel {
  readonly group = new THREE.Group();
  readonly gait: GaitState = createGait();
  private bank = new THREE.Group();
  private pitch = new THREE.Group();
  private headPivot = new THREE.Group();
  private jaw = new THREE.Group();
  private legs: Leg[] = [];
  private saddle = new THREE.Object3D();
  private shadow: THREE.Mesh;
  private blanketParts: THREE.Mesh[] = [];
  private bodyMeshes: THREE.Mesh[] = [];
  private time = 0;
  private pose: LegPose = { swing: 0, lift: 0 };
  variant: BearVariant = 'bronze';

  constructor(variant: BearVariant = 'bronze') {
    const s = getShared();
    const M = s.bodies.bronze;
    this.group.name = 'mount:bear';
    this.group.add(this.bank);
    this.bank.add(this.pitch);
    // spine pivot near the middle of the body, at hip height: pitching the body keeps the paws roughly planted
    this.pitch.position.set(0, 0.86, 0);
    const body = (m: THREE.Mesh): THREE.Mesh => { this.bodyMeshes.push(m); return m; };
    const Y = -0.86; // parts below are authored in feet-relative y; the pitch group sits at 0.86
    this.pitch.add(
      body(blob(M, 0.41, 0.4, 0.78, 0, 0.93 + Y, 0.05)),      // barrel
      body(blob(M, 0.37, 0.31, 0.4, 0, 1.11 + Y, -0.36)),     // shoulder hump (the grizzly signature)
      body(blob(M, 0.39, 0.37, 0.4, 0, 0.98 + Y, 0.5)),       // rump
      body(blob(M, 0.36, 0.39, 0.36, 0, 0.86 + Y, -0.56)),    // chest
      body(blob(M, 0.08, 0.08, 0.09, 0, 1.03 + Y, 0.9)),      // stub tail
    );
    // head: carried low and forward, broad skull, short snout, round ears
    this.headPivot.position.set(0, 1.0 + Y, -0.8);
    this.headPivot.add(
      body(blob(M, 0.22, 0.22, 0.26, 0, -0.02, -0.06)),       // neck ruff
      body(blob(M, 0.27, 0.245, 0.27, 0, 0.03, -0.3)),        // skull
      body(blob(M, 0.15, 0.12, 0.19, 0, -0.05, -0.53)),       // snout
      body(blob(M, 0.085, 0.085, 0.045, -0.18, 0.25, -0.24)), // ears
      body(blob(M, 0.085, 0.085, 0.045, 0.18, 0.25, -0.24)),
      blob(s.dark, 0.06, 0.045, 0.05, 0, -0.01, -0.71),       // nose
      blob(s.dark, 0.032, 0.036, 0.03, -0.115, 0.08, -0.5),   // eyes
      blob(s.dark, 0.032, 0.036, 0.03, 0.115, 0.08, -0.5),
    );
    this.jaw.position.set(0, -0.12, -0.36);
    this.jaw.add(body(blob(M, 0.12, 0.05, 0.17, 0, -0.01, -0.14)));
    this.headPivot.add(this.jaw);
    this.pitch.add(this.headPivot);
    // legs: hip pivots at 0.84 / 0.86 m, paws on the ground (upper 0.40, lower to the sole 0.44)
    const leg = (x: number, z: number, fore: boolean): Leg => {
      const root = new THREE.Group(), knee = new THREE.Group();
      root.position.set(x, (fore ? 0.84 : 0.86) - 0.86, z);
      const hipY = fore ? 0.84 : 0.86;
      root.add(body(seg(M, fore ? 0.14 : 0.15, 0.48, 0.04)));
      knee.position.y = -0.4;
      const lowerLen = hipY - 0.4 - 0.07;
      knee.add(body(seg(M, fore ? 0.11 : 0.1, lowerLen, 0.04)));
      knee.add(body(blob(M, 0.13, 0.07, 0.17, 0, -lowerLen, -0.05))); // paw
      root.add(knee);
      this.pitch.add(root);
      return { root, knee, fore };
    };
    this.legs = [leg(-0.23, -0.5, true), leg(0.23, -0.5, true), leg(-0.23, 0.5, false), leg(0.23, 0.5, false)];
    // blanket (variant): blue with a gold border, draped over the back under the saddle point
    const trim = new THREE.Mesh(s.trim, s.gold), blanket = new THREE.Mesh(s.blanket, s.blue);
    for (const m of [trim, blanket]) { m.position.set(0, 0.93 + Y, BODY.SADDLE_Z); this.pitch.add(m); this.blanketParts.push(m); }
    blanket.scale.set(1.02, 1.02, 1); trim.scale.set(1.0, 1.0, 1);
    this.saddle.position.set(0, BODY.SADDLE_Y - 0.86, BODY.SADDLE_Z);
    this.pitch.add(this.saddle);
    this.shadow = new THREE.Mesh(s.shadowGeo, s.shadowMat);
    this.shadow.scale.set(1.3, 1, 2.1); this.shadow.position.y = 0.04; this.shadow.renderOrder = -5;
    this.group.add(this.shadow);
    this.setVariant(variant);
  }

  setVariant(v: BearVariant): void {
    this.variant = v;
    const s = getShared(), mat = v === 'gold' ? s.bodies.gold : s.bodies.bronze;
    for (const m of this.bodyMeshes) m.material = mat;
    for (const m of this.blanketParts) m.visible = v === 'blanket';
  }

  /** World position of the saddle (where the rider's hips go), after update(). */
  saddleWorld(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    return this.saddle.getWorldPosition(out);
  }

  /** Bear body lean / pitch (for the rider to follow). */
  get bodyRoll(): number { return this.bank.rotation.z; }
  get bodyPitch(): number { return this.pitch.rotation.x; }

  /**
   * Animate one frame. `heightAboveGround` keeps the blob shadow on the ground during a pounce.
   * onFootfall(leg, speed) fires as each paw touches down (sounds).
   */
  update(dt: number, c: BearCue, heightAboveGround = 0, onFootfall?: (leg: number) => void): void {
    this.time += dt;
    const g = this.gait;
    advanceGait(g, c.speed, dt, c.grounded, onFootfall);
    const w = g.weights, ph = g.phase * Math.PI * 2;
    // legs
    for (let i = 0; i < 4; i++) {
      const L = this.legs[i];
      let swing: number, lift: number;
      if (!c.grounded) {
        // pounce: forelegs reach, hind legs stretch back
        const k = Math.min(1, Math.abs(c.vy) / 5 + 0.4);
        swing = L.fore ? 0.75 * k : -0.65 * k; lift = 0.35;
      } else if (c.skid) {
        swing = L.fore ? 0.55 : 0.45; lift = 0.1; // brace: fore paws planted ahead, hind paws under the body
      } else {
        legPose(g, i, c.speed, this.pose); swing = this.pose.swing; lift = this.pose.lift;
      }
      const k = 1 - Math.exp(-(c.grounded ? 30 : 10) * dt);
      L.root.rotation.x += (swing - L.root.rotation.x) * k;
      const knee = L.fore ? -lift * 1.25 : -lift * 0.95 + 0.12 * (1 - lift) * g.move;
      L.knee.rotation.x += (knee - L.knee.rotation.x) * k;
    }
    // spine: gallop flex + suspension bob, trot bounce, slope pitch, skid sit-back, airborne stretch
    const gallop = w.gallop * g.move, trot = w.trot * g.move;
    const bob = (0.06 * Math.sin(ph) * gallop + 0.025 * Math.abs(Math.sin(ph * 2)) * trot) * (c.grounded ? 1 : 0);
    const flex = 0.08 * Math.sin(ph + 0.6) * gallop;
    const pitchT = c.slope + flex + (c.skid ? 0.16 : 0) - (c.dash ? 0.06 : 0);
    this.pitch.rotation.x += (pitchT - this.pitch.rotation.x) * (1 - Math.exp(-14 * dt));
    const breathe = Math.sin(this.time * 2.1) * 0.008 * (1 - g.move);
    this.pitch.position.y = 0.86 + bob + breathe - (c.skid ? 0.06 : 0);
    this.bank.rotation.z += (c.lean - this.bank.rotation.z) * (1 - Math.exp(-10 * dt));
    // head: bobs against the gait, lifts and opens the jaw to roar, sniffs while idle
    const roar = c.roar;
    this.headPivot.rotation.x = -0.05 * Math.sin(ph * 2) * (gallop + trot) + roar * 0.45 + (1 - g.move) * Math.sin(this.time * 0.9) * 0.06 - 0.08;
    this.headPivot.rotation.y = (1 - g.move) * Math.sin(this.time * 0.37) * 0.25;
    this.jaw.rotation.x = roar * 0.6 + (c.dash ? 0.15 : 0) + 0.12 * gallop * Math.max(0, Math.sin(ph));
    // pop-in / out with a little overshoot
    const a = Math.max(0.001, c.appear);
    const sc = a >= 1 ? 1 : a * (1 + 0.25 * Math.sin(a * Math.PI));
    this.pitch.scale.setScalar(sc);
    this.group.visible = c.appear > 0.01;
    this.shadow.position.y = 0.04 - heightAboveGround;
    const sh = sc / (1 + heightAboveGround * 0.5);
    this.shadow.scale.set(1.3 * sh, 1, 2.1 * sh);
  }

  dispose(): void { this.group.removeFromParent(); }
}
