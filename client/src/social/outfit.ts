// Builds the outfit described by planOutfit() onto a base avatar: recolours limb / head meshes (pooled shared
// materials) and attaches ONE merged, vertex-coloured mesh per attachment point (head, body), all sharing a single
// material — so an outfit costs at most 2 extra draw calls per avatar. Works on local and remote avatars and can be
// re-applied at any time. three.js core only (no DOM / WebGL calls), so it also runs under node.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Appearance } from '../../../shared/social.ts';
import { planOutfit, type OutfitPlan, type PieceSpec, type ShapeId } from './appearance.ts';
import { findRig, type AvatarRig } from './rig.ts';

// ---- shared resources -------------------------------------------------------------------------------------------
let shapes: Record<ShapeId, THREE.BufferGeometry> | null = null;
let outfitMat: THREE.MeshLambertMaterial | null = null;
const pool = new Map<string, { mat: THREE.MeshLambertMaterial; refs: number }>();

function getShapes(): Record<ShapeId, THREE.BufferGeometry> {
  if (!shapes) {
    const ring = new THREE.TorusGeometry(1, 0.16, 5, 14); ring.rotateX(Math.PI / 2);
    const prep = (g: THREE.BufferGeometry): THREE.BufferGeometry => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); if (n !== g) g.dispose(); return n; };
    shapes = {
      box: prep(new THREE.BoxGeometry(1, 1, 1)),
      sphere: prep(new THREE.SphereGeometry(1, 10, 7)),
      dome: prep(new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2)),
      cyl: prep(new THREE.CylinderGeometry(1, 1, 1, 12)),
      ring: prep(ring),
      arch: prep(new THREE.TorusGeometry(1, 0.09, 5, 10, Math.PI)),
      cone: prep(new THREE.ConeGeometry(1, 1, 6)),
    };
  }
  return shapes;
}
function getOutfitMaterial(): THREE.MeshLambertMaterial {
  if (!outfitMat) { outfitMat = new THREE.MeshLambertMaterial({ vertexColors: true }); outfitMat.name = 'social:outfit'; }
  return outfitMat;
}
function acquire(hex: string): THREE.MeshLambertMaterial {
  let e = pool.get(hex);
  if (!e) { e = { mat: new THREE.MeshLambertMaterial({ color: hex }), refs: 0 }; e.mat.name = `social:${hex}`; pool.set(hex, e); }
  e.refs++;
  return e.mat;
}
function release(hex: string): void {
  const e = pool.get(hex);
  if (e && --e.refs <= 0) { e.mat.dispose(); pool.delete(hex); }
}
/** Number of pooled limb materials alive (tests / leak checks). */
export function outfitPoolSize(): number { return pool.size; }

// ---- merged piece meshes ----------------------------------------------------------------------------------------
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();

