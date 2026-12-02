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
//
// Extension points (used by app/features/*; nothing here knows about dorms, tunnels or landmarks):
//   providers          alternative interiors (InteriorProvider): a provider that claims a building supplies its own
//                      GameScene (e.g. the dorm interiors); enterBuilding / exitBuilding / setFloor / describe /
//                      guide / the chip and the floor picker then work on it exactly like on a generic interior.
//                      enterBuilding(b, i, { generic: true }) forces the generic interior (the "classroom wing").
//   signature          hand-authored interiors (interior/signature/: Powell, Royce, Kerckhoff). NOT an AltInterior: a
//                      signature interior replaces the building's generated PLAN + corridor scene (planFor / the scene
//                      created in enterBuilding), so classroom doors, enterRoom / leaveRoom, locate, guidance, portals
//                      and the floor picker keep working on it; providers are not asked for those buildings.
//   addSpecialRoom()   a dedicated room scene behind an extra corridor door (the Boelter 3420 landmark lab)
//   addPortal()        a door at the east end of a corridor that leads elsewhere (utility tunnels, residence floors)
//   exteriorGround     ground height outdoors (terrain) for the spot the player is put on when leaving

import { keyHint } from '../ui/touchControls.ts';
import './interior.css';
import type * as THREE from 'three';
import type { Building, Classroom } from '../../../shared/types.ts';
import { classroomLayout, genericLayout, type RoomLayout } from '../classroom/layout.ts';
import { PhotoViewer } from '../classroom/photoViewer.ts';
import { RoomScene, type RoomInfo, type WalkInRoom } from '../classroom/roomScene.ts';
import type { GameBus, Guide, InteractEvent, Waypoint } from '../core/events.ts';
import { leaveSpot } from '../world/doorSill.ts';
import type { GameScene, SceneManager } from '../core/sceneManager.ts';
import type { LocalState } from '../core/state.ts';
import type { PlayerController } from '../player/controller.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import { buildingDisplayName, isEnterable } from '../data/campus.ts';
import { importanceOf } from '../data/importance.ts';
import { exitSpot, genericDoorBuilding } from './doorKeys.ts';
import type { EntranceData } from '../world/exteriorScene.ts';
import { portalSpot, type FloorBuildInfo, type PortalDoor } from './floorBuild.ts';
import { FloorPicker } from './floorPicker.ts';
import { InteriorScene, type InteriorSpotData } from './interiorScene.ts';
import { CORRIDOR_W, exitForEntrance, findDoor, floorLabel, floorOf, generateInterior, type DoorSlot, type ExitDoor, type InteriorPlan, type SpecialRoom } from './plan.ts';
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
  /** Graphics settings (perf/settings.ts): signature interiors pick their light / detail budget from them. Optional for tests. */
  readonly perf?: { readonly settings: { preset: string; shadows: number } };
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
  /** Buildings outside every zone, by Building.id (their coordinates are not zone coordinates). */
  readonly offCampus?: ReadonlyMap<string, unknown>;
  roomsOf(buildingId: string): Classroom[];
}

export interface RoomLocation {
  buildingId: string; floor: number; floorLabel: string;
  /** Door position in the interior scene's coordinates. */
  door: { x: number; y: number; z: number };
  label: string;
}

/** A dedicated room behind an extra corridor door (InteriorSystem.addSpecialRoom). */
export interface SpecialRoomSpec extends SpecialRoom {
  /** "Boelter Hall 3420 — Birthplace of the Internet" (chip, HUD label, plaque). */
  title: string;
  subtitle?: string;
  notes?: string[];
  sources?: RoomInfo['sources'];
  /** Build the room scene; its id must be roomSceneId(info.key). Called on every visit, disposed on leaving. */
  create(info: RoomInfo): WalkInRoom;
}

/** A corridor-end door registered with InteriorSystem.addPortal. */
export interface PortalSpec extends Omit<PortalDoor, 'floor'> {
  /** Storey, or 'lowest' (deepest basement / the entry floor) / 'entry'. */
  floor: number | 'lowest' | 'entry';
  onUse(): void;
}

/**
 * An alternative interior of one building (e.g. a dorm): the provider owns the scene's content, the system owns
 * its lifecycle (register / switch / unregister), the player's placement on entry and exit, the chip and state.
 */
