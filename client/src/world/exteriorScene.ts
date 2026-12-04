// Exterior scene of one zone: builds all meshes from a Zone, owns the collision
// grid for its buildings and registers the zone's interactables (entrances and
// bus stops) while it is the active scene.
//
// The look (terrain + aerial ground, lit buildings, lidar trees, grass, landmark models, golden-hour rig)
// is the lit exterior layer's; on top of it this scene carries the gameplay seam:
//   * ONE terrain sampler (world/zoneTerrain.ts): terrainAt / buildingBaseY / groundAt(x, z, fromY) are what
//     ZoneWorld (app/context.ts) delegates to; groundProvider lets ZoneWorld.groundAt (with the surfaces
//     features add) become the scene's walkable-height query; baseSurface is the Rose Bowl stands.
//   * setReplacedBuildings(): ZoneWorld.replacedBuildings hides the generic extrusion + door of a building.
//   * setQuality(): the graphics settings gate shadows, grass, tree detail, the ground image and models.
//   * applySky(): the rig is driven by the real time and weather (sky/driver.ts).

import * as THREE from 'three';
import type { Building, BusStop, XZ, Zone } from '../../../shared/types.ts';
import type { GameBus, Waypoint } from '../core/events.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { LocalState } from '../core/state.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import { addFoundation, buildBuildingMeshes, type BuildingMeshes } from './buildings.ts';
import { CollisionGrid } from './collision.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF } from './entranceRules.ts';
import { buildZoneCollider, landmarkSurfaceAt } from './zoneCollider.ts';
import type { StructuralDecision } from './structuralAccess.ts';
import { buildGround, setGroundLight, type GroundUpdate } from './ground.ts';
import { grassMode } from './groundDetail.ts';
import { LabelManager, type LabelItem } from './labels.ts';
import { OUTLINES_DRAWN_BY, disposeModel, edgeDistance, loadLandmarkModel, lodWantsNear, modelFillsHole, modelTextureBytes, planStreaming, prefetchLandmarkModel, PREFETCH_AHEAD, streamRadii, streamWants, type Landmark, type StreamItem } from './landmarks.ts';
import { buildBusStops, buildDoors, buildTrees, collectDoors, collectTreePositions, type DoorInfo } from './props.ts';
import { TONE_MAPPING } from './grading.ts';
import { buildSky, type Sky, type SkyEnvironment, type SkyLook } from './sky.ts';
import { FULL_WORLD_QUALITY, type WorldQuality } from './worldQuality.ts';
import type { TerrainData } from '../terrain/load.ts';
import { Terrain } from './terrain.ts';
import { Greenery } from './greenery.ts';
import { Grass } from './grass.ts';
import { LawnClumps } from './lawnClumps.ts';
import { loadSites } from './sites.ts';
import { Stairs } from './stairs.ts';
import { GeomBuilder } from './geomBuilder.ts';
import { distSqToSegment, pointInRing, ringSignedArea } from '../core/math.ts';

/** Interactable.data for kind 'entrance'. */
export interface EntranceData {
  zone: Zone['id'];
  building: Building;
  entranceIndex: number;
  /** Door position on the wall and the outward normal (where "outside" is). */
  door: { x: number; z: number; nx: number; nz: number };
}
/** Interactable.data for kind 'busStop'. */
export interface BusStopData { zone: Zone['id']; stop: BusStop; }

export interface ExteriorOptions {
  /** Which buildings get a door (marker + "Enter" prompt); the others have none. Default: named or registrar-coded buildings. The game passes THE rule (data/campus.ts isEnterable). */
  isEnterable?: (b: Building) => boolean;
  /** Ground heights (world/zoneTerrain.ts: the zone's lidar terrain file, or our USGS heightfield converted); default flat. */
  terrain?: Terrain;
  /** Our raw USGS terrain when `terrain` was converted from it (the Rose Bowl levels its pad on it first). */
  usgs?: TerrainData | null;
  /** What the graphics settings allow (world/worldQuality.ts); default: everything as authored. */
  quality?: WorldQuality;
}

/** Walkable-height query: `fromY` = feet height of whoever asks (selects between stacked surfaces). */
export type GroundQuery = (x: number, z: number, fromY?: number) => number;

/** A door's marker follows the ground outside it once that differs from the building's floor by more than this (m). */
export const DOOR_GRADE_TOLERANCE = 0.4;

export const exteriorSceneId = (zone: string): string => `exterior:${zone}`;

/**
 * A building landmark model that comes and goes with the player's distance (world/landmarks.ts planStreaming).
 * While `model` is null the building is drawn as its plain extrusion: `standIn`, a mesh pair of its own that is
 * only shown / hidden (no geometry is rebuilt on a swap).
 */
interface StreamedLandmark {
  lm: Landmark;
  center: [number, number]; radius: number;
  standIn: THREE.Object3D[];
  model: THREE.Group | null;
  loading: boolean;
  /** The file did not load: the stand-in stays (no retry). */
  failed: boolean;
  triangles: number; textureBytes: number;
}

/** Far models (light: 170 kB on average) of generated landmarks being fetched / decoded at once. */
const MAX_FAR_LOADS = 4;

/** window.__game.buildingLandmarkInfo(): one row per building landmark of the zone. */
export interface BuildingLandmarkInfo {
  buildingId: string; url: string; structural: boolean;
  state: 'loaded' | 'loading' | 'unloaded' | 'failed' | 'off';
  /** Metres from the player to the building's bounding circle at the last distance check. */
  dist: number;
  /** The plain extrusion is drawn in the model's place right now. */
  extrusion: boolean;
  triangles: number; textureBytes: number;
}

/** Distance (m) from a point to a building footprint (outer ring); 0 inside it. */
export function footprintDistance(x: number, z: number, ring: readonly XZ[]): number {
  if (ring.length < 2) return ring.length ? Math.hypot(ring[0][0] - x, ring[0][1] - z) : Infinity;
  if (pointInRing(x, z, ring)) return 0;
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) best = Math.min(best, distSqToSegment(x, z, ring[j][0], ring[j][1], ring[i][0], ring[i][1]));
  return Math.sqrt(best);
}

/**
 * The named building a point is AT, for the HUD location line: within `reach` metres of its footprint (walls, not
 * the bounding circle - a long parking structure used to claim the houses across the street), nearest first, and
 * not when another (unnamed) building is clearly nearer: then the player is at that one and no name is shown.
 */