/** One merged BufferGeometry (position, normal, color) for the given pieces; null when there are none. */
export function buildPieceGeometry(pieces: readonly PieceSpec[]): THREE.BufferGeometry | null {
  if (pieces.length === 0) return null;
  const base = getShapes();
  const parts: THREE.BufferGeometry[] = [];
  for (const pc of pieces) {
    const g = base[pc.shape].clone();
    _e.set(pc.rot?.[0] ?? 0, pc.rot?.[1] ?? 0, pc.rot?.[2] ?? 0);
    _m.compose(_p.set(pc.pos[0], pc.pos[1], pc.pos[2]), _q.setFromEuler(_e), _s.set(pc.scale[0], pc.scale[1], pc.scale[2]));
    g.applyMatrix4(_m);
    _c.set(pc.color);
    const n = g.getAttribute('position').count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  return merged;
}

// ---- per-avatar state -------------------------------------------------------------------------------------------
interface Applied {
  originals: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  keys: string[];
  meshes: THREE.Mesh[];
  hair: THREE.Mesh | null;
  /** The avatar's own shirt material and the colour it had before the first outfit (restored by removeAppearance). */
  shirt: (THREE.Material & { color?: THREE.Color }) | null;
  shirtHex: number;
  encoded: string;
}
const KEY = 'socialOutfit';

function undo(st: Applied): void {
  for (const [mesh, mat] of st.originals) mesh.material = mat;
  st.originals.clear();
  for (const k of st.keys) release(k);
  st.keys.length = 0;
  for (const m of st.meshes) { m.removeFromParent(); m.geometry.dispose(); }
  st.meshes.length = 0;
  if (st.hair) st.hair.visible = true;
}

function recolor(st: Applied, mesh: THREE.Mesh | null, hex: string | null): void {
  if (!mesh || hex === null) return;
  if (!st.originals.has(mesh)) st.originals.set(mesh, mesh.material);
  mesh.material = acquire(hex);
  st.keys.push(hex);
}

function build(rig: AvatarRig, plan: OutfitPlan, st: Applied): void {
  const shirt = rig.torso.material as THREE.Material & { color?: THREE.Color };
  if (!st.shirt && shirt.color) { st.shirt = shirt; st.shirtHex = shirt.color.getHex(); }
  shirt.color?.set(plan.shirt);
  for (const arm of [rig.armL, rig.armR]) {
    recolor(st, arm.upper, plan.armUpper);
    recolor(st, arm.lower, plan.armLower ?? plan.tone);
  }
  for (const leg of [rig.legL, rig.legR]) { recolor(st, leg.upper, plan.legUpper); recolor(st, leg.lower, plan.legLower); }
  recolor(st, rig.skull, plan.tone); recolor(st, rig.nose, plan.tone); recolor(st, rig.hair, plan.hair);
  if (rig.hair) { rig.hair.visible = !plan.hideHair; st.hair = rig.hair; }
  for (const attach of ['head', 'body'] as const) {
    const geo = buildPieceGeometry(plan.pieces.filter((p) => p.attach === attach));
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, getOutfitMaterial());
    mesh.name = `social:outfit-${attach}`;
    (attach === 'head' ? rig.head : rig.body).add(mesh);
    st.meshes.push(mesh);
  }
}

/**
 * Dress an avatar. `avatarGroup` is `Avatar.group` (local or remote). Safe to call repeatedly: the previous outfit
 * is removed first, and nothing happens when the appearance did not change. Returns false when the group is not a
 * recognisable base avatar. The shirt colour is written into the avatar's own material (same as Avatar.setColor).
 */
export function applyAppearance(avatarGroup: THREE.Object3D, appearance: Appearance): boolean {
  const rig = findRig(avatarGroup);
  if (!rig) return false;
  const encoded = JSON.stringify(appearance);
  let st = avatarGroup.userData[KEY] as Applied | undefined;
  if (st && st.encoded === encoded) {
    (rig.torso.material as THREE.Material & { color?: THREE.Color }).color?.set(appearance.body);   // the game may have reset it
    return true;
  }
  if (st) undo(st); else { st = { originals: new Map(), keys: [], meshes: [], hair: null, shirt: null, shirtHex: 0, encoded: '' }; avatarGroup.userData[KEY] = st; }
  st.encoded = encoded;
  build(rig, planOutfit(appearance), st);
  return true;
}

/** Remove everything applyAppearance added (call before Avatar.dispose(), or to show the plain avatar again). */
export function removeAppearance(avatarGroup: THREE.Object3D): void {
  const st = avatarGroup.userData[KEY] as Applied | undefined;
  if (!st) return;
  undo(st);
  st.shirt?.color?.setHex(st.shirtHex);
  delete avatarGroup.userData[KEY];
}

/** Number of meshes the outfit added to this avatar (0..2). */
export function outfitMeshCount(avatarGroup: THREE.Object3D): number { return (avatarGroup.userData[KEY] as Applied | undefined)?.meshes.length ?? 0; }

/** Dispose the module-level shared geometries / material (only when the whole game shuts down). */
export function disposeOutfitShared(): void {
  if (shapes) { for (const g of Object.values(shapes)) g.dispose(); shapes = null; }
  outfitMat?.dispose(); outfitMat = null;
  for (const e of pool.values()) e.mat.dispose();
  pool.clear();
}
