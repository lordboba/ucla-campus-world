// DormInteriorScene: a GameScene (core/sceneManager.ts) showing one floor of a generated dorm at a time.
// It never imports Game: everything it needs from the engine comes in through DormSceneDeps.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { Collider } from '../world/collision.ts';
import { CollisionGrid } from '../world/collision.ts';
import type { DormLayout, DormPlaque, DormRoom, DormSpawn } from './types.ts';
import { buildDormFloor, disposeDormAssets } from './buildFloor.ts';
import type { DormFloorBuild } from './buildFloor.ts';
import { buildFloorCollider } from './collide.ts';
import { floorLabel, listEnterableRooms } from './interact.ts';
import type { DormInteractData, DormInteractable, DormRoomTarget } from './interact.ts';
import { pointInRect } from './geom.ts';
import { dormVenueHook } from './venues.ts';

/** The slice of InteractionSystem the scene uses. */
export interface DormInteractionSink {
  add(item: DormInteractable): void;
  removeByOwner(owner: string): void;
}

export interface DormFloorChoice { index: number; label: string; }

export interface DormSceneDeps {
  quality: QualityPreset;
  /** game.interactions (optional: without it the scene registers nothing and you call use() yourself). */
  interactions?: DormInteractionSink;
  /** Bus-like emitter; only 'ui:toast' is emitted. Pass (t, p) => game.bus.emit(t, p). */
  emit?(type: 'ui:toast', payload: { text: string; ms?: number }): void;
  /** Move the local player (after a floor change / teleport). Typically game.player.teleport(x, z, collider, 0) + yaw. */
  placePlayer?(x: number, z: number, yaw: number, collider: Collider): void;
  /** Player used the exit door: switch back to the exterior scene. */
  onExit?(scene: DormInteriorScene): void;
  /** Player read the plaque: show an info card. Without it a toast with the key facts is emitted. */
  onPlaque?(plaque: DormPlaque, scene: DormInteriorScene): void;
  /** After every floor change (also the first build). */
  onFloorChanged?(floorIndex: number, scene: DormInteriorScene): void;
  /** Elevator floor picker (UI). Without it the elevator goes up one floor and wraps to the ground floor. */
  pickFloor?(current: number, floors: DormFloorChoice[]): Promise<number | null> | number | null;
  /**
   * Time of day, 0 = night .. 1 = day (polled every frame, applied when it changes). Without it the scene follows
   * setDormDaylight(); with neither it stays at full day.
   */
  daylight?: () => number;
}

/** Module-wide daylight (0 night .. 1 day) for scenes without deps.daylight; null = not set (full day). */
let globalDaylight: number | null = null;
const liveSet = new Set<DormInteriorScene>();

/**
 * Set the time of day for every dorm interior that has no deps.daylight (cheap: light intensities / colours and a
 * few uniforms; the number of lights never changes, so no shader recompiles). Call it as often as you like.
 */
export function setDormDaylight(k: number): void {
  globalDaylight = Number.isFinite(k) ? Math.min(1, Math.max(0, k)) : null;
  for (const s of liveSet) s.refreshDaylight();
}

/** Stable Collider handed to the engine; the floor's grid is swapped underneath it. */
class FloorCollider implements Collider {
  grid = new CollisionGrid(4);
  resolveCircle(pos: { x: number; z: number }, r: number, y: number): boolean { return this.grid.resolveCircle(pos, r, y); }
  segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number): number { return this.grid.segmentCast(ax, az, bx, bz, ay, by); }
}

/** Live scenes sharing the module's materials / prototype geometries (freed when the last one is disposed). */
let liveScenes = 0;

