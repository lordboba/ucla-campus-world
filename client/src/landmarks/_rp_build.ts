// Shared assembly code for the Royce / Powell landmark models: the "mass" description of a
// building (rectangular gabled blocks, towers, turrets) drives the roofs' walkable surface, the
// collision solids and the far LOD, so those always agree with each other.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkInput, LandmarkModel, LandmarkSolid } from './types.ts';
import { type Compass, type FootprintFrame, analyzeFootprint, toLocal, toZone } from './_rp_frame.ts';
import { Geo, ngonRing, rectRing, type P2, type V3 } from './_rp_geom.ts';
import { RP_COLORS, RP_MAT_KEYS, createRPMaterials, type RPMaterials } from './_rp_materials.ts';

export type Mass =
  | { t: 'gable'; axis: 'x' | 'z'; x0: number; x1: number; z0: number; z1: number; eave: number; ridge: number }
  | { t: 'flat'; x0: number; x1: number; z0: number; z1: number; top: number }
  | { t: 'pyr'; x0: number; x1: number; z0: number; z1: number; eave: number; apex: number }
  | { t: 'ngon'; cx: number; cz: number; r: number; n: number; rot: number; eave: number; apex: number };

export interface Detail {
  /** Arc segments of round arches. */
  segs: number;
  /** Glazed windows on the main facade / towers are real recesses (else flat decals). */
  glazedDeep: boolean;
  /** Side and rear windows are real recesses. */
  minorDeep: boolean;
  /** Stone archivolt rings, lesenes, finials. */
  trim: boolean;
  /** Sides of round turrets. */
  round: number;
}

export const DETAIL: Record<QualityPreset, Detail> = {
  desktop: { segs: 10, glazedDeep: true, minorDeep: true, trim: true, round: 16 },
  laptop: { segs: 6, glazedDeep: true, minorDeep: false, trim: true, round: 12 },
  phone: { segs: 4, glazedDeep: false, minorDeep: false, trim: false, round: 8 },
};

/** Triangle budgets asserted by the tests (per landmark, full-detail group). */
export const TRIANGLE_BUDGET: Record<QualityPreset, number> = { desktop: 25000, laptop: 14000, phone: 7000 };

export interface RPOptions {
  /** Shared material set (see createRPMaterials). When given, the caller owns and disposes it. */
  materials?: RPMaterials;
  /**
   * Force the compass side of the main facade instead of detecting it from the footprint. Not needed for the
   * shipped data (Royce is detected facing south, Powell north, and the tests assert it); it is an escape hatch
   * in case a re-generated / re-simplified footprint ever fools the symmetry-and-frontage heuristic.
   */
  facing?: Compass;
}

/** Unknown preset strings (e.g. from a URL parameter) fall back to 'laptop' instead of crashing. */
export function normQuality(q: QualityPreset): QualityPreset {
  return q === 'phone' || q === 'laptop' || q === 'desktop' ? q : 'laptop';
}

/**
 * Pick the landmark's building from the input (by name, else the first one), validate its footprint and derive
 * the local frame. Throws a descriptive Error on missing / degenerate / non-finite footprints, so a data problem
 * surfaces at build time instead of as NaN geometry.
 */
export function landmarkFrame(input: LandmarkInput, pattern: RegExp, label: string, options?: RPOptions): { building: Building; frame: FootprintFrame } {
  const list = input.buildings ?? [];
  const building = list.find(x => pattern.test(x.name ?? '')) ?? list[0];
  if (!building || !Array.isArray(building.footprint)) throw new Error(`${label}: input.buildings must contain the building footprint`);
  try {
    return { building, frame: analyzeFootprint(building.footprint, options?.facing) };
  } catch (e) {
    throw new Error(`${label}: ${(e as Error).message}`);
  }
}

export interface RPModel extends LandmarkModel {
  /** Local frame derived from the footprint (facade direction, centre). */
  frame: FootprintFrame;
  /** Roof / block description in the local frame. */
  masses: Mass[];
  /** Triangles in `group` and `lowGroup`. */
  triangles: number;
  lowTriangles: number;
  /** Roof height above the base at a zone position (undefined off the building). */
  surfaceAt(x: number, z: number): number | undefined;
}

