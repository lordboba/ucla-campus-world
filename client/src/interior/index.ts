// Interior system: entry point of the "building interiors + classrooms" slice.
//
//   const interiors = registerInteriors(game, campus);
//
// It listens to the 'interact' event (kind 'entrance' from the exterior scene and
// its own kinds 'int:*' / 'room:*'), owns the InteriorScene / RoomScene of the
// building the player is in, and keeps these LocalState fields up to date:
//   state.interior  Building.id while inside a building (lobby, corridor or room), else null
//   state.room      Classroom.id while inside a classroom; the generic door key (it contains '#', so it
//                   never equals a Classroom.id) while inside a generated room — every room is its own
//                   space for remote-player visibility
//   state.floor     storey number while indoors
//   state.indoorLabel  "Boelter Hall · Floor 3 · Room 3400"
// Scene ids: "interior:<Building.id>" and "room:<Classroom.id | generic door key>".
// Interiors are procedural (interior/plan.ts) — real floor plans are not public.

import './interior.css';
import type * as THREE from 'three';
import type { Building, Classroom } from '../../../shared/types.ts';
import { classroomLayout, genericLayout, type RoomLayout } from '../classroom/layout.ts';
import { PhotoViewer } from '../classroom/photoViewer.ts';
import { RoomScene, type RoomInfo } from '../classroom/roomScene.ts';
import type { GameBus, Guide, InteractEvent, Waypoint } from '../core/events.ts';
import type { SceneManager } from '../core/sceneManager.ts';
import type { LocalState } from '../core/state.ts';
import type { PlayerController } from '../player/controller.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import { buildingDisplayName } from '../data/campus.ts';
import { exitSpot, genericDoorBuilding } from './doorKeys.ts';
import type { EntranceData } from '../world/exteriorScene.ts';
import type { FloorBuildInfo } from './floorBuild.ts';
import { FloorPicker } from './floorPicker.ts';
import { InteriorScene, type InteriorSpotData } from './interiorScene.ts';
import { CORRIDOR_W, exitForEntrance, findDoor, floorLabel, floorOf, generateInterior, type DoorSlot, type ExitDoor, type InteriorPlan } from './plan.ts';
import { SignatureSupport, type SignatureHelpers } from './signature/system.ts';
import { approximateSpace, type SignatureScene } from './signature/scene.ts';

/** What the system needs from the game (core/game.ts Game satisfies it structurally). */
export interface InteriorHost {
  readonly bus: GameBus;
  readonly state: LocalState;
  readonly scenes: SceneManager;
  readonly interactions: InteractionSystem;
  readonly player: PlayerController;
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly input: { enabled: boolean; releaseLock(): void };
  readonly ui: { root: HTMLElement };
  addSystem(fn: (dt: number, now: number) => void): () => void;
  blockInput(reason: string, blocked: boolean): void;
}

/** The part of data/campus.ts Campus that is used here. */
export interface InteriorData {
  readonly buildingById: Map<string, Building>;
  readonly classroomById: Map<string, Classroom>;
  /** Classroom.id → Building.id of the building whose interior contains it. */
  readonly hostOf: Map<string, string>;
  /** Classroom ids hosted by a stand-in building. */
  readonly approximate: Set<string>;
  roomsOf(buildingId: string): Classroom[];
}

export interface RoomLocation {
  buildingId: string; floor: number; floorLabel: string;
  /** Door position in the interior scene's coordinates. */
  door: { x: number; y: number; z: number };
  label: string;
}

const YAW_EAST = -Math.PI / 2;

export class InteriorSystem {
  readonly viewer: PhotoViewer;
  readonly picker: FloorPicker;
  private plans = new Map<string, InteriorPlan>();
  private building: Building | null = null;
  private scene: InteriorScene | SignatureScene | null = null;
  /** Hand-authored interiors of signature buildings (interior/signature/). */
  readonly signature: SignatureSupport;
  private room: { door: DoorSlot; scene: RoomScene } | null = null;
  private entranceIndex = 0;
  private returnScene: string | null = null;
  private savedCamDist: number | null = null;
  private noteShown = false;
  private chip: HTMLElement;
  private chipKey = '';
  private sigKey = '';
  private fade: HTMLElement;
  private offs: Array<() => void> = [];
  private busy = false;