export class DormInteriorScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider: Collider;
  readonly bounds: SceneBounds;
  private floorCollider = new FloorCollider();
  private build: DormFloorBuild | null = null;
  private active = false;
  private floor = -1;
  private roomCache: DormRoom | null = null;
  private disposed = false;
  private targets: DormRoomTarget[] | null = null;
  /** Bumped on every floor change / dispose so a late elevator-picker answer is ignored. */
  private epoch = 0;
  /** Daylight currently applied to the build (NaN = never applied). */
  private appliedDaylight = NaN;
  /** Open-air walkway (suites): the background is the sky. */
  private readonly openAir: boolean;

  constructor(readonly layout: DormLayout, private deps: DormSceneDeps) {
    this.id = `dorm:${layout.dormId}`;
    this.collider = this.floorCollider;
    this.bounds = { minX: 0.3, maxX: layout.width - 0.3, minZ: 0.3, maxZ: layout.depth - 0.3 };
    this.openAir = layout.floors.some((f) => f.rooms.some((r) => r.kind === 'gallery'));
    this.scene.background = new THREE.Color(0x14161b);
    liveScenes++;
    liveSet.add(this);
    this.setFloor(layout.entrance.floor, null, false);
  }

  /** Index of the floor currently built (0 = ground). */
  get floorIndex(): number { return this.floor; }
  /** The current floor's meshes (for debugging / harness: build.ceiling.visible, drawCalls...). */
  get current(): DormFloorBuild | null { return this.build; }
  /** Where a player entering from outside should be placed (ground floor, just inside the door). */
  get entrance(): DormSpawn { return this.layout.entrance; }

  enter(_previousId: string | null): void {
    this.active = true;
    this.registerInteractables();
  }
  exit(_nextId: string | null): void {
    this.active = false;
    this.epoch++;
    this.deps.interactions?.removeByOwner(this.id);
  }
  update(_dt: number, camera: THREE.PerspectiveCamera, _playerX: number, _playerZ: number): void {
    // an orbit camera that rises above the ceiling looks down into the rooms
    if (this.build) this.build.ceiling.visible = camera.position.y < this.layout.ceilingHeight - 0.02;
    if (this.deps.daylight) this.refreshDaylight();
  }

  /** Current time of day for this scene (0 night .. 1 day). */
  get daylight(): number {
    let k: number | null = null;
    if (this.deps.daylight) { try { k = this.deps.daylight(); } catch { k = null; } }
    if (k === null || !Number.isFinite(k)) k = globalDaylight ?? 1;
    return Math.min(1, Math.max(0, k));
  }

  /** Re-apply the time of day to the current floor (no-op when unchanged). */
  refreshDaylight(force = false): void {
    if (!this.build) return;
    const k = this.daylight;
    if (!force && Math.abs(k - this.appliedDaylight) < 0.004) return;
    this.appliedDaylight = k;
    this.build.setDaylight(k);
    if (this.openAir) (this.scene.background as THREE.Color).setRGB(0.03 + 0.55 * k, 0.05 + 0.7 * k, 0.11 + 0.8 * k, THREE.SRGBColorSpace);
  }
  groundAt(_x: number, _z: number): number { return 0; }

  /** Idempotent. Shared materials / prototypes are freed when the last live dorm scene is disposed. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    liveSet.delete(this);
    this.active = false;
    this.epoch++;
    this.deps.interactions?.removeByOwner(this.id);
    this.build?.dispose();
    this.build = null;
    this.floorCollider.grid = new CollisionGrid(4);
    if (--liveScenes <= 0) { liveScenes = 0; disposeDormAssets(); }
  }

  // ---------------------------------------------------------------- floors

  /**
   * Show another floor. `arriveAt` = connector id ('stairs-w' | 'stairs-e' | 'elevator') or an explicit spot;
   * the player is moved there through deps.placePlayer. Returns false for an invalid floor.
   */
  setFloor(index: number, arriveAt: string | DormSpawn | null = 'elevator', announce = true): boolean {
    const fl = Number.isInteger(index) ? this.layout.floors[index] : undefined;
    if (!fl || this.disposed) return false;
    if (index !== this.floor) {
      this.epoch++;
      this.build?.dispose();
      this.build = buildDormFloor(this.layout, index, this.deps.quality, { owner: this.id });
      this.scene.add(this.build.group);
      this.floorCollider.grid = buildFloorCollider(this.layout, index, this.build.colliders);
      this.floor = index;
      this.roomCache = null;
      this.refreshDaylight(true);
      if (this.active) this.registerInteractables();
      this.deps.onFloorChanged?.(index, this);
      if (announce) this.deps.emit?.('ui:toast', { text: `${this.layout.plaque.shortName ?? this.layout.name} — ${floorLabel(index)}`, ms: 1800 });
    }
    if (arriveAt) {
      const spot = typeof arriveAt === 'string' ? fl.connectors.find((c) => c.id === arriveAt) ?? fl.connectors[0] : arriveAt;
      // arriving through a connector: face back out of the stairwell / elevator
      if (spot) this.deps.placePlayer?.(spot.x, spot.z, typeof arriveAt === 'string' ? spot.yaw + Math.PI : spot.yaw, this.collider);
    }
    return true;
  }

  private registerInteractables(): void {
    const sink = this.deps.interactions;
    if (!sink || !this.build) return;
    sink.removeByOwner(this.id);
    for (const it of this.build.interactables) sink.add(it);
  }

  /** Interactables of the current floor (already registered when deps.interactions is given). */
  get interactables(): DormInteractable[] { return this.build?.interactables ?? []; }

  // ---------------------------------------------------------------- interaction

  /**
   * Route the engine's 'interact' event here: `if (scene.handleInteract(ev.target)) ev.handled = true`.
   * Returns true when the target belonged to this scene.
   */
  handleInteract(target: { kind: string; owner: string; data?: unknown }): boolean {
    if (this.disposed || target.owner !== this.id || !target.kind.startsWith('dorm:')) return false;
    const data = target.data as DormInteractData | undefined;
    if (!data) return false;
    switch (data.type) {
      case 'exit': this.deps.onExit?.(this); break;
      case 'plaque': {
        const p = this.layout.plaque;
        if (this.deps.onPlaque) this.deps.onPlaque(p, this);
        else this.deps.emit?.('ui:toast', { text: plaqueText(p), ms: 6000 });
        break;
      }
      case 'stairs': this.setFloor(data.toFloor, data.connectorId); break;
      case 'venue': {
        const h = dormVenueHook();
        if (h) h.enter(data.dormId, data.venueId);
        else this.deps.emit?.('ui:toast', { text: `${data.name} — the dining interior is not loaded.`, ms: 3000 });
        break;
      }
      case 'elevator': {
        const n = this.layout.floors.length;
        const epoch = this.epoch;
        // a picker may answer late: ignore it when the floor changed meanwhile, the scene was exited or disposed
        const done = (to: number | null | undefined): void => {
          if (typeof to !== 'number' || this.epoch !== epoch || to === this.floor) return;
          this.setFloor(to, data.connectorId);
        };
        if (this.deps.pickFloor) {
          const choices: DormFloorChoice[] = this.layout.floors.map((f) => ({ index: f.index, label: f.index === 0 ? 'G' : String(f.level) }));
          let picked: Promise<number | null> | number | null;
          try { picked = this.deps.pickFloor(this.floor, choices); } catch { picked = null; }
          void Promise.resolve(picked).then(done, () => undefined);
        } else if (n > 1) this.setFloor((this.floor + 1) % n, data.connectorId);
        break;
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- rooms / automation

  /** Every room of the building with a safe standing spot. */
  teleportTargets(): DormRoomTarget[] { return (this.targets ??= listEnterableRooms(this.layout)); }

  /** Switch to the room's floor and place the player just inside its door. */
  teleportToRoom(roomId: string): DormRoomTarget | null {
    const t = this.teleportTargets().find((r) => r.roomId === roomId);
    if (!t) return null;
    this.setFloor(t.floor, { x: t.x, z: t.z, yaw: t.yaw }, false);
    return t;
  }

  /** Room containing the point on the current floor (cheap: checks the last hit first). */
  roomAt(x: number, z: number): DormRoom | null {
    if (this.roomCache && pointInRect(this.roomCache.rect, x, z)) return this.roomCache;
    const fl = this.layout.floors[this.floor];
    if (!fl) return null;
    for (const r of fl.rooms) if (pointInRect(r.rect, x, z)) { this.roomCache = r; return r; }
    return null;
  }
}

/** One-line summary of a plaque (toast fallback and tests). */
export function plaqueText(p: DormPlaque): string {
  const bits = [p.name, p.housingTypeLabel, `${p.floors} floor${p.floors === 1 ? '' : 's'}`];
  if (p.yearOpened) bits.push(`opened ${p.yearOpened}`);
  if (p.capacity) bits.push(`${p.capacity} residents`);
  if (p.dining.length) bits.push(`dining: ${p.dining.join(', ')}`);
  return bits.join(' · ');
}
