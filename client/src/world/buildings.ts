// Buildings → a handful of merged meshes. Each building is extruded from its
// footprint (+holes): walls get per-building vertex colours and a shared
// procedural window texture whose repeat is fitted to wall length and levels;
// roofs are triangulated caps (or a simple hip roof for small houses).
// Geometry is bucketed into square chunks so three.js frustum-culls whole chunks.

import * as THREE from 'three';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import { hashString, pointInRing, ringCentroid, ringSignedArea } from '../core/math.ts';
import { GeomBuilder } from './geomBuilder.ts';
import { formsOf } from '../passages/forms.ts';
import { Terrain } from './terrain.ts';
import { FACADE_BAYS, FACADE_FLOORS, facadeTexture } from './textures.ts';

export const CHUNK_SIZE = 256;
const BAY_WIDTH = 3.0; // metres per window bay

const KIND_COLORS: Record<string, string> = {
  university: '#c9a27c', college: '#c9a27c', school: '#c8ad8a', dormitory: '#c7a98b', hospital: '#d8d4cc',
  apartments: '#cdbfae', residential: '#d6c8b4', house: '#dccfbb', commercial: '#b9c0c6', retail: '#c4b8a8',
  office: '#aab6c0', stadium: '#b8b8b4', grandstand: '#b0b0ac', parking: '#a9a9a4', garage: '#b5b0a8',
  roof: '#9aa0a6', church: '#d9cfc0', hotel: '#cdb9a2', industrial: '#aaa79f', yes: '#c9c0b2',
};
/** Kinds that get no window texture. */
const WINDOWLESS = new Set(['roof', 'parking', 'garage', 'shed', 'grandstand', 'stadium', 'tent', 'greenhouse', 'carport', 'service', 'warehouse']);
const HOUSE_KINDS = new Set(['house', 'residential', 'detached', 'semidetached_house', 'bungalow', 'chapel', 'church']);
const HIP_ROOF_COLORS = ['#8a4b3a', '#7a5a4a', '#6f6a66', '#94553f', '#5f5650', '#80634f'];

export function buildingBaseColor(b: Building): string {
  return b.color ?? KIND_COLORS[b.kind] ?? KIND_COLORS.yes;
}

/** Return the ring with the requested winding sign (in the x/z shoelace sense). */
function oriented(ring: XZ[], positive: boolean): XZ[] {
  return ringSignedArea(ring) > 0 === positive ? ring : [...ring].reverse();
}

interface Chunk { walls: GeomBuilder; roofs: GeomBuilder; }

export interface BuildingMeshes {
  group: THREE.Group;
  chunkCount: number;
  triangles: number;
  /**
   * Change the set of buildings left out: only the chunks whose buildings changed are extruded again (the same
   * geometry a full build with `skip` gives). Returns the number of chunks rebuilt.
   */
  setSkip(skip: ReadonlySet<string>): number;
  dispose(): void;
}

const tmpColor = new THREE.Color();
const tmpColor2 = new THREE.Color();

function addWalls(out: GeomBuilder, ring: XZ[], y0: number, y1: number, levels: number, windows: boolean, r: number, g: number, b: number, seed: number): void {
  const vTop = windows ? levels / FACADE_FLOORS : 0;
  const AO = 0.7; // darken the wall base for a cheap ambient-occlusion look
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], c = ring[(i + 1) % n];
    const dx = c[0] - a[0], dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = dz / len, nz = -dx / len; // outward for positively-wound rings
    let u0 = 0, u1 = 0, v1 = 0;
    if (windows && len > 2.2) {
      const bays = Math.max(1, Math.round(len / BAY_WIDTH));
      u0 = (seed + i * 7) % FACADE_BAYS / FACADE_BAYS; u1 = u0 + bays / FACADE_BAYS; v1 = vTop;
    }
    // two triangles: (a0, c1, c0) and (a0, a1, c1) — counter-clockwise seen from outside
    out.vertex(a[0], y0, a[1], nx, 0, nz, r * AO, g * AO, b * AO, u0, 0);
    out.vertex(c[0], y1, c[1], nx, 0, nz, r, g, b, u1, v1);
    out.vertex(c[0], y0, c[1], nx, 0, nz, r * AO, g * AO, b * AO, u1, 0);
    out.vertex(a[0], y0, a[1], nx, 0, nz, r * AO, g * AO, b * AO, u0, 0);
    out.vertex(a[0], y1, a[1], nx, 0, nz, r, g, b, u0, v1);
    out.vertex(c[0], y1, c[1], nx, 0, nz, r, g, b, u1, v1);
  }
}

