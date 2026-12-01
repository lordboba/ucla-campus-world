// Simple articulated humanoid built from boxes/spheres: torso, head, two-segment
// arms and legs. Origin at the feet, model faces -z (north) at rotation.y = 0.
// Used for the local player and for remote players.

import * as THREE from 'three';
import type { PlayerState } from '../../../shared/types.ts';
import { damp } from '../core/math.ts';
import { blobShadowTexture } from '../world/textures.ts';

export type AvatarAnim = PlayerState['anim'];

/**
 * Traversal pose hints for the airborne anims ('fall' | 'swing' | 'wallrun' | 'climb' | 'roll'); traversal/camera.ts
 * PoseHint is assignable. Without hints (remote players) each anim uses a default pose.
 */
export interface AvatarPose {
  /** Forward lean of the whole body (rad). */ lean: number;
  /** Sideways bank (rad, + = right side down). */ bank: number;
  /** Forward somersault angle (rad) during a landing roll. */ spin: number;
  /** 0..1: how far the leading arm reaches up the line. */ armRaise: number;
  /** 0..1: legs tucked … extended. */ legExtend: number;
}
const TRAV_DEFAULT: Record<string, AvatarPose> = {
  swing: { lean: 0.25, bank: 0, spin: 0, armRaise: 1, legExtend: 0.6 },
  fall: { lean: 0.1, bank: 0, spin: 0, armRaise: 0.35, legExtend: 0.7 },
  wallrun: { lean: 0.25, bank: 0.45, spin: 0, armRaise: 0, legExtend: 0.5 },
  climb: { lean: -0.1, bank: 0, spin: 0, armRaise: 0.5, legExtend: 0.5 },
  roll: { lean: 0, bank: 0, spin: 0, armRaise: 0, legExtend: 0 },
};

// Shared geometries/materials (created once for all avatars).
let shared: {
  box: THREE.BoxGeometry; head: THREE.SphereGeometry; skin: THREE.MeshStandardMaterial; pants: THREE.MeshStandardMaterial;
  shoe: THREE.MeshStandardMaterial; hair: THREE.MeshStandardMaterial; shadowGeo: THREE.PlaneGeometry; shadowMat: THREE.MeshBasicMaterial;
} | null = null;

function getShared(): NonNullable<typeof shared> {
  if (!shared) {
    const shadowGeo = new THREE.PlaneGeometry(1.5, 1.5);
    shadowGeo.rotateX(-Math.PI / 2);
    shared = {
      box: new THREE.BoxGeometry(1, 1, 1),
      head: new THREE.SphereGeometry(0.5, 14, 10),
      skin: new THREE.MeshStandardMaterial({ color: '#e0b592', roughness: 0.85, metalness: 0 }),
      pants: new THREE.MeshStandardMaterial({ color: '#2f3a52', roughness: 0.85, metalness: 0 }),
      shoe: new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.85, metalness: 0 }),
      hair: new THREE.MeshStandardMaterial({ color: '#3a2a1e', roughness: 0.85, metalness: 0 }),
      shadowGeo,
      shadowMat: new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false }),
    };
  }
  return shared;
}

function part(mat: THREE.Material, sx: number, sy: number, sz: number, y: number): THREE.Mesh {
  const m = new THREE.Mesh(getShared().box, mat);
  m.scale.set(sx, sy, sz); m.position.y = y;
  return m;
}

/** A limb = pivot (shoulder/hip) → upper segment → joint pivot (elbow/knee) → lower segment. */
function limb(upperMat: THREE.Material, lowerMat: THREE.Material, w: number, upper: number, lower: number, endMat?: THREE.Material): { root: THREE.Group; joint: THREE.Group } {
  const root = new THREE.Group(), joint = new THREE.Group();
  root.add(part(upperMat, w, upper, w, -upper / 2));
  joint.position.y = -upper;
  joint.add(part(lowerMat, w * 0.9, lower, w * 0.9, -lower / 2));
  if (endMat) { const foot = part(endMat, w * 1.05, 0.1, w * 1.9, -lower + 0.05); foot.position.z = -w * 0.4; joint.add(foot); }
  root.add(joint);
  return { root, joint };
}

export class Avatar {
  /** Photo mode "freeze pose": while true no avatar animates (every rig keeps the pose it has). */
  static frozen = false;
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  private shirt: THREE.MeshStandardMaterial;
  private armL; private armR; private legL; private legR;
  private torso: THREE.Mesh; private head: THREE.Group;
  private shadow: THREE.Mesh;
  private phase = 0;
  private blend = 0;      // 0 idle … 1 moving
  private runBlend = 0;   // 0 walk … 1 run
  private sitBlend = 0;
  private time = 0;
  // traversal poses: blend weight, the pose being blended to, landing squash and the roll phase of hint-less avatars
  private airBlend = 0;
  private trav: AvatarPose = { lean: 0, bank: 0, spin: 0, armRaise: 0, legExtend: 0.5 };
  private travAnim: AvatarAnim = 'fall';
  private wasAir = false;
  private squash = 0;
  private rollPhase = 0;

