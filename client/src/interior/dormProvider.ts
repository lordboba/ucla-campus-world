// Dorm interiors as an alternative interior provider (InteriorSystem.providers): a building that belongs to a
// dorm of world/dorms.json opens the DormInteriorScene (client/src/dorms) instead of the generic corridor
// interior. The InteriorSystem keeps owning the lifecycle (enter / exit / chip / state), this file adapts the
// dorm scene to it:
//   state.interior = Building.id          (set by the system)
//   state.room     = "#floor:<index>"     one shared space per floor (every floor is modelled at y = 0, so the
//                                          3 m storey rule of net/remotePlayers.ts cannot separate them)
//   state.floor    = level (1 = ground)   plan numbering, like generic interiors
// Layouts are generated per BUILDING (footprint hint of the building entered), so two players in the same wing
// always see the same rooms. Room numbers are DormUnit.number = level * 100 + n, the scheme the Dorm Move-In
// quest assumes (shared/quests/generators.ts dormRoomNumber).
//
// "Links" are extra doors on the lobby's street wall next to the exit: the classroom wing (dorm buildings that
// also host registrar classrooms keep those rooms in the generic interior) and whatever the features add
// through DormLinkSource (the utility-tunnel hatch).

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Building, Dorm } from '../../../shared/types.ts';
import type { Guide, InteractEvent, Waypoint } from '../core/events.ts';
import { DormInteriorScene, footprintHintFromRing, generateDormBuilding, furnitureRect, isSolid, type DormLayout, type DormPlaque, type DormRoom, type DormRoomTarget } from '../dorms/index.ts';
import type { AltInterior, InteriorHost, InteriorProvider, InteriorSystem } from './index.ts';
import { disposeTree, faceYaw, signMesh, signTexture } from './signs.ts';

export const DORM_LINK_KIND = 'dorm:link';

/** An extra door in a dorm lobby. */
export interface DormLink {
  /** Unique within the building; a tunnel hatch uses the portal id ("tunnel:tn040") so placeAtPortal finds it. */
  id: string;
  label: string;
  lines?: string[];
  prompt: string;
  style?: 'hatch' | 'door';
  onUse(): void;
}

export interface DormProviderOptions {
  quality(): QualityPreset;
  /** Number of registrar classrooms hosted by a building (adds the "Classroom wing" link when > 0). */
  classroomsIn(buildingId: string): number;
  /** Extra lobby doors for a building (tunnel hatch ...). */
  links?(building: Building): DormLink[];
  onPlaque(dorm: Dorm, plaque: DormPlaque, layout: DormLayout): void;
  /** The player walked into a dorm building. */
  onEnter?(dorm: Dorm, building: Building): void;
}

const roomWhere = (r: DormRoom | null): string => {
  if (!r || r.kind === 'corridor') return '';
  return r.number !== undefined && /^\d+$/.test(r.label) ? `Room ${r.label}` : r.label;
};

export class DormInteriors implements InteriorProvider {
  readonly byBuilding = new Map<string, Dorm>();
  readonly byId = new Map<string, Dorm>();
  private layouts = new Map<string, DormLayout>();

  constructor(private host: InteriorHost, private interiors: InteriorSystem, private buildingById: Map<string, Building>, dorms: readonly Dorm[], private opts: DormProviderOptions) {
    for (const d of dorms) {
      this.byId.set(d.id, d);
      for (const id of d.osmBuildingIds) if (!this.byBuilding.has(id)) this.byBuilding.set(id, d);
    }
  }

  /** The building that carries a dorm's main entrance (and its canonical layout / room numbers). */
  primaryBuilding(dorm: Dorm): Building | undefined {
    const ids = [dorm.primaryOsmBuildingId, ...dorm.osmBuildingIds].filter((x): x is string => !!x);
    for (const id of ids) { const b = this.buildingById.get(id); if (b && b.entrances.length) return b; }
    return undefined;
  }

  /** Deterministic layout of one dorm building (cached). */
  layoutFor(buildingId: string): DormLayout | null {
    let l = this.layouts.get(buildingId);
    if (!l) {
      const dorm = this.byBuilding.get(buildingId), b = this.buildingById.get(buildingId);
      if (!dorm || !b) return null;
      l = generateDormBuilding(dorm, { footprintHint: footprintHintFromRing(b.footprint) });
      this.layouts.set(buildingId, l);
    }
    return l;
  }

  /** Canonical layout of a dorm (its primary building). */
  layout(dormId: string): DormLayout | null {
    const d = this.byId.get(dormId), b = d && this.primaryBuilding(d);
    return b ? this.layoutFor(b.id) : null;
  }

