// three.js side of the terrain: one frustum-culled Mesh per tile, LOD picked per tile by camera distance.
// Geometry comes from the pure builder in tile.ts (through TerrainTileBuilder: Worker or time-sliced fallback);
// this file only owns BufferGeometries, meshes and the swap logic.
import * as THREE from 'three';
import type { Heightfield } from '../../../shared/terrain.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { buildTerrainTile, distanceToTile, extractTileHeights, selectLod, tileLayout, tileParams } from './tile.ts';
import type { TileColorMode, TileGeometryData, TileRect } from './tile.ts';
import { TerrainTileBuilder } from './tileBuilder.ts';
import type { MeshData } from './drape.ts';

export interface TerrainLodConfig {
  /** Heightfield cells per tile side (64 cells of 2.5 m = 160 m tiles). */
  tileCells: number;
  /** Node stride per LOD, finest first. */
  lodSteps: number[];
  /** Camera distance (m) at which LOD i hands over to LOD i + 1; one entry fewer than lodSteps. */
  lodDistances: number[];
}

/**
 * LOD budgets per quality preset (measured triangle counts for UCLA are in the header of index.ts).
 * Every preset draws the tiles right around the camera at stride 1, so the visible ground under the player is the
 * surface groundAt() / surfaceHeightAt() describe; a coarser nearest level (the phone preset used to start at
 * stride 2) leaves avatars, decals and building bases up to decimetres above or below the drawn ground.
 */
export const TERRAIN_LOD_PRESETS: Record<QualityPreset, TerrainLodConfig> = {
  phone: { tileCells: 64, lodSteps: [1, 2, 4, 8], lodDistances: [40, 130, 380] },
  laptop: { tileCells: 64, lodSteps: [1, 2, 4], lodDistances: [170, 460] },
  desktop: { tileCells: 64, lodSteps: [1, 2, 4], lodDistances: [300, 760] },
};

export interface TerrainMeshOptions extends Partial<TerrainLodConfig> {
  /** Picks a TERRAIN_LOD_PRESETS entry (default 'laptop'); explicit tileCells / lodSteps / lodDistances override it. */
  quality?: QualityPreset;
  /** Ground material from the integrator. Default: MeshLambertMaterial with vertexColors (owned and disposed here). */
  material?: THREE.Material;
  /** Vertex colours baked into the tiles (default 'natural', a multiplier for a ground texture). */
  colorMode?: TileColorMode;
  /** Metres per UV unit (default 8). */
  uvScale?: number;
  /** Shared builder (not disposed by the mesh). Default: a private one. */
  builder?: TerrainTileBuilder;
  /** false = build on the main thread even when Workers exist (ignored when `builder` is given). */
  useWorker?: boolean;
  /** Tile builds allowed in flight at once (default 4). */
  maxBuildsInFlight?: number;
  /** Fraction of a LOD distance used as hysteresis (default 0.12). */
  hysteresis?: number;
  receiveShadow?: boolean;
}

interface Tile {
  rect: TileRect;
  mesh: THREE.Mesh;
  lod: number;            // LOD currently displayed
  wanted: number;         // LOD the camera distance asks for
  pendingLod: number;     // LOD being built, or -1
  dist: number;           // last camera distance
  midY: number;
  geoms: Array<THREE.BufferGeometry | null>;
  tris: number[];         // triangles per built LOD (stats)
}

export interface TerrainMeshStats {
  tiles: number;
  /** Tiles currently displayed at each LOD. */
  tilesPerLod: number[];
  /** Triangles submitted if every tile were in view (skirts included). */
  triangles: number;
  pendingBuilds: number;
  builder: 'worker' | 'main';
}

/** BufferGeometry for a built tile, with bounds set from the builder's height range (no vertex scan). */
export function tileDataToGeometry(data: TileGeometryData, rect: { minX: number; maxX: number; minZ: number; maxZ: number }): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  if (data.colors) g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  g.setIndex(new THREE.BufferAttribute(data.indices, 1));
  const box = new THREE.Box3(new THREE.Vector3(rect.minX, data.bottomY, rect.minZ), new THREE.Vector3(rect.maxX, data.maxY, rect.maxZ));
  g.boundingBox = box;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return g;
}