  constructor(private host: InteriorHost, private data: InteriorData) {
    const root = host.ui.root;
    this.chip = document.createElement('div');
    this.chip.className = 'int-chip hidden';
    this.chip.dataset.testid = 'indoor-chip';
    this.fade = document.createElement('div');
    this.fade.className = 'int-fade';
    root.append(this.chip, this.fade);
    const onOverlay = (reason: string) => (open: boolean): void => {
      host.blockInput(reason, open);
      if (open) host.input.releaseLock();
    };
    this.viewer = new PhotoViewer(root, onOverlay('photo'));
    this.picker = new FloorPicker(root, onOverlay('floors'));
    this.signature = new SignatureSupport(host, data);

    this.offs.push(host.bus.on('interact', (ev) => this.onInteract(ev)));
    this.offs.push(host.bus.on('scene:changed', ({ id }) => this.onSceneChanged(id)));
    this.offs.push(host.addSystem(() => this.frame()));
    const onKey = (e: KeyboardEvent): void => this.onKey(e);
    window.addEventListener('keydown', onKey);
    this.offs.push(() => window.removeEventListener('keydown', onKey));
  }

  // ------------------------------------------------------------------ queries
  get inside(): boolean { return !!this.scene; }
  get currentPlan(): InteriorPlan | null { return this.scene?.plan ?? null; }
  get currentRoom(): RoomScene | null { return this.room?.scene ?? null; }

  /** Interior plan of a building (cached; deterministic). */
  planFor(buildingId: string): InteriorPlan | null {
    const sig = this.signature.planFor(buildingId);
    if (sig) return sig;
    if (this.signature.registered(buildingId)) { // still loading: generic stand-in, not cached
      const b = this.data.buildingById.get(buildingId);
      return b ? { ...generateInterior(b, this.data.roomsOf(buildingId)), title: buildingDisplayName(b) } : null;
    }
    let p = this.plans.get(buildingId);
    if (!p) {
      const b = this.data.buildingById.get(buildingId);
      if (!b) return null;
      p = generateInterior(b, this.data.roomsOf(buildingId));
      p.title = buildingDisplayName(b);
      this.plans.set(buildingId, p);
    }
    return p;
  }

  /** Where a classroom's door is (for waypoint guidance). */
  locate(classroomId: string): RoomLocation | null {
    const buildingId = this.data.hostOf.get(classroomId);
    const plan = buildingId ? this.planFor(buildingId) : null;
    const door = plan ? findDoor(plan, classroomId) : undefined;
    if (!plan || !door || !buildingId) return null;
    const fp = floorOf(plan, door.floor)!;
    return { buildingId, floor: door.floor, floorLabel: fp.label, door: { x: door.x, y: door.out?.y ?? fp.y, z: door.z }, label: door.label };
  }

  /**
   * Next guidance step towards a waypoint while the player is indoors, in the coordinates of the
   * active scene; null when the player is outdoors (the exterior guidance applies) or there is nothing to say.
   */
  guide(w: Waypoint | null): Guide | null {
    if (!w || !this.scene) return null;
    const plan = this.scene.plan, fp = this.scene.floorPlan;
    const key = w.classroomId;
    if (this.room) {
      const l = this.room.scene.layout, y = this.room.scene.groundAt(l.spawn.x, l.depth - 0.7);
      if (key && this.room.door.key === key) return { text: `You are in ${w.label}`, x: l.spawn.x, y, z: l.depth / 2, arrived: true };
      return { text: 'Leave this room', x: l.spawn.x, y, z: l.depth - 0.7, arrived: false };
    }
    if (this.signature.isScene(this.scene)) return this.signature.guide(this.scene, w, this.host.state.pos);
    const here = w.buildingId === plan.buildingId;
    const door = here && key ? findDoor(plan, key) : undefined;
    if (!here || (key && !door)) {
      const entry = floorOf(plan, plan.entryFloor)!;
      if (fp !== entry) return { text: `Go to ${entry.label} (lobby) and exit`, x: fp.elevator.x, y: fp.y, z: fp.elevator.z, arrived: false };
      const e = exitForEntrance(plan, this.entranceIndex);
      return { text: 'Exit the building', x: e.x + 1, y: fp.y, z: e.z, arrived: false };
    }
    if (!door) return { text: `You are in ${plan.title}`, x: this.host.state.pos[0], y: fp.y, z: this.host.state.pos[2], arrived: true };
    if (door.floor !== fp.floor) return { text: `Go to ${floorLabel(door.floor)}, room ${door.label} — elevator or stairs`, x: fp.elevator.x, y: fp.y, z: fp.elevator.z, arrived: false };
    return { text: `Room ${door.label} — ${door.side < 0 ? 'left' : 'right'} side of the corridor`, x: door.x, y: fp.y, z: door.z, arrived: false };
  }

