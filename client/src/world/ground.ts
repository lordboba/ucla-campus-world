// Flat world layers: ground plane, land-use areas, roads (with centre lines) and
// footpaths. All layers are drawn first, in a fixed order, with depth testing and
// depth writing off — so there is no z-fighting between coplanar layers at any
// distance, and everything drawn afterwards (buildings, props, avatars) covers them.

import * as THREE from 'three';
import type { Area, Polyline, XZ, Zone } from '../../../shared/types.ts';
import { appendRibbon } from './ribbon.ts';
import { groundTint } from './sky.ts';
import { groundTexture } from './textures.ts';

const AREA_COLORS: Record<Area['kind'], string> = {
  grass: '#7fae5b', forest: '#5d8f4a', water: '#5b9bd1', pitch: '#5fb357', parking: '#8f9296',
  plaza: '#cdbfa6', sand: '#e0cf9a', track: '#b5593f',
};
const ROAD_COLORS: Record<string, string> = {
  motorway: '#4a4d52', primary: '#505359', secondary: '#55585e', tertiary: '#5a5d63', service: '#6b6e73',
};
const PATH_COLORS: Record<string, string> = {
  footway: '#d8cdb8', path: '#c9b993', steps: '#bdb6aa', pedestrian: '#dfd5c2', cycleway: '#b9c7b0', track: '#b9a780',
};
export const GROUND_COLOR = '#a9b08c';

/** Render order of the flat layers (all < 0, i.e. before regular objects). */
export const LAYER = { ground: -50, areas: -40, roads: -30, lines: -29, paths: -20, decals: -10 } as const;

// The flat layers are unlit; tint them by the sunlit-ground light colour so they sit with the lit scene.
function flatMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: groundTint(), vertexColors: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
}

function flatMesh(xz: number[], colors: number[], order: number, name: string): THREE.Mesh {
  const n = xz.length / 2;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = xz[i * 2]; pos[i * 3 + 1] = 0; pos[i * 3 + 2] = xz[i * 2 + 1]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, flatMaterial());
  mesh.renderOrder = order; mesh.name = name; mesh.matrixAutoUpdate = false;
  return mesh;
}

function pushColor(colors: number[], c: THREE.Color, count: number): void {
  for (let i = 0; i < count; i++) colors.push(c.r, c.g, c.b);
}

function ribbons(lines: Polyline[], palette: Record<string, string>, fallback: string, order: number, name: string, minWidth: number): THREE.Mesh {
  const xz: number[] = [], colors: number[] = [];
  const c = new THREE.Color();
  // widest first so narrow service roads do not paint over main roads' centre lines
  for (const l of [...lines].sort((a, b) => a.width - b.width)) {
    const added = appendRibbon(l.points, Math.max(l.width, minWidth), xz);
    pushColor(colors, c.set(palette[l.kind] ?? fallback), added);
  }
  return flatMesh(xz, colors, order, name);
}

function areasMesh(areas: Area[]): THREE.Mesh {
  const xz: number[] = [], colors: number[] = [];
  const c = new THREE.Color();
  // big areas first so that small ones (a pitch inside a park) stay visible
  const sorted = [...areas].sort((a, b) => ringBoxArea(b.ring) - ringBoxArea(a.ring));
  for (const a of sorted) {
    if (a.ring.length < 3) continue;
    let tris: number[][];
    try { tris = THREE.ShapeUtils.triangulateShape(a.ring.map((p) => new THREE.Vector2(p[0], p[1])), []); } catch { continue; }
    c.set(AREA_COLORS[a.kind] ?? '#999999');
    for (const t of tris) {
      for (const i of t) { const p = a.ring[i]; if (p) { xz.push(p[0], p[1]); colors.push(c.r, c.g, c.b); } }
    }
  }
  return flatMesh(xz, colors, LAYER.areas, 'areas');
}

function ringBoxArea(ring: XZ[]): number {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  return (maxX - minX) * (maxZ - minZ);
}

export function buildGround(zone: Zone): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ground';

  const tex = groundTexture();
  const size = 12000;
  const plane = new THREE.PlaneGeometry(size, size);
  plane.rotateX(-Math.PI / 2);
  const uv = plane.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (size / 14), uv.getY(i) * (size / 14));
  const ground = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ color: new THREE.Color(GROUND_COLOR).multiply(groundTint()), map: tex, depthTest: false, depthWrite: false }));
  ground.position.set((zone.bounds.minX + zone.bounds.maxX) / 2, 0, (zone.bounds.minZ + zone.bounds.maxZ) / 2);
  ground.renderOrder = LAYER.ground; ground.name = 'ground-plane'; ground.frustumCulled = false;
  group.add(ground);

  group.add(areasMesh(zone.areas));
  group.add(ribbons(zone.roads, ROAD_COLORS, '#62656a', LAYER.roads, 'roads', 3));

  // dashed-free simple centre lines on the wider roads
  const lineXZ: number[] = [], lineCol: number[] = [];
  const lc = new THREE.Color('#d9c66a');
  for (const r of zone.roads) {
    if (r.width < 6.5 || r.kind === 'service') continue;
    pushColor(lineCol, lc, appendRibbon(r.points, 0.22, lineXZ));
  }
  if (lineXZ.length) group.add(flatMesh(lineXZ, lineCol, LAYER.lines, 'road-lines'));

  group.add(ribbons(zone.paths, PATH_COLORS, '#d8cdb8', LAYER.paths, 'paths', 1.6));
  return group;
}
