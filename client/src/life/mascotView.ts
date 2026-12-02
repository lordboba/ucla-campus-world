// Joe Bruin and Josie Bruin on screen. Each mascot is the player avatar's articulated rig (player/avatar.ts) wearing the
// costume parts of its prop GLB (tools/blender/characters/bruin_mascots.py): the avatar's own walk / idle animation
// moves the joints, and the social emote poses (social/emotes.ts: wave, cheer, dances, the 8-clap) play on top through
// social/rig.ts applyPose, so the mascots animate exactly like players. Without the model (load failure) the plain
// avatar in the mascot's colour stands in.

import * as THREE from 'three';
import { Avatar } from '../player/avatar.ts';
import { applyPose, findRig, type AvatarRig, type LimbRig } from '../social/rig.ts';
import { createPose, ramp, setNeutral, type Pose } from '../social/pose.ts';
import { emoteWeight, sampleEmote } from '../social/emotes.ts';
import { ACT_SECONDS, type MascotAct, type MascotDef } from './mascots.ts';

/** Costume part meshes by GLB node name (torso, head, arm_up_L ... leg_lo_R). */
export type MascotParts = Map<string, THREE.Mesh>;

/** The GLB's rig parts (node name -> mesh with its pivot as position). */
export function partsOf(scene: THREE.Object3D): MascotParts {
  const parts: MascotParts = new Map();
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.set(o.name, o as THREE.Mesh); });
  return parts;
}

const PART_NAMES = ['torso', 'head', 'arm_up_L', 'arm_lo_L', 'arm_up_R', 'arm_lo_R', 'leg_up_L', 'leg_lo_L', 'leg_up_R', 'leg_lo_R'] as const;
export const partsComplete = (p: MascotParts): boolean => PART_NAMES.every((n) => p.has(n));

/** High five: the right paw goes up and forward to meet the player's hand at ~0.7 s, a little bounce after. */
export function highFivePose(t: number, out: Pose): Pose {
  setNeutral(out);
  const up = ramp(t, 0, 0.55) * (1 - ramp(t, 1.4, 1.8)), slap = ramp(t, 0.6, 0.72) * (1 - ramp(t, 0.72, 1.0));
  out.armRX = 2.45 * up; out.armRZ = 0.25 * up; out.elbowR = 0.35 * up - 0.25 * slap;
  out.bodyRX = -0.12 * up - 0.06 * slap; out.headRX = 0.15 * up;
  out.armLX = 0.3 * up; out.armLZ = -0.06 - 0.35 * up; out.elbowL = 0.5 * up;
  out.bodyY = -0.04 * slap;
  return out;
}

/** Pose and weight of an act at `t` seconds; weight 0 = the plain walk / idle animation. */
export function actPose(act: MascotAct, t: number, out: Pose): number {
  if (act === 'idle' || act === 'walk') { setNeutral(out); return 0; }
  const d = ACT_SECONDS[act];
  if (!(t >= 0) || t >= d) { setNeutral(out); return 0; }
  if (act === 'high-five') { highFivePose(t, out); return ramp(t, 0, 0.15) * (1 - ramp(t, d - 0.2, d)); }
  sampleEmote(act, t, out);
  // the dances loop forever as emotes; here they last their slot and fade out at its end
  return emoteWeight(act, t) * (1 - ramp(t, d - 0.3, d));
}

function dress(limb: LimbRig, upper: THREE.Mesh, lower: THREE.Mesh): void {
  limb.root.position.copy(upper.position);
  limb.joint.position.copy(lower.position).sub(upper.position);
  for (const [m, src] of [[limb.upper, upper], [limb.lower, lower]] as const) {
    if (!m) continue;
    m.geometry = src.geometry; m.material = src.material;
    m.position.set(0, 0, 0); m.scale.set(1, 1, 1); m.rotation.set(0, 0, 0);
    m.castShadow = true;
  }
  if (limb.end) limb.end.visible = false;   // the avatar's shoe: the costume foot is part of the lower leg
}

let letters: { geo: THREE.PlaneGeometry; mat: THREE.MeshStandardMaterial } | null = null;
/** "UCLA" in gold on Joe's jersey front (canvas text, made once). Null without a DOM. */
function jerseyLetters(): THREE.Mesh | null {
  if (!letters) {
    if (typeof document === 'undefined') return null;
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96;
    const g = cv.getContext('2d');
    if (!g) return null;
    g.font = 'italic 900 78px Georgia, "Times New Roman", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 8; g.strokeStyle = '#1d5a8a'; g.strokeText('UCLA', 128, 52);
    g.fillStyle = '#ffd100'; g.fillText('UCLA', 128, 52);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    letters = { geo: new THREE.PlaneGeometry(0.34, 0.13), mat: new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.9, depthWrite: false }) };
  }
  const m = new THREE.Mesh(letters.geo, letters.mat);
  // on the chest above the gold stripe, a hair in front of the jersey; faces -z like the figure
  m.position.set(0, 1.24, -0.262); m.rotation.y = Math.PI;
  m.name = 'social:mascot-letters';
  return m;
}

export class MascotFigure {
  readonly avatar: Avatar;
  readonly group: THREE.Group;
  readonly rig: AvatarRig | null;
  readonly dressed: boolean;
  private readonly pose = createPose();
  private yaw = NaN;

  constructor(readonly def: MascotDef, parts: MascotParts | null) {
    this.avatar = new Avatar(def.color);
    this.group = this.avatar.group;
    this.group.name = `mascot-${def.id}`;
    this.rig = findRig(this.group);
    this.dressed = false;
    const r = this.rig;
    if (r && parts && partsComplete(parts)) {
      const p = (n: string): THREE.Mesh => parts.get(n)!;
      r.torso.geometry = p('torso').geometry; r.torso.material = p('torso').material;
      r.torso.position.set(0, 0, 0); r.torso.scale.set(1, 1, 1); r.torso.castShadow = true;
      r.head.position.copy(p('head').position);
      if (r.skull) { r.skull.geometry = p('head').geometry; r.skull.material = p('head').material; r.skull.position.set(0, 0, 0); r.skull.scale.set(1, 1, 1); r.skull.castShadow = true; }
      if (r.hair) r.hair.visible = false;
      if (r.nose) r.nose.visible = false;
      dress(r.armL, p('arm_up_L'), p('arm_lo_L')); dress(r.armR, p('arm_up_R'), p('arm_lo_R'));
      dress(r.legL, p('leg_up_L'), p('leg_lo_L')); dress(r.legR, p('leg_up_R'), p('leg_lo_R'));
      if (def.id === 'joe') { const d = jerseyLetters(); if (d) r.body.add(d); }
      this.dressed = true;
    }
  }

  /**
   * One frame: place at (x, y, z), turn toward `yaw` (smoothly), run the avatar's walk / idle at `speed` and blend the
   * act's pose on top.
   */
  update(dt: number, x: number, y: number, z: number, yaw: number, speed: number, act: MascotAct, actT: number): void {
    this.group.position.set(x, y, z);
    if (!Number.isFinite(this.yaw)) this.yaw = yaw;
    let d = yaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * 6);
    this.group.rotation.y = this.yaw;
    this.avatar.update(dt, speed > 0.2 ? 'walk' : 'idle', speed);
    if (!this.rig) return;
    const w = actPose(act, actT, this.pose);
    applyPose(this.rig, this.pose, w);   // also with w = 0: resets the channels only poses touch
  }

  dispose(): void { this.avatar.dispose(); }
}
