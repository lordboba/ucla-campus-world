// Exterior scene of one zone: builds all meshes from a Zone, owns the collision
// grid for its buildings and registers the zone's interactables (entrances and
// bus stops) while it is the active scene.

import * as THREE from 'three';
import type { Building, BusStop, Zone } from '../../../shared/types.ts';
import type { GameBus, Waypoint } from '../core/events.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { LocalState } from '../core/state.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import { addFoundation, buildBuildingMeshes, type BuildingMeshes } from './buildings.ts';
import { CollisionGrid } from './collision.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF, NO_COLLIDE } from './entranceRules.ts';
import { grassMode } from '../core/quality.ts';
import { buildGround } from './ground.ts';
import { LabelManager, type LabelItem } from './labels.ts';
import { disposeModel, landmarksFor, loadLandmarkModel, lodWantsNear, type Landmark } from './landmarks.ts';
import { buildBusStops, buildDoors, buildTrees, collectDoors, collectTreePositions, type DoorInfo } from './props.ts';
import { TONE_MAPPING } from './grading.ts';
import { buildSky, type Sky, type SkyEnvironment } from './sky.ts';
import { Terrain } from './terrain.ts';
import { Greenery } from './greenery.ts';
import { Grass } from './grass.ts';
import { LawnClumps } from './lawnClumps.ts';
import { loadSites } from './sites.ts';
import { Stairs } from './stairs.ts';
import { GeomBuilder } from './geomBuilder.ts';
import { ringSignedArea } from '../core/math.ts';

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
  /** Which buildings get a highlighted door and an "Enter" prompt. Default: named or registrar-coded buildings. */
  isEnterable?: (b: Building) => boolean;
  /** Ground heights (world/<zone>.terrain.*); default flat. */
  terrain?: Terrain;
}

export const exteriorSceneId = (zone: string): string => `exterior:${zone}`;

