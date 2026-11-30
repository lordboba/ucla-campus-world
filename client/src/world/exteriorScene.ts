// Exterior scene of one zone: builds all meshes from a Zone, owns the collision
// grid for its buildings and registers the zone's interactables (entrances and
// bus stops) while it is the active scene.
//
// Everything stands on the zone's real terrain (ExteriorOptions.terrain; a flat y = 0 heightfield when the
// zone has none): the LOD ground mesh + draped roads/paths/areas (ground.ts), buildings seated per
// terrain/seat.ts (floor level with the highest ground under the footprint, plinth below), collision prisms
// with those absolute heights, doors at grade, trees / shelters / labels / the waypoint beacon at ground
// height. groundAt() is the walkable height the player controller follows (core/game.ts).
// The sky (dome, lights, fog) is NOT built here: Game attaches the shared SkySystem to outdoor scenes.

import * as THREE from 'three';
import type { Building, BusStop, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { flatTerrain, surfaceHeightAt, type TerrainData } from '../terrain/load.ts';
import { computeBuildingGround, seatBuilding, type BuildingSeat } from '../terrain/seat.ts';
import type { GameBus, Waypoint } from '../core/events.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { LocalState } from '../core/state.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import { buildBuildingMeshes, type BuildingMeshes } from './buildings.ts';
import { CollisionGrid } from './collision.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF, NO_COLLIDE } from './entranceRules.ts';
import { buildGround, type Ground } from './ground.ts';
import { LabelManager, type LabelItem } from './labels.ts';
import { buildBusStops, buildDoors, buildTrees, collectDoors, collectTreePositions, type DoorInfo } from './props.ts';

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
  /** Real terrain of the zone (world/loader.ts loadZoneTerrain). Default: flat ground at y 0. */
  terrain?: TerrainData;
  /** Graphics preset for the terrain LOD budget (setQuality() changes it later). */
  quality?: QualityPreset;
  /**
   * Area whose buildingGround table entries are stale because the heightfield was edited after it was
   * generated (the Rose Bowl pad): buildings whose centroid is inside are re-measured on the heightfield.
   */
  reseat?: (x: number, z: number) => boolean;
}

/** Walkable-height query: `fromY` = feet height of whoever asks (selects between stacked surfaces). */
export type GroundQuery = (x: number, z: number, fromY?: number) => number;

export const exteriorSceneId = (zone: string): string => `exterior:${zone}`;