/** BufferGeometry for the output of drapePolyline / drapeRing / buildPlinth / mergeMeshData. */
export function meshDataToGeometry(data: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  const n = data.positions.length / 3;
  g.setIndex(new THREE.BufferAttribute(n > 65535 ? data.indices : Uint16Array.from(data.indices), 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * Material settings for anything draped on the terrain (roads, paths, areas). The depth bias grows with distance
 * in world terms, which is exactly what is needed: far tiles are drawn at coarser LODs whose surface can sit a
 * few decimetres above the full-resolution ground the decals were draped on.
 */
export const DRAPE_MATERIAL_PARAMS = { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 } as const;

/** `count` finite, positive, ascending hand-over distances from whatever was passed (missing ones extrapolated x2.5). */
function sanitizeDistances(input: readonly number[], count: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const prev = i > 0 ? out[i - 1] : 0;
    let d = input[i];
    if (!(d > 0) || !Number.isFinite(d)) d = i > 0 ? prev * 2.5 : 150;
    out.push(d < prev ? prev : d);
  }
  return out;
}

export class TerrainMesh {
  /** Add this to the zone's scene. Children are the tile meshes (matrixAutoUpdate off, positions in zone space). */
  readonly group = new THREE.Group();
  readonly heightfield: Heightfield;
  readonly config: TerrainLodConfig;
  readonly material: THREE.Material;
  private readonly ownsMaterial: boolean;
  private readonly builder: TerrainTileBuilder;
  private readonly ownsBuilder: boolean;
  private readonly tiles: Tile[] = [];
  private readonly colorMode: TileColorMode;
  private readonly uvScale: number;
  private readonly maxInFlight: number;
  private readonly hysteresis: number;
  private inFlight = 0;
  private disposed = false;

  constructor(heightfield: Heightfield, opts: TerrainMeshOptions = {}) {
    this.heightfield = heightfield;
    const preset = TERRAIN_LOD_PRESETS[opts.quality ?? 'laptop'];
    const lodSteps = (opts.lodSteps && opts.lodSteps.length ? opts.lodSteps : preset.lodSteps).map((s) => (s >= 1 ? Math.floor(s) : 1));
    const lodDistances = sanitizeDistances(opts.lodDistances ?? preset.lodDistances, lodSteps.length - 1);
    const tileCells = opts.tileCells !== undefined && opts.tileCells >= 1 ? Math.floor(opts.tileCells) : preset.tileCells;
    this.config = { tileCells, lodSteps, lodDistances };
    this.colorMode = opts.colorMode ?? 'natural';
    this.uvScale = opts.uvScale !== undefined && opts.uvScale > 0 && Number.isFinite(opts.uvScale) ? opts.uvScale : 8;
    this.maxInFlight = Math.max(1, Math.floor(opts.maxBuildsInFlight ?? 4) || 1);
    this.hysteresis = opts.hysteresis !== undefined && opts.hysteresis >= 0 && opts.hysteresis < 1 ? opts.hysteresis : 0.12;
    this.ownsMaterial = !opts.material;
    this.material = opts.material ?? new THREE.MeshLambertMaterial({ vertexColors: this.colorMode !== 'none' });
    this.ownsBuilder = !opts.builder;
    this.builder = opts.builder ?? new TerrainTileBuilder({ worker: opts.useWorker });
    this.group.name = `terrain-${heightfield.meta.zone}`;
    this.group.matrixAutoUpdate = false;

    // Every tile gets its coarsest LOD synchronously (a few ms for the whole zone) so there is ground from the
    // first frame; finer levels stream in from update().
    const coarsest = lodSteps.length - 1;
    for (const rect of tileLayout(heightfield, this.config.tileCells).tiles) {
      const data = buildTerrainTile(extractTileHeights(heightfield, rect), this.paramsFor(rect, coarsest));
      const geom = tileDataToGeometry(data, rect);
      const mesh = new THREE.Mesh(geom, this.material);
      mesh.name = `terrain-tile-${rect.ix}-${rect.iz}`;
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = opts.receiveShadow ?? true;
      const geoms: Array<THREE.BufferGeometry | null> = lodSteps.map(() => null);
      geoms[coarsest] = geom;
      const tris = lodSteps.map(() => 0);
      tris[coarsest] = data.indices.length / 3;
      this.tiles.push({ rect, mesh, lod: coarsest, wanted: coarsest, pendingLod: -1, dist: Infinity, midY: (data.minY + data.maxY) / 2, geoms, tris });
      this.group.add(mesh);
    }
  }

  /**
   * Re-evaluate LODs for a camera position (zone space). Cheap and allocation-free: call it every frame or every
   * few frames. Finer/coarser geometry is requested from the builder (nearest tiles first) and swapped in when ready.
   */
  update(camera: { x: number; y: number; z: number }): void {
    if (this.disposed) return;
    const { lodDistances } = this.config;
    const tiles = this.tiles;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      t.dist = distanceToTile(t.rect, camera.x, camera.y, camera.z, t.midY);
      t.wanted = selectLod(t.dist, lodDistances, t.lod, this.hysteresis);
      if (t.wanted !== t.lod && t.geoms[t.wanted]) this.show(t, t.wanted);
    }
    while (this.inFlight < this.maxInFlight) {
      let best: Tile | null = null;
      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        if (t.wanted === t.lod || t.pendingLod >= 0) continue;
        if (!best || t.dist < best.dist) best = t;
      }
      if (!best) break;
      this.request(best, best.wanted);
    }
  }

  /**
   * Change the hand-over distances at runtime (e.g. adaptive quality). Missing entries keep their current value;
   * the result is forced finite, positive and ascending. Takes effect on the next update().
   */
  setLodDistances(distances: readonly number[]): void {
    const cur = this.config.lodDistances;
    const next = sanitizeDistances(distances.map((d, i) => (d > 0 && Number.isFinite(d) ? d : cur[i])).concat(cur.slice(distances.length)), cur.length);
    for (let i = 0; i < cur.length; i++) cur[i] = next[i];
  }

  /** True when no tile is waiting for geometry (after an update() at the current camera position). */
  get settled(): boolean {
    if (this.disposed) return true;
    if (this.inFlight > 0) return false;
    for (const t of this.tiles) if (t.wanted !== t.lod) return false;
    return true;
  }

  stats(): TerrainMeshStats {
    const tilesPerLod = this.config.lodSteps.map(() => 0);
    let triangles = 0;
    for (const t of this.tiles) { tilesPerLod[t.lod]++; triangles += t.tris[t.lod]; }
    return { tiles: this.tiles.length, tilesPerLod, triangles, pendingBuilds: this.inFlight, builder: this.builder.mode };
  }

  dispose(): void {
    this.disposed = true;
    for (const t of this.tiles) {
      for (const g of t.geoms) g?.dispose();
      t.geoms.fill(null);
      this.group.remove(t.mesh);
    }
    this.tiles.length = 0;
    this.group.removeFromParent();
    if (this.ownsMaterial) this.material.dispose();
    if (this.ownsBuilder) this.builder.dispose();
  }

  private paramsFor(rect: TileRect, lod: number) {
    return tileParams(this.heightfield, rect, this.config.lodSteps[lod], {
      lodSteps: this.config.lodSteps, colorMode: this.colorMode, uvScale: this.uvScale, lodIndex: lod,
      colorMinY: this.heightfield.meta.minY, colorMaxY: this.heightfield.meta.maxY,
    });
  }

  private request(t: Tile, lod: number): void {
    t.pendingLod = lod;
    this.inFlight++;
    this.builder.build(extractTileHeights(this.heightfield, t.rect), this.paramsFor(t.rect, lod)).then(
      (data) => {
        this.inFlight--;
        if (this.disposed) return;
        t.pendingLod = -1;
        if (t.geoms[lod]) return;
        if (t.wanted !== lod) return;        // the camera moved on while this was building: drop it
        t.geoms[lod] = tileDataToGeometry(data, t.rect);
        t.tris[lod] = data.indices.length / 3;
        this.show(t, lod);
      },
      () => { this.inFlight--; t.pendingLod = -1; },   // retried by a later update()
    );
  }

  /** Display a built LOD and free the previous one (the coarsest level is always kept as the fallback). */
  private show(t: Tile, lod: number): void {
    const geom = t.geoms[lod];
    if (!geom) return;
    const prev = t.lod;
    t.mesh.geometry = geom;
    t.lod = lod;
    const coarsest = this.config.lodSteps.length - 1;
    if (prev !== lod && prev !== coarsest) { t.geoms[prev]?.dispose(); t.geoms[prev] = null; }
  }
}