export class ExteriorScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly toneMapping = TONE_MAPPING;
  readonly collider = new CollisionGrid(16);
  readonly bounds: SceneBounds;
  readonly doors: DoorInfo[];
  readonly stats: { buildings: number; chunks: number; triangles: number; trees: number; doors: number; busStops: number };

  private sky: Sky;
  private labels = new LabelManager();
  private buildingMeshes: BuildingMeshes;
  private landmarks: Landmark[];
  private extraMeshes: BuildingMeshes[] = [];
  private disposed = false;
  /** Generated landmarks with a light far model: which detail level is showing. */
  private lods: { lm: Landmark; far: THREE.Group | null; near: THREE.Group | null; loading: boolean }[] = [];
  private lodTimer = 0;
  private named: { b: Building; r: number }[] = [];
  readonly terrain: Terrain;
  greenery: Greenery | null = null;
  private shrubs: Greenery | null = null;
  stairs: Stairs | null = null;
  grass: Grass | null = null;
  clumps: LawnClumps | null = null;
  /** terrain.heightAt, bound (for the camera boom). */
  readonly terrainHeight = (x: number, z: number): number => this.terrain.heightAt(x, z);
  /** Ground each landmark model stands on. */
  private landmarkBase = new Map<Landmark, number>();
  private beacon: THREE.Mesh;
  private locTimer = 0;
  private offWaypoint: (() => void) | null = null;

  constructor(readonly zone: Zone, private bus: GameBus, private state: LocalState, private interactions: InteractionSystem, opts: ExteriorOptions = {}) {
    this.id = exteriorSceneId(zone.id);
    this.scene.name = this.id;
    const m = 40; // let the player step a little outside the mapped rectangle
    this.bounds = { minX: zone.bounds.minX - m, maxX: zone.bounds.maxX + m, minZ: zone.bounds.minZ - m, maxZ: zone.bounds.maxZ + m };
    const isEnterable = opts.isEnterable ?? ((b: Building) => !!(b.name || b.code));
    const terrain = this.terrain = opts.terrain ?? Terrain.flat();
    const byId = new Map(zone.buildings.map((b) => [b.id, b]));
    const baseOf = (b: Building): number => terrain.baseOf(b.id, b.centroid);

    // solids stand on their building's ground; ground-floor ones reach well below it (hillsides)
    zone.buildings.forEach((b, i) => {
      if (NO_COLLIDE.has(b.kind) || b.footprint.length < 3) return;
      const g = baseOf(b), lift = b.minHeight ?? 0;
      this.collider.add(b.footprint, b.holes, lift > 0 ? g + lift : g - 60, g + Math.max(b.height, 3), i);
    });
    this.landmarks = landmarksFor(zone.id, zone.buildings.map((b) => b.id));
    const modelled = new Set(this.landmarks.map((l) => l.buildingId));
    const indexOf = new Map(zone.buildings.map((b, i) => [b.id, i]));
    for (const lm of this.landmarks) {
      const b = byId.get(lm.buildingId);
      const g = b ? baseOf(b) : terrain.baseOf(lm.buildingId, lm.center);
      this.landmarkBase.set(lm, g);
      // same ref as the building's footprint, so both count as "its own building" for label sight lines
      const ref = indexOf.get(lm.buildingId) ?? -1;
      for (const [x0, x1, z0, z1, top] of lm.solids) this.collider.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, ref);
    }

    this.sky = buildSky(this.scene, terrain);
    const grassKind = grassMode();
    this.scene.add(buildGround(zone, terrain, { flatGrass: grassKind !== 'shells' }));
    this.buildingMeshes = buildBuildingMeshes(zone, modelled, terrain);
    this.scene.add(this.buildingMeshes.group);
    for (const lm of this.landmarks) this.loadLandmark(lm);
    if (!terrain.flat) this.scene.add(this.landmarkFoundations(byId));
    const trees = collectTreePositions(zone, this.collider);
    const treeGroup = buildTrees(trees, 256, terrain);
    treeGroup.traverse((o) => { o.castShadow = true; });
    this.scene.add(treeGroup);
    // the lidar's trees with the greenery models replace the placeholder trees once loaded
    if (!terrain.flat) {
      Greenery.load(zone.id, terrain, this.collider).then((g) => {
        if (!g || this.disposed) { g?.dispose(); return; }
        this.greenery = g;
        this.scene.remove(treeGroup);
        this.scene.add(g.group);
        this.stats.trees = g.count;
      }).catch((err) => console.warn('[greenery] trees failed to load; keeping the placeholder trees', err));
      if (grassKind === 'shells') Grass.load(terrain).then((g) => {
        if (!g || this.disposed) { g?.dispose(); return; }
        this.grass = g;
        this.scene.add(g.group);
      }).catch((err) => console.warn('[greenery] lawn grass failed to load', err));
      // 3D lawn clumps round the player, over the flat lawn
      if (grassKind === 'clumps') LawnClumps.load(terrain).then((c) => {
        if (!c || this.disposed) { c?.dispose(); return; }
        this.clumps = c;
        this.scene.add(c.group);
      }).catch((err) => console.warn('[greenery] lawn clumps failed to load', err));
      // bed shrubs (no collision: knee-high, the player brushes through them)
      Greenery.load(zone.id, terrain, undefined, 'shrubs').then((g) => {
        if (!g || this.disposed) { g?.dispose(); return; }
        this.shrubs = g;
        g.group.name = 'shrubs';
        this.scene.add(g.group);
      }).catch((err) => console.warn('[greenery] shrubs failed to load', err));
      // outdoor stairs: real steps, walkable as ramps (the ground is cut away under them)
      Stairs.load(zone.id, terrain).then((s) => {
        if (!s || this.disposed) return;
        this.stairs = s;
        this.scene.add(s.group);
      }).catch((err) => console.warn('[stairs] failed to load', err));
      // courts, fields, the track, pools, car-park stalls and zebra crossings painted on the ground
      loadSites(zone.id, terrain).then((m) => {
        if (!m || this.disposed) { m?.geometry.dispose(); return; }
        this.scene.add(m);
      }).catch((err) => console.warn('[sites] failed to load', err));
    }
    this.scene.add(buildBusStops(zone.busStops, zone.roads, terrain));
    this.doors = collectDoors(zone, isEnterable);
    // landmark models have their own doors; their entrances stay interactable
    this.scene.add(buildDoors(this.doors.filter((d) => !modelled.has(d.building.id)), (d) => baseOf(d.building)));

    const labelItems: LabelItem[] = [];
    for (const b of zone.buildings) {
      if (!b.name) continue;
      let r = 0;
      for (const p of b.footprint) r = Math.max(r, Math.hypot(p[0] - b.centroid[0], p[1] - b.centroid[1]));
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

  /** Light the scene with the sky HDR (see sky.ts / tools/blender/golden_hour.py). */
  setEnvironment(env: SkyEnvironment): void { this.sky.setEnvironment(env); }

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
      if (!b || b.footprint.length < 3) continue;
      const top = (this.landmarkBase.get(lm) ?? 0) + 0.02;
      const outer = ringSignedArea(b.footprint) > 0 ? b.footprint : [...b.footprint].reverse();
      addFoundation(gb, outer, top, this.terrain, c.r, c.g, c.b);
      for (const h of b.holes ?? []) if (h.length >= 3) addFoundation(gb, ringSignedArea(h) > 0 ? [...h].reverse() : h, top, this.terrain, c.r, c.g, c.b);
    }
    const mesh = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
    mesh.name = 'landmark-foundations'; mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    return mesh;
  }

  private loadLandmark(lm: Landmark): void {
    if (lm.farUrl) {
      const entry = { lm, far: null as THREE.Group | null, near: null as THREE.Group | null, loading: false };
      this.lods.push(entry);
      loadLandmarkModel(lm, 8, lm.farUrl).then((group) => {
        if (this.disposed) { disposeModel(group); return; }
        this.placeModel(lm, group);
        entry.far = group;
        group.visible = !entry.near;
        this.scene.add(group);
      }).catch((err) => this.landmarkFailed(lm, err));
      return;
    }
    loadLandmarkModel(lm).then((group) => {
      if (this.disposed) return;
      this.scene.add(this.placeModel(lm, group));
    }).catch((err) => this.landmarkFailed(lm, err));
  }

  private landmarkFailed(lm: Landmark, err: unknown): void {
    console.warn(`[landmarks] ${lm.farUrl ?? lm.url} failed to load, using the extruded building`, err);
    if (this.disposed) return;
    const fallback = buildBuildingMeshes({ buildings: this.zone.buildings.filter((b) => b.id === lm.buildingId) }, new Set(), this.terrain);
    this.extraMeshes.push(fallback);
    this.scene.add(fallback.group);
  }

  /** Swap generated buildings between their light and full models as the player moves. */
  private updateLods(px: number, pz: number): void {
    let inflight = this.lods.filter((e) => e.loading).length;
    for (const e of this.lods) {
      const want = lodWantsNear(e.lm, px, pz, !!e.near);
      if (want && !e.near && !e.loading && inflight < 3) {
        e.loading = true; inflight++;
        loadLandmarkModel(e.lm).then((group) => {
          e.loading = false;
          if (this.disposed || !lodWantsNear(e.lm, this.lastPos[0], this.lastPos[1], true)) { disposeModel(group); return; }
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

  /** Floor height under (x, z): landmark stairs and landings (on their building's ground), otherwise the terrain. */
  groundAt(x: number, z: number): number {
    for (const lm of this.landmarks) {
      const y = lm.groundAt(x, z);
      if (y !== null) return y + (this.landmarkBase.get(lm) ?? 0);
    }
    const st = this.stairs?.groundAt(x, z);
    if (st !== undefined && st !== null) return st;
    return this.terrain.heightAt(x, z);
  }

  enter(): void {
    for (const d of this.doors) {
      if (!d.enterable) continue;
      const data: EntranceData = { zone: this.zone.id, building: d.building, entranceIndex: d.entranceIndex, door: d.frame };
      this.interactions.add({
        id: `entrance:${d.building.id}:${d.entranceIndex}`, kind: 'entrance', owner: this.id,
        x: d.frame.x + d.frame.nx * ENTRANCE_STANDOFF, z: d.frame.z + d.frame.nz * ENTRANCE_STANDOFF, radius: ENTRANCE_REACH,
        prompt: `Enter ${d.building.name ?? d.building.code ?? 'building'}`, data,
      });
    }
    for (const stop of this.zone.busStops) {
      const data: BusStopData = { zone: this.zone.id, stop };
      this.interactions.add({ id: `bus:${stop.id}`, kind: 'busStop', owner: this.id, x: stop.pos[0], z: stop.pos[1], radius: 4.5, prompt: `Bus stop — ${stop.name}`, data });
    }
    this.offWaypoint = this.bus.on('waypoint:changed', ({ waypoint }) => this.showWaypoint(waypoint));
    this.showWaypoint(this.state.waypoint);
  }

  exit(): void {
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
    this.sky.update(camera, px, pz);
    this.labels.update(dt, px, pz, camera);
    if (this.beacon.visible) (this.beacon.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.15 * Math.sin(performance.now() / 300);
    this.lastPos = [px, pz];
    this.greenery?.update(dt, px, pz);
    this.shrubs?.update(dt, px, pz);
    this.grass?.update(px, pz);
    this.clumps?.update(dt, px, pz);
    this.lodTimer += dt;
    if (this.lodTimer > 0.5 && this.lods.length) { this.lodTimer = 0; this.updateLods(px, pz); }
    this.locTimer += dt;
    if (this.locTimer > 0.25) { this.locTimer = 0; this.state.nearBuilding = this.buildingNear(px, pz)?.name ?? null; }
  }

  /** Named building the point is at (within ~12 m of its bounding circle, nearest wins). */
  buildingNear(x: number, z: number): Building | null {
    let best: Building | null = null, bestD = 12;
    for (const { b, r } of this.named) {
      const d = Math.hypot(b.centroid[0] - x, b.centroid[1] - z) - r;
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  dispose(): void {
    this.disposed = true;
    this.labels.dispose();
    this.buildingMeshes.dispose();
    for (const m of this.extraMeshes) m.dispose();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      // materials are per scene (sky, ground, trees, doors, beacon...); their maps are the shared
      // textures.ts singletons and must stay alive for the other zone's scene
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
    });
  }
}
