// Tree placement: mapped trees (Zone.trees) + deterministic scatter inside 'forest' / 'grass' areas. Pure.
//
// Rules
//  - never inside a building footprint (+1.5 m), on a road (half width + 1.5 m), on a path (half width + 0.8 m),
//    or inside a water / pitch / track / parking / plaza / sand area;
//  - seeded per area id, so the result does not depend on the order of Zone.areas;
//  - candidates of one area are generated in a fixed sequence and a lower density takes a PREFIX of the accepted
//    ones: the phone forest is a subset of the laptop forest, which is a subset of the desktop forest (as long as
//    `maxTrees` is not hit); where areas overlap a spot belongs to the first area (by id) containing it;
//  - `minSpacing` holds between trees of the same area and towards mapped trees (trees of two ADJACENT areas may
//    be closer across the shared border);
//  - capped (`maxTrees`); mapped trees are always kept first.
import type { Area, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { CHUNK_SIZE, chunkKeyAt } from './chunks.ts';
import { distSqToSegment, hash01, hashId, mulberry32, pointInRing, signedArea } from './geom2d.ts';

export const TreeSpecies = { Broadleaf: 0, Palm: 1, Conifer: 2, Jacaranda: 3 } as const;
export type TreeSpeciesId = (typeof TreeSpecies)[keyof typeof TreeSpecies];
export const TREE_SPECIES_COUNT = 4;
export const TREE_SPECIES_NAMES = ['broadleaf', 'palm', 'conifer', 'jacaranda'] as const;

export interface TreeScatterOptions {
  /** m2 of forest / grass per scattered tree. */
  forestArea: number;
  grassArea: number;
  /** Cap per area (a huge lawn does not become a forest). */
  maxPerForest: number;
  maxPerGrass: number;
  /** Total cap, mapped trees included. */
  maxTrees: number;
  /** Minimum distance between two trees, metres. */
  minSpacing: number;
  /** Ground height sampler (terrain.groundAt). Default: flat y = 0. */
  groundAt?: (x: number, z: number) => number;
  /** Extra seed mixed into every area seed (default 0). */
  seed?: number;
}

export function treeScatterPreset(preset: QualityPreset): Omit<TreeScatterOptions, 'groundAt' | 'seed'> {
  switch (preset) {
    case 'phone': return { forestArea: 180, grassArea: 1800, maxPerForest: 80, maxPerGrass: 20, maxTrees: 900, minSpacing: 3 };
    case 'laptop': return { forestArea: 90, grassArea: 900, maxPerForest: 160, maxPerGrass: 40, maxTrees: 2200, minSpacing: 3 };
    default: return { forestArea: 50, grassArea: 500, maxPerForest: 280, maxPerGrass: 70, maxTrees: 4000, minSpacing: 3 };
  }
}

/** Structure-of-arrays tree list. */
export interface TreeSet {
  count: number;
  /** x, y (ground), z per tree. */
  position: Float32Array;
  /** Tree height, metres. */
  height: Float32Array;
  /** Crown width scale relative to the species model (1 = as modelled for that height). */
  spread: Float32Array;
  /** Rotation about y, radians. */
  yaw: Float32Array;
  species: Uint8Array;
  /** 0..1 per-tree random (tint / phase). */
  rand: Float32Array;
  /** 1 = from Zone.trees, 0 = scattered. */
  mapped: Uint8Array;
}

const BLOCKING = new Set<Area['kind']>(['water', 'pitch', 'track', 'parking', 'plaza', 'sand']);
const CELL = 16;

/** Spatial index of everything a tree may not stand on. */
export class TreeExclusion {
  private readonly segs = new Map<string, number[]>();   // ax, az, bx, bz, r per segment
  private readonly rings = new Map<string, number[]>();  // indices into ringList
  private readonly ringList: { ring: readonly XZ[]; margin: number }[] = [];

  constructor(zone: Pick<Zone, 'buildings' | 'roads' | 'paths' | 'areas'>) {
    // every building blocks trees, including those replaced by landmark models: something stands there either way
    for (const b of zone.buildings) if (b.footprint.length >= 3) this.addRing(b.footprint, 1.5);
    for (const r of zone.roads) this.addLine(r.points, (r.width || 6) / 2 + 1.5);
    for (const p of zone.paths) this.addLine(p.points, (p.width || 2) / 2 + 0.8);
    for (const a of zone.areas) if (BLOCKING.has(a.kind) && a.ring.length >= 3) this.addRing(a.ring, 0.5);
  }

  private addRing(ring: readonly XZ[], margin: number): void {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of ring) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1];
    }
    const id = this.ringList.length;
    this.ringList.push({ ring, margin });
    for (let cx = Math.floor((minX - margin) / CELL); cx <= Math.floor((maxX + margin) / CELL); cx++) {
      for (let cz = Math.floor((minZ - margin) / CELL); cz <= Math.floor((maxZ + margin) / CELL); cz++) {
        const k = `${cx},${cz}`;
        const l = this.rings.get(k);
        if (l) l.push(id); else this.rings.set(k, [id]);
      }
    }
  }

  private addLine(points: readonly XZ[], r: number): void {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!Number.isFinite(a[0] + a[1] + b[0] + b[1])) continue;
      const x0 = Math.floor((Math.min(a[0], b[0]) - r) / CELL), x1 = Math.floor((Math.max(a[0], b[0]) + r) / CELL);
      const z0 = Math.floor((Math.min(a[1], b[1]) - r) / CELL), z1 = Math.floor((Math.max(a[1], b[1]) + r) / CELL);
      for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
        const k = `${cx},${cz}`;
        let l = this.segs.get(k);
        if (!l) { l = []; this.segs.set(k, l); }
        l.push(a[0], a[1], b[0], b[1], r);
      }
    }
  }

  /** True when a tree may NOT stand at (x, z). */
  blocked(x: number, z: number): boolean {
    const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    const s = this.segs.get(k);
    if (s) for (let i = 0; i < s.length; i += 5) if (distSqToSegment(x, z, s[i], s[i + 1], s[i + 2], s[i + 3]) < s[i + 4] * s[i + 4]) return true;
    const r = this.rings.get(k);
    if (r) for (const id of r) {
      const e = this.ringList[id];
      if (pointInRing(x, z, e.ring)) return true;
      const m2 = e.margin * e.margin;
      for (let i = 0, n = e.ring.length; i < n; i++) {
        const a = e.ring[i], b = e.ring[(i + 1) % n];
        if (distSqToSegment(x, z, a[0], a[1], b[0], b[1]) < m2) return true;
      }
    }
    return false;
  }
}

