// Terrain: the zone's bare-earth height field (tools/blender/procgen/terrain.py, from the USGS 3DEP
// lidar ground returns) and the helpers that put things on it.
//
// world/<zone>.terrain.json + .bin: a regular grid of heights (Int16 centimetres above h0, rows of
// constant z, x fastest). The surface is the grid split into triangles along the (i, j) -> (i+1, j+1)
// diagonal; heightAt() interpolates on exactly those triangles, and drape() cuts flat layers (roads,
// paths) along the same grid lines and diagonals, so everything drawn on the ground lies exactly in
// the terrain's planes. A zone without a terrain file is flat (Terrain.flat()).

import type { XZ, ZoneId } from '../../../shared/types.ts';
import { fillGroundUnderModels } from './groundFill.ts';
import { gradeTerrainForStairs, skipFlightsOnRamps, type StairsFile } from './stairs.ts';
import { courtStairs, levelCourtPads, openFencesForFlights, terraceStairs, planCourtPads, type CourtPad, type SiteFeature, type Way } from './courts.ts';
import { landmarkRampRects } from './stairSkips.ts';
import { levelLandmarkAprons } from './apron.ts';
import { loadZoneLandmarkData } from './landmarks.ts';
import type { GroundTileSet } from './groundTiles.ts';

export interface TerrainMeta {
  zone: string;
  file: string;
  cell: number;
  x0: number; z0: number;
  nx: number; nz: number;
  /** Elevation (NAVD88 m) of y = 0. */
  h0: number;
  scale: number;
  /** Ground height each building stands on (its models' and footprints' y = 0), by OSM id. */
  bases: Record<string, number>;
  accuracy?: Record<string, number>;
}

/** world/<zone>.ground.json: an image covering the game-frame rectangle x0..x0+w, z0..z0+h (row 0 at z0). */
export interface GroundImage {
  file: string; x0: number; z0: number; w: number; h: number; source?: string;
  /** Lawn cells (white) over the same rectangle, for grass instances (grass.ts). */
  lawn?: { file: string; cell: number; px: [number, number] };
  /**
   * Surface classes (ground_texture.py surface_classes): `sdf` RGB = signed distance to the edge of
   * asphalt / paving / lawn (0.5 = edge, +-sdfClip m, positive inside), planting where none is
   * inside; `colours` = 2x2 atlas of each class's smooth colour field (asphalt, paving / lawn, planting).
   */
  classes?: { names: string[]; sdf: string; sdfClip: number; colours: string };
  /** Planting surfaces per 1 m cell (value = index x 40 into `surfaces`), ground_classes.py. */
  planting?: { file: string; cell: number; surfaces: string[] };
  /** `classes.sdf` and the paving index cut into map tiles (ground_tiles.py), downloaded nearest first: world/groundTiles.ts. */
  tiles?: GroundTileSet;
}

export class Terrain {
  readonly flat: boolean;
  /** Ground colour image laid over the terrain (replaces the OSM land-use, road and path layers). */
  ground: GroundImage | null = null;
  /** Outdoor stairs (world/<zone>.stairs.json) the ground was graded to; Stairs builds these exact flights. */
  stairs: StairsFile | null = null;
  /** Tennis court pads the ground was levelled for (world/courts.ts); their steps are in `stairs`. */
  courts: CourtPad[] = [];
  readonly cell: number;
  readonly x0: number; readonly z0: number;
  readonly nx: number; readonly nz: number;
  private bases: Record<string, number>;

  constructor(readonly meta: TerrainMeta | null, private h: Float32Array | null) {
    this.flat = !meta || !h;
    this.cell = meta?.cell ?? 1;
    this.x0 = meta?.x0 ?? 0; this.z0 = meta?.z0 ?? 0;
    this.nx = meta?.nx ?? 1; this.nz = meta?.nz ?? 1;
    this.bases = meta?.bases ?? {};
  }

  static flat(): Terrain { return new Terrain(null, null); }

