// World-side quest props (three.js, tiny): the quest-board prop, the checkpoint ring of the swing time trials,
// the carried item on the avatar and the beacon column over the current objective. Each builder returns ONE
// object with merged, vertex-coloured geometry (1 draw call; the ring and beacon add one transparent call),
// an update(t) for its idle animation (no allocations) and dispose(). Nothing here touches the scene graph
// beyond the group it returns: the integrator adds / positions / removes it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';

export interface QuestProp {
  readonly object: THREE.Group;
  /** Idle animation; `t` is seconds since anything (monotonic). Safe to skip entirely. */
  update(t: number): void;
  dispose(): void;
}

const tmpColor = new THREE.Color();
/** Finite number or the fallback (callers pass data-file values straight in; NaN must never reach a geometry). */
const num = (v: number | undefined, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
function paint<T extends THREE.BufferGeometry>(g: T, color: THREE.ColorRepresentation): T {
  tmpColor.set(color);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = tmpColor.r; arr[i * 3 + 1] = tmpColor.g; arr[i * 3 + 2] = tmpColor.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, rotY = 0, rotZ = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotZ !== 0) g.rotateZ(rotZ);
  if (rotY !== 0) g.rotateY(rotY);
  g.translate(x, y, z);
  return paint(g, color);
}
function cyl(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, seg = 8): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
  g.translate(x, y, z);
  return paint(g, color);
}
function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!g) throw new Error('quests/props: geometry merge failed');
  return g;
}
function solidMesh(parts: THREE.BufferGeometry[]): { mesh: THREE.Mesh; dispose: () => void } {
  const geometry = merged(parts);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geometry, material);
  return { mesh, dispose: () => { geometry.dispose(); material.dispose(); } };
}

// ---------------------------------------------------------------- quest board
export interface QuestBoardOptions {
  /** Notes pinned to the board (default 9). */
  notes?: number;
  /** Draw the "QUESTS" header sign (one extra draw call with a small canvas texture). Default true. */
  sign?: boolean;
}
export const QUEST_BOARD_INTERACT = { kind: 'questBoard', radius: 3.2, prompt: 'Quest board' } as const;

/**
 * A wooden notice board with a little roof and pinned paper notes, about 2.4 m wide and 2.7 m tall, standing
 * at the origin and facing -z (north, like avatars). Register an interactable of kind 'questBoard' next to it
 * (QUEST_BOARD_INTERACT); connectQuestEvents opens the board UI for that kind.
 */
export function createQuestBoardProp(opts: QuestBoardOptions = {}): QuestProp {
  const wood = '#7a5230', woodDark = '#5d3d22', cork = '#c79a63';
  const parts: THREE.BufferGeometry[] = [
    box(0.14, 2.5, 0.14, -1.08, 1.25, 0, wood), box(0.14, 2.5, 0.14, 1.08, 1.25, 0, wood),
    box(2.3, 1.38, 0.08, 0, 1.52, 0, woodDark),
    box(2.1, 1.2, 0.04, 0, 1.52, -0.05, cork),
    // roof: two slanted planks and a ridge cap
    box(1.42, 0.07, 0.62, -0.62, 2.52, -0.02, '#2774ae', 0, 0.3), box(1.42, 0.07, 0.62, 0.62, 2.52, -0.02, '#2774ae', 0, -0.3),
    box(0.16, 0.09, 0.66, 0, 2.72, -0.02, '#ffd100'),
    // stone footings
    box(0.3, 0.18, 0.3, -1.08, 0.09, 0, '#9a9a94'), box(0.3, 0.18, 0.3, 1.08, 0.09, 0, '#9a9a94'),
  ];
  const paper = ['#fff6d6', '#ffd9a0', '#cfe7ff', '#ffe98a', '#d8f5c9', '#ffd0d0', '#ffffff', '#e6dcff', '#fff6d6'];
  const pins = ['#c0392b', '#2774ae', '#ffd100', '#3a9d5d'];
  const n = Math.max(0, Math.min(12, Math.floor(num(opts.notes, 9))));
  for (let i = 0; i < n; i++) {
    const col = i % 4, row = Math.floor(i / 4);
    const x = -0.78 + col * 0.52 + (row % 2) * 0.09, y = 1.9 - row * 0.4 - (col % 2) * 0.05;
    const tilt = ((i * 37) % 9 - 4) * 0.03;
    parts.push(box(0.36, 0.3, 0.012, x, y, -0.078, paper[i % paper.length], 0, tilt));
    parts.push(box(0.045, 0.045, 0.03, x, y + 0.11, -0.095, pins[i % pins.length], 0, Math.PI / 4));
  }
  const solid = solidMesh(parts);
  const group = new THREE.Group();
  group.name = 'quest-board';
  group.add(solid.mesh);
  let signDispose: (() => void) | null = null;
  if (opts.sign !== false && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0f1c2c'; ctx.fillRect(0, 0, 256, 64);
      ctx.strokeStyle = '#ffd100'; ctx.lineWidth = 4; ctx.strokeRect(4, 4, 248, 56);
      ctx.fillStyle = '#ffd100'; ctx.font = '800 34px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('QUESTS', 128, 34);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const geo = new THREE.PlaneGeometry(1.1, 0.275);
      const mat = new THREE.MeshBasicMaterial({ map: tex });
      const sign = new THREE.Mesh(geo, mat);
      sign.position.set(0, 2.32, -0.07);
      sign.rotation.y = Math.PI; // readable from the -z side
      group.add(sign);
      signDispose = () => { tex.dispose(); geo.dispose(); mat.dispose(); };
    }
  }
  return {
    object: group,
    update: () => { /* static */ },
    dispose: () => { solid.dispose(); signDispose?.(); group.removeFromParent(); },
  };
}

