// Finds the joints of a base avatar (player/avatar.ts) from its scene-graph STRUCTURE (the Avatar class keeps them
// private and this module must not edit it) and applies a Pose on top of the avatar's own animation.
// three.js math only (no WebGL / DOM), so it runs under node.
import * as THREE from 'three';
import type { Pose } from './pose.ts';

export interface LimbRig { root: THREE.Object3D; joint: THREE.Object3D; upper: THREE.Mesh | null; lower: THREE.Mesh | null; end: THREE.Mesh | null }
export interface AvatarRig {
  root: THREE.Object3D;
  body: THREE.Object3D;
  torso: THREE.Mesh;
  head: THREE.Object3D;
  skull: THREE.Mesh | null; hair: THREE.Mesh | null; nose: THREE.Mesh | null;
  armL: LimbRig; armR: LimbRig; legL: LimbRig; legR: LimbRig;
}

const cache = new WeakMap<THREE.Object3D, AvatarRig | null>();
const isMesh = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true;
const OWN = 'social:';   // names of objects this module adds (ignored by the structure scan)

function limbOf(root: THREE.Object3D): LimbRig | null {
  const joint = root.children.find((c) => !isMesh(c) && !c.name.startsWith(OWN));
  if (!joint) return null;
  const upper = root.children.find(isMesh) ?? null;
  const meshes = joint.children.filter(isMesh);
  return { root, joint, upper, lower: meshes[0] ?? null, end: meshes[1] ?? null };
}

/**
 * Locate the rig of an avatar group built by player/avatar.ts: group -> body group -> [torso mesh, head group,
 * 4 limb groups (each: upper mesh + joint group)]. Arms are the limbs attached above 1.2 m, left is x < 0.
 * Returns null (and caches that) when the structure is not recognised, so callers degrade to "no emotes".
 */
export function findRig(avatarGroup: THREE.Object3D): AvatarRig | null {
  const hit = cache.get(avatarGroup);
  if (hit !== undefined) return hit;
  let rig: AvatarRig | null = null;
  const body = avatarGroup.children.find((c) => !isMesh(c) && !c.name.startsWith(OWN) && c.children.length >= 6 && c.children.some(isMesh));
  if (body) {
    const torso = body.children.find(isMesh);
    const groups = body.children.filter((c) => !isMesh(c) && !c.name.startsWith(OWN));
    const limbs = groups.filter((g) => g.children.some((c) => !isMesh(c) && !c.name.startsWith(OWN)));
    const head = groups.find((g) => !limbs.includes(g) && g.children.some(isMesh));
    const arms = limbs.filter((l) => l.position.y > 1.2).sort((a, b) => a.position.x - b.position.x);
    const legs = limbs.filter((l) => l.position.y <= 1.2).sort((a, b) => a.position.x - b.position.x);
    if (torso && head && arms.length === 2 && legs.length === 2) {
      const [aL, aR, lL, lR] = [limbOf(arms[0]), limbOf(arms[1]), limbOf(legs[0]), limbOf(legs[1])];
      if (aL && aR && lL && lR) {
        const hm = head.children.filter(isMesh);
        rig = { root: avatarGroup, body, torso, head, skull: hm[0] ?? null, hair: hm[1] ?? null, nose: hm[2] ?? null, armL: aL, armR: aR, legL: lL, legR: lR };
      }
    }
  }
  cache.set(avatarGroup, rig);
  return rig;
}

/** Forget a cached rig (call when an avatar is disposed and its group could be reused; normally unnecessary). */
export function forgetRig(avatarGroup: THREE.Object3D): void { cache.delete(avatarGroup); }

/**
 * Blend `pose` over the avatar's current joint values with weight `w` (0..1).
 * MUST be called right after Avatar.update() every frame while w > 0, plus ONCE with w = 0 when the emote ends:
 * channels the base animation rewrites each frame are blended from its values; channels it never touches
 * (body yaw/roll/z, head yaw/roll, arm twist, leg spread) are set to pose * w, so w = 0 restores them.
 * Allocation-free.
 */
export function applyPose(rig: AvatarRig, pose: Pose, w: number): void {
  const b = rig.body, h = rig.head, aL = rig.armL, aR = rig.armR, lL = rig.legL, lR = rig.legR;
  b.position.y += (pose.bodyY - b.position.y) * w;
  b.rotation.x += (pose.bodyRX - b.rotation.x) * w;
  h.rotation.x += (pose.headRX - h.rotation.x) * w;
  aL.root.rotation.x += (pose.armLX - aL.root.rotation.x) * w; aL.root.rotation.z += (pose.armLZ - aL.root.rotation.z) * w;
  aR.root.rotation.x += (pose.armRX - aR.root.rotation.x) * w; aR.root.rotation.z += (pose.armRZ - aR.root.rotation.z) * w;
  aL.joint.rotation.x += (pose.elbowL - aL.joint.rotation.x) * w; aR.joint.rotation.x += (pose.elbowR - aR.joint.rotation.x) * w;
  lL.root.rotation.x += (pose.legLX - lL.root.rotation.x) * w; lR.root.rotation.x += (pose.legRX - lR.root.rotation.x) * w;
  lL.joint.rotation.x += (pose.kneeL - lL.joint.rotation.x) * w; lR.joint.rotation.x += (pose.kneeR - lR.joint.rotation.x) * w;
  // channels owned by this module
  b.position.z = pose.bodyZ * w; b.rotation.y = pose.bodyRY * w; b.rotation.z = pose.bodyRZ * w;
  h.rotation.y = pose.headRY * w; h.rotation.z = pose.headRZ * w;
  aL.root.rotation.y = pose.armLY * w; aR.root.rotation.y = pose.armRY * w;
  lL.root.rotation.z = pose.legLZ * w; lR.root.rotation.z = pose.legRZ * w;
}

/**
 * A bare rig with the same structure and proportions as the base avatar but no meshes that need a DOM
 * (unit tests, and a fallback preview when no avatar factory is injected).
 */
export function createTestAvatarGroup(): THREE.Group {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mk = (): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial();
  const skin = mk(), hair = mk(), pants = mk(), shoe = mk(), shirt = mk();
  const mesh = (m: THREE.Material): THREE.Mesh => new THREE.Mesh(geo, m);
  const limb = (x: number, y: number, upper: number, up: THREE.Material, low: THREE.Material, end?: THREE.Material): THREE.Group => {
    const root = new THREE.Group(), joint = new THREE.Group();
    root.position.set(x, y, 0); joint.position.y = -upper;
    joint.add(mesh(low)); if (end) joint.add(mesh(end));
    root.add(mesh(up), joint);
    return root;
  };
  const group = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group();
  head.position.y = 1.62; head.add(mesh(skin), mesh(hair), mesh(skin));
  body.add(mesh(shirt), head, limb(-0.3, 1.42, 0.3, shirt, skin), limb(0.3, 1.42, 0.3, shirt, skin),
    limb(-0.12, 0.88, 0.44, pants, pants, shoe), limb(0.12, 0.88, 0.44, pants, pants, shoe));
  group.add(body, mesh(shoe));
  return group;
}