export function namedBuildingAt(x: number, z: number, list: ReadonlyArray<{ b: Building; r: number }>, reach = 25): Building | null {
  let best: Building | null = null, bestD = reach, nearest = Infinity;
  for (const { b, r } of list) {
    if (Math.hypot(b.centroid[0] - x, b.centroid[1] - z) - r > reach) continue;
    const d = footprintDistance(x, z, b.footprint);
    if (d < nearest) nearest = d;
    if (b.name && d < bestD) { bestD = d; best = b; }
  }
  return best && bestD <= nearest + 4 ? best : null;
}

export class ExteriorScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly toneMapping = TONE_MAPPING;
  /** Under the open sky: Game drives the rig from the real time / weather and lets it rain here. */
  readonly outdoor = true;
  /**
   * Extra walkable surface the scene itself owns (the Rose Bowl stands); undefined = not over it.
   * The terrain feature registers surfaceAt() (this + the landmark stairs) in ZoneWorld.surfaces.
   */
  baseSurface: ((x: number, z: number, fromY?: number) => number | undefined) | null = null;
  /** When set (app/features/terrain.ts: ZoneWorld.groundAt), replaces the scene's own ground query. */
  groundProvider: GroundQuery | null = null;
  readonly collider = new CollisionGrid(16);
  readonly bounds: SceneBounds;
  readonly doors: DoorInfo[];
  readonly stats: { buildings: number; chunks: number; triangles: number; trees: number; doors: number; busStops: number };

  private sky: Sky;
  private quality: WorldQuality;
  private ground: THREE.Group;
  private doorMesh: THREE.Group;
  private collectDoors: () => DoorInfo[];
  /** Between enter() and exit(): the interactables are registered. */
  private live = false;
  /** Buildings a landmark model stands in for (world/landmarks.ts). */
  private modelled: Set<string>;
  /** Buildings whose landmark model is shown on every setting (Landmark.structural). */
  private structural: Set<string>;
  /** Buildings a feature module draws itself (ZoneWorld.replacedBuildings). */
  private replaced = new Set<string>();
  private treeGroup: THREE.Group | null = null;
  private frames = 0;
  private deferredStarted = false;
  private greeneryLoading = false; private grassLoading = false; private extrasStarted = false;
  /** Building landmarks without a far model: streamed by distance (updateLandmarkStreaming). */
  private streamed: StreamedLandmark[] = [];
  private standIns: BuildingMeshes | null = null;
  private streamTimer = 1;
  /** Counts for tests / reports: model swaps since the scene was built. */
  readonly streamStats = { loads: 0, unloads: 0, discarded: 0 };
  private env: SkyEnvironment | null = null;
  private labels = new LabelManager();
  private buildingMeshes: BuildingMeshes;
  private landmarks: Landmark[];
  private extraMeshes: BuildingMeshes[] = [];
  private disposed = false;
  /** Generated landmarks with a light far model: which detail level is showing. */
  private lods: { lm: Landmark; far: THREE.Group | null; near: THREE.Group | null; loading: boolean; /** The far model did not load: the stand-in stays (no retry). */ farFailed: boolean }[] = [];
  private lodTimer = 0;
  private named: { b: Building; r: number }[] = [];
  /** Every building with its bounding radius (the location line: which building is the player really next to). */
  private around: { b: Building; r: number }[] = [];
  readonly terrain: Terrain;
  greenery: Greenery | null = null;
  private shrubs: Greenery | null = null;
  private sites: THREE.Mesh | null = null;
  /** Last applySky() ground light (for the unlit layers that arrive after it: lawn carpets, sites). */
  private groundLight: { scale: readonly [number, number, number]; shadow: readonly [number, number, number] } | null = null;
  stairs: Stairs | null = null;
  grass: Grass | null = null;
  clumps: LawnClumps | null = null;
  /** ?grass=flat (default) | clumps | shells (groundDetail.ts grassMode); worldQuality.grassDensity 0 = none of them. */
  private readonly grassKind = grassMode();
  /** terrain.heightAt, bound (for the camera boom). */
  readonly terrainHeight = (x: number, z: number): number => this.terrain.heightAt(x, z);
  /** collider.polys[from, to): the landmark models' own solids. They carry their building's ref (label sight lines), but are not its footprint prism. */
  modelSolidPolys: readonly [number, number] = [0, 0];
  /** Per walk-in landmark (Landmark.structural): can it be walked, and the pockets closed in it (world/structuralAccess.ts). */
  readonly structuralAccess: StructuralDecision[];
  /**
   * Buildings of the GAME's zone that this scene does not have (their ids): outlines a model replaces and the scene
   * was built without (the Rose Bowl's pavilion outlines, rosebowl/glb.ts). The maps leave them out too (Game.mapZone).
   */
  hiddenOutlines: ReadonlySet<string> = new Set();
  /**
   * Doors ("<Building.id>:<entrance index>") that have no "Enter" prompt and are never used to leave the building:
   * court doors into a court with no other way out (app/features/courtyards.ts). Change through sealDoor().
   */
  readonly sealedDoors = new Set<string>();
  /** Ground each landmark model stands on. */
  private landmarkBase = new Map<Landmark, number>();
  private beacon: THREE.Mesh;
  private locTimer = 0;
  private offWaypoint: (() => void) | null = null;
  private offSceneChange: (() => void) | null = null;
  /**
   * Another zone's exterior is the current scene (WorldQuality.lowMemory): this zone's landmark models were freed and
   * stay so until the player is back (they stream in again by distance, like on arrival).
   */
  private away = false;

  constructor(readonly zone: Zone, private bus: GameBus, private state: LocalState, private interactions: InteractionSystem, opts: ExteriorOptions = {}) {
    this.id = exteriorSceneId(zone.id);
    this.scene.name = this.id;
    const m = 40; // let the player step a little outside the mapped rectangle
    this.bounds = { minX: zone.bounds.minX - m, maxX: zone.bounds.maxX + m, minZ: zone.bounds.minZ - m, maxZ: zone.bounds.maxZ + m };
    const isEnterable = opts.isEnterable ?? ((b: Building) => !!(b.name || b.code));
    const terrain = this.terrain = opts.terrain ?? Terrain.flat();
    const quality = this.quality = opts.quality ?? FULL_WORLD_QUALITY;
    if (!terrain.flat) {
      // never off the terrain grid
      const b = this.bounds;
      b.minX = Math.max(b.minX, terrain.x0 + 1); b.maxX = Math.min(b.maxX, terrain.x1 - 1);
      b.minZ = Math.max(b.minZ, terrain.z0 + 1); b.maxZ = Math.min(b.maxZ, terrain.z1 - 1);
    }
    const byId = new Map(zone.buildings.map((b) => [b.id, b]));
    const baseOf = (b: Building): number => terrain.baseOf(b.id, b.centroid);
    const indexOf = new Map(zone.buildings.map((b, i) => [b.id, i]));

    // the zone's collision (world/zoneCollider.ts: footprint prisms on their seats, the landmark models' solids and
    // walls, walk-in models finished by structuralAccess) — shared with the headless world sweep
    const zc = buildZoneCollider(this.collider, zone, terrain, quality.landmarkModels);
    this.landmarks = zc.landmarks;
    this.structural = zc.structural;
    this.landmarkBase = zc.landmarkBase;
    this.modelSolidPolys = zc.modelSolidPolys;
    this.structuralAccess = zc.structuralAccess;
    this.modelled = new Set(this.landmarks.map((l) => l.buildingId));
    // outlines that another building's hand-built model draws (landmarks.ts OUTLINES_DRAWN_BY): their extrusion is that model's stand-in
    const drawnBy = Object.entries(OUTLINES_DRAWN_BY).filter(([id, slug]) => zone.buildings.some((b) => b.id === id) && this.landmarks.some((l) => l.slug === slug));
    for (const [id] of drawnBy) this.modelled.add(id);
    // and the buildings a model's manifest says it also draws (LandmarkManifest.alsoReplaces: Ackerman's old parts)
    for (const lm of this.landmarks) for (const id of lm.alsoReplaces ?? []) this.modelled.add(id);
    const modelled = quality.landmarkModels ? this.modelled : this.structural;

    this.sky = buildSky(this.scene, terrain, { shadows: quality.shadows, shadowMapSize: quality.shadowMapSize });
    // flat ground cover is decided here, like the ground image size: a later grassDensity change applies from the next load
    const flatGrass = quality.grassDensity > 0 && this.grassKind !== 'shells';
    this.ground = buildGround(zone, terrain, { groundTextureSize: quality.groundTextureSize, anisotropy: quality.anisotropy, terrainLod: quality.terrainLod, flatGrass });
    this.scene.add(this.ground);
    this.buildingMeshes = buildBuildingMeshes(zone, modelled, terrain);
    this.scene.add(this.buildingMeshes.group);
    // Stand-ins: the extrusion of every building a landmark model replaces, one mesh pair per building (two shared
    // materials), drawn while its model is not there (not fetched yet, out of range, failed). Swapping is a
    // visibility flag — the chunked meshes above are never rebuilt for it.
    const standIns = this.standIns = buildBuildingMeshes({ buildings: zone.buildings.filter((b) => this.modelled.has(b.id)) }, new Set(), terrain, (b) => b.id);
    standIns.group.name = 'landmark-stand-ins';
    this.scene.add(standIns.group);
    for (const lm of this.landmarks) {
      const b = byId.get(lm.buildingId);
      let center: [number, number] = lm.center ?? [0, 0], radius = lm.radius ?? 0;
      if (b) {
        center = [b.centroid[0], b.centroid[1]]; radius = 0;
        for (const p of b.footprint) radius = Math.max(radius, Math.hypot(p[0] - center[0], p[1] - center[1]));
      }
      const ids = [lm.buildingId, ...drawnBy.filter(([, slug]) => slug === lm.slug).map(([id]) => id), ...(lm.alsoReplaces ?? [])];
      const meshes = standIns.group.children.filter((o) => ids.some((id) => o.name === `chunk:${id}:walls` || o.name === `chunk:${id}:roofs`));
      for (const o of meshes) { const g = (o as THREE.Mesh).geometry; g.computeBoundingSphere(); }
      this.streamed.push({ lm, center, radius, standIn: meshes, model: null, loading: false, failed: false, triangles: 0, textureBytes: 0 });
    }
    this.syncStandIns();
    if (!terrain.flat) this.scene.add(this.landmarkFoundations(byId));
    const trees = collectTreePositions(zone, this.collider);
    const treeGroup = this.treeGroup = buildTrees(trees, 256, terrain);
    treeGroup.traverse((o) => { o.castShadow = true; });
    this.scene.add(treeGroup);
    // The landmark models, the lidar's trees (greenery models; they replace the placeholder trees), the lawn
    // carpets, the bed shrubs, the outdoor stairs' steps and the painted sports sites are fetched and built
    // AFTER the first frames (startDeferredLoads), never before them.
    this.scene.add(buildBusStops(zone.busStops, zone.roads, terrain));
    // Door markers stand on their building's floor (its base) — except on slopes, where the base (the ground
    // level round the footprint) can be metres above or below the ground at that particular door: there the
    // marker goes to GRADE, where the player actually walks up to it (on the foundation wall / at the bank).
    // Only ENTERABLE buildings have a door at all (the rule: shared/importance.ts through opts.isEnterable).
    this.collectDoors = () => collectDoors(zone, isEnterable, (b, f) => {
      // grade is sampled exactly where the player stands to use the door (the entrance interactable's point,
      // ENTRANCE_STANDOFF out from the wall), so marker and player can never be more than the tolerance apart
      const base = baseOf(b), grade = terrain.heightAt(f.x + f.nx * ENTRANCE_STANDOFF, f.z + f.nz * ENTRANCE_STANDOFF);
      return Math.abs(grade - base) > DOOR_GRADE_TOLERANCE ? grade : base;
    });
    this.doors = this.collectDoors();
    // landmark models have their own doors; their entrances stay interactable
    this.doorMesh = this.buildDoorMeshes(modelled);
    this.scene.add(this.doorMesh);

    const labelItems: LabelItem[] = [];
    for (const b of zone.buildings) {
      let r = 0;
      for (const p of b.footprint) r = Math.max(r, Math.hypot(p[0] - b.centroid[0], p[1] - b.centroid[1]));
      this.around.push({ b, r });
      if (!b.name) continue;
      this.named.push({ b, r });
      labelItems.push({ id: b.id, text: b.name, x: b.centroid[0], y: baseOf(b) + b.height + 5, z: b.centroid[1], range: 180 + Math.min(r, 120), accent: b.code ? '#ffd100' : undefined, ref: indexOf.get(b.id) });
    }
    for (const s of zone.busStops) {
      labelItems.push({ id: s.id, text: /^bus stop/i.test(s.name) ? s.name : `Bus stop · ${s.name}`, x: s.pos[0], y: terrain.heightAt(s.pos[0], s.pos[1]) + 4.2, z: s.pos[1], range: 70, accent: '#2774ae', minSize: 0.4 });
    }
    this.labels.setItems(labelItems);
    this.labels.setSight((item, cam) => this.inSight(cam, item.x, item.y, item.z, item.ref));
    this.scene.add(this.labels.group);

    // waypoint beacon: a translucent light pillar
    const beamGeo = new THREE.CylinderGeometry(1.2, 1.2, 160, 12, 1, true);
    beamGeo.translate(0, 80, 0);
    this.beacon = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ffd100', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false }));
    this.beacon.visible = false; this.beacon.name = 'waypoint-beacon';
    this.scene.add(this.beacon);

    this.stats = {
      buildings: zone.buildings.length, chunks: this.buildingMeshes.chunkCount, triangles: this.buildingMeshes.triangles,
      trees: trees.length, doors: this.doors.length, busStops: zone.busStops.length,
    };
  }

  /** Light the scene with the sky HDR (see sky.ts / tools/blender/golden_hour.py); used while the settings allow it. */
  setEnvironment(env: SkyEnvironment): void { this.env = env; this.sky.setEnvironment(this.quality.envLighting ? env : null); }

  /** Real time of day + weather: drive the rig (world/sky.ts) and the unlit ground layers. */
  applySky(look: SkyLook & { groundScale: readonly [number, number, number] }): void {
    this.sky.apply(look);
    setGroundLight(this.ground, look.groundScale[0], look.groundScale[1], look.groundScale[2]);
    this.groundLight = { scale: look.groundScale, shadow: look.shadowRatio };
    this.lightUnlitLayers();
  }

  /** The exterior layer's other unlit ground layers (lawn / planting carpets, painted sites) follow the ground's light. */
  private lightUnlitLayers(): void {
    const l = this.groundLight;
    if (!l) return;
    this.grass?.setLight(l.scale, l.shadow);
    this.clumps?.setLight(l.scale, l.shadow);
    if (this.sites) {
      const mat = this.sites.material as THREE.ShaderMaterial, u = mat.userData as { baseTint?: THREE.Color };
      const tint = mat.uniforms.uTint.value as THREE.Color;
      u.baseTint ??= tint.clone();
      tint.setRGB(u.baseTint.r * l.scale[0], u.baseTint.g * l.scale[1], u.baseTint.b * l.scale[2]);
    }
  }

  /** The heavy optional parts (landmark GLBs, 12k lidar trees, grass): started once the scene has drawn. */
  private startDeferredLoads(): void {
    this.deferredStarted = true;
    const q = this.quality;
    // landmark models: all fetched by distance, nearest first, from update() — the generated ones their light far
    // model and, close by, the full one (updateLods); the others their one model (updateLandmarkStreaming)
    this.streamTimer = 1; this.lodTimer = 1;
    // lidar trees / lawn grass exist only for zones with the exterior layer's own terrain file (not for our converted USGS zones)
    if (this.terrain.flat || !this.terrain.meta?.file) return;
    if (!this.greenery && !this.greeneryLoading) {
      this.greeneryLoading = true;
      Greenery.load(this.zone.id, this.terrain, this.collider, { density: q.treeDensity, lodScale: q.treeLodScale, minLod: q.treeMinLod, maxTextureSize: q.landmarkTextureSize }).then((g) => {
        if (!g || this.disposed) { g?.dispose(); return; }
        this.greenery = g;
        g.lodScale = this.quality.treeLodScale; g.minLod = this.quality.treeMinLod; g.maxDistance = this.quality.drawDistance * 1.05;
        if (this.treeGroup) this.scene.remove(this.treeGroup);
        this.scene.add(g.group);
        this.stats.trees = g.count;
      }).catch((err) => console.warn('[greenery] trees failed to load; keeping the placeholder trees', err));
    }
    this.loadGrass();
    if (this.extrasStarted) return;
    this.extrasStarted = true;
    // bed shrubs (no collision: knee-high, the player brushes through them); thinned / LOD-ed like the trees
    Greenery.load(this.zone.id, this.terrain, undefined, { kind: 'shrubs', density: q.treeDensity, lodScale: q.treeLodScale, minLod: q.treeMinLod, maxTextureSize: q.landmarkTextureSize }).then((g) => {
      if (!g || this.disposed) { g?.dispose(); return; }
      this.shrubs = g;
      g.group.name = 'shrubs'; // its own row in the microprofiler (debug/profiler.ts), not a second 'greenery'
      g.lodScale = this.quality.treeLodScale; g.minLod = this.quality.treeMinLod; g.maxDistance = this.quality.drawDistance * 1.05;
      this.scene.add(g.group);
    }).catch((err) => console.warn('[greenery] shrubs failed to load', err));
    // outdoor stairs: real steps, walked through cutAt() (the ground is cut away under them on every preset,
    // so they are never gated by the graphics settings)
    Stairs.load(this.zone.id, this.terrain).then((s) => {
      if (!s) return;
      if (this.disposed) { s.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); return; }
      this.stairs = s;
      this.scene.add(s.group);
      this.regroundDoors(); // doors beside a flight stand where the player now stands
    }).catch((err) => console.warn('[stairs] failed to load', err));
    // courts, fields, the track, pools, car-park stalls and zebra crossings painted on the ground
    loadSites(this.zone.id, this.terrain).then((m) => {
      if (!m) return;
      if (this.disposed) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); return; }
      this.sites = m;
      this.lightUnlitLayers();
      this.scene.add(m);
    }).catch((err) => console.warn('[sites] failed to load', err));
  }

  private loadGrass(): void {
    // ?grass=flat (the default) is painted into the ground (groundDetail.ts): nothing to load; the shells are ?grass=shells
    if (this.grassKind === 'clumps') { this.loadClumps(); return; }
    if (this.grassKind !== 'shells') return;
    if (this.grass || this.grassLoading || this.terrain.flat || !this.terrain.meta?.file || this.quality.grassDensity <= 0) return;
    this.grassLoading = true;
    Grass.load(this.terrain).then((g) => {
      this.grassLoading = false;
      if (!g || this.disposed) { g?.dispose(); return; }
      this.grass = g;
      g.setDensity(this.quality.grassDensity);
      g.group.visible = this.quality.grassDensity > 0;
      this.lightUnlitLayers();
      this.scene.add(g.group);
    }).catch((err) => { this.grassLoading = false; console.warn('[greenery] lawn grass failed to load', err); });
  }

  /** ?grass=clumps: 3D lawn clumps round the player, over the flat lawn (lawnClumps.ts). */
  private loadClumps(): void {
    if (this.clumps || this.grassLoading || this.terrain.flat || !this.terrain.meta?.file || this.quality.grassDensity <= 0) return;
    this.grassLoading = true;
    LawnClumps.load(this.terrain).then((c) => {
      this.grassLoading = false;
      if (!c || this.disposed) { c?.dispose(); return; }
      this.clumps = c;
      c.group.visible = this.quality.grassDensity > 0;
      this.lightUnlitLayers();
      this.scene.add(c.group);
    }).catch((err) => { this.grassLoading = false; console.warn('[greenery] lawn clumps failed to load', err); });
  }

  /**
   * Graphics settings changed (Game.applyQuality): shadows, tree detail, grass and the HDR sky light follow at
   * once; landmark models are loaded / removed. The ground image size and the tree density are decided when the
   * zone is built (they apply from the next load).
   */
  setQuality(q: WorldQuality): void {
    const prev = this.quality;
    this.quality = q;
    this.sky.setShadows(q.shadows, q.shadowMapSize);
    this.sky.setEnvironment(q.envLighting ? this.env : null);
    if (this.greenery) { this.greenery.lodScale = q.treeLodScale; this.greenery.minLod = q.treeMinLod; this.greenery.maxDistance = q.drawDistance * 1.05; }
    if (this.shrubs) { this.shrubs.lodScale = q.treeLodScale; this.shrubs.minLod = q.treeMinLod; this.shrubs.maxDistance = q.drawDistance * 1.05; }
    if (this.grass) { this.grass.setDensity(q.grassDensity); this.grass.group.visible = q.grassDensity > 0; }
    else if (this.deferredStarted) this.loadGrass();
    if (this.clumps) this.clumps.group.visible = q.grassDensity > 0;
    // a new texture size cap / anisotropy: free the streamed models, they come back by distance with the new one
    if (q.landmarkTextureSize !== prev.landmarkTextureSize || q.anisotropy !== prev.anisotropy) for (const e of this.streamed) this.unloadStreamed(e);
    if (q.landmarkModels !== prev.landmarkModels) {
      if (!q.landmarkModels) {
        for (const e of this.streamed) if (!e.lm.structural) this.unloadStreamed(e);
        for (const e of this.lods) { for (const g of [e.far, e.near]) if (g) { this.scene.remove(g); disposeModel(g); } }
        this.lods = [];
      }
      this.rebuildBuildings();
    }
    this.syncStandIns();
    this.streamTimer = 1; this.lodTimer = 1; // radii follow the draw distance: check on the next frame
  }

  /** Is this landmark's model (not its extrusion) what the settings ask for? */
  private modelWanted(lm: Landmark): boolean { return this.quality.landmarkModels || lm.structural; }

  /**
   * Show each stand-in extrusion exactly while its building is neither in the chunked meshes (it is one of
   * hiddenBuildings() because a model stands for it) nor has a model in the scene nor is drawn by a feature.
   * A flag per mesh: this is the whole cost of a model swap on the extrusion side.
   */
  private syncStandIns(): void {
    for (const e of this.streamed) {
      const lod = e.lm.farUrl ? this.lods.find((l) => l.lm === e.lm) : undefined;
      const present = !!e.model || !!(lod && (lod.far || lod.near));
      const show = this.modelWanted(e.lm) && !present && !this.replaced.has(e.lm.buildingId);
      for (const o of e.standIn) o.visible = show;
    }
  }

  private unloadStreamed(e: StreamedLandmark): void {
    if (!e.model) return;
    this.scene.remove(e.model);
    disposeModel(e.model);
    e.model = null; e.triangles = 0; e.textureBytes = 0;
    this.streamStats.unloads++;
    for (const o of e.standIn) o.visible = this.modelWanted(e.lm) && !this.replaced.has(e.lm.buildingId);
  }

  private streamItems(px: number, pz: number): StreamItem<StreamedLandmark>[] {
    const items: StreamItem<StreamedLandmark>[] = [];
    for (const e of this.streamed) {
      if (e.lm.farUrl || e.failed) continue;
      // a model the settings do not ask for is infinitely far: it is freed and never fetched
      const dist = this.modelWanted(e.lm) ? edgeDistance(e.center, e.radius, px, pz) : Infinity;
      items.push({ key: e, dist, structural: e.lm.structural, state: e.model ? 'loaded' : e.loading ? 'loading' : 'unloaded' });
    }
    return items;
  }

  /**
   * Fetch the landmark models the player is near (nearest first, MAX_LANDMARK_LOADS at a time) and free the ones
   * left behind: world/landmarks.ts planStreaming with the radii of the draw distance. Every 0.5 s.
   */
  private updateLandmarkStreaming(px: number, pz: number): void {
    const radii = streamRadii(this.quality.drawDistance);
    const items = this.streamItems(px, pz), plan = planStreaming(items, radii);
    for (const e of plan.unload) this.unloadStreamed(e);
    // the next few wanted models download now (only MAX_LANDMARK_LOADS decode at a time; the connection keeps going)
    const ahead = items.filter((it) => it.state === 'unloaded' && !plan.load.includes(it.key) && streamWants(it.dist, it.structural, false, radii));
    for (const it of ahead.sort((a, b) => a.dist - b.dist).slice(0, PREFETCH_AHEAD)) prefetchLandmarkModel(it.key.lm, it.key);
    for (const e of plan.load) {
      e.loading = true;
      const q = this.quality;
      loadLandmarkModel(e.lm, q.anisotropy, e.lm.url, q.landmarkTextureSize, e).then((group) => {
        e.loading = false;
        // still wanted where the player is NOW, under the settings of NOW?
        const stale = q.landmarkTextureSize !== this.quality.landmarkTextureSize || q.anisotropy !== this.quality.anisotropy;
        if (this.disposed || this.away || e.model || stale || !this.modelWanted(e.lm)
          || !streamWants(edgeDistance(e.center, e.radius, this.lastPos[0], this.lastPos[1]), e.lm.structural, true, streamRadii(this.quality.drawDistance))) {
          disposeModel(group); this.streamStats.discarded++; return;
        }
        e.model = this.placeModel(e.lm, group);
        let tris = 0;
        group.traverse((o) => { const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (g) tris += (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3; });
        e.triangles = Math.round(tris); e.textureBytes = modelTextureBytes(group);
        this.scene.add(group);
        for (const o of e.standIn) o.visible = false;
        this.streamStats.loads++;
      }).catch((err) => { e.loading = false; e.failed = true; this.landmarkFailed(e.lm, err); });
    }
  }

  /** Per building landmark: is its model in the scene, and what is drawn in its place (test hook, reports). */
  landmarkStreamInfo(): BuildingLandmarkInfo[] {
    const [px, pz] = this.lastPos;
    return this.streamed.map((e) => {
      const lod = e.lm.farUrl ? this.lods.find((l) => l.lm === e.lm) : undefined;
      const loaded = !!e.model || !!(lod && (lod.far || lod.near));
      return {
        buildingId: e.lm.buildingId, url: e.lm.url, structural: e.lm.structural,
        state: !this.modelWanted(e.lm) ? 'off' : loaded ? 'loaded' : e.failed || lod?.farFailed ? 'failed' : e.loading || lod ? 'loading' : 'unloaded',
        dist: Math.round(edgeDistance(e.center, e.radius, px, pz)),
        extrusion: this.modelWanted(e.lm) ? e.standIn.some((o) => o.visible) : !this.replaced.has(e.lm.buildingId),
        triangles: e.triangles, textureBytes: e.textureBytes,
      };
    });
  }

  /** Does the HDR sky light still have to be fetched for this scene? (Game loads it once for all scenes.) */
  get wantsEnvironment(): boolean { return this.quality.envLighting && !this.env; }

  /**
   * Buildings a feature module draws itself (ZoneWorld.replacedBuildings): their generic extrusion and door
   * marker are not drawn. Collision prisms, labels and entrance interactables stay (the footprint is still the
   * building); the module adds what its model needs through ZoneWorld.solids / surfaces.
   */
  setReplacedBuildings(ids: Iterable<string>): void {
    const next = new Set(ids);
    if (next.size === this.replaced.size && [...next].every((id) => this.replaced.has(id))) return;
    this.replaced = next;
    this.rebuildBuildings();
    this.syncStandIns();
  }

  /** Buildings a landmark model stands in for under the current settings (their extrusion is a stand-in, not part of the chunks). */
  modelBuildings(): ReadonlySet<string> { return this.quality.landmarkModels ? this.modelled : this.structural; }

  /** Ids currently not drawn as generic extrusions (landmark models + replaced buildings). */
  hiddenBuildings(): Set<string> {
    const skip = new Set(this.replaced);
    for (const id of this.quality.landmarkModels ? this.modelled : this.structural) skip.add(id);
    return skip;
  }

  /** Door markers, one mesh per 256 m chunk (frustum culled; only enterable buildings have one: ~250 doors in zone ucla). */
  private buildDoorMeshes(skip: ReadonlySet<string>): THREE.Group {
    const group = new THREE.Group();
    group.name = 'doors';
    const buckets = new Map<string, DoorInfo[]>();
    for (const d of this.doors) {
      if (skip.has(d.building.id)) continue;
      const key = `${Math.floor(d.frame.x / 256)},${Math.floor(d.frame.z / 256)}`;
      const list = buckets.get(key);
      if (list) list.push(d); else buckets.set(key, [d]);
    }
    for (const [key, list] of buckets) {
      const mesh = buildDoors(list);
      mesh.name = `doors:${key}`;
      mesh.geometry.computeBoundingSphere();
      group.add(mesh);
    }
    return group;
  }

  /**
   * Re-seat the door markers on the WALKABLE ground at their stand point (terrain plus the surfaces features added
   * since the scene was built: landmark stairs / landings, POI stairs and bridge decks within a step of the terrain).
   * The constructor could only know the bare terrain. Returns how many markers moved (their meshes are rebuilt then).
   */
  regroundDoors(): number {
    let moved = 0;
    for (const d of this.doors) {
      const sx = d.frame.x + d.frame.nx * ENTRANCE_STANDOFF, sz = d.frame.z + d.frame.nz * ENTRANCE_STANDOFF;
      const t = this.terrain.heightAt(sx, sz);
      let g = this.groundAt(sx, sz, t + 0.6); // what somebody walking up to the door stands on
      // a deck above the doorstep (footbridge / stair landing) that is nearer the building's floor level than the
      // ground under it: the door is ON the deck (a bridge leading to an upper entrance), and that is also where a
      // player leaving the building is put
      const top = this.groundAt(sx, sz, Infinity), base = this.buildingBaseY(d.building);
      if (Number.isFinite(top) && top - g > DOOR_GRADE_TOLERANCE && Math.abs(top - base) < Math.abs(g - base)) g = top;
      if (!Number.isFinite(g) || Math.abs(g - d.y) <= DOOR_GRADE_TOLERANCE) continue;
      d.y = g; moved++;
    }
    if (moved) this.rebuildDoorMeshes(this.hiddenBuildings());
    return moved;
  }

  /**
   * The enterable rule's data changed (data/importance.ts: installed after the first zone is built, or a registry
   * was extended): collect the doors again — marker meshes, `doors`, stats and, when this scene is live, the
   * "Enter" interactables. Returns the number of doors.
   */
  refreshDoors(): number {
    const next = this.collectDoors();
    this.doors.length = 0;
    this.doors.push(...next);
    this.stats.doors = this.doors.length;
    if (!this.regroundDoors()) this.rebuildDoorMeshes(this.hiddenBuildings());
    if (this.live) {
      for (const it of [...this.interactions.all()]) if (it.owner === this.id && it.kind === 'entrance') this.interactions.remove(it.id);
      this.addEntrances();
    }
    return this.doors.length;
  }

  private rebuildDoorMeshes(skip: ReadonlySet<string>): void {
    this.scene.remove(this.doorMesh);
    for (const m of this.doorMesh.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.doorMesh = this.buildDoorMeshes(skip);
    this.scene.add(this.doorMesh);
  }

  private rebuildBuildings(): void {
    const skip = this.hiddenBuildings();
    // only the 256 m chunks whose buildings changed are extruded again (three features replace three buildings at
    // start-up: 3 of 69 chunks instead of all 1,454 buildings a second time)
    this.buildingMeshes.setSkip(skip);
    this.rebuildDoorMeshes(skip);
    this.stats.chunks = this.buildingMeshes.chunkCount; this.stats.triangles = this.buildingMeshes.triangles;
  }

  /** Put a landmark model on its building's ground (models are authored with y = 0 at that ground). */
  private placeModel(lm: Landmark, group: THREE.Group): THREE.Group {
    group.position.y = this.landmarkBase.get(lm) ?? 0;
    group.updateMatrix();
    group.updateMatrixWorld(true);
    return group;
  }

  /** Foundation walls under the landmark models where the ground falls away below their floor. */
  private landmarkFoundations(byId: Map<string, Building>): THREE.Mesh {
    const gb = new GeomBuilder();
    const c = new THREE.Color('#8d877c');
    for (const lm of this.landmarks) {
      const b = byId.get(lm.buildingId);
      // (a model with a footing draws its own walls down into the ground: a foundation wall would z-fight them)
      if (!b || b.footprint.length < 3 || lm.footing?.length) continue;
      const top = (this.landmarkBase.get(lm) ?? 0) + 0.02;
      const outer = ringSignedArea(b.footprint) > 0 ? b.footprint : [...b.footprint].reverse();
      addFoundation(gb, outer, top, this.terrain, c.r, c.g, c.b);
      for (const h of b.holes ?? []) if (h.length >= 3 && !modelFillsHole(lm, h)) addFoundation(gb, ringSignedArea(h) > 0 ? [...h].reverse() : h, top, this.terrain, c.r, c.g, c.b);
    }
    const mesh = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
    mesh.name = 'landmark-foundations'; mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    return mesh;
  }

  /** A landmark with a light far model: that one is kept while the player is within the streaming radius (the full model: updateLods). */
  private loadFarModel(lm: Landmark): void {
    const entry = { lm, far: null as THREE.Group | null, near: null as THREE.Group | null, loading: false, farFailed: false };
    this.lods.push(entry);
    loadLandmarkModel(lm, 8, lm.farUrl, this.quality.landmarkTextureSize).then((group) => {
      // (the settings switched the models off, or the player left, meanwhile: the entry is gone from `lods`)
      if (this.disposed || !this.lods.includes(entry)) { disposeModel(group); return; }
      this.placeModel(lm, group);
      entry.far = group;
      group.visible = !entry.near;
      this.scene.add(group);
      this.streamStats.loads++;
      this.syncStandIns();
    }).catch((err) => { entry.farFailed = true; this.landmarkFailed(lm, err); });
  }

  /**
   * Which generated landmarks have their far model in the scene: the ones within the streaming radius of the draw
   * distance, like the hand-built models (world/landmarks.ts planStreaming; nearest first, MAX_FAR_LOADS at a time).
   * Beyond it a generated building is its stand-in extrusion again, and its models are freed.
   */
  private streamFarModels(px: number, pz: number): void {
    const items: StreamItem<StreamedLandmark>[] = [];
    for (const e of this.streamed) {
      if (!e.lm.farUrl) continue;
      const lod = this.lods.find((l) => l.lm === e.lm);
      if (lod?.farFailed) continue; // no retry: the stand-in stays
      const dist = this.modelWanted(e.lm) ? edgeDistance(e.center, e.radius, px, pz) : Infinity;
      items.push({ key: e, dist, structural: e.lm.structural, state: !lod ? 'unloaded' : lod.far ? 'loaded' : 'loading' });
    }
    const plan = planStreaming(items, streamRadii(this.quality.drawDistance), MAX_FAR_LOADS);
    for (const e of plan.unload) {
      const i = this.lods.findIndex((l) => l.lm === e.lm);
      if (i < 0) continue;
      for (const g of [this.lods[i].far, this.lods[i].near]) if (g) { this.scene.remove(g); disposeModel(g); }
      this.lods.splice(i, 1);
      this.streamStats.unloads++;
    }
    for (const e of plan.load) this.loadFarModel(e.lm);
    if (plan.unload.length) this.syncStandIns();
  }

  /** The stand-in extrusion simply stays (syncStandIns shows it while no model is in the scene). */
  private landmarkFailed(lm: Landmark, err: unknown): void {
    console.warn(`[landmarks] ${lm.farUrl ?? lm.url} failed to load, using the extruded building`, err);
  }

  /** Swap generated buildings between their light and full models as the player moves. */
  private updateLods(px: number, pz: number): void {
    this.streamFarModels(px, pz);
    let inflight = this.lods.filter((e) => e.loading).length;
    for (const e of this.lods) {
      const want = lodWantsNear(e.lm, px, pz, !!e.near);
      if (want && !e.near && !e.loading && inflight < 3) {
        e.loading = true; inflight++;
        loadLandmarkModel(e.lm, this.quality.anisotropy, e.lm.url, this.quality.landmarkTextureSize).then((group) => {
          e.loading = false;
          if (this.disposed || !this.lods.includes(e) || !lodWantsNear(e.lm, this.lastPos[0], this.lastPos[1], true)) { disposeModel(group); return; }
          e.near = this.placeModel(e.lm, group);
          this.scene.add(group);
          if (e.far) e.far.visible = false;
        }).catch((err) => { e.loading = false; console.warn(`[landmarks] ${e.lm.url} failed; keeping the far model`, err); });
      } else if (!want && e.near) {
        this.scene.remove(e.near);
        disposeModel(e.near);
        e.near = null;
        if (e.far) e.far.visible = true;
      }
    }
  }
  private lastPos: [number, number] = [0, 0];

  /** Bare terrain exactly as drawn (the terrain's own triangles). */
  terrainAt(x: number, z: number): number { return this.terrain.heightAt(x, z); }

  /** Game y of a building's ground floor (the ground it stands on: models, footprints, doors, labels). */
  buildingBaseY(b: Building): number { return this.terrain.baseOf(b.id, b.centroid); }

  /**
   * Walkable surfaces this scene owns on top of the terrain: landmark stairs and landings (on their building's
   * ground) and baseSurface (the Rose Bowl stands); undefined when (x, z) is over neither.
   */
  surfaceAt(x: number, z: number, fromY?: number): number | undefined {
    const y = landmarkSurfaceAt(this.landmarks, this.landmarkBase, x, z, fromY);
    if (y !== undefined) return y;
    return this.baseSurface?.(x, z, fromY);
  }

  /**
   * Where the drawn terrain is CUT AWAY and replaced by steps (the exterior layer's outdoor stairs, stairs.ts:
   * the ground shader discards the terrain inside every flight), the height of the flight there; undefined
   * elsewhere. Unlike surfaceAt() this REPLACES the terrain as the walking base even when it is lower than the
   * heightfield (a flight down into a court the 3 m lidar grid smoothed over).
   */
  cutAt(x: number, z: number): number | undefined {
    return this.stairs?.groundAt(x, z) ?? undefined;
  }

  /** Walkable height at (x, z): the terrain (or the stair flight cut into it), or a surface on top of it (landmark steps, stands, bridges). */
  groundAt(x: number, z: number, fromY?: number): number {
    if (this.groundProvider) return this.groundProvider(x, z, fromY);
    const t = this.cutAt(x, z) ?? this.terrain.heightAt(x, z), s = this.surfaceAt(x, z, fromY);
    return s !== undefined && s > t ? s : t;
  }

  enter(): void {
    this.live = true;
    this.away = false;
    this.offSceneChange ??= this.bus.on('scene:changed', ({ id }) => {
      if (this.quality.lowMemory && id !== this.id && id.startsWith('exterior:')) this.freeLandmarkModels();
    });
    this.addEntrances();
    for (const stop of this.zone.busStops) {
      const data: BusStopData = { zone: this.zone.id, stop };
      this.interactions.add({ id: `bus:${stop.id}`, kind: 'busStop', owner: this.id, x: stop.pos[0], z: stop.pos[1], radius: 4.5, prompt: `Bus stop: ${stop.name}`, data });
    }
    this.offWaypoint = this.bus.on('waypoint:changed', ({ waypoint }) => this.showWaypoint(waypoint));
    this.showWaypoint(this.state.waypoint);
  }

  /** Seal (or reopen) a door: its "Enter" prompt goes (or comes back) at once when the scene is live. */
  sealDoor(buildingId: string, entranceIndex: number, sealed = true): void {
    const key = `${buildingId}:${entranceIndex}`;
    if (sealed === this.sealedDoors.has(key)) return;
    if (sealed) { this.sealedDoors.add(key); this.interactions.remove(`entrance:${key}`); }
    else {
      this.sealedDoors.delete(key);
      const d = this.doors.find((x) => x.building.id === buildingId && x.entranceIndex === entranceIndex);
      if (d && this.live) this.addEntrance(d);
    }
  }

  /** One "Enter" interactable per door (only enterable buildings have doors; sealed doors have none). */
  private addEntrances(): void {
    for (const d of this.doors) this.addEntrance(d);
  }

  private addEntrance(d: DoorInfo): void {
    if (!d.enterable || this.sealedDoors.has(`${d.building.id}:${d.entranceIndex}`)) return;
    const data: EntranceData = { zone: this.zone.id, building: d.building, entranceIndex: d.entranceIndex, door: d.frame };
    this.interactions.add({
      id: `entrance:${d.building.id}:${d.entranceIndex}`, kind: 'entrance', owner: this.id,
      x: d.frame.x + d.frame.nx * ENTRANCE_STANDOFF, z: d.frame.z + d.frame.nz * ENTRANCE_STANDOFF, radius: ENTRANCE_REACH,
      prompt: `Enter ${d.building.name ?? d.building.code ?? 'building'}`, data,
    });
  }


  exit(): void {
    this.live = false;
    this.interactions.removeByOwner(this.id);
    this.offWaypoint?.(); this.offWaypoint = null;
    this.state.nearBuilding = null;
  }

  /**
   * Line of sight from `from` to a point: false when another building or a hill is in the way.
   * `ownRef` is the collider ref of the building the point belongs to (it never blocks itself).
   */
  private inSight(from: THREE.Vector3, x: number, y: number, z: number, ownRef?: number): boolean {
    if (this.collider.segmentCast(from.x, from.z, x, z, from.y, y, ownRef) < 1) return false;
    if (this.terrain.flat) return true;
    // hills: check the ground every ~15 m along the way (not right at either end)
    const steps = Math.floor(Math.hypot(x - from.x, z - from.z) / 15);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.terrain.heightAt(from.x + (x - from.x) * t, from.z + (z - from.z) * t) > from.y + (y - from.y) * t) return false;
    }
    return true;
  }

  private showWaypoint(w: Waypoint | null): void {
    this.beacon.visible = !!w && w.zone === this.zone.id;
    if (w) this.beacon.position.set(w.x, this.terrain.heightAt(w.x, w.z), w.z);
  }

  update(dt: number, camera: THREE.PerspectiveCamera, px: number, pz: number): void {
    if (!this.deferredStarted && ++this.frames >= 3) this.startDeferredLoads();
    this.sky.update(camera, px, pz);
    (this.ground.userData.update as GroundUpdate | undefined)?.(px, pz);
    this.labels.update(dt, px, pz, camera);
    if (this.beacon.visible) (this.beacon.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.15 * Math.sin(performance.now() / 300);
    this.lastPos = [px, pz];
    this.greenery?.update(dt, px, pz);
    this.shrubs?.update(dt, px, pz);
    this.grass?.update(px, pz);
    this.clumps?.update(dt, px, pz);
    this.lodTimer += dt;
    if (this.deferredStarted && this.lodTimer > 0.5) { this.lodTimer = 0; this.updateLods(px, pz); }
    if (this.deferredStarted && (this.streamTimer += dt) > 0.5) { this.streamTimer = 0; this.updateLandmarkStreaming(px, pz); }
    this.locTimer += dt;
    if (this.locTimer > 0.25) { this.locTimer = 0; this.state.nearBuilding = this.buildingNear(px, pz)?.name ?? null; }
  }

  /** Named building the point is at: see namedBuildingAt. */
  buildingNear(x: number, z: number): Building | null { return namedBuildingAt(x, z, this.around); }

  /**
   * The player went to another zone (phone preset): free every landmark model of this one, the GPU memory of a zone
   * nobody sees (world/gpuRelease.ts already let their decoded images and vertex arrays go; the GPU copies stay until
   * the models are disposed). Its stand-in extrusions show until the models stream in again after the player is back.
   */
  freeLandmarkModels(): void {
    this.away = true;
    for (const e of this.streamed) this.unloadStreamed(e);
    for (const e of this.lods) for (const g of [e.far, e.near]) if (g) { this.scene.remove(g); disposeModel(g); this.streamStats.unloads++; }
    this.lods = [];
    this.syncStandIns();
    this.streamTimer = 1; this.lodTimer = 1;
  }

  dispose(): void {
    this.disposed = true;
    this.offSceneChange?.(); this.offSceneChange = null;
    this.labels.dispose();
    this.buildingMeshes.dispose();
    this.standIns?.dispose();
    for (const m of this.extraMeshes) m.dispose();
    // landmark models own their textures (unlike the rest of the scene: see below)
    for (const e of this.streamed) if (e.model) { this.scene.remove(e.model); disposeModel(e.model); e.model = null; }
    for (const e of this.lods) for (const g of [e.far, e.near]) if (g) { this.scene.remove(g); disposeModel(g); }
    this.lods = [];
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      // materials are per scene (sky, ground, trees, doors, beacon...); their maps are the shared
      // textures.ts singletons and must stay alive for the other zone's scene
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
    });
  }
}