  /** Seat a building at `y` whatever the ground under its footprint (the Rose Bowl model stands on its levelled pad, over a sunk bowl). */
  setBase(id: string, y: number): void { this.bases[id] = Math.round(y * 100) / 100; }

  get x1(): number { return this.x0 + (this.nx - 1) * this.cell; }
  get z1(): number { return this.z0 + (this.nz - 1) * this.cell; }

  /** Height of grid node (i, j), clamped to the grid. */
  node(i: number, j: number): number {
    if (!this.h) return 0;
    i = i < 0 ? 0 : i >= this.nx ? this.nx - 1 : i;
    j = j < 0 ? 0 : j >= this.nz ? this.nz - 1 : j;
    return this.h[j * this.nx + i];
  }

  /** Ground height at (x, z): the terrain triangle under the point; outside the grid, the edge. */
  heightAt(x: number, z: number): number {
    if (!this.h) return 0;
    const c = this.cell;
    let fx = (x - this.x0) / c, fz = (z - this.z0) / c;
    fx = fx < 0 ? 0 : fx > this.nx - 1 ? this.nx - 1 : fx;
    fz = fz < 0 ? 0 : fz > this.nz - 1 ? this.nz - 1 : fz;
    let i = Math.floor(fx), j = Math.floor(fz);
    if (i >= this.nx - 1) i = this.nx - 2;
    if (j >= this.nz - 1) j = this.nz - 2;
    return this.tri(i, j, fx - i, fz - j);
  }

  /** Height inside cell (i, j) at local (u, v) in [0, 1]. */
  private tri(i: number, j: number, u: number, v: number): number {
    const h = this.h!, nx = this.nx, k = j * nx + i;
    const h00 = h[k], h10 = h[k + 1], h01 = h[k + nx], h11 = h[k + nx + 1];
    return u >= v ? h00 + u * (h10 - h00) + v * (h11 - h10) : h00 + v * (h01 - h00) + u * (h11 - h01);
  }

  /** Smooth unit normal at (x, z) (central differences over one cell), written to out. */
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void {
    if (!this.h) { out.x = 0; out.y = 1; out.z = 0; return; }
    const c = this.cell;
    const dx = (this.heightAt(x + c, z) - this.heightAt(x - c, z)) / (2 * c);
    const dz = (this.heightAt(x, z + c) - this.heightAt(x, z - c)) / (2 * c);
    const l = Math.hypot(dx, 1, dz);
    out.x = -dx / l; out.y = 1 / l; out.z = -dz / l;
  }

  /** The ground a building stands on (its y = 0): from the terrain file, else the terrain at `at`. */
  baseOf(buildingId: string, at?: XZ): number {
    const b = this.bases[buildingId];
    if (b !== undefined) return b;
    return at ? this.heightAt(at[0], at[1]) : 0;
  }