// ---------------------------------------------------------------- checkpoint ring
export type RingState = 'next' | 'upcoming' | 'passed';
export interface CheckpointRing extends QuestProp {
  setState(state: RingState): void;
  /** Turn the ring to face along the course (yaw of the direction of travel, three.js rotation.y). */
  setHeading(yaw: number): void;
}
const RING_SEGMENTS: Record<QualityPreset, [number, number]> = { phone: [24, 6], laptop: [40, 8], desktop: [56, 10] };
const RING_COLORS: Record<RingState, number> = { next: 0xffd100, upcoming: 0x8bb8e8, passed: 0x6fdc8c };

/**
 * A vertical hoop to fly through (radius = TrialCheckpoint.radius), with four inward chevrons. Place it at
 * (pos[0], groundHeight + y, pos[1]). 'next' pulses in gold, 'upcoming' is a dim blue, 'passed' fades green.
 */
export function createCheckpointRing(radius: number, quality: QualityPreset = 'laptop'): CheckpointRing {
  const [radial, tubular] = RING_SEGMENTS[quality];
  const r = Math.max(1, num(radius, 3));
  const parts: THREE.BufferGeometry[] = [paint(new THREE.TorusGeometry(r, Math.max(0.14, r * 0.035), tubular, radial), '#ffffff')];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const c = new THREE.ConeGeometry(r * 0.07, r * 0.2, 4);
    c.rotateZ(a + Math.PI / 2);
    c.translate(Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86, 0);
    parts.push(paint(c, '#ffffff'));
  }
  const geometry = merged(parts);
  const material = new THREE.MeshBasicMaterial({ color: RING_COLORS.upcoming, transparent: true, opacity: 0.55, depthWrite: false });
  const glowGeo = new THREE.RingGeometry(r * 0.9, r * 1.12, radial, 1);
  const glowMat = new THREE.MeshBasicMaterial({ color: RING_COLORS.upcoming, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const hoop = new THREE.Mesh(geometry, material);
  const glow = new THREE.Mesh(glowGeo, glowMat);
  const group = new THREE.Group();
  group.name = 'quest-checkpoint-ring';
  group.add(hoop, glow);
  let state: RingState = 'upcoming';
  const api: CheckpointRing = {
    object: group,
    setState(s) {
      state = s;
      material.color.setHex(RING_COLORS[s]);
      glowMat.color.setHex(RING_COLORS[s]);
      material.opacity = s === 'next' ? 0.95 : s === 'upcoming' ? 0.5 : 0.28;
      glowMat.opacity = s === 'next' ? 0.3 : 0.1;
      if (s !== 'next') hoop.scale.setScalar(1);
    },
    setHeading(yaw) { group.rotation.y = yaw; },
    update(t) {
      if (state !== 'next' || !Number.isFinite(t)) return;
      const k = 1 + Math.sin(t * 4) * 0.035;
      hoop.scale.setScalar(k);
      glowMat.opacity = 0.24 + Math.sin(t * 4) * 0.1;
      hoop.rotation.z = t * 0.35;
    },
    dispose() { geometry.dispose(); material.dispose(); glowGeo.dispose(); glowMat.dispose(); group.removeFromParent(); },
  };
  api.setState('upcoming');
  return api;
}

// ---------------------------------------------------------------- carried item
/** Where a carried prop sits relative to an avatar root that faces -z: held at chest height in front. */
export const CARRY_OFFSET: readonly [number, number, number] = [0, 1.02, -0.42];

/**
 * The thing in the player's arms. `itemId` is CarryItem.id from the shared core ('moving-box', 'coffee', 'tea',
 * 'bagels', 'blue-books', 'pencils', 'reserve-readings'); unknown ids get a plain parcel. `count` > 1 stacks
 * (move-in cart loads). Parent it to the avatar root with attachCarriedItem().
 */
export function createCarriedItem(itemId: string, count = 1): QuestProp {
  const parts: THREE.BufferGeometry[] = [];
  const n = Math.max(1, Math.min(3, Math.floor(num(count, 1))));
  switch (itemId) {
    case 'coffee': case 'tea': {
      parts.push(box(0.46, 0.035, 0.34, 0, 0, 0, '#b08a5e'));
      const cup = itemId === 'coffee' ? '#f4efe6' : '#e9f2e4', lid = itemId === 'coffee' ? '#5a3a22' : '#3a7d5a';
      for (let i = 0; i < 4; i++) {
        const x = (i % 2 === 0 ? -1 : 1) * 0.11, z = (i < 2 ? -1 : 1) * 0.075;
        parts.push(cyl(0.05, 0.038, 0.13, x, 0.085, z, cup, 8), cyl(0.053, 0.053, 0.022, x, 0.16, z, lid, 8));
      }
      break;
    }
    case 'bagels':
      parts.push(box(0.3, 0.36, 0.18, 0, 0.18, 0, '#c9a36b'), box(0.3, 0.07, 0.19, 0, 0.36, 0, '#a8834f'), box(0.16, 0.1, 0.005, 0, 0.2, -0.093, '#2774ae'));
      break;
    case 'blue-books': case 'reserve-readings': {
      const cols = itemId === 'blue-books' ? ['#8bb8e8', '#7aa9dc', '#9cc4ee'] : ['#e9e2cf', '#d9b38c', '#c0d6c0'];
      for (let i = 0; i < 6; i++) parts.push(box(0.3 - (i % 2) * 0.02, 0.035, 0.38, ((i * 5) % 3 - 1) * 0.012, 0.018 + i * 0.037, 0, cols[i % cols.length], ((i * 7) % 5 - 2) * 0.03));
      break;
    }
    case 'pencils':
      parts.push(box(0.28, 0.12, 0.2, 0, 0.06, 0, '#ffd100'), box(0.285, 0.03, 0.205, 0, 0.1, 0, '#2774ae'));
      for (let i = 0; i < 5; i++) parts.push(cyl(0.012, 0.012, 0.16, -0.09 + i * 0.045, 0.18, 0.02, i % 2 === 0 ? '#f2c14e' : '#e67e22', 5));
      break;
    default: {
      // moving boxes (and any unknown item): cardboard with a tape stripe; extra boxes stack, slightly askew
      for (let i = 0; i < n; i++) {
        const y = 0.17 + i * 0.35, rot = (i % 2 === 0 ? 1 : -1) * 0.12 * i;
        parts.push(box(0.5, 0.34, 0.4, 0, y, 0, i % 2 === 0 ? '#c9a36b' : '#bd955c', rot));
        parts.push(box(0.07, 0.345, 0.405, 0, y, 0, '#e6d3a8', rot));
        parts.push(box(0.2, 0.1, 0.004, 0.08, y + 0.03, -0.203, '#f7f2e6', rot));
      }
      break;
    }
  }
  const solid = solidMesh(parts);
  const group = new THREE.Group();
  group.name = `quest-carry:${itemId}`;
  group.add(solid.mesh);
  return {
    object: group,
    update(t) {
      if (!Number.isFinite(t)) return;
      if (group.userData.baseY === undefined) group.userData.baseY = group.position.y;
      group.position.y = (group.userData.baseY as number) + Math.sin(t * 7) * 0.012; // a little bounce while walking
    },
    dispose() { solid.dispose(); group.removeFromParent(); },
  };
}

/** Parents the prop to an avatar root (facing -z) at CARRY_OFFSET; returns the detach function. */
export function attachCarriedItem(avatarRoot: THREE.Object3D, prop: QuestProp): () => void {
  prop.object.position.set(CARRY_OFFSET[0], CARRY_OFFSET[1], CARRY_OFFSET[2]);
  prop.object.userData.baseY = CARRY_OFFSET[1];
  avatarRoot.add(prop.object);
  return () => { prop.object.removeFromParent(); };
}

// ---------------------------------------------------------------- objective beacon
export interface BeaconOptions {
  height?: number;      // default 60 m
  radius?: number;      // QuestPlace.radius (default 6); the column is drawn at 0.35 of it, the ground ring at full size
  color?: THREE.ColorRepresentation;
  quality?: QualityPreset;
}
export interface ObjectiveBeacon extends QuestProp {
  setColor(color: THREE.ColorRepresentation): void;
}

/**
 * A soft light column with a ground ring marking the current objective. Place it at
 * (place.pos[0], groundHeight + (place.y ?? 0), place.pos[1]). Transparent, no depth write: 2 draw calls.
 */
export function createObjectiveBeacon(opts: BeaconOptions = {}): ObjectiveBeacon {
  const height = Math.max(1, num(opts.height, 60)), radius = Math.max(1, num(opts.radius, 6));
  const seg = opts.quality === 'phone' ? 10 : opts.quality === 'desktop' ? 24 : 16;
  const colGeo = new THREE.CylinderGeometry(radius * 0.22, radius * 0.35, height, seg, 1, true);
  colGeo.translate(0, height / 2, 0);
  // fade out toward the top with per-vertex ALPHA (RGBA colour attribute). Normal blending on purpose: an
  // additive column clips to a solid white pillar against a bright daytime sky.
  const pos = colGeo.getAttribute('position');
  const fade = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) { const k = Math.pow(Math.max(0, 1 - pos.getY(i) / height), 1.6); fade[i * 4] = fade[i * 4 + 1] = fade[i * 4 + 2] = 1; fade[i * 4 + 3] = 0.04 + k * 0.96; }
  colGeo.setAttribute('color', new THREE.BufferAttribute(fade, 4));
  const colMat = new THREE.MeshBasicMaterial({ color: opts.color ?? 0xffd100, vertexColors: true, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, fog: false });
  const ringGeo = new THREE.RingGeometry(radius * 0.86, radius, seg * 2, 1);
  ringGeo.rotateX(-Math.PI / 2);
  ringGeo.translate(0, 0.08, 0);
  const ringMat = new THREE.MeshBasicMaterial({ color: opts.color ?? 0xffd100, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
  const column = new THREE.Mesh(colGeo, colMat);
  const ring = new THREE.Mesh(ringGeo, ringMat);
  column.renderOrder = 3; ring.renderOrder = 3;
  const group = new THREE.Group();
  group.name = 'quest-beacon';
  group.add(column, ring);
  return {
    object: group,
    setColor(c) { colMat.color.set(c); ringMat.color.set(c); },
    update(t) {
      if (!Number.isFinite(t)) return;
      const p = 0.5 + 0.5 * Math.sin(t * 2.4);
      colMat.opacity = 0.3 + p * 0.16;
      ring.scale.setScalar(0.92 + p * 0.1);
      ringMat.opacity = 0.45 + p * 0.35;
    },
    dispose() { colGeo.dispose(); colMat.dispose(); ringGeo.dispose(); ringMat.dispose(); group.removeFromParent(); },
  };
}
