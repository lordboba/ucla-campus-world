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

import type * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { buildBoelter3420, ROOM_3420, type Boelter3420Room, type RoomInteractable } from '../landmarks/boelter3420.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import type { RoomInfo } from './roomScene.ts';
import { LandmarkRoomScene } from './landmarkRoomScene.ts';

export const LANDMARK_ROOM_KIND = 'landmark-room';
export interface LandmarkRoomData { roomKey: string; item: RoomInteractable; }

export interface LandmarkRoomOptions {
  quality: QualityPreset;
  /** Verified plaque wording (facts.json); omitted = the model's built-in sourced text. */
  plaqueText?: string;
  stampCollected?: boolean;
}

export class Boelter3420Scene extends LandmarkRoomScene<Boelter3420Room> {
  private time = 0;

  constructor(info: RoomInfo, interactions: InteractionSystem, opts: LandmarkRoomOptions) {
    const room = buildBoelter3420({ quality: opts.quality, plaqueText: opts.plaqueText });
    super(info, interactions, room, ROOM_3420, 'Leave room 3420');
    room.setStampCollected(!!opts.stampCollected);
  }

  /** Interactables in scene coordinates (tests walk to them). */
  spots(): Array<{ id: string; kind: RoomInteractable['kind']; x: number; z: number; radius: number; prompt: string }> {
    const D = ROOM_3420.depth, hw = ROOM_3420.width / 2;
    // stand-off: wall-mounted things (the plaque) are approached from inside the room
    return this.room.interactables.map((it) => ({
      id: it.id, kind: it.kind, x: Math.max(-hw + 0.7, Math.min(hw - 0.7, it.pos[0])), z: Math.max(0.7, Math.min(D - 0.7, it.pos[2] + D)), radius: it.radius, prompt: it.prompt,
    }));
  }

  override enter(): void {
    super.enter();
    const items = this.room.interactables, spots = this.spots();
    items.forEach((item, i) => {
      const s = spots[i];
      const data: LandmarkRoomData = { roomKey: this.info.key, item };
      // radii are trimmed so the four spots and the exit do not swallow each other in a 6 x 8 m room
      this.interactions.add({ id: `${this.id}:${item.id}`, kind: LANDMARK_ROOM_KIND, owner: this.id, x: s.x, z: s.z, radius: Math.min(s.radius, 1.5), prompt: item.prompt, data });
    });
  }

  override update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (this.disposed) return;
    this.time += Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    this.room.update(dt, this.time);
    super.update(dt, camera);
  }

  setStampCollected(done: boolean): void { this.room.setStampCollected(done); }
}
