// A dedicated landmark room as a walk-in room scene: Boelter Hall 3420, the 1969 lab modelled in
// landmarks/boelter3420.ts (IMP cabinet, teletype, plaque, stamp pedestal). It implements the same
// WalkInRoom surface as RoomScene, so the interior system treats it like any classroom: scene id
// "room:BOELTER-3420", LocalState.room = "BOELTER-3420", leave through the door in the back wall.
//
// The landmark model is authored with its DOOR at the origin and the room towards -z; RoomScene convention is
// front wall z = 0, door in the back wall z = depth. Shifting the group by +depth in z maps one onto the other
// (x in [-3, 3], z in [0, 8], door at (0, 8)), so no rotation is needed.
//
// Interactables are registered with kind LANDMARK_ROOM_KIND and owner = scene id; data = { roomKey, item } where
// item is the model's RoomInteractable ('plaque' | 'imp' | 'teletype' | 'stamp'). The feature file
// (app/features/boelter3420.ts) listens on the bus and shows the cards / awards the stamp.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { SceneBounds } from '../core/sceneManager.ts';
import { RoomCollider } from '../interior/floorBuild.ts';
import { buildBoelter3420, ROOM_3420, type Boelter3420Room, type RoomInteractable } from '../landmarks/boelter3420.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import type { RoomLayout } from './layout.ts';
import { roomSceneId, type PhotoPanel, type RoomInfo, type WalkInRoom } from './roomScene.ts';

export const LANDMARK_ROOM_KIND = 'landmark-room';
export interface LandmarkRoomData { roomKey: string; item: RoomInteractable; }

export interface LandmarkRoomOptions {
  quality: QualityPreset;
  /** Verified plaque wording (facts.json); omitted = the model's built-in sourced text. */
  plaqueText?: string;
  stampCollected?: boolean;
}

export class Boelter3420Scene implements WalkInRoom {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider = new RoomCollider();
  readonly bounds: SceneBounds;
  readonly panels: PhotoPanel[] = [];
  readonly loadedPhotos = 0;
  readonly spawn: { x: number; z: number; yaw: number };
  readonly layout: RoomLayout;
  readonly room: Boelter3420Room;
  private time = 0;
  private disposed = false;

  constructor(readonly info: RoomInfo, private interactions: InteractionSystem, opts: LandmarkRoomOptions) {
    this.id = roomSceneId(info.key);
    this.scene.name = this.id;
    this.scene.background = new THREE.Color('#15120e');
    const D = ROOM_3420.depth, W = ROOM_3420.width, H = ROOM_3420.height;
    const room = buildBoelter3420({ quality: opts.quality, plaqueText: opts.plaqueText });
    room.group.position.set(0, 0, D);
    room.group.updateMatrixWorld(true);
    room.setStampCollected(!!opts.stampCollected);
    this.room = room;
    this.scene.add(room.group);
    // walls + furniture; the model leaves the 1 m door gap open, so close it (leaving is the 'room:exit' interactable)
    for (const c of room.colliders) this.collider.add(c.ring.map(([x, z]) => [x, z + D] as [number, number]), undefined, c.bottom - 0.05, c.top, this.collider.polys.length);
    this.collider.addRect(-ROOM_3420.doorWidth / 2 - 0.1, ROOM_3420.doorWidth / 2 + 0.1, D, D + 0.3, -1, H + 1);
    this.collider.ceilY = H;
    this.bounds = { minX: -W / 2, maxX: W / 2, minZ: 0, maxZ: D };
    this.spawn = { x: 0, z: D - 1.1, yaw: 0 };
    this.layout = {
      kind: 'landmark', width: W, depth: D, height: H, capacity: 0, capacityKnown: false, seats: [], desks: [], boxes: [], solids: [],
      tiers: null, teaching: false, boardWidth: 0, spawn: { x: 0, z: D - 1.1 }, style: 0,
    };
  }

  groundAt(): number { return 0; }

  /** Interactables in scene coordinates (tests walk to them). */
  spots(): Array<{ id: string; kind: RoomInteractable['kind']; x: number; z: number; radius: number; prompt: string }> {
    const D = ROOM_3420.depth, hw = ROOM_3420.width / 2;
    // stand-off: wall-mounted things (the plaque) are approached from inside the room
    return this.room.interactables.map((it) => ({
      id: it.id, kind: it.kind, x: Math.max(-hw + 0.7, Math.min(hw - 0.7, it.pos[0])), z: Math.max(0.7, Math.min(D - 0.7, it.pos[2] + D)), radius: it.radius, prompt: it.prompt,
    }));
  }

  enter(): void {
    const D = ROOM_3420.depth;
    this.interactions.add({ id: `${this.id}:exit`, kind: 'room:exit', owner: this.id, x: 0, z: D - 0.5, radius: 1.0, prompt: 'Leave room 3420', data: { key: this.info.key } });
    const items = this.room.interactables, spots = this.spots();
    items.forEach((item, i) => {
      const s = spots[i];
      const data: LandmarkRoomData = { roomKey: this.info.key, item };
      // radii are trimmed so the four spots and the exit do not swallow each other in a 6 x 8 m room
      this.interactions.add({ id: `${this.id}:${item.id}`, kind: LANDMARK_ROOM_KIND, owner: this.id, x: s.x, z: s.z, radius: Math.min(s.radius, 1.5), prompt: item.prompt, data });
    });
  }

  exit(): void { this.interactions.removeByOwner(this.id); }

  update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (this.disposed) return;
    this.time += Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    this.room.update(dt, this.time);
    this.room.ceiling.visible = camera.position.y < ROOM_3420.height - 0.02;
  }

  setStampCollected(done: boolean): void { this.room.setStampCollected(done); }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.interactions.removeByOwner(this.id);
    this.room.dispose();
  }
}