  /** Snapshot for tests / debugging. */
  describe(): Record<string, unknown> {
    const s = this.scene, r = this.room?.scene;
    return {
      inside: !!s, buildingId: s?.plan.buildingId ?? null, title: s?.plan.title ?? null, floor: s?.floor ?? null,
      floors: s?.plan.floors.map((f) => f.floor) ?? [], doorsOnFloor: s?.floorPlan.doors.length ?? 0,
      classroomsOnFloor: s?.floorPlan.classroomCount ?? 0, classroomsInBuilding: s?.plan.classroomCount ?? 0,
      room: r ? { key: r.info.key, title: r.info.title, kind: r.layout.kind, seats: r.layout.seats.length, capacityKnown: r.layout.capacityKnown, width: r.layout.width, depth: r.layout.depth, photos: r.panels.length, photosLoaded: r.loadedPhotos, photosFailed: r.panels.filter((p) => p.failed).length } : null,
      viewerOpen: this.viewer.open, pickerOpen: this.picker.open,
      signature: this.signature.isScene(s) ? this.signature.describe(s) : null,
    };
  }

  // ------------------------------------------------------------------ actions
  /** Enter a building through one of its entrances (index into Building.entrances). */
  enterBuilding(target: string | Building, entranceIndex = 0): boolean {
    const b = typeof target === 'string' ? this.data.buildingById.get(target) : target;
    if (!b || b.footprint.length < 3) return false;
    if (this.scene) {
      if (this.scene.plan.buildingId === b.id) { if (this.room) this.leaveRoom(); return true; }
      this.exitBuilding();
    }
    if (!this.data.buildingById.has(b.id)) this.data.buildingById.set(b.id, b); // e.g. a Rose Bowl zone building
    // signature interior whose chunk is not loaded yet: enter as soon as it arrives
    if (this.signature.registered(b.id) && !this.signature.ready(b.id)) {
      this.signature.whenLoaded(b.id, () => { if (!this.scene && this.host.state.interior === null) this.enterBuilding(b, entranceIndex); });
      return true;
    }
    const plan = this.planFor(b.id);
    if (!plan) return false;
    const { host } = this;
    this.busy = true;
    try {
      this.returnScene = host.scenes.current?.id ?? null;
      this.building = b; this.entranceIndex = entranceIndex;
      const scene = this.signature.createScene(b.id) ?? new InteriorScene(plan, this.buildInfo(plan), host.bus, host.state, host.interactions);
      host.scenes.register(scene);
      this.scene = scene;
      host.state.interior = b.id; host.state.room = null;
      const e = exitForEntrance(plan, entranceIndex);
      if (e.spawn) host.state.pos[1] = e.spawn.y; // signature scenes locate the player on enter
      host.scenes.switchTo(scene.id);
      if (e.spawn) this.place(e.spawn.x, e.spawn.z, e.spawn.y, e.spawn.yaw);
      else this.place(e.x + 1.8, e.z, scene.floorPlan.y, YAW_EAST);
      this.savedCamDist ??= host.player.camDist;
      host.player.camDist = Math.min(host.player.camDist, 4.6);
      host.renderer.compile(scene.scene, host.camera);
    } finally { this.busy = false; }
    this.flash(); this.syncLabel();
    host.bus.emit('ui:toast', { text: `${plan.title} — ${this.scene.floorPlan.label}${plan.classroomCount ? ` · ${plan.classroomCount} classrooms in this building` : ''}`, ms: 2600 });
    if (!plan.procedural) this.signature.onEnter(plan);
    else if (!this.noteShown) {
      this.noteShown = true;
      host.bus.emit('ui:toast', { text: 'Interiors are procedural approximations — real floor plans are not public. Room numbers, capacities and photos are real.', ms: 6000 });
    }
    return true;
  }