export interface AltInterior {
  readonly scene: GameScene;
  readonly title: string;
  /** Where the player appears after coming in from outside. */
  spawn(): { x: number; z: number; y: number; yaw: number };
  /** Storey in plan numbering (1 = entry floor) and all storeys, ascending. */
  floor(): number;
  floors(): number[];
  floorLabel(): string;
  setFloor(floor: number): boolean;
  /** LocalState.room while inside: one key per shared space (e.g. per floor), never a Classroom.id. */
  roomKey(): string | null;
  /** Part of LocalState.indoorLabel after the title and floor (e.g. "Room 304"); '' for none. */
  where(): string;
  chipSub(): string;
  describe(): Record<string, unknown>;
  guide(w: Waypoint): Guide | null;
  openFloorPicker?(): boolean;
  /** 'interact' events while this interior is active (not the exterior 'entrance' kind). */
  handleInteract?(ev: InteractEvent): void;
  frame?(): void;
  /** Called once when the player leaves (any way): drop extra interactables / meshes. The scene itself is disposed by the system. */
  leave?(): void;
  /** Standing spot in front of a portal door shown inside this interior (e.g. the tunnel hatch). */
  portalSpot?(portalId: string): { x: number; z: number; y: number; yaw: number; floor: number } | null;
}

export interface InteriorProvider {
  claims(b: Building): boolean;
  /** Build the interior; null = fall back to the generic one. */
  enter(b: Building, entranceIndex: number): AltInterior | null;
}

export interface EnterOptions {
  /** Skip the providers and open the generic interior (corridors + classroom doors). */
  generic?: boolean;
  /** Exterior position to return to on exit instead of the entrance (buildings outside the zone, e.g. Clark Library). */
  returnPos?: { x: number; z: number };
  /** No "entered building" toast (programmatic hops such as coming up from the tunnels). */
  silent?: boolean;
}

const YAW_EAST = -Math.PI / 2;

export class InteriorSystem {
  readonly viewer: PhotoViewer;
  readonly picker: FloorPicker;
  private plans = new Map<string, InteriorPlan>();
  private building: Building | null = null;
  private scene: InteriorScene | SignatureScene | null = null;
  /**
   * Hand-authored interiors of signature buildings (interior/signature/): for the buildings it has registered it
   * supplies the plan (planFor) and the scene (a SignatureScene with the InteriorScene surface) instead of the
   * generated ones; everything else here (rooms, exits, guidance, chip, portals) works on it unchanged.
   */
  readonly signature: SignatureSupport;
  private room: { door: DoorSlot; scene: WalkInRoom } | null = null;
  /** Alternative interiors, asked in order (first claim wins). Signature buildings are never offered to them. */
  readonly providers: InteriorProvider[] = [];
  /** Ground height outdoors at (x, z); the app sets it to the terrain (flat world: 0). */
  exteriorGround: (x: number, z: number, fromY?: number) => number = () => 0;
  /** Door approach spots (world/doorSill.ts, ~50 ms each): computed on first exit through a door, then reused. */
  private approaches = new Map<string, { x: number; z: number; y: number } | null>();
  private alt: AltInterior | null = null;
  private specials = new Map<string, SpecialRoomSpec[]>();
  private specialByKey = new Map<string, { buildingId: string; spec: SpecialRoomSpec }>();
  private portals = new Map<string, PortalSpec[]>();
  private returnPos: { x: number; z: number } | null = null;
  /** A signature interior whose chunk is still loading: entered (and `then` run) as soon as it arrives. */
  private pendingSig: { buildingId: string; then: Array<() => void> } | null = null;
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
  get inside(): boolean { return !!this.scene || !!this.alt; }
  get currentPlan(): InteriorPlan | null { return this.scene?.plan ?? null; }
  get currentRoom(): WalkInRoom | null { return this.room?.scene ?? null; }
  /** The alternative interior the player is in (dorm ...), else null. */
  get currentAlt(): AltInterior | null { return this.alt; }
  /** Building the player is inside (generic or alternative interior). */
  get currentBuilding(): Building | null { return this.building; }
  /** Entrance index the player came in through. */
  get currentEntrance(): number { return this.entranceIndex; }