  constructor(color: string) {
    const s = getShared();
    this.shirt = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0 });
    const HIP = 0.88, SHOULDER = 1.42;
    this.torso = part(this.shirt, 0.46, 0.6, 0.26, HIP + 0.3);
    this.head = new THREE.Group();
    this.head.position.y = SHOULDER + 0.2;
    const skull = new THREE.Mesh(s.head, s.skin); skull.scale.set(0.3, 0.32, 0.3);
    const hair = new THREE.Mesh(s.head, s.hair); hair.scale.set(0.32, 0.26, 0.32); hair.position.set(0, 0.07, 0.02);
    const nose = part(s.skin, 0.05, 0.05, 0.05, -0.02); nose.position.z = -0.15;
    this.head.add(skull, hair, nose);
    this.armL = limb(this.shirt, s.skin, 0.13, 0.3, 0.3); this.armL.root.position.set(-0.3, SHOULDER, 0);
    this.armR = limb(this.shirt, s.skin, 0.13, 0.3, 0.3); this.armR.root.position.set(0.3, SHOULDER, 0);
    this.legL = limb(s.pants, s.pants, 0.17, 0.44, 0.44, s.shoe); this.legL.root.position.set(-0.12, HIP, 0);
    this.legR = limb(s.pants, s.pants, 0.17, 0.44, 0.44, s.shoe); this.legR.root.position.set(0.12, HIP, 0);
    this.body.add(this.torso, this.head, this.armL.root, this.armR.root, this.legL.root, this.legR.root);
    this.shadow = new THREE.Mesh(s.shadowGeo, s.shadowMat);
    this.shadow.position.y = 0.03; this.shadow.renderOrder = -5;
    this.group.add(this.body, this.shadow);
    this.group.name = 'avatar';
  }

  setColor(color: string): void { this.shirt.color.set(color); }

  /**
   * Advance the animation. `speed` is the horizontal speed in m/s (drives stride
   * frequency); `heightAboveGround` keeps the blob shadow on the floor while jumping.
   */
  update(dt: number, anim: AvatarAnim, speed: number, heightAboveGround = 0, pose: AvatarPose | null = null): void {
    if (Avatar.frozen) return;
    this.time += dt;
    const moving = anim === 'walk' || anim === 'run' || anim === 'wallrun'; // a wall-run keeps the legs cycling
    this.blend += ((moving ? 1 : 0) - this.blend) * damp(10, dt);
    this.runBlend += ((anim === 'run' || anim === 'wallrun' ? 1 : 0) - this.runBlend) * damp(8, dt);
    this.sitBlend += ((anim === 'bus' ? 1 : 0) - this.sitBlend) * damp(8, dt);
    this.phase += dt * (3.2 + Math.min(speed, 12) * 1.15) * (moving ? 1 : 0.2);
    const b = this.blend, run = this.runBlend, sit = this.sitBlend;
    const sw = Math.sin(this.phase), cw = Math.cos(this.phase);
    const legAmp = (0.55 + 0.45 * run) * b, armAmp = (0.45 + 0.6 * run) * b;

    this.legL.root.rotation.x = sw * legAmp + sit * 1.45;
    this.legR.root.rotation.x = -sw * legAmp + sit * 1.45;
    // knees bend while the leg swings forward (in the air) and stay straight while it pushes
    // back (planted); leg L's angle is sin(phase), so it swings forward while cos(phase) > 0
    this.legL.joint.rotation.x = -Math.max(0, cw) * (0.9 + 0.7 * run) * b - sit * 1.5;
    this.legR.joint.rotation.x = -Math.max(0, -cw) * (0.9 + 0.7 * run) * b - sit * 1.5;
    this.armL.root.rotation.x = -sw * armAmp + sit * 0.5;
    this.armR.root.rotation.x = sw * armAmp + sit * 0.5;
    const elbow = (0.15 + 1.1 * run) * b + 0.08 + sit * 0.6;
    this.armL.joint.rotation.x = elbow; this.armR.joint.rotation.x = elbow;
    this.armL.root.rotation.z = -0.06; this.armR.root.rotation.z = 0.06;

    const breathe = Math.sin(this.time * 1.8) * 0.008 * (1 - b);
    const bob = Math.abs(cw) * 0.05 * b * (0.6 + run);
    this.body.position.y = bob + breathe - sit * 0.42;
    this.body.rotation.x = -(0.04 + 0.14 * run) * b; // lean forward (-z is forward)
    this.head.rotation.x = (0.04 + 0.1 * run) * b;
    this.body.rotation.z = 0; this.body.position.z = 0;
    this.applyTraversalPose(dt, anim, pose);
    this.shadow.position.y = 0.03 - heightAboveGround;
    const sh = 1 / (1 + heightAboveGround * 0.6);
    this.shadow.scale.set(sh, 1, sh);
  }

  /** Landing squash (0..1 from the impact speed); the local player calls it on touch-down, remote avatars infer it. */
  land(strength: number): void { this.squash = Math.max(this.squash, Math.min(1, Math.max(0.2, strength))); }

  /**
   * Airborne poses on top of the walk rig — original, procedural: hanging from the line with one arm up and the
   * legs trailing, a loose fall, a banked wall-run, hand-over-hand climb, a tucked forward roll; plus the landing
   * squash. Blended in and out so nothing snaps.
   */
  private applyTraversalPose(dt: number, anim: AvatarAnim, pose: AvatarPose | null): void {
    const air = anim === 'fall' || anim === 'swing' || anim === 'wallrun' || anim === 'climb' || anim === 'roll';
    if (air) {
      const d = TRAV_DEFAULT[anim], t = this.trav, k = this.travAnim === anim ? damp(16, dt) : 1;
      this.travAnim = anim;
      const src = pose ?? d;
      t.lean += (src.lean - t.lean) * k; t.bank += (src.bank - t.bank) * k;
      t.armRaise += (src.armRaise - t.armRaise) * k; t.legExtend += (src.legExtend - t.legExtend) * k;
      if (anim === 'roll') { this.rollPhase = Math.min(Math.PI * 2, this.rollPhase + dt * Math.PI * 4); t.spin = pose ? pose.spin : this.rollPhase; }
      else { this.rollPhase = 0; t.spin = 0; }
      if (anim === 'climb' && !pose) t.armRaise = 0.5 + 0.5 * Math.sin(this.time * 14);
    } else if (this.wasAir && this.travAnim !== 'roll') this.squash = Math.max(this.squash, 0.45); // touched down
    this.wasAir = air;
    // a hint-less (remote) avatar in the air has no ground height to put its blob shadow on: hide it meanwhile
    this.shadow.visible = !(air && !pose && anim !== 'roll');
    this.airBlend += ((air ? 1 : 0) - this.airBlend) * damp(air ? 16 : 9, dt);
    this.squash *= Math.exp(-9 * dt);
    const sq = this.squash < 0.005 ? 0 : this.squash;
    this.body.scale.set(1 + 0.1 * sq, 1 - 0.2 * sq, 1 + 0.1 * sq);
    const a = this.airBlend;
    if (a < 0.003) return;
    const t = this.trav, kind = this.travAnim, mix = (cur: number, to: number): number => cur + (to - cur) * a;
    if (kind !== 'wallrun') {
      // limbs: arms reach up the line / flail a little, legs tuck (rising) or trail (falling)
      const alt = kind === 'climb' ? 1 - t.armRaise : kind === 'swing' ? 0.45 * t.armRaise : t.armRaise;
      const sway = kind === 'fall' ? Math.sin(this.time * 7) * 0.18 : 0;
      this.armR.root.rotation.x = mix(this.armR.root.rotation.x, 2.9 * t.armRaise + sway);
      this.armL.root.rotation.x = mix(this.armL.root.rotation.x, 2.9 * alt - sway);
      const elbow = kind === 'roll' ? 1.6 : 0.25;
      this.armR.joint.rotation.x = mix(this.armR.joint.rotation.x, elbow); this.armL.joint.rotation.x = mix(this.armL.joint.rotation.x, elbow);
      this.armR.root.rotation.z = mix(0.06, kind === 'fall' ? 0.55 : 0.12); this.armL.root.rotation.z = mix(-0.06, kind === 'fall' ? -0.55 : -0.12);
      const tuck = 1 - t.legExtend, stagger = kind === 'climb' ? (t.armRaise - 0.5) * 0.9 : 0.18;
      this.legL.root.rotation.x = mix(this.legL.root.rotation.x, 1.15 * tuck - 0.25 * t.legExtend + stagger);
      this.legR.root.rotation.x = mix(this.legR.root.rotation.x, 1.15 * tuck - 0.25 * t.legExtend - stagger);
      this.legL.joint.rotation.x = mix(this.legL.joint.rotation.x, -1.7 * tuck - 0.15);
      this.legR.joint.rotation.x = mix(this.legR.joint.rotation.x, -1.7 * tuck - 0.35);
    }
    // body: lean with the line, bank on walls, somersault around the hips while rolling
    const spin = t.spin * a, C = 0.9;
    this.body.rotation.x = mix(this.body.rotation.x, -t.lean) - spin;
    this.body.rotation.z = -t.bank * a;
    if (kind === 'roll') {
      const crouch = 0.5 * a * Math.sin(Math.min(Math.PI, t.spin * 0.5));
      // keep the hips in place (a little lower) while the body turns over them
      this.body.position.y += C - crouch - C * Math.cos(spin);
      this.body.position.z = C * Math.sin(spin);
    }
  }

  dispose(): void { this.shirt.dispose(); this.group.removeFromParent(); }
}
