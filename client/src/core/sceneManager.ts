// Scene manager: the game is always in exactly one GameScene. Exterior scenes
// (one per zone, id "exterior:<zone>") are provided by world/exteriorScene.ts.
// Interior scenes (buildings, classrooms, the bus ride...) can be added by
// implementing GameScene and calling sceneManager.register() + switchTo().
//
// "Carried" objects (the local avatar, remote avatars, anything that must exist
// in whichever scene is active) are re-parented automatically on every switch.

import type * as THREE from 'three';
import type { Collider } from '../world/collision.ts';
import type { SkyLook } from '../world/sky.ts';
import type { GameBus } from './events.ts';

export interface SceneBounds { minX: number; maxX: number; minZ: number; maxZ: number; }

export interface GameScene {
  /** Unique id, e.g. "exterior:ucla" or "interior:way/123". */
  readonly id: string;
  /** The three.js scene rendered while this GameScene is active. */
  readonly scene: THREE.Scene;
  /** Collision world used by the player controller while in this scene. */
  readonly collider: Collider;
  /** Optional rectangle the player is clamped to. */
  readonly bounds?: SceneBounds;
  /** Called when the scene becomes active: register interactables, start effects. */
  enter(previousId: string | null): void;
  /** Called when the scene stops being active: unregister interactables. */
  exit(nextId: string | null): void;
  /** Per-frame update while active. playerX/Z = local player position. */
  update(dt: number, camera: THREE.PerspectiveCamera, playerX: number, playerZ: number): void;
  /**
   * Optional height field: floor height under (x, z); `fromY` = feet height of whoever asks (selects
   * between stacked surfaces). For OUTDOOR scenes the game keeps player.groundY in sync through
   * PlayerController.groundProbe and refuses steps steeper than MAX_CLIMB (player/controller.ts);
   * interior scenes keep managing player.groundY themselves.
   */
  groundAt?(x: number, z: number, fromY?: number): number;
  /** True for scenes under the open sky: Game drives their light rig from the real time / weather and lets it rain there. */
  readonly outdoor?: boolean;
  /** Outdoor scenes with a light rig of their own (exteriors, the bus ride): the rig look of this frame. */
  applySky?(look: SkyLook & { groundScale: readonly [number, number, number] }): void;
  /** Tone mapping while this scene is shown (default: the quality settings' choice, see perf/postfx.ts). */
  readonly toneMapping?: THREE.ToneMapping;
  dispose?(): void;
}

export class SceneManager {
  current: GameScene | null = null;
  private scenes = new Map<string, GameScene>();
  private carried: THREE.Object3D[] = [];

  constructor(private bus: GameBus) {}

  register(scene: GameScene): void { this.scenes.set(scene.id, scene); }
  unregister(id: string): void {
    const s = this.scenes.get(id);
    if (!s || s === this.current) return;
    s.dispose?.(); this.scenes.delete(id);
  }
  get(id: string): GameScene | undefined { return this.scenes.get(id); }
  has(id: string): boolean { return this.scenes.has(id); }
  ids(): string[] { return [...this.scenes.keys()]; }

  /** Objects that follow the player from scene to scene. */
  carry(obj: THREE.Object3D): void {
    if (!this.carried.includes(obj)) this.carried.push(obj);
    this.current?.scene.add(obj);
  }

  switchTo(id: string): GameScene {
    const next = this.scenes.get(id);
    if (!next) throw new Error(`SceneManager: unknown scene "${id}"`);
    const prev = this.current;
    if (prev === next) return next;
    prev?.exit(id);
    this.current = next;
    for (const obj of this.carried) next.scene.add(obj); // add() detaches from the old parent
    next.enter(prev?.id ?? null);
    this.bus.emit('scene:changed', { id, previous: prev?.id ?? null });
    return next;
  }
}