/** Species for a tree: groves share a dominant species (60 m cells), the rest is mixed by context. */
function pickSpecies(x: number, z: number, context: 'forest' | 'grass' | 'mapped', r: number, r2: number): TreeSpeciesId {
  // weights: broadleaf, palm, conifer, jacaranda
  const wts = context === 'forest' ? [0.5, 0.02, 0.4, 0.08] : context === 'grass' ? [0.46, 0.16, 0.14, 0.24] : [0.34, 0.3, 0.06, 0.3];
  const pick = (u: number): TreeSpeciesId => {
    let acc = 0;
    for (let i = 0; i < 4; i++) { acc += wts[i]; if (u < acc) return i as TreeSpeciesId; }
    return 0;
  };
  if (r < 0.6) return pick(hash01(Math.floor(x / 60), Math.floor(z / 60), 911));
  return pick(r2);
}

const SIZE: readonly (readonly [number, number])[] = [[7, 13], [11, 19], [8, 16], [6, 10]]; // min / max height per species

/** All trees of a zone. Deterministic for a given zone + options. */
export function scatterTrees(zone: Pick<Zone, 'id' | 'buildings' | 'roads' | 'paths' | 'areas' | 'trees'>, opts: TreeScatterOptions, exclusion: TreeExclusion = new TreeExclusion(zone)): TreeSet {
  const max = Math.max(0, Math.floor(opts.maxTrees));
  const xs: number[] = [], zs: number[] = [], ctx: number[] = [];
  const spacing = Math.max(0.5, opts.minSpacing), sp2 = spacing * spacing;
  const cellOf = (v: number): number => Math.floor(v / spacing);
  type Grid = Map<string, number[]>;
  const free = (grid: Grid, x: number, z: number): boolean => {
    const cx = cellOf(x), cz = cellOf(z);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
      const l = grid.get(`${i},${j}`);
      if (l) for (let k = 0; k < l.length; k += 2) if ((l[k] - x) ** 2 + (l[k + 1] - z) ** 2 < sp2) return false;
    }
    return true;
  };
  const mark = (grid: Grid, x: number, z: number): void => {
    const k = `${cellOf(x)},${cellOf(z)}`;
    const l = grid.get(k);
    if (l) l.push(x, z); else grid.set(k, [x, z]);
  };

  // mapped trees are real: only a building footprint / road / path can veto them, and they ignore the spacing rule
  const mappedGrid: Grid = new Map();
  for (const t of zone.trees) {
    if (xs.length >= max) break;
    if (!t || !Number.isFinite(t[0]) || !Number.isFinite(t[1])) continue;
    if (exclusion.blocked(t[0], t[1])) continue;
    xs.push(t[0]); zs.push(t[1]); ctx.push(2);
    mark(mappedGrid, t[0], t[1]);
  }

  // Areas in a canonical order so the result is independent of the order in the file. Where areas overlap, a point
  // belongs to the FIRST area containing it, so no spot is planted twice.
  const areas = zone.areas.filter((a) => (a.kind === 'forest' || a.kind === 'grass') && a.ring.length >= 3)
    .slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const boxes = areas.map((a) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of a.ring) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1]; }
    return { minX, maxX, minZ, maxZ };
  });
  for (let ai = 0; ai < areas.length; ai++) {
    if (xs.length >= max) break;
    const a = areas[ai], box = boxes[ai];
    const forest = a.kind === 'forest';
    const area = Math.abs(signedArea(a.ring));
    const want = Math.min(forest ? opts.maxPerForest : opts.maxPerGrass, Math.floor(area / Math.max(1, forest ? opts.forestArea : opts.grassArea)));
    if (!(want > 0) || !Number.isFinite(box.minX + box.maxX + box.minZ + box.maxZ)) continue;
    const rnd = mulberry32(hashId(a.id) ^ hashId(zone.id) ^ ((opts.seed ?? 0) * 0x9e3779b1));
    // Whether a candidate is accepted depends only on the zone and on EARLIER candidates of the same area, never on
    // the density: a smaller `want` therefore yields a prefix of the same sequence (phone trees are a subset of
    // laptop trees). Spacing is enforced against mapped trees and within the area.
    const grid: Grid = new Map();
    let placed = 0;
    for (let tries = 0; tries < 6000 && placed < want && xs.length < max; tries++) {
      const x = box.minX + rnd() * (box.maxX - box.minX), z = box.minZ + rnd() * (box.maxZ - box.minZ);
      if (!pointInRing(x, z, a.ring) || exclusion.blocked(x, z) || !free(mappedGrid, x, z) || !free(grid, x, z)) continue;
      let earlier = false;
      for (let k = 0; k < ai && !earlier; k++) {
        const b = boxes[k];
        earlier = x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && pointInRing(x, z, areas[k].ring);
      }
      if (earlier) continue;
      xs.push(x); zs.push(z); ctx.push(forest ? 0 : 1);
      mark(grid, x, z);
      placed++;
    }
  }

  const n = xs.length;
  const set: TreeSet = {
    count: n, position: new Float32Array(n * 3), height: new Float32Array(n), spread: new Float32Array(n), yaw: new Float32Array(n),
    species: new Uint8Array(n), rand: new Float32Array(n), mapped: new Uint8Array(n),
  };
  const groundAt = opts.groundAt;
  for (let i = 0; i < n; i++) {
    const x = xs[i], z = zs[i];
    const ix = Math.round(x * 10), iz = Math.round(z * 10);
    const r0 = hash01(ix, iz, 1), r1 = hash01(ix, iz, 2), r2 = hash01(ix, iz, 3), r3 = hash01(ix, iz, 4), r4 = hash01(ix, iz, 5);
    const sp = pickSpecies(x, z, ctx[i] === 0 ? 'forest' : ctx[i] === 1 ? 'grass' : 'mapped', r0, r1);
    const y = groundAt ? groundAt(x, z) : 0;
    set.position[i * 3] = x; set.position[i * 3 + 1] = Number.isFinite(y) ? y : 0; set.position[i * 3 + 2] = z;
    set.height[i] = SIZE[sp][0] + (SIZE[sp][1] - SIZE[sp][0]) * r2;
    set.spread[i] = 0.85 + r3 * 0.35;
    set.yaw[i] = r4 * Math.PI * 2;
    set.species[i] = sp;
    set.rand[i] = hash01(ix, iz, 6);
    set.mapped[i] = ctx[i] === 2 ? 1 : 0;
  }
  return set;
}

/** Tree indices per chunk key (128 m grid shared with the buildings). */
export function treesByChunk(set: TreeSet, size = CHUNK_SIZE): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (let i = 0; i < set.count; i++) {
    const k = chunkKeyAt(set.position[i * 3], set.position[i * 3 + 2], size);
    const l = out.get(k);
    if (l) l.push(i); else out.set(k, [i]);
  }
  return out;
}