export function massHeightAt(m: Mass, X: number, Z: number): number | undefined {
  if (m.t === 'ngon') {
    const d = Math.hypot(X - m.cx, Z - m.cz);
    const inR = m.r * Math.cos(Math.PI / m.n);
    if (d > inR) return undefined;
    return m.eave + (m.apex - m.eave) * (1 - d / inR);
  }
  if (X < m.x0 || X > m.x1 || Z < m.z0 || Z > m.z1) return undefined;
  if (m.t === 'flat') return m.top;
  const fx = Math.abs(X - (m.x0 + m.x1) / 2) / ((m.x1 - m.x0) / 2);
  const fz = Math.abs(Z - (m.z0 + m.z1) / 2) / ((m.z1 - m.z0) / 2);
  if (m.t === 'pyr') return m.eave + (m.apex - m.eave) * (1 - Math.max(fx, fz));
  return m.eave + (m.ridge - m.eave) * (1 - (m.axis === 'x' ? fz : fx));
}

export function surfaceHeight(masses: Mass[], X: number, Z: number): number | undefined {
  let best: number | undefined;
  for (const m of masses) {
    const h = massHeightAt(m, X, Z);
    if (h !== undefined && (best === undefined || h > best)) best = h;
  }
  return best;
}

function shrink(x0: number, x1: number, z0: number, z1: number, fx: number, fz: number): [number, number, number, number] {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = ((x1 - x0) / 2) * fx, hz = ((z1 - z0) / 2) * fz;
  return [cx - hx, cx + hx, cz - hz, cz + hz];
}

/** Collision prisms (zone coordinates): each block to its eave plus stepped prisms under the roof slope. */
export function solidsOf(masses: Mass[], frame: FootprintFrame): LandmarkSolid[] {
  const out: LandmarkSolid[] = [];
  const ring = (pts: P2[]): XZ[] => pts.map(p => toZone(frame, p[0], p[1]));
  for (const m of masses) {
    if (m.t === 'ngon') {
      out.push({ ring: ring(ngonRing(m.cx, m.cz, m.r, m.n, m.rot)), bottom: 0, top: m.eave });
      if (m.apex > m.eave + 1 && m.r >= 2) out.push({ ring: ring(ngonRing(m.cx, m.cz, m.r * 0.5, m.n, m.rot)), bottom: m.eave, top: (m.eave + m.apex) / 2 });
      continue;
    }
    if (m.t === 'flat') { out.push({ ring: ring(rectRing(m.x0, m.x1, m.z0, m.z1)), bottom: 0, top: m.top }); continue; }
    out.push({ ring: ring(rectRing(m.x0, m.x1, m.z0, m.z1)), bottom: 0, top: m.eave });
    if (m.t === 'pyr') {
      const [a, b, c, d] = shrink(m.x0, m.x1, m.z0, m.z1, 0.5, 0.5);
      out.push({ ring: ring(rectRing(a, b, c, d)), bottom: m.eave, top: (m.eave + m.apex) / 2 });
      continue;
    }
    const rise = m.ridge - m.eave;
    for (const [f, k] of [[0.6, 0.4], [0.25, 0.8]] as const) {
      const [a, b, c, d] = m.axis === 'x' ? shrink(m.x0, m.x1, m.z0, m.z1, 1, f) : shrink(m.x0, m.x1, m.z0, m.z1, f, 1);
      out.push({ ring: ring(rectRing(a, b, c, d)), bottom: m.eave, top: m.eave + rise * k });
    }
  }
  return out;
}

/** Far LOD: plain blocks + roofs, one vertex-coloured mesh. */
function buildLow(masses: Mass[], frame: FootprintFrame): Geo {
  const g = new Geo(frame);
  for (const m of masses) {
    if (m.t === 'ngon') {
      const n = Math.min(m.n, 6);
      const r = ngonRing(m.cx, m.cz, m.r, n, m.rot);
      g.prism('brick', r, 0, m.eave);
      g.cone('tile', r, m.eave, [m.cx, m.apex, m.cz]);
    } else if (m.t === 'flat') {
      g.box('brick', m.x0, m.x1, 0, m.top, m.z0, m.z1);
    } else if (m.t === 'pyr') {
      g.box('brick', m.x0, m.x1, 0, m.eave, m.z0, m.z1, 'bt');
      g.cone('tile', rectRing(m.x0, m.x1, m.z0, m.z1), m.eave, [(m.x0 + m.x1) / 2, m.apex, (m.z0 + m.z1) / 2]);
    } else {
      g.box('brick', m.x0, m.x1, 0, m.eave, m.z0, m.z1, 'bt');
      g.gable('tile', 'brick', m.x0, m.x1, m.z0, m.z1, m.eave, m.ridge, m.axis, [true, true], 0);
    }
  }
  return g;
}