  // ------------------------------------------------------------------ extension points
  /** Add a dedicated room to a building (extra door in the corridor core of `spec.floor`). */
  addSpecialRoom(buildingId: string, spec: SpecialRoomSpec): void {
    const list = this.specials.get(buildingId) ?? [];
    if (!list.some((s) => s.key === spec.key)) list.push(spec);
    this.specials.set(buildingId, list);
    this.specialByKey.set(spec.key, { buildingId, spec });
    this.plans.delete(buildingId);
  }

  /** Add a corridor-end door to a building's generic interior. Returns a remover. */
  addPortal(buildingId: string, spec: PortalSpec): () => void {
    const list = this.portals.get(buildingId) ?? [];
    list.push(spec);
    this.portals.set(buildingId, list);
    return () => { const i = list.indexOf(spec); if (i >= 0) list.splice(i, 1); };
  }

  /** Portals of a building with their floors resolved against its plan. */
  portalsOf(buildingId: string): Array<PortalDoor & { onUse(): void }> {
    const plan = this.planFor(buildingId), list = this.portals.get(buildingId);
    if (!plan || !list?.length) return [];
    return list.map((p) => {
      const f = p.floor === 'lowest' ? plan.floors[0].floor : p.floor === 'entry' ? plan.entryFloor : p.floor;
      return { ...p, floor: floorOf(plan, f) ? f : plan.entryFloor };
    });
  }

  /**
   * Put the player in front of a portal door of the building they are in (changes floor when needed).
   * Works in the generic interior and in alternative interiors that show the portal (AltInterior.portalSpot).
   */
  placeAtPortal(portalId: string): boolean {
    if (this.alt) {
      const s = this.alt.portalSpot?.(portalId);
      if (!s) return false;
      if (this.alt.floor() !== s.floor) this.alt.setFloor(s.floor);
      this.place(s.x, s.z, s.y, s.yaw);
      this.syncLabel();
      return true;
    }
    if (this.pendingSig) { this.pendingSig.then.push(() => { this.placeAtPortal(portalId); }); return true; } // signature chunk still loading
    const scene = this.scene;
    if (!scene) return false;
    const all = this.portalsOf(scene.plan.buildingId), p = all.find((x) => x.id === portalId);
    if (!p) return false;
    if (this.room) this.leaveRoom();
    if (this.signature.isScene(scene)) {
      const at = scene.portalStand(portalId);
      if (!at) return false;
      scene.setFloor(p.floor);
      this.host.state.pos[1] = at.y;
      this.place(at.x, at.z, at.y, at.yaw);
      this.syncLabel();
      return true;
    }
    if (scene.floor !== p.floor) this.setFloor(p.floor);
    const onFloor = all.filter((x) => x.floor === p.floor).slice(0, 2);
    const at = portalSpot(scene.floorPlan.x1, Math.max(0, onFloor.indexOf(p)), onFloor.length);
    this.place(at.x - 0.6, at.z, scene.floorPlan.y, Math.PI / 2); // facing west, back to the door
    this.syncLabel();
    return true;
  }