  /** Resident units of a dorm as the Dorm Move-In quest wants them (opts.roomNumbers). */
  roomNumbers(dorm: Dorm): { room: string; floor: number }[] {
    const l = this.layout(dorm.id);
    if (!l) return [];
    const out: { room: string; floor: number }[] = [];
    for (const f of l.floors) for (const u of f.units) out.push({ room: String(u.number), floor: f.level });
    return out;
  }

  claims(b: Building): boolean { return this.byBuilding.has(b.id) && b.entrances.length > 0; }

  enter(b: Building): AltInterior | null {
    const dorm = this.byBuilding.get(b.id), layout = this.layoutFor(b.id);
    if (!dorm || !layout) return null;
    const links: DormLink[] = [];
    const rooms = this.opts.classroomsIn(b.id);
    if (rooms > 0) {
      links.push({
        id: 'classrooms', label: 'Classroom wing', lines: [`${rooms} scheduled classroom${rooms === 1 ? '' : 's'}`], style: 'door',
        prompt: `Classroom wing (${rooms} classroom${rooms === 1 ? '' : 's'})`,
        onUse: () => { this.interiors.enterBuilding(b, this.interiors.currentEntrance, { generic: true }); },
      });
    }
    links.push(...(this.opts.links?.(b) ?? []));
    const alt = new DormAlt(this.host, this.interiors, dorm, b, layout, links.slice(0, 2), this.opts);
    this.opts.onEnter?.(dorm, b);
    return alt;
  }
}

interface PlacedLink { link: DormLink; x: number; z: number; }

export class DormAlt implements AltInterior {
  readonly scene: DormInteriorScene;
  readonly title: string;
  private ready = false;
  private lastRoom: DormRoom | null = null;
  private linkGroup: THREE.Group | null = null;
  private placed: PlacedLink[] = [];
  private linksDirty = true;
  private readonly linkOwner: string;

  constructor(private host: InteriorHost, private interiors: InteriorSystem, readonly dorm: Dorm, readonly building: Building, readonly layout: DormLayout, private links: DormLink[], opts: DormProviderOptions) {
    this.title = dorm.shortName ?? dorm.name;
    this.scene = new DormInteriorScene(layout, {
      quality: opts.quality(),
      interactions: host.interactions,
      emit: (t, p) => host.bus.emit(t, p),
      placePlayer: (x, z, yaw, col) => { host.player.groundY = 0; host.player.teleport(x, z, col, 0); host.player.face(yaw); },
      onExit: () => { this.interiors.exitBuilding(); },
      onPlaque: (plaque) => opts.onPlaque(dorm, plaque, layout),
      onFloorChanged: () => {
        this.linksDirty = true; this.lastRoom = null;
        if (!this.ready) return;
        if (this.host.scenes.current === this.scene) this.syncLinks();
        this.interiors.refresh();
      },
      pickFloor: (current) => new Promise<number | null>((resolve) => { if (!this.showPicker((f) => resolve(f - 1), current + 1)) resolve(null); }),
    });
    this.linkOwner = `${this.scene.id}:links`;
    this.placeLinks();
    this.ready = true;
  }

  // ---------------------------------------------------------------- AltInterior
  /** Called by the system right after the scene became active: the lobby links go live with it. */
  spawn(): { x: number; z: number; y: number; yaw: number } { this.syncLinks(); const e = this.layout.entrance; return { x: e.x, z: e.z, y: 0, yaw: e.yaw }; }
  floor(): number { return this.scene.floorIndex + 1; }
  floors(): number[] { return this.layout.floors.map((f) => f.level); }
  floorLabel(): string { return this.scene.floorIndex === 0 ? 'Floor 1 (ground)' : `Floor ${this.scene.floorIndex + 1}`; }
  setFloor(floor: number): boolean { return this.scene.setFloor(Math.round(floor) - 1, 'elevator'); }
  roomKey(): string { return `#floor:${this.scene.floorIndex}`; }
  where(): string { return roomWhere(this.currentRoom()); }
  chipSub(): string { return [this.layout.plaque.housingTypeLabel, this.where() || 'procedural interior'].join(' · '); }

  currentRoom(): DormRoom | null { const p = this.host.state.pos; return this.scene.roomAt(p[0], p[2]); }

