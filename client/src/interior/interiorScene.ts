// Interior of one building as a GameScene ("interior:<Building.id>"). Storeys are
// stacked FLOOR_H apart in y, but only the storey the player is on is built —
// setFloor() swaps meshes, collider and interactables.

import * as THREE from 'three';
import type { GameBus, Waypoint } from '../core/events.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { LocalState } from '../core/state.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import type { Collider } from '../world/collision.ts';
import { buildFloor, type BuiltFloor, type FloorBuildInfo, type FloorSpot } from './floorBuild.ts';
import { findDoor, floorOf, type FloorPlan, type InteriorPlan } from './plan.ts';

export const interiorSceneId = (buildingId: string): string => `interior:${buildingId}`;

/** Interactable.data for the kinds produced here ('int:door' | 'int:exit' | 'int:stairs' | 'int:elevator' | 'int:portal'). */
export interface InteriorSpotData { buildingId: string; floor: number; spot: FloorSpot; }

export class InteriorScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  floorPlan: FloorPlan;
  private built: BuiltFloor;
  private active = false;
  private offWaypoint: (() => void) | null = null;
  private pulse = 0;

  constructor(readonly plan: InteriorPlan, private info: FloorBuildInfo, private bus: GameBus, private state: LocalState, private interactions: InteractionSystem, floor = plan.entryFloor) {
    this.id = interiorSceneId(plan.buildingId);
    this.scene.name = this.id;
    this.scene.background = new THREE.Color('#1a1f27');
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8a8473', 1.9));
    const sun = new THREE.DirectionalLight('#fff4dc', 1.1);
    sun.position.set(0.5, 1, 0.35);
    this.scene.add(sun);
    this.floorPlan = floorOf(plan, floor) ?? floorOf(plan, plan.entryFloor)!;
    this.built = buildFloor(plan, this.floorPlan, info);
    this.scene.add(this.built.group);
  }

  get collider(): Collider { return this.built.collider; }
  get bounds(): SceneBounds { return this.built.bounds; }
  get floor(): number { return this.floorPlan.floor; }
  get spots(): FloorSpot[] { return this.built.spots; }
  groundAt(): number { return this.floorPlan.y; }

  /** Swap to another storey. Returns false when the plan has no such floor. */
  setFloor(floor: number): boolean {
    const fp = floorOf(this.plan, floor);
    if (!fp) return false;
    if (fp === this.floorPlan) return true;
    this.scene.remove(this.built.group);
    this.built.dispose();
    this.floorPlan = fp;
    this.built = buildFloor(this.plan, fp, this.info);
    this.scene.add(this.built.group);
    if (this.active) { this.interactions.removeByOwner(this.id); this.registerSpots(); this.showWaypoint(this.state.waypoint); }
    return true;
  }

  private registerSpots(): void {
    this.built.spots.forEach((spot, i) => {
      const kind = spot.kind === 'door' ? 'int:door' : spot.kind === 'exit' ? 'int:exit' : spot.kind === 'elevator' ? 'int:elevator' : spot.kind === 'portal' ? 'int:portal' : 'int:stairs';
      const data: InteriorSpotData = { buildingId: this.plan.buildingId, floor: this.floorPlan.floor, spot };
      this.interactions.add({ id: `${this.id}:${this.floorPlan.floor}:${spot.door?.key ?? spot.portal?.id ?? `${spot.kind}${i}`}`, kind, owner: this.id, x: spot.x, z: spot.z, radius: spot.radius, prompt: spot.prompt, data });
    });
  }

  enter(): void {
    this.active = true;
    this.registerSpots();
    this.offWaypoint = this.bus.on('waypoint:changed', ({ waypoint }) => this.showWaypoint(waypoint));
    this.showWaypoint(this.state.waypoint);
  }

  exit(): void {
    this.active = false;
    this.interactions.removeByOwner(this.id);
    this.offWaypoint?.(); this.offWaypoint = null;
  }

  /** Highlight the door of the waypoint's classroom when it is on this storey. */
  private showWaypoint(w: Waypoint | null): void {
    for (const h of this.built.highlights.values()) h.visible = false;
    const key = w?.classroomId;
    if (!key) return;
    const door = findDoor(this.plan, key);
    if (door && door.floor === this.floorPlan.floor) { const h = this.built.highlights.get(key); if (h) h.visible = true; }
  }

  update(dt: number): void {
    this.pulse += dt;
    const first = this.built.highlights.values().next().value as THREE.Mesh | undefined;
    if (first) (first.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.3 * Math.sin(this.pulse * 5); // shared by all highlight frames
  }

  dispose(): void {
    this.scene.remove(this.built.group);
    this.built.dispose();
  }
}