  /** Re-read the alternative interior's floor / room into LocalState and the chip (providers call it after changes). */
  refresh(): void { this.syncLabel(); }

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
      p = generateInterior(b, this.data.roomsOf(buildingId), this.specials.get(buildingId) ?? []);
      p.title = buildingDisplayName(b);
      this.plans.set(buildingId, p);
    }
    return p;
  }

  /** Where a classroom's door is (for waypoint guidance). */
  locate(classroomId: string): RoomLocation | null {
    const buildingId = this.data.hostOf.get(classroomId) ?? this.specialByKey.get(classroomId)?.buildingId;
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
    if (w && this.alt) return this.alt.guide(w);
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
    if (door.floor !== fp.floor) return { text: `Go to ${floorLabel(door.floor)}, room ${door.label} by elevator or stairs`, x: fp.elevator.x, y: fp.y, z: fp.elevator.z, arrived: false };
    return { text: `Room ${door.label}, ${door.side < 0 ? 'left' : 'right'} side of the corridor`, x: door.x, y: fp.y, z: door.z, arrived: false };
  }

  /** Snapshot for tests / debugging. */
  describe(): Record<string, unknown> {
    const s = this.scene, r = this.room?.scene, alt = this.alt;
    if (alt) {
      return {
        inside: true, buildingId: this.building?.id ?? null, title: alt.title, floor: alt.floor(), floors: alt.floors(), doorsOnFloor: 0,
        classroomsOnFloor: 0, classroomsInBuilding: this.building ? this.data.roomsOf(this.building.id).length : 0, room: null,
        viewerOpen: this.viewer.open, pickerOpen: this.picker.open, alt: alt.describe(),
      };
    }
    return {
      inside: !!s, buildingId: s?.plan.buildingId ?? null, title: s?.plan.title ?? null, floor: s?.floor ?? null,
      floors: s?.plan.floors.map((f) => f.floor) ?? [], doorsOnFloor: s?.floorPlan.doors.length ?? 0,
      classroomsOnFloor: s?.floorPlan.classroomCount ?? 0, classroomsInBuilding: s?.plan.classroomCount ?? 0,
      room: r ? { key: r.info.key, title: r.info.title, kind: r.layout.kind, seats: r.layout.seats.length, capacityKnown: r.layout.capacityKnown, width: r.layout.width, depth: r.layout.depth, photos: r.panels.length, photosLoaded: r.loadedPhotos, photosFailed: r.panels.filter((p) => p.failed).length } : null,
      viewerOpen: this.viewer.open, pickerOpen: this.picker.open, alt: null,
      signature: this.signature.isScene(s) ? this.signature.describe(s) : null,
    };
  }

  // ------------------------------------------------------------------ actions
  /**
   * Enter a building through one of its entrances (index into Building.entrances). A provider that claims the
   * building supplies the interior unless `opts.generic` is set.
   */
  enterBuilding(target: string | Building, entranceIndex = 0, opts: EnterOptions = {}): boolean {
    const b = typeof target === 'string' ? this.data.buildingById.get(target) : target;
    if (!b || b.footprint.length < 3) return false;
    // THE ENTERABLE RULE (shared/importance.ts): a building that is not important is exterior only — it has no interior
    if (!isEnterable(b)) {
      if (!opts.silent) this.host.bus.emit('ui:toast', { text: importanceOf(b).walkIn ? `${b.name ?? 'This venue'} is open air. Walk in through the gate.` : `${b.name ?? 'This building'} is exterior only. There is nothing to enter.`, ms: 2200 });
      return false;
    }
    // signature buildings always open their hand-authored interior (it holds their classrooms): no provider is asked
    const provider = opts.generic || this.signature.registered(b.id) ? undefined : this.providers.find((p) => p.claims(b));
    let returnScene: string | null = null, returnPos = opts.returnPos ?? null;
    if (this.inside) {
      if (this.building?.id === b.id && !!this.alt === !!provider) { if (this.room) this.leaveRoom(); return true; }
      // another building, or the other kind of interior of this one: leave first, keep where "outside" is
      returnScene = this.returnScene; returnPos ??= this.building?.id === b.id ? this.returnPos : null;
      this.exitBuilding();
    }
    if (!this.data.buildingById.has(b.id)) this.data.buildingById.set(b.id, b); // e.g. a Rose Bowl zone building
    // signature interior whose chunk is not loaded yet (the first seconds of a session): enter as soon as it
    // arrives, provided the player is still where they asked from
    if (!provider && this.signature.registered(b.id) && !this.signature.ready(b.id)) {
      const from = this.host.state.interior, cur = this.host.scenes.current;
      const pending = { buildingId: b.id, then: [] as Array<() => void> };
      this.pendingSig = pending;
      this.signature.whenLoaded(b.id, () => {
        if (this.pendingSig !== pending) return;
        this.pendingSig = null;
        if (this.host.state.interior !== from || this.host.scenes.current !== cur) return;
        if (this.enterBuilding(b, entranceIndex, opts)) for (const fn of pending.then) fn();
      });
      return true;
    }
    this.pendingSig = null;
    const { host } = this;
    // "outside" is always an exterior scene, also when we come from the tunnels or another indoor scene
    const cur = host.scenes.current?.id ?? null, zoneExt = `exterior:${host.state.zone}`;
    returnScene ??= cur && cur.startsWith('exterior:') ? cur : host.scenes.has(zoneExt) ? zoneExt : cur;
    // a building outside the zone has no door in this world: come back to where the player stood
    if (!returnPos && this.data.offCampus?.has(b.id) && cur?.startsWith('exterior:')) returnPos = { x: host.state.pos[0], z: host.state.pos[2] };
    const alt = provider?.enter(b, entranceIndex) ?? null;
    const plan = alt ? null : this.planFor(b.id);
    if (!alt && !plan) return false;
    this.busy = true;
    try {
      this.returnScene = returnScene; this.returnPos = returnPos;
      this.building = b; this.entranceIndex = entranceIndex;
      host.state.interior = b.id; host.state.room = null;
      if (alt) {
        this.alt = alt;
        host.scenes.register(alt.scene);
        host.scenes.switchTo(alt.scene.id);
        const sp = alt.spawn();
        this.place(sp.x, sp.z, sp.y, sp.yaw);
      } else {
        const scene = this.signature.createScene(b.id, this.portalsOf(b.id)) ?? new InteriorScene(plan!, this.buildInfo(plan!), host.bus, host.state, host.interactions);
        host.scenes.register(scene);
        this.scene = scene;
        const e = exitForEntrance(plan!, entranceIndex);
        if (e.spawn) host.state.pos[1] = e.spawn.y; // signature scenes locate the player on enter
        host.scenes.switchTo(scene.id);
        if (e.spawn) this.place(e.spawn.x, e.spawn.z, e.spawn.y, e.spawn.yaw);
        else this.place(e.x + 1.8, e.z, scene.floorPlan.y, YAW_EAST);
        // Hand-authored interiors: the entrance doors are open in the collider, so the camera of a player who has just
        // stepped in ended up outside, showing the back of the door. Keep it on the inner side of every entrance
        // (door = 1.6 m behind its spawn point, see signature/compat.ts; facing yaw = into the room).
        host.player.cameraDoors = plan!.exits.filter((x) => x.spawn).map((x) => {
          const nx = -Math.sin(x.spawn!.yaw), nz = -Math.cos(x.spawn!.yaw);
          return { x: x.spawn!.x - nx * 1.6, z: x.spawn!.z - nz * 1.6, nx, nz, half: 3.5 };
        });
        if (!host.player.cameraDoors.length) host.player.cameraDoors = null;
      }
      this.savedCamDist ??= host.player.camDist;
      host.player.camDist = Math.min(host.player.camDist, 4.6);
      host.renderer.compile(host.scenes.current!.scene, host.camera);
    } finally { this.busy = false; }
    this.flash(); this.syncLabel();
    if (!opts.silent) {
      if (alt) host.bus.emit('ui:toast', { text: `${alt.title}, ${alt.floorLabel()}`, ms: 2600 });
      else host.bus.emit('ui:toast', { text: `${plan!.title}, ${this.scene!.floorPlan.label}${plan!.classroomCount ? ` · ${plan!.classroomCount} classrooms in this building` : ''}`, ms: 2600 });
    }
    if (plan && !plan.procedural) { if (!opts.silent) this.signature.onEnter(plan); }
    else if (!this.noteShown) {
      this.noteShown = true;
      host.bus.emit('ui:toast', { text: 'Interiors are procedural approximations. Real floor plans are not public. Room numbers, capacities and photos are real.', ms: 6000 });
    }
    return true;
  }

  /** Change storey. `via` decides where the player appears on the new floor. */
  setFloor(floor: number, via: 'elevator' | 'stairs-up' | 'stairs-down' = 'elevator'): boolean {
    if (this.alt) {
      if (!this.alt.setFloor(floor)) return false;
      this.syncLabel();
      return true;
    }
    const scene = this.scene;
    if (!scene) return false;
    if (this.room) this.leaveRoom();
    if (!floorOf(scene.plan, floor)) return false;
    if (floor !== scene.floor) {
      scene.setFloor(floor);
      this.host.renderer.compile(scene.scene, this.host.camera);
      this.flash();
      this.host.bus.emit('ui:toast', { text: `${scene.plan.title}, ${scene.floorPlan.label}`, ms: 1600 });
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
    const special = this.specialByKey.get(key);
    const buildingId = here ?? (classroom ? this.data.hostOf.get(key) : special ? special.buildingId : genericDoorBuilding(key));
    if (!buildingId) return false;
    // rooms live in the generic interior, also when a provider (dorm) owns the building's default interior
    if (this.scene?.plan.buildingId !== buildingId && !this.enterBuilding(buildingId, 0, { generic: true })) return false;
    if (this.pendingSig?.buildingId === buildingId) { this.pendingSig.then.push(() => { this.enterRoom(key); }); return true; } // signature chunk still loading
    const scene = this.scene!;
    if (!scene) return false;
    const door = findDoor(scene.plan, key);
    if (!door) return false;
    if (this.room) { if (this.room.door.key === key) return true; this.leaveRoom(); }
    if (scene.floor !== door.floor) { if (door.out) scene.setFloor(door.floor); else this.setFloor(door.floor); }
    const { host } = this;
    const info = this.roomInfo(scene.plan, door, classroom);
    let rs: WalkInRoom;
    if (door.kind === 'special' && special) rs = special.spec.create(info);
    else {
      const layout: RoomLayout = classroom ? classroomLayout(classroom) : genericLayout(door.key, door.generic ?? 'office');
      rs = new RoomScene(info, layout, host.interactions);
    }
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
    const scene = this.scene ?? this.alt?.scene, b = this.building;
    if (!scene || !b) return false;
    if (this.room) this.leaveRoom();
    const { host } = this;
    let idx = this.entranceIndex;
    if (this.scene && exit) {
      const used = exitForEntrance(this.scene.plan, this.entranceIndex);
      if (exit.index !== used.index) idx = exit.entranceIndex;
    }
    const back = this.returnScene && host.scenes.has(this.returnScene) ? this.returnScene : null;
    // a sealed door (a court with no way out, ExteriorScene.sealedDoors) is never used to leave: the door that was
    // used to come in, else the first open one
    const sealed = (back ? (host.scenes.get(back) as { sealedDoors?: ReadonlySet<string> } | undefined)?.sealedDoors : undefined);
    if (sealed?.has(`${b.id}:${idx}`)) {
      const open = sealed.has(`${b.id}:${this.entranceIndex}`) ? b.entrances.findIndex((_, i) => !sealed.has(`${b.id}:${i}`)) : this.entranceIndex;
      if (open >= 0) idx = open;
    }
    const returnPos = this.returnPos;
    this.busy = true;
    try {
      this.cleanup();
      if (back) {
        const ext = host.scenes.switchTo(back);
        if (returnPos) {
          const y = this.exteriorGround(returnPos.x, returnPos.z);
          host.player.groundY = y;
          host.player.teleport(returnPos.x, returnPos.z, ext.collider, y);
        } else {
          const spot = exitSpot(b, idx, ext.collider, ext.groundAt ? (x, z) => ext.groundAt!(x, z, Infinity) : undefined);
          // Where somebody walking up to this door stands: the highest surface at the stand-off point can be a stair
          // flight or a model's plinth passing over the doorstep (Boelter Hall door 0 put the player 3.4 m up).
          const key = `${ext.id}|${b.id}|${idx}`;
          let ap = this.approaches.get(key);
          if (ap === undefined) {
            ap = null;
            if (ext.groundAt && b.entrances[idx]) {
              try { ap = leaveSpot(b, idx, (x, z, fromY) => ext.groundAt!(x, z, fromY), ext.collider ?? null); } catch { /* keep the stand-off spot */ }
            }
            this.approaches.set(key, ap);
          }
          const px = ap?.x ?? spot.x, pz = ap?.z ?? spot.z;
          // flat world: 0; with terrain the controller's ground probe settles the player on the ground anyway
          const y = ap ? ap.y : this.exteriorGround(px, pz);
          host.player.groundY = y;
          host.player.teleport(px, pz, ext.collider, y);
          host.player.face(Math.atan2(-spot.nx, -spot.nz));
        }
      }
      host.scenes.unregister(scene.id);
    } finally { this.busy = false; }
    this.flash();
    return true;
  }

  openFloorPicker(): boolean {
    if (this.alt) return this.alt.openFloorPicker?.() ?? false;
    const scene = this.scene;
    if (!scene || scene.plan.floors.length < 2) return false;
    const w = this.host.state.waypoint;
    const target = w?.classroomId && w.buildingId === scene.plan.buildingId ? findDoor(scene.plan, w.classroomId)?.floor ?? null : null;
    const sig = !scene.plan.procedural;
    this.picker.show({
      title: scene.plan.title, entryFloor: scene.plan.entryFloor,
      floors: scene.plan.floors.map((f) => ({
        floor: f.floor, label: f.label,
        note: `${f.classroomCount ? `${f.classroomCount} classroom${f.classroomCount === 1 ? '' : 's'}` : sig ? 'halls and rooms' : `${f.doors.length} rooms`}${f.floor < scene.plan.entryFloor ? ' · basement' : ''}`,
      })),
      ...(sig ? { footnote: 'Hand-authored interior based on published descriptions and photos of the real building; details are approximate.' } : {}),
    }, scene.floor, target, (f) => this.setFloor(f, 'elevator'));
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
    if (this.inside) this.exitBuilding();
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
      for (const door of f.doors) {
        if (door.kind === 'special') directory.push(`${f.label} · ${door.label} · ${door.sub}`);
      }
    }
    if (!directory.length) directory.push('No scheduled classrooms in this building.', `${plan.floors.length} floor${plan.floors.length === 1 ? '' : 's'} of offices and common rooms.`);
    return { directory, photoKeys, portals: this.portalsOf(plan.buildingId) };
  }

  private roomInfo(plan: InteriorPlan, door: DoorSlot, c: Classroom | null): RoomInfo {
    const fl = floorLabel(door.floor);
    const special = door.kind === 'special' ? this.specialByKey.get(door.key)?.spec : undefined;
    if (special) {
      return {
        key: door.key, title: special.title, subtitle: special.subtitle ?? `${fl} · ${door.sub}`, classroom: null, photos: [],
        notes: special.notes ?? ['The room is an original reconstruction, not a survey of the real room.'], sources: special.sources,
      };
    }
    if (!c) {
      return {
        key: door.key, title: `${plan.title} ${door.label}`, subtitle: `${fl} · generic room`, classroom: null, photos: [],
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
    if (this.alt) { if (!ev.handled) this.alt.handleInteract?.(ev); return; }
    if (!t.kind.startsWith('int:') || !this.scene) return;
    const { spot } = t.data as InteriorSpotData;
    if (spot.kind === 'portal' && spot.portal) {
      const p = this.portalsOf(this.scene.plan.buildingId).find((x) => x.id === spot.portal!.id);
      if (p) { ev.handled = true; p.onUse(); }
      return;
    }
    if (spot.kind === 'door' && spot.door) ev.handled = this.enterRoom(spot.door.key);
    else if (spot.kind === 'exit') ev.handled = this.exitBuilding(spot.exit);
    else if (spot.kind === 'elevator') ev.handled = this.openFloorPicker();
    else if (spot.kind === 'plaque' && spot.fact) { this.host.bus.emit('ui:toast', { text: `${spot.fact.title}: ${spot.fact.text}${spot.fact.source ? ` (source: ${spot.fact.source})` : ''}`, ms: 9000 }); ev.handled = true; }
    else if (spot.kind === 'stairs-up') ev.handled = this.setFloor(this.scene.floor + 1, 'stairs-up');
    else if (spot.kind === 'stairs-down') ev.handled = this.setFloor(this.scene.floor - 1, 'stairs-down');
  }

  /** Somebody else switched the scene (zone change, bus ride ...): drop our scenes and state. */
  private onSceneChanged(id: string): void {
    const main = this.scene ?? this.alt?.scene;
    if (this.busy || !main) return;
    if (id === main.id || id === this.room?.scene.id) return;
    const ids = [main.id, this.room?.scene.id];
    this.cleanup();
    for (const i of ids) if (i) this.host.scenes.unregister(i);
  }

  /** Reset every piece of indoor state (does not switch scenes). */
  private cleanup(): void {
    const { host } = this;
    this.closeOverlays();
    const room = this.room;
    try { this.alt?.leave?.(); } catch (err) { console.error('[interior] alt.leave failed', err); }
    this.room = null; this.scene = null; this.building = null; this.alt = null; this.returnPos = null;
    host.state.interior = null; host.state.room = null; host.state.floor = null; host.state.indoorLabel = null;
    this.signature.onLeave();
    host.player.groundY = 0;
    if (this.savedCamDist !== null) { host.player.camDist = this.savedCamDist; this.savedCamDist = null; }
    host.player.cameraDoors = null;
    if (room && host.scenes.current !== room.scene) host.scenes.unregister(room.scene.id);
    this.syncChip();
  }

  private frame(): void {
    this.alt?.frame?.();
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
      else if ((this.scene || this.alt) && !this.room && this.host.input.enabled) this.openFloorPicker();
    }
  }

  private syncLabel(): void {
    const s = this.host.state, scene = this.scene, alt = this.alt;
    if (alt) {
      s.floor = alt.floor(); s.room = alt.roomKey();
      s.indoorLabel = [alt.title, alt.floorLabel(), alt.where()].filter(Boolean).join(' · ');
      this.syncChip();
      return;
    }
    if (!scene) { s.floor = null; s.indoorLabel = null; this.syncChip(); return; }
    if (this.signature.isScene(scene) && !this.room) { scene.locatePlayer(s.pos[0], s.pos[1], s.pos[2]); this.sigKey = `${scene.space?.id ?? ''}|${scene.floor}`; }
    s.floor = scene.floor;
    const where = this.room ? (this.room.door.kind !== 'generic' ? `Room ${this.room.door.label}` : this.room.door.label)
      : this.signature.isScene(scene) && scene.space?.hud ? scene.space.name + (approximateSpace(scene.space) && !/approx/i.test(scene.space.name) ? ' (approx.)' : '') : '';
    // the HUD's location line is the only place that can say what kind of interior this is
    // the HUD line stays short (building · floor · space): that a signature interior is a hand-authored approximation is
    // said by the entry toast (signature/system.ts onEnter) and the lobby plaque note (SIGNATURE_NOTE, app/features/facts.ts)
    s.indoorLabel = [scene.plan.title, scene.floorPlan.label, where].filter(Boolean).join(' · ');
    this.syncChip();
  }

  private syncChip(): void {
    const scene = this.scene, room = this.room, alt = this.alt;
    const sigSpace = this.signature.isScene(scene) ? scene.space : null;
    const key = alt ? `${alt.scene.id}|${alt.floor()}|${alt.chipSub()}` : scene ? `${scene.id}|${scene.floor}|${room?.door.key ?? ''}|${sigSpace?.id ?? ''}` : '';
    if (key === this.chipKey) return;
    this.chipKey = key;
    if (!scene && !alt) { this.chip.classList.add('hidden'); this.chip.replaceChildren(); return; }
    const line = document.createElement('div'); line.className = 'int-chip-title';
    const b = document.createElement('b');
    const sub = document.createElement('div'); sub.className = 'int-chip-sub';
    const actions = document.createElement('div'); actions.className = 'int-chip-actions';
    const btn = (text: string, fn: () => void): void => { const x = document.createElement('button'); x.textContent = text; x.addEventListener('click', (e) => { e.stopPropagation(); fn(); (e.currentTarget as HTMLElement).blur(); }); actions.append(x); };
    if (alt) {
      b.textContent = alt.title;
      line.append(b, ` · ${alt.floorLabel()}`);
      line.classList.add('int-chip-dup'); // building · floor is also on the HUD location line (phones drop it)
      sub.textContent = alt.chipSub();
      if (alt.floors().length > 1 && alt.openFloorPicker) btn(keyHint('Floors', 'F'), () => this.openFloorPicker());
      btn('Exit building', () => this.exitBuilding());
      this.chip.replaceChildren(line, sub, actions);
      this.chip.classList.remove('hidden');
      return;
    }
    if (!scene) return;
    if (room) {
      b.textContent = room.scene.info.title;
      sub.textContent = room.scene.info.subtitle;
      btn(keyHint(room.scene.info.photos.length ? 'Photo & info' : 'Room info', 'P'), () => this.openPhoto(0));
      btn('Leave room', () => this.leaveRoom());
    } else {
      b.textContent = scene.plan.title;
      line.append(b, ` · ${scene.floorPlan.label}`);
      line.classList.add('int-chip-dup');
      sub.textContent = !scene.plan.procedural ? [sigSpace?.hud ? sigSpace.name : '', 'hand-authored interior'].filter(Boolean).join(' · ')
        : scene.floorPlan.classroomCount ? `${scene.floorPlan.classroomCount} classroom${scene.floorPlan.classroomCount === 1 ? '' : 's'} on this floor · procedural interior` : 'procedural interior';
      if (scene.plan.floors.length > 1) btn(keyHint('Floors', 'F'), () => this.openFloorPicker());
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
export type { InteriorPlan, FloorPlan, DoorSlot, SpecialRoom } from './plan.ts';
export type { PortalDoor } from './floorBuild.ts';
