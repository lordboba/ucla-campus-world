// ChunkManager: streams building chunks around the camera with three LODs, hysteresis, a per-frame time budget and
// dithered cross-fades. three.js side of the stream module; all decisions are made by the pure helpers
// (chunks.ts, lod.ts, scheduler.ts) and all geometry by geometry.ts (in a worker when possible).
import * as THREE from 'three';
import type { Building, BuildingGround, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { SeatOptions } from '../terrain/seat.ts';
import { assignBuildings, distanceToChunk, type ChunkInfo } from './chunks.ts';
import { FadePool, type FadeMaterial } from './fade.ts';
import { buildingExtent, entranceGroundHeights, type BuildLod, type ChunkBuildParams, type ChunkGeometry } from './geometry.ts';
import { createGeometrySource, isCancelledJob, type GeometryJob, type GeometrySource } from './geometrySource.ts';
import { LOD_UNLOADED, loadPriority, selectLod, type Lod, type LodDistances } from './lod.ts';
import { BudgetScheduler } from './scheduler.ts';

/** What the manager needs from materials/CampusMaterials (which satisfies this structurally). */
export interface StreamMaterials {
  /** Material for LOD 0 / 1 meshes: must understand the campus vertex format (materials/facade.ts). */
  building: THREE.Material;
  /** Optional: average linear colour per tile for LOD 2 (CampusMaterials.pixels.avgColor). */
  pixels?: { avgColor: ArrayLike<number> };
}

export interface ChunkManagerOptions {
  zone: Pick<Zone, 'buildings'>;
  /** TerrainFile.buildingGround (terrain.buildingGround); omit for flat ground at y = 0. */
  buildingGround?: Readonly<Record<string, BuildingGround>> | null;
  materials: StreamMaterials;
  /** QualitySettings.buildingLodDistances. */
  lodDistances: LodDistances;
  /** Picks the defaults of `budgetMs` and `fadeMs` only. Default 'laptop'. */
  preset?: QualityPreset;
  /** Building ids drawn by dedicated landmark models: never streamed. */
  exclude?: Iterable<string> | null;
  /** Geometry provider. Default: createGeometrySource() (worker pool, main-thread fallback); owned and disposed by the manager. */
  source?: GeometrySource;
  /** Main-thread time per frame for uploads / swaps (and builds without workers), ms. Default 1.5 phone, 2.5 otherwise. */
  budgetMs?: number;
  /** Cross-fade duration, ms. 0 = hard swap (hysteresis only). Default 0 on phone, 350 otherwise. */
  fadeMs?: number;
  /** Hysteresis band as a fraction of each LOD distance (default 0.12). */
  hysteresis?: number;
  /** Terrain seating policy: MUST match collision / interiors (see buildingPrisms). */
  seat?: SeatOptions;
  /**
   * terrain.groundAt. When given, door meshes are placed at the terrain height just outside each entrance (clamped
   * to [lowest ground, floor level]) instead of always at floor level. Sampled once in the constructor.
   */
  groundAt?: (x: number, z: number) => number;
  /** Extra builder parameters (lod1Windows, doors, bakeAO). */
  build?: Omit<ChunkBuildParams, 'seat' | 'tileAvg' | 'entranceY'>;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface ChunkManagerStats {
  chunks: number;
  /** Chunks currently showing LOD 0 / 1 / 2. */
  shown: [number, number, number];
  /** Triangles of the meshes currently in the scene graph, per LOD (before frustum culling; fading meshes included). */
  triangles: [number, number, number];
  meshes: number;
  fading: number;
  /** Geometry builds requested and not yet delivered. */
  pendingBuilds: number;
  /** Uploads / swaps waiting for frame budget. */
  queuedJobs: number;
  builds: number;
  buildErrors: number;
  /** Largest estimated main-thread cost spent in one frame, ms, and the budget. */
  maxSpentMs: number;
  budgetMs: number;
  mode: 'workers' | 'main-thread';
  fadeMaterials: number;
}

interface Shown { mesh: THREE.Mesh; lod: BuildLod; triangles: number; fade: FadeMaterial | null; keepGeometry: boolean; }
interface Fade { st: ChunkState; incoming: Shown | null; outgoing: Shown | null; t: number; }

interface ChunkState {
  info: ChunkInfo;
  buildings: Building[];
  ground: Record<string, BuildingGround>;
  /** Builder parameters of this chunk (shared ones + its entrance heights). */
  params: ChunkBuildParams;
  minY: number; maxY: number;
  centerX: number; centerZ: number;
  /** LOD the chunk should have (hysteresis applied). */
  want: Lod;
  shown: Shown | null;
  job: GeometryJob | null;
  jobLod: Lod;
  /** Scheduler handle of a queued upload / sync build, 0 = none. */
  sched: number;
  schedLod: Lod;
  /** LOD 2 geometry is tiny and needed again whenever the camera leaves: kept once built. */
  lod2: THREE.BufferGeometry | null;
  lod2Triangles: number;
  fade: Fade | null;
  score: number;
}

const FLAT_PARAMS: THREE.MeshLambertMaterialParameters = { vertexColors: true };

/** Estimated main-thread cost of turning a ChunkGeometry into a mesh (ms): attribute wrapping + first-draw upload. */
export function uploadCostMs(vertexCount: number): number { return 0.15 + vertexCount * 0.00006; }
/** Estimated cost of a synchronous build (ms) from the number of footprint vertices. */
export function buildCostMs(footprintVertices: number, lod: BuildLod): number {
  return 0.2 + footprintVertices * (lod === 0 ? 0.02 : lod === 1 ? 0.01 : 0.004);
}

export class ChunkManager {
  /** Add this to the zone scene. Geometry is in zone coordinates; leave the group at the origin. */
  readonly group = new THREE.Group();
  readonly budgetMs: number;
  readonly fadeMs: number;

  private readonly states: ChunkState[] = [];
  private readonly byKey = new Map<string, ChunkState>();
  private readonly source: GeometrySource;
  private readonly scheduler = new BudgetScheduler();
  private readonly fades: Fade[] = [];
  private readonly flatMaterial: THREE.MeshLambertMaterial;
  private readonly fadeBuilding: FadePool;
  private readonly fadeFlat: FadePool;
  private readonly params: ChunkBuildParams;
  private readonly hysteresis: number;
  private distances: [number, number, number];
  private readonly opts: ChunkManagerOptions;
  private frame = 0;
  private pendingBuilds = 0;
  private builds = 0;
  private buildErrors = 0;
  private disposed = false;
  private readonly camPos = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();

  constructor(opts: ChunkManagerOptions) {
    this.opts = opts;
    const preset = opts.preset ?? 'laptop';
    this.budgetMs = opts.budgetMs ?? (preset === 'phone' ? 1.5 : 2.5);
    this.fadeMs = opts.fadeMs ?? (preset === 'phone' ? 0 : 350);
    this.hysteresis = opts.hysteresis ?? 0.12;
    this.distances = sanitiseDistances(opts.lodDistances);
    this.source = opts.source ?? createGeometrySource();
    this.params = { ...(opts.build ?? {}), seat: opts.seat, tileAvg: opts.materials.pixels ? Array.from(opts.materials.pixels.avgColor) : undefined };
    this.group.name = 'stream-buildings';
    this.group.matrixAutoUpdate = false;
    this.flatMaterial = new THREE.MeshLambertMaterial(FLAT_PARAMS);
    this.flatMaterial.name = 'stream-lod2';
    this.fadeBuilding = new FadePool(opts.materials.building);
    this.fadeFlat = new FadePool(this.flatMaterial);

    const exclude = opts.exclude ? new Set(opts.exclude) : null;
    const ground = opts.buildingGround ?? {};
    for (const info of assignBuildings(opts.zone.buildings, exclude).values()) {
      const buildings = info.buildings.map((i) => opts.zone.buildings[i]);
      const sub: Record<string, BuildingGround> = {};
      let minY = Infinity, maxY = -Infinity;
      for (const b of buildings) {
        if (Object.prototype.hasOwnProperty.call(ground, b.id)) sub[b.id] = ground[b.id];
        const e = buildingExtent(b, ground, opts.seat);
        const lo = e.y0 - e.plinthHeight, hi = e.y1 + 6;
        if (Number.isFinite(lo) && lo < minY) minY = lo;
        if (Number.isFinite(hi) && hi > maxY) maxY = hi;
      }
      if (!Number.isFinite(minY)) { minY = 0; maxY = 0; }
      const st: ChunkState = {
        info, buildings, ground: sub, minY, maxY,
        params: opts.groundAt ? { ...this.params, entranceY: entranceGroundHeights(buildings, opts.groundAt) } : this.params, centerX: (info.minX + info.maxX) / 2, centerZ: (info.minZ + info.maxZ) / 2,
        want: LOD_UNLOADED, shown: null, job: null, jobLod: LOD_UNLOADED, sched: 0, schedLod: LOD_UNLOADED,
        lod2: null, lod2Triangles: 0, fade: null, score: 0,
      };
      this.states.push(st);
      this.byKey.set(info.key, st);
    }
  }

  /** Change the LOD distances (quality change). Takes effect on the next update(). */
  setLodDistances(d: LodDistances): void { this.distances = sanitiseDistances(d); }

  /** LOD currently displayed for the chunk with this key ('cx,cz'), -1 when nothing is shown. */
  shownLod(key: string): Lod { return this.byKey.get(key)?.shown?.lod ?? LOD_UNLOADED; }

  /** True when every chunk shows the LOD it should and no fade is running (screenshots, loading screens). */
  get settled(): boolean {
    if (this.fades.length || this.pendingBuilds || this.scheduler.length) return false;
    for (const st of this.states) if ((st.shown?.lod ?? LOD_UNLOADED) !== st.want) return false;
    return true;
  }

  /**
   * Call once per frame with the active camera. `dt` in seconds. Allocation-free in the steady state.
   * Order: LOD decisions -> geometry requests -> budgeted uploads -> fades.
   */
  update(camera: THREE.Camera, dt: number): void {
    if (this.disposed) return;
    this.frame++;
    const p = camera.getWorldPosition(this.camPos), d = camera.getWorldDirection(this.camDir);
    const fl = Math.hypot(d.x, d.z);
    const fx = fl > 1e-4 ? d.x / fl : 0, fz = fl > 1e-4 ? d.z / fl : 0;
    const reprioritise = this.frame % 8 === 0;
    // a camera without a finite position (uninitialised / broken matrix) must not count as "inside every chunk":
    // keep the current targets, only finish the work already under way
    const n = Number.isFinite(p.x + p.y + p.z) ? this.states.length : 0;
    for (let i = 0; i < n; i++) {
      const st = this.states[i];
      const dh = distanceToChunk(st.info, p.x, p.z);
      const dy = p.y > st.maxY ? p.y - st.maxY : p.y < st.minY ? st.minY - p.y : 0;
      const dist = dy > 0 ? Math.hypot(dh, dy) : dh;
      const want = selectLod(dist, st.want, this.distances, this.hysteresis);
      const changed = want !== st.want;
      if (changed || reprioritise) {
        const tx = st.centerX - p.x, tz = st.centerZ - p.z, tl = Math.hypot(tx, tz);
        st.score = loadPriority(dist, tl > 1e-3 && fl > 1e-4 ? (tx * fx + tz * fz) / tl : 1);
        if (!changed) {
          if (st.job) st.job.setPriority(st.score);
          if (st.sched) this.scheduler.setPriority(st.sched, st.score);
        }
      }
      if (changed) { st.want = want; this.retarget(st); }
    }
    this.scheduler.pump(this.budgetMs);
    if (this.fades.length) this.advanceFades(dt);
  }

  // ---------------------------------------------------------------------------------------------- targeting
  private cancelWork(st: ChunkState): void {
    if (st.job) { st.job.cancel(); st.job = null; st.jobLod = LOD_UNLOADED; this.pendingBuilds--; }
    if (st.sched) { this.scheduler.cancel(st.sched); st.sched = 0; st.schedLod = LOD_UNLOADED; }
  }

  private retarget(st: ChunkState): void {
    const want = st.want;
    if ((st.job && st.jobLod !== want) || (st.sched && st.schedLod !== want)) this.cancelWork(st);
    if (st.job || st.sched) return; // already on its way
    if ((st.shown?.lod ?? LOD_UNLOADED) === want) return;
    if (want === LOD_UNLOADED) { this.swap(st, null); return; }
    if (want === 2 && st.lod2) {
      const geometry = st.lod2, triangles = st.lod2Triangles;
      st.schedLod = 2;
      st.sched = this.scheduler.add({ priority: st.score, cost: 0.1, run: () => { st.sched = 0; this.swap(st, this.makeShown(st, 2, geometry, triangles)); } });
      return;
    }
    const lod = want as BuildLod;
    const req = { buildings: st.buildings, ground: st.ground, lod, params: st.params };
    if (this.source.buildSync) {
      // no workers: the build itself is paid from the frame budget
      let verts = 0;
      for (const b of st.buildings) verts += b.footprint.length;
      const sync = this.source.buildSync.bind(this.source);
      st.schedLod = lod;
      st.sched = this.scheduler.add({
        priority: st.score, cost: buildCostMs(verts, lod) + uploadCostMs(verts * (lod === 0 ? 14 : lod === 1 ? 9 : 5)),
        run: () => {
          st.sched = 0;
          this.builds++;
          let g: ChunkGeometry;
          try { g = sync(req); } catch { this.buildErrors++; this.swap(st, null, lod); return; }
          this.present(st, lod, g);
        },
      });
      return;
    }
    const job = this.source.build(req, st.score);
    st.job = job; st.jobLod = lod;
    this.pendingBuilds++;
    job.promise.then((g) => {
      if (st.job !== job) return; // superseded
      st.job = null; st.jobLod = LOD_UNLOADED; this.pendingBuilds--;
      this.builds++;
      if (this.disposed || st.want !== lod) return;
      st.schedLod = lod;
      st.sched = this.scheduler.add({ priority: st.score, cost: uploadCostMs(g.vertexCount), run: () => { st.sched = 0; this.present(st, lod, g); } });
    }, (err) => {
      if (st.job !== job) return;
      st.job = null; st.jobLod = LOD_UNLOADED; this.pendingBuilds--;
      if (isCancelledJob(err) || this.disposed) return;
      this.buildErrors++;
      console.warn('[stream] chunk build failed', st.info.key, err);
      if (st.want === lod) this.swap(st, null, lod); // show nothing rather than retry a failing build every frame
    });
  }

  // ---------------------------------------------------------------------------------------------- meshes
  private present(st: ChunkState, lod: BuildLod, g: ChunkGeometry): void {
    if (this.disposed || st.want !== lod) return;
    if (!g.triangleCount) { this.swap(st, null, lod); return; }
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(new THREE.BufferAttribute(g.index, 1));
    geometry.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3));
    if (lod === 2) {
      geometry.setAttribute('color', new THREE.BufferAttribute(g.color as Float32Array, 3));
    } else {
      geometry.setAttribute('aUv', new THREE.BufferAttribute(g.aUv as Float32Array, 4));
      geometry.setAttribute('aSurf', new THREE.BufferAttribute(g.aSurf as Float32Array, 3));
      geometry.setAttribute('aTint', new THREE.BufferAttribute(g.aTint as Float32Array, 3));
      geometry.setAttribute('aWinA', new THREE.BufferAttribute(g.aWinA as Float32Array, 4));
      geometry.setAttribute('aWinB', new THREE.BufferAttribute(g.aWinB as Float32Array, 4));
    }
    const b = g.bounds;
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    if (lod === 2) { st.lod2 = geometry; st.lod2Triangles = g.triangleCount; }
    this.swap(st, this.makeShown(st, lod, geometry, g.triangleCount));
  }

  private makeShown(st: ChunkState, lod: BuildLod, geometry: THREE.BufferGeometry, triangles: number): Shown {
    const mesh = new THREE.Mesh(geometry, lod === 2 ? this.flatMaterial : this.opts.materials.building);
    mesh.name = `stream:${st.info.key}:lod${lod}`;
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = lod !== 2 && !!this.opts.castShadow;
    mesh.receiveShadow = !!this.opts.receiveShadow;
    return { mesh, lod, triangles, fade: null, keepGeometry: lod === 2 };
  }

  /** Replace what the chunk shows (null = nothing), cross-fading when enabled. `emptyLod`: the LOD is legitimately empty. */
  private swap(st: ChunkState, next: Shown | null, emptyLod?: BuildLod): void {
    if (st.fade) this.finishFade(st.fade);
    const prev = st.shown;
    st.shown = next;
    if (next) this.group.add(next.mesh);
    else if (emptyLod !== undefined) {
      // nothing to draw at this LOD (e.g. only sheds, dropped at LOD 2): remember it as shown with an empty marker mesh
      const marker = new THREE.Mesh(EMPTY_GEOMETRY, this.flatMaterial);
      marker.visible = false;
      st.shown = { mesh: marker, lod: emptyLod, triangles: 0, fade: null, keepGeometry: true };
    }
    if (!(this.fadeMs > 0) || (!prev && !next)) { if (prev) this.discard(prev); return; }
    const fade: Fade = { st, incoming: next, outgoing: prev && prev.triangles ? prev : null, t: 0 };
    if (prev && !prev.triangles) this.discard(prev);
    if (!fade.incoming && !fade.outgoing) return;
    for (const s of [fade.incoming, fade.outgoing]) {
      if (!s) continue;
      s.fade = (s.lod === 2 ? this.fadeFlat : this.fadeBuilding).acquire();
      s.mesh.material = s.fade.material;
    }
    this.applyFade(fade);
    st.fade = fade;
    this.fades.push(fade);
  }

  private applyFade(f: Fade): void {
    const t = f.t;
    if (f.incoming?.fade) f.incoming.fade.fade.set(0, t);
    if (f.outgoing?.fade) f.outgoing.fade.fade.set(t, 2);
  }

  private advanceFades(dt: number): void {
    const step = dt > 0 ? (dt * 1000) / this.fadeMs : 0; // NaN / negative dt: no progress (a NaN would freeze the fade for good)
    for (let i = this.fades.length - 1; i >= 0; i--) {
      const f = this.fades[i];
      f.t += step;
      if (f.t >= 1) this.finishFade(f); else this.applyFade(f);
    }
  }

  private finishFade(f: Fade): void {
    const i = this.fades.indexOf(f);
    if (i >= 0) this.fades.splice(i, 1);
    if (f.st.fade === f) f.st.fade = null;
    if (f.incoming) this.releaseFade(f.incoming);
    if (f.outgoing) this.discard(f.outgoing);
  }

  private releaseFade(s: Shown): void {
    if (!s.fade) return;
    (s.lod === 2 ? this.fadeFlat : this.fadeBuilding).release(s.fade);
    s.fade = null;
    s.mesh.material = s.lod === 2 ? this.flatMaterial : this.opts.materials.building;
  }

  private discard(s: Shown): void {
    this.releaseFade(s);
    this.group.remove(s.mesh);
    if (!s.keepGeometry) s.mesh.geometry.dispose();
  }

  // ---------------------------------------------------------------------------------------------- info
  stats(): ChunkManagerStats {
    const shown: [number, number, number] = [0, 0, 0], triangles: [number, number, number] = [0, 0, 0];
    let meshes = 0;
    for (const st of this.states) {
      if (st.shown) { shown[st.shown.lod]++; if (st.shown.triangles) { triangles[st.shown.lod] += st.shown.triangles; meshes++; } }
    }
    for (const f of this.fades) if (f.outgoing) { triangles[f.outgoing.lod] += f.outgoing.triangles; meshes++; }
    return {
      chunks: this.states.length, shown, triangles, meshes, fading: this.fades.length, pendingBuilds: this.pendingBuilds,
      queuedJobs: this.scheduler.length, builds: this.builds, buildErrors: this.buildErrors,
      maxSpentMs: this.scheduler.totals.maxSpentInPump, budgetMs: this.budgetMs, mode: this.source.mode(), fadeMaterials: this.fadeBuilding.size + this.fadeFlat.size,
    };
  }

  /** Frees every geometry and material created here (not `materials.building`) and the geometry source it created. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const st of this.states) {
      if (st.job) { st.job.cancel(); st.job = null; }
      if (st.shown) { this.group.remove(st.shown.mesh); if (st.shown.mesh.geometry !== EMPTY_GEOMETRY) st.shown.mesh.geometry.dispose(); st.shown = null; }
      st.lod2?.dispose(); st.lod2 = null;
    }
    for (const f of this.fades) if (f.outgoing) { this.group.remove(f.outgoing.mesh); f.outgoing.mesh.geometry.dispose(); }
    this.fades.length = 0;
    this.scheduler.clear();
    this.fadeBuilding.dispose(); this.fadeFlat.dispose();
    this.flatMaterial.dispose();
    if (!this.opts.source) this.source.dispose();
    this.group.removeFromParent();
  }
}

const EMPTY_GEOMETRY = new THREE.BufferGeometry();

/** NaN / negative thresholds count as 0 and the three are made non-decreasing (Infinity = never coarsen is allowed). */
function sanitiseDistances(d: LodDistances): [number, number, number] {
  const a = d[0] > 0 ? d[0] : 0, b = d[1] > a ? d[1] : a, c = d[2] > b ? d[2] : b;
  return [a, b, c];
}