export interface StoreyOpts { belt: number; top: number; count: number; major?: boolean; w?: number; corbel?: boolean; y0?: number; }

/** Two-storey brick wall with a row of round-arched windows per storey, a stone belt course and a corbel table. */
export function storeyWall(g: Geo, d: Detail, mat: string, p0: P2, p1: P2, o: StoreyOpts): void {
  const deep = o.major ? d.glazedDeep : d.minorDeep;
  const w = o.w ?? 1.1;
  const y0 = o.y0 ?? 0;
  const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const m = Math.min(1.2, len * 0.12);
  const common = { count: o.count, w, segs: d.segs, depth: 0.3, back: 'glass', flat: !deep, m0: m, m1: m };
  if (o.belt > y0 + 2) g.archWall(mat, p0, p1, y0, o.belt, { ...common, sill: y0 + (o.belt - y0) * 0.27, spring: y0 + (o.belt - y0) * 0.62 });
  else g.wall(mat, p0, p1, y0, o.belt);
  g.archWall(mat, p0, p1, o.belt, o.top, { ...common, sill: o.belt + 1.2, spring: o.top - 2.3 - w / 2 });
  g.wall('stone', p0, p1, o.belt - 0.15, o.belt + 0.2, 0.07);
  if (o.corbel !== false) g.band('corbel', p0, p1, o.top - 0.8, o.top, 0.06);
}

export function countTriangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const g = mesh.geometry;
      n += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    }
  });
  return n;
}

export interface AssembleArgs {
  id: string; name: string;
  quality: QualityPreset;
  frame: FootprintFrame;
  geo: Geo;
  masses: Mass[];
  /** Local-frame grapple points [X, y, Z]. */
  grapple: V3[];
  /** Local-frame plaque position [X, y, Z]; it faces out of the facade. */
  plaque: V3;
  replaces: string[];
  options?: RPOptions;
}

export function assemble(a: AssembleArgs): RPModel {
  const owned = a.options?.materials ? null : createRPMaterials(a.quality);
  let disposed = false;
  const mats = a.options?.materials ?? (owned as RPMaterials);
  const group = new THREE.Group();
  group.name = a.id;
  const geometries: THREE.BufferGeometry[] = [];
  const built = a.geo.geometries();
  for (const key of RP_MAT_KEYS) {
    const geom = built.get(key);
    if (!geom) continue;
    geometries.push(geom);
    const mesh = new THREE.Mesh(geom, mats.byKey[key]);
    mesh.name = `${a.id}-${key}`;
    mesh.castShadow = key !== 'glass';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  for (const key of built.keys()) {
    if (!(RP_MAT_KEYS as string[]).includes(key)) throw new Error(`landmark ${a.id}: unknown material bucket "${key}"`);
  }
  const lowGroup = new THREE.Group();
  lowGroup.name = `${a.id}-low`;
  const lowGeom = buildLow(a.masses, a.frame).mergedColored(RP_COLORS);
  geometries.push(lowGeom);
  const lowMesh = new THREE.Mesh(lowGeom, mats.low);
  lowMesh.name = `${a.id}-low-mesh`;
  lowMesh.matrixAutoUpdate = false;
  lowGroup.add(lowMesh);

  const frame = a.frame, masses = a.masses;
  const zone3 = (p: V3): [number, number, number] => { const q = toZone(frame, p[0], p[2]); return [q[0], p[1], q[1]]; };
  return {
    id: a.id, name: a.name,
    group, lowGroup,
    lodDistance: a.quality === 'phone' ? 220 : a.quality === 'laptop' ? 320 : 450,
    solids: solidsOf(masses, frame),
    surfaceAt(x: number, z: number): number | undefined {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return undefined;
      const l = toLocal(frame, x, z);
      return surfaceHeight(masses, l[0], l[1]);
    },
    grapplePoints: a.grapple.map(zone3),
    plaque: { pos: zone3(a.plaque), facing: frame.yaw },
    replaces: a.replaces,
    frame, masses,
    triangles: countTriangles(group),
    lowTriangles: countTriangles(lowGroup),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const g of geometries) g.dispose();
      group.clear(); lowGroup.clear();
      group.removeFromParent(); lowGroup.removeFromParent();
      owned?.dispose();
    },
  };
}