  /** Change storey. `via` decides where the player appears on the new floor. */
  setFloor(floor: number, via: 'elevator' | 'stairs-up' | 'stairs-down' = 'elevator'): boolean {
    const scene = this.scene;
    if (!scene) return false;
    if (this.room) this.leaveRoom();
    if (!floorOf(scene.plan, floor)) return false;
    if (floor !== scene.floor) {
      scene.setFloor(floor);
      this.host.renderer.compile(scene.scene, this.host.camera);
      this.flash();
      this.host.bus.emit('ui:toast', { text: `${scene.plan.title} — ${scene.floorPlan.label}`, ms: 1600 });
    }
    const fp = scene.floorPlan, hw = CORRIDOR_W / 2;
    if (this.signature.isScene(scene)) { this.host.state.pos[1] = fp.y; this.place(fp.elevator.x, fp.elevator.z, fp.y, this.signature.anchorYaw(scene, fp.floor)); }
    else if (via === 'elevator') this.place(fp.elevator.x, fp.elevator.z - 0.3, fp.y, 0);
    else this.place(fp.stairs.x + (via === 'stairs-up' ? 0.7 : -0.7), -hw + 0.7, fp.y, Math.PI); // step out of the stairwell facing the corridor
    this.syncLabel();
    return true;
  }

  /**
   * Walk into a room by its door key (Classroom.id, or a generic door key). Works from anywhere:
   * the host building is entered and the floor changed first when needed.
   */
  enterRoom(key: string): boolean {
    const classroom = this.data.classroomById.get(key) ?? null;
    // Generic door keys are `${Building.id}#${floor}:${slot}`; Building.id may itself contain '#'
    // (secondary outlines of a multipolygon, e.g. "relation/12978307#1"), so never split on the first '#'.
    const here = this.scene && findDoor(this.scene.plan, key) ? this.scene.plan.buildingId : undefined;
    const buildingId = here ?? (classroom ? this.data.hostOf.get(key) : genericDoorBuilding(key));
    if (!buildingId) return false;
    if (this.scene?.plan.buildingId !== buildingId && !this.enterBuilding(buildingId)) return false;
    const scene = this.scene!;
    const door = findDoor(scene.plan, key);
    if (!door) return false;
    if (this.room) { if (this.room.door.key === key) return true; this.leaveRoom(); }
    if (scene.floor !== door.floor) { if (door.out) scene.setFloor(door.floor); else this.setFloor(door.floor); }
    const { host } = this;
    const info = this.roomInfo(scene.plan, door, classroom);
    const layout: RoomLayout = classroom ? classroomLayout(classroom) : genericLayout(door.key, door.generic ?? 'office');
    const rs = new RoomScene(info, layout, host.interactions);
    this.busy = true;
    try {
      host.scenes.register(rs);
      this.room = { door, scene: rs };
      host.state.room = door.key;
      host.scenes.switchTo(rs.id);
      this.place(rs.spawn.x, rs.spawn.z, rs.groundAt(rs.spawn.x, rs.spawn.z), rs.spawn.yaw);
      host.renderer.compile(rs.scene, host.camera);
    } finally { this.busy = false; }
    this.flash(); this.syncLabel();
    return true;
  }

  /** Back to the corridor, in front of the room's door. */
  leaveRoom(): boolean {
    const room = this.room, scene = this.scene, host = this.host;
    if (!room || !scene) return false;
    this.viewer.close();
    this.busy = true;
    try {
      this.room = null;
      this.host.state.room = null;
      this.host.scenes.switchTo(scene.id);
      this.host.scenes.unregister(room.scene.id); // disposes geometry and photo textures
      const d = room.door;
      if (d.out) { host.state.pos[1] = d.out.y; this.place(d.out.x, d.out.z, d.out.y, d.out.yaw); }
      else this.place(d.x, d.side * (CORRIDOR_W / 2 - 0.9), scene.floorPlan.y, d.side < 0 ? Math.PI : 0);
    } finally { this.busy = false; }
    this.flash(); this.syncLabel();
    return true;
  }