function addCap(out: GeomBuilder, outer: XZ[], holes: XZ[][], y: number, up: boolean, r: number, g: number, b: number): void {
  const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
  const holeVs = holes.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
  const all = holes.length ? outer.concat(...holes) : outer;
  let tris: number[][];
  try { tris = THREE.ShapeUtils.triangulateShape(contour, holeVs); } catch { return; }
  const ny = up ? 1 : -1;
  for (const t of tris) {
    const p0 = all[t[0]], p1 = all[t[1]], p2 = all[t[2]];
    if (!p0 || !p1 || !p2) continue;
    // In the xz plane a positively-wound triangle faces down (-y); flip to match `up`.
    const positive = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]) > 0;
    const [a, c] = positive === up ? [p2, p1] : [p1, p2];
    out.vertex(p0[0], y, p0[1], 0, ny, 0, r, g, b);
    out.vertex(a[0], y, a[1], 0, ny, 0, r, g, b);
    out.vertex(c[0], y, c[1], 0, ny, 0, r, g, b);
  }
}

/**
 * Foundation walls on a slope: along each edge of a (positively wound) ring, wall from just below
 * the terrain up to `top` wherever the ground falls away under the building's floor.
 */
export function addFoundation(out: GeomBuilder, ring: XZ[], top: number, terrain: Terrain, r: number, g: number, b: number): void {
  if (terrain.flat) return;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], c = ring[(i + 1) % n];
    const dx = c[0] - a[0], dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = dz / len, nz = -dx / len;
    const steps = Math.max(1, Math.ceil(len / terrain.cell));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps, t1 = (s + 1) / steps;
      const x0 = a[0] + dx * t0, z0 = a[1] + dz * t0, x1 = a[0] + dx * t1, z1 = a[1] + dz * t1;
      // sample a little outside the wall, where the ground is seen
      const g0 = terrain.heightAt(x0 + nx * 0.5, z0 + nz * 0.5) - 0.3, g1 = terrain.heightAt(x1 + nx * 0.5, z1 + nz * 0.5) - 0.3;
      if (g0 > top - 0.25 && g1 > top - 0.25) continue;
      const b0 = Math.min(g0, top), b1 = Math.min(g1, top);
      out.vertex(x0, b0, z0, nx, 0, nz, r, g, b);
      out.vertex(x1, top, z1, nx, 0, nz, r, g, b);
      out.vertex(x1, b1, z1, nx, 0, nz, r, g, b);
      out.vertex(x0, b0, z0, nx, 0, nz, r, g, b);
      out.vertex(x0, top, z0, nx, 0, nz, r, g, b);
      out.vertex(x1, top, z1, nx, 0, nz, r, g, b);
    }
  }
}

const FOUNDATION = new THREE.Color('#8d877c');
const NO_FOUNDATION = new Set(['roof', 'carport']);

function addBuilding(chunk: Chunk, b: Building, terrain: Terrain): void {
  if (b.footprint.length < 3) return;
  const outer = oriented(b.footprint, true);
  const holes = (b.holes ?? []).filter((h) => h.length >= 3).map((h) => oriented(h, false));
  const seed = hashString(b.id);
  const y0 = b.minHeight ?? 0;
  const y1 = Math.max(b.height, y0 + 0.5);
  const base = tmpColor.set(buildingBaseColor(b));
  // subtle per-building brightness variation so neighbours do not blend together
  const vary = 0.9 + ((seed >>> 8) % 100) / 100 * 0.2;
  base.multiplyScalar(vary);
  const windows = !WINDOWLESS.has(b.kind) && y1 - y0 > 2.4;
  const levels = Math.max(1, Math.round(b.levels * ((y1 - y0) / Math.max(b.height, 0.5))));

  // the ground the building stands on (terrain.py: median ground round the footprint)
  const g0 = terrain.baseOf(b.id, b.centroid);
  addWalls(chunk.walls, outer, g0 + y0, g0 + y1, levels, windows, base.r, base.g, base.b, seed % 97);
  for (const h of holes) addWalls(chunk.walls, h, g0 + y0, g0 + y1, levels, windows, base.r, base.g, base.b, seed % 89);
  if (y0 < 0.2 && !NO_FOUNDATION.has(b.kind)) {
    const f = tmpColor2.copy(FOUNDATION).lerp(base, 0.25);
    addFoundation(chunk.walls, outer, g0 + y0 + 0.02, terrain, f.r, f.g, f.b);
    for (const h of holes) addFoundation(chunk.walls, h, g0 + y0 + 0.02, terrain, f.r, f.g, f.b);
  }

  const c = ringCentroid(outer);
  // houses, and small anonymous low-rise buildings (sheds, cottages), get a pitched roof
  const houseLike = HOUSE_KINDS.has(b.kind) || (b.kind === 'yes' && !b.name && b.levels <= 2 && Math.abs(ringSignedArea(outer)) < 320);
  const hip = houseLike && holes.length === 0 && outer.length <= 10 && y1 < 14 && pointInRing(c[0], c[1], outer) && b.roofShape !== 'flat';
  if (hip) {
    const rc = tmpColor2.set(HIP_ROOF_COLORS[seed % HIP_ROOF_COLORS.length]);
    const apex = g0 + y1 + 1.6 + (seed % 5) * 0.2;
    for (let i = 0, n = outer.length; i < n; i++) {
      const a = outer[i], d = outer[(i + 1) % n];
      chunk.roofs.tri(a[0], g0 + y1, a[1], c[0], apex, c[1], d[0], g0 + y1, d[1], rc.r, rc.g, rc.b);
    }
  } else {
    // flat roof: desaturated, slightly darker version of the wall colour
    const rc = tmpColor2.copy(base).lerp(new THREE.Color('#8f9296'), 0.55);
    addCap(chunk.roofs, outer, holes, g0 + y1, true, rc.r, rc.g, rc.b);
  }
  if (y0 > 0.2) addCap(chunk.roofs, outer, holes, g0 + y0, false, base.r * 0.5, base.g * 0.5, base.b * 0.5);
}