  /** Lowest ground along a ring's edges (sampled every cell). */
  minAlong(ring: XZ[]): number {
    let m = Infinity;
    for (let k = 0, n = ring.length; k < n; k++) {
      const a = ring[k], b = ring[(k + 1) % n];
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / this.cell));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        m = Math.min(m, this.heightAt(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
      }
    }
    return m;
  }

  /**
   * Cut flat triangles (xz: 6 numbers per triangle) along the terrain's grid lines and diagonals and
   * lift them onto it. emit(x, y, z) receives the output triangles' corners, three per triangle.
   */
  drape(xz: ArrayLike<number>, emit: (x: number, y: number, z: number, tri: number) => void): void {
    const c = this.cell, x0 = this.x0, z0 = this.z0;
    for (let t = 0, nt = Math.floor(xz.length / 6); t < nt; t++) {
      const o = t * 6;
      const tri = [xz[o], xz[o + 1], xz[o + 2], xz[o + 3], xz[o + 4], xz[o + 5]];
      if (this.flat) { for (let k = 0; k < 3; k++) emit(tri[k * 2], 0, tri[k * 2 + 1], t); continue; }
      const minX = Math.min(tri[0], tri[2], tri[4]), maxX = Math.max(tri[0], tri[2], tri[4]);
      const minZ = Math.min(tri[1], tri[3], tri[5]), maxZ = Math.max(tri[1], tri[3], tri[5]);
      const i0 = Math.max(0, Math.floor((minX - x0) / c)), i1 = Math.min(this.nx - 2, Math.floor((maxX - x0) / c));
      const j0 = Math.max(0, Math.floor((minZ - z0) / c)), j1 = Math.min(this.nz - 2, Math.floor((maxZ - z0) / c));
      for (let i = i0; i <= i1; i++) {
        const xa = x0 + i * c, xb = xa + c;
        let strip = tri as number[];
        if (i > i0 || minX < xa) strip = clip(strip, 1, 0, -xa);
        if (i < i1 || maxX > xb) strip = clip(strip, -1, 0, xb);
        if (strip.length < 6) continue;
        for (let j = j0; j <= j1; j++) {
          const za = z0 + j * c, zb = za + c;
          let cellP = strip;
          if (j > j0 || minZ < za) cellP = clip(cellP, 0, 1, -za);
          if (j < j1 || maxZ > zb) cellP = clip(cellP, 0, -1, zb);
          if (cellP.length < 6) continue;
          // the two triangles of the cell: u >= v (x - xa >= z - za) and u <= v
          for (const s of [1, -1]) {
            const piece = clip(cellP, s, -s, s * (za - xa));
            if (piece.length < 6) continue;
            for (let k = 2; k + 3 < piece.length; k += 2) {   // fan
              this.emitCorner(piece[0], piece[1], i, j, xa, za, emit, t);
              this.emitCorner(piece[k], piece[k + 1], i, j, xa, za, emit, t);
              this.emitCorner(piece[k + 2], piece[k + 3], i, j, xa, za, emit, t);
            }
          }
        }
      }
    }
  }

  private emitCorner(x: number, z: number, i: number, j: number, xa: number, za: number, emit: (x: number, y: number, z: number, tri: number) => void, t: number): void {
    const u = Math.min(1, Math.max(0, (x - xa) / this.cell)), v = Math.min(1, Math.max(0, (z - za) / this.cell));
    emit(x, this.tri(i, j, u, v), z, t);
  }
}

/** Keep the part of convex polygon `p` (flat x, z pairs) where a*x + b*z + c >= 0. */
function clip(p: number[], a: number, b: number, c: number): number[] {
  const out: number[] = [];
  const n = p.length / 2;
  for (let k = 0; k < n; k++) {
    const ax = p[k * 2], az = p[k * 2 + 1];
    const bx = p[((k + 1) % n) * 2], bz = p[((k + 1) % n) * 2 + 1];
    const da = a * ax + b * az + c, db = a * bx + b * bz + c;
    if (da >= 0) out.push(ax, az);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push(ax + (bx - ax) * t, az + (bz - az) * t);
    }
  }
  return out;
}

const cache = new Map<string, Promise<Terrain>>();

/**
 * Load world/<zone>.terrain.json (+ .bin); a missing or broken file gives a flat terrain. `ways`: the zone's paths and
 * roads, `blocked` where a building stands (the tennis courts' gates open towards the nearest way, never into a building:
 * world/courts.ts). Cached per zone: the first call's ways count.
 */