  /** Leave the building: through `exit` when given, else through the entrance that was used to come in. */
  exitBuilding(exit?: ExitDoor): boolean {
    const scene = this.scene, b = this.building;
    if (!scene || !b) return false;
    if (this.room) this.leaveRoom();
    const { host } = this;
    const used = exitForEntrance(scene.plan, this.entranceIndex);
    const idx = exit && exit.index !== used.index ? exit.entranceIndex : this.entranceIndex;
    const back = this.returnScene && host.scenes.has(this.returnScene) ? this.returnScene : null;
    this.busy = true;
    try {
      this.cleanup();
      if (back) {
        const ext = host.scenes.switchTo(back);
        const spot = exitSpot(b, idx, ext.collider);
        host.player.groundY = 0;
        host.player.teleport(spot.x, spot.z, ext.collider, 0);
        host.player.face(Math.atan2(-spot.nx, -spot.nz));
      }
      host.scenes.unregister(scene.id);
    } finally { this.busy = false; }
    this.flash();
    return true;
  }

  openFloorPicker(): boolean {
    const scene = this.scene;
    if (!scene || scene.plan.floors.length < 2) return false;
    const w = this.host.state.waypoint;
    const target = w?.classroomId && w.buildingId === scene.plan.buildingId ? findDoor(scene.plan, w.classroomId)?.floor ?? null : null;
    this.picker.show(scene.plan, scene.floor, target, (f) => this.setFloor(f, 'elevator'));
    if (!scene.plan.procedural) { const note = this.picker.el.querySelector('.int-note'); if (note) note.textContent = 'Hand-authored interior based on published descriptions and photos of the real building; details are approximate.'; }
    return true;
  }

  /** Open the full-screen photo / info viewer of the current room. */
  openPhoto(index = 0): boolean {
    const r = this.room?.scene;
    if (!r) return false;
    this.viewer.show(r.info, r.layout, index);
    return true;
  }

  closeOverlays(): void { this.viewer.close(); this.picker.close(); }

  dispose(): void {
    this.closeOverlays();
    if (this.scene) this.exitBuilding();
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.chip.remove(); this.fade.remove(); this.viewer.el.remove(); this.picker.el.remove();
  }

  // ------------------------------------------------------------------ internals
  private place(x: number, z: number, y: number, yaw: number): void {
    const p = this.host.player;
    p.groundY = y;
    p.teleport(x, z, this.host.scenes.current?.collider, y);
    p.face(yaw);
    p.camPitch = Math.min(p.camPitch, 0.3);
  }

  private buildInfo(plan: InteriorPlan): FloorBuildInfo {
    const rooms = this.data.roomsOf(plan.buildingId);
    const photoKeys = new Set(rooms.filter((c) => c.photos.length).map((c) => c.id));
    const directory: string[] = [];
    for (const f of [...plan.floors].reverse()) {
      const cls = f.doors.filter((d) => d.kind === 'classroom');
      if (cls.length) directory.push(`${f.label}:  ${cls.length === 1 ? `room ${cls[0].label}` : `${cls.length} classrooms, ${cls[0].label} – ${cls[cls.length - 1].label}`}`);
    }
    if (!directory.length) directory.push('No scheduled classrooms in this building.', `${plan.floors.length} floor${plan.floors.length === 1 ? '' : 's'} of offices and common rooms.`);
    return { directory, photoKeys };
  }

  private roomInfo(plan: InteriorPlan, door: DoorSlot, c: Classroom | null): RoomInfo {
    const fl = floorLabel(door.floor);
    if (!c) {
      return {
        key: door.key, title: `${plan.title} — ${door.label}`, subtitle: `${fl} · generic room`, classroom: null, photos: [],
        notes: ['This room is generated: the building has no published classroom data for it.'],
      };
    }
    const notes: string[] = [];
    if (this.data.approximate.has(c.id)) notes.push(`Shown inside ${plan.title}: ${c.buildingName} has no enterable outline in the map data, so its rooms are hosted by a stand-in building.`);
    notes.push('The room layout is a procedural approximation, not the real floor plan.');
    return {
      key: c.id, title: `${c.buildingName} ${c.room}`, classroom: c, photos: c.photos, notes,
      subtitle: [fl, c.type ?? 'Room', c.capacity ? `${c.capacity} seats` : 'capacity not published'].join(' · '),
    };
  }