/**
 * `skip`: ids of buildings drawn by something else (landmark models).
 * `chunkOf`: which mesh pair ("chunk:<key>:walls" / ":roofs") a building goes into; default = its 256 m square.
 * (The exterior scene passes the building id for the stand-ins of landmark models: one pair per building, so each
 * can be shown / hidden on its own.)
 */
export function buildBuildingMeshes(zone: Pick<Zone, 'buildings'>, skip: ReadonlySet<string> = new Set(), terrain: Terrain = Terrain.flat(), chunkOf?: (b: Building) => string): BuildingMeshes {
  const keyOf = (b: Building): string => (chunkOf ? chunkOf(b) : `${Math.floor(b.centroid[0] / CHUNK_SIZE)},${Math.floor(b.centroid[1] / CHUNK_SIZE)}`);
  // every building of a chunk, in zone order (skipped ones too: setSkip() re-extrudes a chunk from this list)
  const members = new Map<string, Building[]>();
  for (const b of zone.buildings) { const key = keyOf(b), list = members.get(key); if (list) list.push(b); else members.set(key, [b]); }
  const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: facadeTexture(), roughness: 0.92, metalness: 0 });
  const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const group = new THREE.Group();
  group.name = 'buildings';
  /** What is drawn per chunk now (a chunk whose buildings are all skipped has no entry). */
  const built = new Map<string, { meshes: THREE.Mesh[]; triangles: number }>();
  let current = new Set(skip);
  const buildChunk = (key: string, skipNow: ReadonlySet<string>): { meshes: THREE.Mesh[]; triangles: number } | null => {
    let chunk: Chunk | null = null;
    for (const b of members.get(key) ?? []) {
      if (skipNow.has(b.id)) continue;
      chunk ??= { walls: new GeomBuilder(), roofs: new GeomBuilder() };
      // passages cut through the mass (passages/forms.ts): the pieces beside and over the opening
      for (const f of formsOf(b)) { try { addBuilding(chunk, f, terrain); } catch (err) { console.warn('[buildings] skipped', b.id, err); } }
    }
    if (!chunk) return null;
    const out = { meshes: [] as THREE.Mesh[], triangles: 0 };
    for (const [part, mat, uv] of [[chunk.walls, wallMat, true], [chunk.roofs, roofMat, false]] as const) {
      if (!part.vertexCount) continue;
      const geom = part.build(uv);
      out.triangles += part.vertexCount / 3;
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = `chunk:${key}:${uv ? 'walls' : 'roofs'}`;
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      out.meshes.push(mesh);
    }
    return out;
  };
  const result: BuildingMeshes = {
    group, chunkCount: 0, triangles: 0,
    setSkip(next: ReadonlySet<string>): number {
      // chunks holding a building whose skipped state changes
      const dirty = new Set<string>();
      for (const [key, list] of members) for (const b of list) if (current.has(b.id) !== next.has(b.id)) { dirty.add(key); break; }
      for (const key of dirty) {
        const old = built.get(key);
        if (old) { for (const m of old.meshes) { group.remove(m); m.geometry.dispose(); } result.triangles -= old.triangles; built.delete(key); }
        const now = buildChunk(key, next);
        if (now) { for (const m of now.meshes) group.add(m); result.triangles += now.triangles; built.set(key, now); }
      }
      current = new Set(next);
      result.chunkCount = built.size;
      return dirty.size;
    },
    dispose() { for (const c of built.values()) for (const m of c.meshes) m.geometry.dispose(); wallMat.dispose(); roofMat.dispose(); },
  };
  for (const key of members.keys()) {
    const now = buildChunk(key, current);
    if (!now) continue;
    for (const m of now.meshes) group.add(m);
    result.triangles += now.triangles; built.set(key, now);
  }
  result.chunkCount = built.size;
  return result;
}