export function loadTerrain(zone: string, ways: ReadonlyArray<Way> = [], blocked?: (x: number, z: number) => boolean): Promise<Terrain> {
  let p = cache.get(zone);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(`world/${zone}.terrain.json`, { cache: 'no-cache' });
        if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return Terrain.flat();
        const meta = (await res.json()) as TerrainMeta;
        const bin = await fetch(`world/${meta.file}`, { cache: 'no-cache' });
        if (!bin.ok) throw new Error(`world/${meta.file}: HTTP ${bin.status}`);
        const raw = new Int16Array(await bin.arrayBuffer());
        if (raw.length !== meta.nx * meta.nz) throw new Error(`world/${meta.file}: ${raw.length} heights, expected ${meta.nx * meta.nz}`);
        const h = new Float32Array(raw.length);
        for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
        const t = new Terrain(meta, h);
        // (the zone's landmarks complete first: world/landmarks.ts loadZoneLandmarkData; a no-op after world/loader.ts loadZone)
        await loadZoneLandmarkData(zone as ZoneId);
        // level ground under the landmark models that ask for it (their manifest's apron: world/apron.ts), first of all
        // (the stairs are graded on the levelled ground; a flight ending at an apron's edge — the steps on Bruin Walk, 2 m
        // from Pauley's plaza — may pull the nodes beside it back to the lidar ground, a few cm: still under the paving)
        for (const a of levelLandmarkAprons(zone, h, meta, meta.bases ?? {})) console.info(`[terrain] ${zone}: apron of ${a.slug} levelled at ${a.level} (${a.moved} of ${a.inside} nodes moved, ${a.lowered} lowered beside it; max -${a.maxDrop.toFixed(2)} / +${a.maxRise.toFixed(2)} m)`);
        // landmark models whose walls reach below the ground around them: no flat pad (and no trench along the walls)
        fillGroundUnderModels(zone, h, meta);
        // tennis courts: level pads with a walk round the fence and cut / fill slopes beyond (world/courts.ts), before
        // the stairs are graded (their own steps are graded with the others below)
        const cr = await fetch(`world/${zone}.sites.json`, { cache: 'no-cache' }).catch(() => null);
        if (cr?.ok && !(cr.headers.get('content-type') ?? '').includes('text/html')) {
          const { features } = (await cr.json()) as { features: SiteFeature[] };
          t.courts = planCourtPads(features, (x, z) => t.heightAt(x, z), ways, blocked);
          const moved = levelCourtPads(t.courts, h, meta);
          if (t.courts.length) console.info(`[terrain] ${zone}: ${t.courts.length} tennis court pads levelled (${moved} nodes moved)`);
        }
        // the ground fitted to the outdoor stairs (stairs.ts), before anything is placed on it
        const sr = await fetch(`world/${zone}.stairs.json`, { cache: 'no-cache' }).catch(() => null);
        if (sr?.ok && !(sr.headers.get('content-type') ?? '').includes('text/html')) {
          const file = (await sr.json()) as StairsFile;
          // flights a landmark model builds itself (Janss Steps, porch steps) are left to it: not graded, not built
          skipFlightsOnRamps(file, landmarkRampRects(zone));
          // the tennis courts' steps (world/courts.ts), in the same shape: graded, built and walked like every flight
          file.stairs.push(...courtStairs(t.courts, (x, z) => t.heightAt(x, z)), ...terraceStairs(t.courts));
          // (and an opening in a court's fence wherever a flight runs into it: a mapped one, the steps between terraces)
          openFencesForFlights(t.courts, file.stairs.flatMap((st) => st.flights));
          const snapped = gradeTerrainForStairs(file, h, meta, (x, z) => t.heightAt(x, z));
          t.stairs = file;
          if (snapped) console.info(`[terrain] ${zone}: ${snapped} stair flights had an end off the ground; snapped to it`);
        }
        // ground colours from the aerial photo (tools/blender/procgen/ground_texture.py), optional
        const gr = await fetch(`world/${zone}.ground.json`, { cache: 'no-cache' }).catch(() => null);
        if (gr?.ok && !(gr.headers.get('content-type') ?? '').includes('text/html')) {
          const g = (await gr.json()) as GroundImage;
          t.ground = { ...g, file: `world/${g.file}` };
        }
        return t;
      } catch (err) {
        console.warn(`[terrain] ${zone}: using flat ground`, err);
        return Terrain.flat();
      }
    })();
    cache.set(zone, p);
  }
  return p;
}