  describe(): Record<string, unknown> {
    const fl = this.layout.floors[this.scene.floorIndex], r = this.currentRoom();
    return {
      type: 'dorm', dormId: this.dorm.id, name: this.dorm.name, housingType: this.dorm.housingType, buildingId: this.building.id,
      floorIndex: this.scene.floorIndex, floors: this.layout.floors.length, roomsOnFloor: fl?.rooms.length ?? 0, unitsOnFloor: fl?.units.length ?? 0,
      room: r ? { id: r.id, label: r.label, kind: r.kind, number: r.number ?? null, beds: r.beds, furniture: r.furniture.length } : null,
      links: this.placed.map((p) => p.link.id), width: this.layout.width, depth: this.layout.depth,
      drawCalls: this.scene.current ? countMeshes(this.scene.current.group) : 0,
    };
  }

  guide(w: Waypoint): Guide | null {
    const s = this.host.state, idx = this.scene.floorIndex, fl = this.layout.floors[idx];
    const lift = fl.connectors.find((c) => c.kind === 'elevator') ?? fl.connectors[0];
    const toGround = (text: string): Guide => ({ text, x: lift?.x ?? s.pos[0], y: 0, z: lift?.z ?? s.pos[2], arrived: false });
    const here = w.buildingId === this.building.id;
    if (here && w.classroomId) {
      const link = this.placed.find((p) => p.link.id === 'classrooms');
      if (!link) return { text: `You are in ${this.title}`, x: s.pos[0], y: 0, z: s.pos[2], arrived: true };
      if (idx !== 0) return toGround(`Go to the ground floor. The classroom wing door is in the lobby.`);
      return { text: `Classroom wing door (lobby), then room ${w.room ?? ''}`.trim(), x: link.x, y: 0, z: link.z, arrived: false };
    }
    if (here && w.room) {
      // a resident room / named room of this dorm (quests): floor first, then the room's door
      const want = w.floor !== undefined ? w.floor - 1 : undefined;
      const t = this.scene.teleportTargets().find((r) => r.label === w.room && (want === undefined || r.floor === want));
      if (t) {
        if (t.floor !== idx) return toGround(`Go to floor ${t.floor + 1}, room ${t.label} by elevator or stairs`);
        const arrived = this.currentRoom()?.label === t.label;
        return { text: arrived ? `You are in room ${t.label}` : `Room ${t.label}`, x: t.x, y: 0, z: t.z, arrived };
      }
    }
    if (here) return { text: `You are in ${this.title}`, x: s.pos[0], y: 0, z: s.pos[2], arrived: true };
    if (idx !== 0) return toGround('Go to the ground floor (lobby) and exit');
    const exit = this.scene.interactables.find((i) => i.kind === 'dorm:exit');
    return { text: 'Exit the building', x: exit?.x ?? this.layout.entrance.x, y: 0, z: exit?.z ?? this.layout.entrance.z, arrived: false };
  }

  openFloorPicker(): boolean { return this.showPicker((f) => { this.setFloor(f); this.interiors.refresh(); }, this.floor()); }

  handleInteract(ev: InteractEvent): void {
    const t = ev.target;
    if (t.kind === DORM_LINK_KIND && t.owner === this.linkOwner) {
      const link = this.placed.find((p) => p.link.id === (t.data as { id: string }).id);
      if (link) { ev.handled = true; link.link.onUse(); }
      return;
    }
    if (this.scene.handleInteract(t)) { ev.handled = true; if (this.ready) this.interiors.refresh(); }
  }

  frame(): void {
    if (this.host.scenes.current !== this.scene) return;
    this.host.player.groundY = 0;
    if (this.linksDirty) this.syncLinks();
    const r = this.currentRoom();
    if (r !== this.lastRoom) { this.lastRoom = r; this.interiors.refresh(); }
  }

  leave(): void {
    this.host.interactions.removeByOwner(this.linkOwner);
    if (this.linkGroup) { this.linkGroup.removeFromParent(); disposeTree(this.linkGroup); this.linkGroup = null; }
  }

  portalSpot(portalId: string): { x: number; z: number; y: number; yaw: number; floor: number } | null {
    const p = this.placed.find((x) => x.link.id === portalId);
    return p ? { x: p.x, z: p.z, y: 0, yaw: this.layout.entrance.yaw, floor: 1 } : null;
  }

  // ---------------------------------------------------------------- rooms (automation, quests)
  targets(): DormRoomTarget[] { return this.scene.teleportTargets(); }