export class ExteriorScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider = new CollisionGrid(16);
  readonly bounds: SceneBounds;
  /** Sky / weather apply here (core/sceneManager.ts GameScene.outdoor). */
  readonly outdoor = true;
  readonly terrain: TerrainData;
  readonly ground: Ground;
  /**
   * Extra walkable surface the scene itself owns (the Rose Bowl stands); undefined = not over it.
   * The terrain feature registers it in ZoneWorld.surfaces.
   */
  baseSurface: ((x: number, z: number, fromY?: number) => number | undefined) | null = null;
  /** When set (app/features/terrain.ts: ZoneWorld.groundAt), replaces the scene's own ground query. */
  groundProvider: GroundQuery | null = null;
  readonly doors: DoorInfo[];
  readonly stats: { buildings: number; chunks: number; triangles: number; trees: number; doors: number; busStops: number };

  private seats = new Map<string, BuildingSeat>();
  private labels = new LabelManager();
  private buildingMeshes: BuildingMeshes;
  private named: { b: Building; r: number }[] = [];
  private beacon: THREE.Mesh;
  private locTimer = 0;
  private offWaypoint: (() => void) | null = null;

  constructor(readonly zone: Zone, private bus: GameBus, private state: LocalState, private interactions: InteractionSystem, opts: ExteriorOptions = {}) {
    this.id = exteriorSceneId(zone.id);
    this.scene.name = this.id;
    const terrain = this.terrain = opts.terrain ?? flatTerrain(zone.id, zone.bounds);
    const hf = terrain.heightfield;
    // let the player step a little outside the mapped rectangle, but never off the terrain grid
    const m = 40, e = terrain.flat ? Infinity : 1;
    this.bounds = {
      minX: Math.max(zone.bounds.minX - m, hf.minX + e), maxX: Math.min(zone.bounds.maxX + m, hf.maxX - e),
      minZ: Math.max(zone.bounds.minZ - m, hf.minZ + e), maxZ: Math.min(zone.bounds.maxZ + m, hf.maxZ - e),
    };
    if (terrain.flat) this.bounds = { minX: zone.bounds.minX - m, maxX: zone.bounds.maxX + m, minZ: zone.bounds.minZ - m, maxZ: zone.bounds.maxZ + m };
    const isEnterable = opts.isEnterable ?? ((b: Building) => !!(b.name || b.code));
    const terrainAt = (x: number, z: number): number => this.terrainAt(x, z);

    zone.buildings.forEach((b, i) => {
      if (b.footprint.length < 3) return;
      const seat = opts.reseat?.(b.centroid[0], b.centroid[1])
        ? seatBuilding({ [b.id]: computeBuildingGround(b.footprint, hf, b.centroid) }, b.id)
        : seatBuilding(terrain.buildingGround, b.id, { fallback: terrain.flat ? undefined : computeBuildingGround(b.footprint, hf, b.centroid) });
      this.seats.set(b.id, seat);
      if (NO_COLLIDE.has(b.kind)) return;
      // absolute heights: a grounded building is solid from below its plinth up to the roof
      const minH = b.minHeight ?? 0;
      this.collider.add(b.footprint, b.holes, minH > 0.2 ? seat.baseY + minH : seat.groundMin - 1, seat.baseY + Math.max(b.height, 3), i);
    });

    this.ground = buildGround(zone, hf, opts.quality);
    this.scene.add(this.ground.group);
    this.buildingMeshes = buildBuildingMeshes(zone, (b) => this.seats.get(b.id) ?? null);
    this.scene.add(this.buildingMeshes.group);
    const trees = collectTreePositions(zone, this.collider);
    this.scene.add(buildTrees(trees, 256, terrainAt));
    this.scene.add(buildBusStops(zone.busStops, zone.roads, terrainAt));
    this.doors = collectDoors(zone, isEnterable, terrainAt);
    this.scene.add(buildDoors(this.doors));

    const labelItems: LabelItem[] = [];
    for (const b of zone.buildings) {
      if (!b.name) continue;
      let r = 0;
      for (const p of b.footprint) r = Math.max(r, Math.hypot(p[0] - b.centroid[0], p[1] - b.centroid[1]));
      this.named.push({ b, r });
      labelItems.push({ id: b.id, text: b.name, x: b.centroid[0], y: this.buildingBaseY(b) + b.height + 5, z: b.centroid[1], range: 180 + Math.min(r, 120), accent: b.code ? '#ffd100' : undefined });
    }
    for (const s of zone.busStops) {
      labelItems.push({ id: s.id, text: /^bus stop/i.test(s.name) ? s.name : `Bus stop · ${s.name}`, x: s.pos[0], y: terrainAt(s.pos[0], s.pos[1]) + 4.2, z: s.pos[1], range: 70, accent: '#2774ae', minSize: 0.4 });
    }
    this.labels.setItems(labelItems);
    this.scene.add(this.labels.group);

    // waypoint beacon: a translucent light pillar
    const beamGeo = new THREE.CylinderGeometry(1.2, 1.2, 160, 12, 1, true);
    beamGeo.translate(0, 80, 0);
    this.beacon = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ffd100', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.beacon.visible = false; this.beacon.name = 'waypoint-beacon';
    this.scene.add(this.beacon);

    this.stats = {
      buildings: zone.buildings.length, chunks: this.buildingMeshes.chunkCount, triangles: this.buildingMeshes.triangles,
      trees: trees.length, doors: this.doors.length, busStops: zone.busStops.length,
    };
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

  private showWaypoint(w: Waypoint | null): void {
    this.beacon.visible = !!w && w.zone === this.zone.id;
    if (w) this.beacon.position.set(w.x, this.terrainAt(w.x, w.z) - 2, w.z);
  }

  /** Bare terrain exactly as drawn (the triangle surface of the full-detail tiles). */
  terrainAt(x: number, z: number): number { return surfaceHeightAt(this.terrain.heightfield, x, z); }

  /** Walkable height at (x, z): terrain, or a surface on top of it (stands, steps, bridges). */
  groundAt(x: number, z: number, fromY?: number): number {
    if (this.groundProvider) return this.groundProvider(x, z, fromY);
    const t = this.terrainAt(x, z), s = this.baseSurface?.(x, z, fromY);
    return s !== undefined && s > t ? s : t;
  }

  /** Terrain seat of a building (floor height, plinth, ground range under the footprint). */
  seatOf(b: Building): BuildingSeat | undefined { return this.seats.get(b.id); }
  /** Game y of a building's ground floor. */
  buildingBaseY(b: Building): number { return this.seats.get(b.id)?.baseY ?? 0; }

  /** Rebuild what depends on the graphics preset (terrain LOD tiles). */
  setQuality(preset: QualityPreset): void { this.ground.setQuality(preset); }

  update(dt: number, camera: THREE.PerspectiveCamera, px: number, pz: number): void {
    this.ground.update(camera.position);
    this.labels.update(dt, px, pz, camera);
    if (this.beacon.visible) (this.beacon.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.15 * Math.sin(performance.now() / 300);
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
    this.labels.dispose();
    this.buildingMeshes.dispose();
    this.ground.dispose();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
  }
}