  private onInteract(ev: InteractEvent): void {
    const t = ev.target;
    if (t.kind === 'entrance') {
      const d = t.data as EntranceData;
      ev.handled = this.enterBuilding(d.building, d.entranceIndex);
      return;
    }
    if (t.kind === 'room:exit') { ev.handled = this.leaveRoom(); return; }
    if (t.kind === 'room:photo') { ev.handled = this.openPhoto((t.data as { index: number }).index); return; }
    if (!t.kind.startsWith('int:') || !this.scene) return;
    const { spot } = t.data as InteriorSpotData;
    if (spot.kind === 'door' && spot.door) ev.handled = this.enterRoom(spot.door.key);
    else if (spot.kind === 'exit') ev.handled = this.exitBuilding(spot.exit);
    else if (spot.kind === 'elevator') ev.handled = this.openFloorPicker();
    else if (spot.kind === 'plaque' && spot.fact) { this.host.bus.emit('ui:toast', { text: `${spot.fact.title} — ${spot.fact.text}${spot.fact.source ? ` (source: ${spot.fact.source})` : ''}`, ms: 9000 }); ev.handled = true; }
    else if (spot.kind === 'stairs-up') ev.handled = this.setFloor(this.scene.floor + 1, 'stairs-up');
    else if (spot.kind === 'stairs-down') ev.handled = this.setFloor(this.scene.floor - 1, 'stairs-down');
  }

  /** Somebody else switched the scene (zone change, bus ride ...): drop our scenes and state. */
  private onSceneChanged(id: string): void {
    if (this.busy || !this.scene) return;
    if (id === this.scene.id || id === this.room?.scene.id) return;
    const ids = [this.scene.id, this.room?.scene.id];
    this.cleanup();
    for (const i of ids) if (i) this.host.scenes.unregister(i);
  }

  /** Reset every piece of indoor state (does not switch scenes). */
  private cleanup(): void {
    const { host } = this;
    this.closeOverlays();
    const room = this.room;
    this.room = null; this.scene = null; this.building = null;
    host.state.interior = null; host.state.room = null; host.state.floor = null; host.state.indoorLabel = null;
    host.player.groundY = 0;
    if (this.savedCamDist !== null) { host.player.camDist = this.savedCamDist; this.savedCamDist = null; }
    if (room && host.scenes.current !== room.scene) host.scenes.unregister(room.scene.id);
    this.syncChip();
  }

  private frame(): void {
    if (!this.room && this.signature.isScene(this.scene) && this.host.scenes.current === this.scene) {
      const key = `${this.scene.space?.id ?? ''}|${this.scene.floor}`;
      if (key !== this.sigKey) { this.sigKey = key; this.syncLabel(); }
    }
    const room = this.room?.scene;
    if (room && this.host.scenes.current === room) {
      const s = this.host.state;
      this.host.player.groundY = room.groundAt(s.pos[0], s.pos[2]);
    }
  }

