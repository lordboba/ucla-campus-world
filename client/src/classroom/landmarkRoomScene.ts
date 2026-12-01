import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import type { SceneBounds } from '../core/sceneManager.ts';
import { RoomCollider } from '../interior/floorBuild.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import type { RoomLayout } from './layout.ts';
import { roomSceneId, type PhotoPanel, type RoomInfo, type WalkInRoom } from './roomScene.ts';

interface RoomModel {
  group: THREE.Group;
  ceiling: THREE.Object3D;
  colliders: { ring: XZ[]; bottom: number; top: number }[];
  dispose(): void;
}

/** Model coordinates put the door at the origin and the room towards -z.
 * The interior system expects the door at z = depth (for its exit guidance). */
export class LandmarkRoomScene<T extends RoomModel> implements WalkInRoom {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider = new RoomCollider();
  readonly bounds: SceneBounds;
  readonly panels: PhotoPanel[] = [];
  readonly loadedPhotos = 0;
  readonly spawn: { x: number; z: number; yaw: number };
  readonly layout: RoomLayout;
  protected disposed = false;

  constructor(
    readonly info: RoomInfo,
    protected interactions: InteractionSystem,
    readonly room: T,
    size: { width: number; depth: number; height: number; doorWidth: number },
    private exitPrompt: string,
  ) {
    const { width, depth, height, doorWidth } = size;
    this.id = roomSceneId(info.key);
    this.scene.name = this.id;
    this.scene.background = new THREE.Color('#15120e');
    room.group.position.z = depth;
    room.group.updateMatrixWorld(true);
    this.scene.add(room.group);
    for (const c of room.colliders) {
      this.collider.add(c.ring.map(([x, z]): XZ => [x, z + depth]), undefined, c.bottom - 0.05, c.top, this.collider.polys.length);
    }
    this.collider.addRect(-doorWidth / 2 - 0.1, doorWidth / 2 + 0.1, depth, depth + 0.3, -1, height + 1);
    this.collider.ceilY = height;
    this.bounds = { minX: -width / 2, maxX: width / 2, minZ: 0, maxZ: depth };
    this.spawn = { x: 0, z: depth - 1.1, yaw: 0 };
    this.layout = {
      kind: 'landmark', width, depth, height, capacity: 0, capacityKnown: false, seats: [], desks: [],
      boxes: [], solids: [], tiers: null, teaching: false, boardWidth: 0, spawn: this.spawn, style: 0,
    };
  }

  groundAt(): number { return 0; }

  enter(): void {
    this.interactions.add({
      id: `${this.id}:exit`, kind: 'room:exit', owner: this.id, x: 0, z: this.layout.depth - 0.5,
      radius: 1, prompt: this.exitPrompt, data: { key: this.info.key },
    });
  }

  exit(): void { this.interactions.removeByOwner(this.id); }

  update(_dt: number, camera: THREE.PerspectiveCamera): void {
    if (!this.disposed) this.room.ceiling.visible = camera.position.y < this.layout.height - 0.02;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.exit();
    this.room.dispose();
  }
}