  /** Put the player in a room: by room id, or by door label (first match; `floor` = level narrows it). */
  goToRoom(ref: string, level?: number): DormRoomTarget | null {
    const all = this.targets();
    const t = all.find((r) => r.roomId === ref) ?? all.find((r) => r.label === ref && (level === undefined || r.floor === level - 1)) ?? all.find((r) => r.label === ref);
    if (!t) return null;
    const got = this.scene.teleportToRoom(t.roomId);
    this.lastRoom = null;
    this.interiors.refresh();
    return got;
  }

  // ---------------------------------------------------------------- internals
  private showPicker(pick: (floor: number) => void, current: number): boolean {
    if (this.layout.floors.length < 2) return false;
    const w = this.host.state.waypoint;
    const target = w?.buildingId === this.building.id ? (w.classroomId ? 1 : w.floor ?? null) : null;
    this.interiors.picker.show({
      title: this.title, entryFloor: 1,
      floors: this.layout.floors.map((f) => ({
        floor: f.level, label: f.index === 0 ? 'Floor 1 (ground)' : `Floor ${f.level}`,
        note: f.units.length ? `${f.units.length} ${f.units[0].layout === 'room' ? 'resident rooms' : f.units[0].layout === 'suite' ? 'suites' : 'apartments'}` : 'common rooms',
      })),
      footnote: this.layout.plaque.disclaimer,
    }, current, target, pick);
    return true;
  }

  /** Choose wall spots for the links: on the lobby's street wall, left / right of the exit door. */
  private placeLinks(): void {
    const fl = this.layout.floors[0];
    const exit = fl.doors.find((d) => d.id === this.layout.exitDoorId);
    const lobby = exit && fl.rooms.find((r) => r.id === exit.b);
    if (!exit || !lobby || !this.links.length) return;
    const wallZ = exit.z, inward = wallZ > (lobby.rect.z0 + lobby.rect.z1) / 2 ? -1 : 1; // into the lobby
    const solids = lobby.furniture.filter((f) => isSolid(f.kind)).map(furnitureRect);
    const free = (x: number): number => {
      let n = 0;
      for (const r of solids) if (x + 0.7 > r.x0 && x - 0.7 < r.x1 && Math.min(Math.abs(r.z0 - wallZ), Math.abs(r.z1 - wallZ)) < 1.4) n++;
      return n;
    };
    const cand = [exit.x - 2.7, exit.x + 2.7].filter((x) => x - 0.8 > lobby.rect.x0 && x + 0.8 < lobby.rect.x1).sort((a, b) => free(a) - free(b));
    if (!cand.length) cand.push(exit.x);
    this.links.forEach((link, i) => {
      const x = cand[i % cand.length];
      this.placed.push({ link, x, z: wallZ + inward * 0.9 });
    });
    const g = new THREE.Group();
    g.name = 'dorm-links';
    for (const p of this.placed) {
      const hatch = p.link.style !== 'door';
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.1, 0.08), new THREE.MeshBasicMaterial({ color: hatch ? '#6d747c' : '#2774ae' }));
      door.position.set(p.x, 1.05, wallZ + inward * 0.1);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.32, 2.24, 0.05), new THREE.MeshBasicMaterial({ color: hatch ? '#e0b020' : '#12304d' }));
      frame.position.set(p.x, 1.12, wallZ + inward * 0.07);
      const sign = signMesh(signTexture([
        { text: p.link.label, size: 46, weight: 800, color: '#ffffff', wrap: false, align: 'center' },
        ...(p.link.lines ?? []).slice(0, 2).map((t) => ({ text: t, size: 30, weight: 700, color: '#ffe9a6', wrap: false, align: 'center' as const, gap: 4 })),
      ], { width: 448, height: 150, background: hatch ? '#2a2f36' : '#12304d', border: '#ffd100', vcenter: true }), 1.5, 0.5);
      sign.position.set(p.x, 2.42, wallZ + inward * 0.16); sign.rotation.y = faceYaw(0, inward);
      g.add(frame, door, sign);
    }
    this.linkGroup = g;
  }

  private syncLinks(): void {
    this.linksDirty = false;
    const sink = this.host.interactions, ground = this.scene.floorIndex === 0;
    sink.removeByOwner(this.linkOwner);
    if (!this.linkGroup) return;
    if (!ground) { this.linkGroup.removeFromParent(); return; }
    this.scene.scene.add(this.linkGroup);
    for (const p of this.placed) sink.add({ id: `${this.linkOwner}:${p.link.id}`, kind: DORM_LINK_KIND, owner: this.linkOwner, x: p.x, z: p.z, radius: 1.2, prompt: p.link.prompt, data: { id: p.link.id } });
  }
}

function countMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) n++; });
  return n;
}