  private onKey(e: KeyboardEvent): void {
    const typing = ((): boolean => { const t = e.target as HTMLElement | null; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); })();
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape') { if (this.viewer.open || this.picker.open) { this.closeOverlays(); e.stopPropagation(); } return; }
    if (e.code === 'KeyP' && !e.repeat) {
      if (this.viewer.open) this.viewer.close();
      else if (this.room && this.host.input.enabled) this.openPhoto(0);
      return;
    }
    if (this.viewer.open) { if (e.code === 'ArrowLeft') this.viewer.step(-1); else if (e.code === 'ArrowRight') this.viewer.step(1); return; }
    if (e.code === 'KeyF' && !e.repeat) {
      if (this.picker.open) this.picker.close();
      else if (this.scene && !this.room && this.host.input.enabled) this.openFloorPicker();
    }
  }

  private syncLabel(): void {
    const s = this.host.state, scene = this.scene;
    if (!scene) { s.floor = null; s.indoorLabel = null; s.indoorKind = null; this.syncChip(); return; }
    if (this.signature.isScene(scene) && !this.room) { scene.locatePlayer(s.pos[0], s.pos[1], s.pos[2]); this.sigKey = `${scene.space?.id ?? ''}|${scene.floor}`; }
    s.floor = scene.floor;
    s.indoorKind = scene.plan.procedural ? 'procedural' : 'signature';
    const where = this.room ? (this.room.door.kind === 'classroom' ? `Room ${this.room.door.label}` : this.room.door.label) : this.signature.isScene(scene) && scene.space?.hud ? scene.space.name + (approximateSpace(scene.space) && !/approx/i.test(scene.space.name) ? ' (approx.)' : '') : '';
    s.indoorLabel = [scene.plan.title, scene.floorPlan.label, where].filter(Boolean).join(' · ');
    this.syncChip();
  }

  private syncChip(): void {
    const scene = this.scene, room = this.room;
    const sigSpace = this.signature.isScene(scene) ? scene.space : null;
    const key = scene ? `${scene.id}|${scene.floor}|${room?.door.key ?? ''}|${sigSpace?.id ?? ''}` : '';
    if (key === this.chipKey) return;
    this.chipKey = key;
    if (!scene) { this.chip.classList.add('hidden'); this.chip.replaceChildren(); return; }
    const line = document.createElement('div');
    const b = document.createElement('b');
    const sub = document.createElement('div'); sub.className = 'int-chip-sub';
    const actions = document.createElement('div'); actions.className = 'int-chip-actions';
    const btn = (text: string, fn: () => void): void => { const x = document.createElement('button'); x.textContent = text; x.addEventListener('click', (e) => { e.stopPropagation(); fn(); (e.currentTarget as HTMLElement).blur(); }); actions.append(x); };
    if (room) {
      b.textContent = room.scene.info.title;
      sub.textContent = room.scene.info.subtitle;
      btn(room.scene.info.photos.length ? 'Photo & info (P)' : 'Room info (P)', () => this.openPhoto(0));
      btn('Leave room', () => this.leaveRoom());
    } else {
      b.textContent = scene.plan.title;
      line.append(b, ` · ${scene.floorPlan.label}`);
      sub.textContent = !scene.plan.procedural ? [sigSpace?.hud ? sigSpace.name : '', 'hand-authored interior'].filter(Boolean).join(' · ')
        : scene.floorPlan.classroomCount ? `${scene.floorPlan.classroomCount} classroom${scene.floorPlan.classroomCount === 1 ? '' : 's'} on this floor · procedural interior` : 'procedural interior';
      if (scene.plan.floors.length > 1) btn('Floors (F)', () => this.openFloorPicker());
      btn('Exit building', () => this.exitBuilding());
    }
    if (room) line.append(b);
    this.chip.replaceChildren(line, sub, actions);
    this.chip.classList.remove('hidden');
  }

  private flash(): void {
    this.fade.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => this.fade.classList.remove('on')));
  }
}

/** Create the interior system and hook it into the game. */
export function registerInteriors(host: InteriorHost, data: InteriorData): InteriorSystem {
  const sys = new InteriorSystem(host, data);
  // window.__game.signature: test / screenshot helpers of signature interiors (main.ts defines __game)
  const w = (typeof window !== 'undefined' ? window : undefined) as unknown as { __game?: Record<string, unknown> } | undefined;
  if (w?.__game && !('signature' in w.__game)) {
    const helpers: SignatureHelpers = sys.signature.helpers(sys);
    Object.defineProperty(w.__game, 'signature', { value: helpers, enumerable: true });
  }
  return sys;
}

export { exitSpot, genericDoorBuilding } from './doorKeys.ts';
export { interiorSceneId } from './interiorScene.ts';
export { roomSceneId } from '../classroom/roomScene.ts';
export { generateInterior, validatePlan, findDoor, floorOf, FLOOR_H, ENTRY_FLOOR } from './plan.ts';
export type { InteriorPlan, FloorPlan, DoorSlot } from './plan.ts';
