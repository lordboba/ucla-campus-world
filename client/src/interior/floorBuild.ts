// Builds the meshes and the collision world of ONE storey of an interior plan
// (lobby + corridor + stairs alcove + elevator + doors). Only the storey the
// player is on exists at any time; InteriorScene swaps it on floor changes.

import * as THREE from 'three';
import { CollisionGrid } from '../world/collision.ts';
import { GeomBuilder } from '../world/geomBuilder.ts';
import { CEILING_H, CORRIDOR_W, floorOf, type DoorSlot, type ExitDoor, type FloorPlan, type InteriorPlan } from './plan.ts';
import { disposeTree, faceYaw, signMesh, signTexture } from './signs.ts';

/** CollisionGrid with a ceiling: keeps the orbit camera below `ceilY` (set per scene). */
export class RoomCollider extends CollisionGrid {
  ceilY = Infinity;
  constructor() { super(4); }
  override segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number): number {
    let t = super.segmentCast(ax, az, bx, bz, ay, by);
    const lim = this.ceilY - 0.3;
    if (by > lim && by > ay) t = Math.min(t, Math.max(0, (lim - ay) / (by - ay)));
    return t;
  }
  addRect(minX: number, maxX: number, minZ: number, maxZ: number, bottom: number, top: number): void {
    this.add([[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]], undefined, bottom, top, this.polys.length);
  }
}

export interface FloorSpot { kind: 'door' | 'exit' | 'stairs-up' | 'stairs-down' | 'elevator' | 'portal' | 'plaque'; x: number; z: number; radius: number; prompt: string; door?: DoorSlot; exit?: ExitDoor; portal?: PortalDoor; /** Signature interiors: floor height of the spot, and a plaque's text. */ y?: number; fact?: { title: string; text: string; source?: string }; }

/**
 * A door at the east end of a corridor that leads out of the generic interior into something else (the utility
 * tunnels, the residence floors of a dorm building ...). Registered with InteriorSystem.addPortal(); using it
 * calls the portal's onUse. Up to two per floor.
 */
export interface PortalDoor {
  /** Unique within the building, e.g. "tunnel:tn040". */
  id: string;
  /** Storey the door is on (plan numbering), already resolved. */
  floor: number;
  /** Sign above the door: title + up to two smaller lines. */
  label: string;
  lines?: string[];
  prompt: string;
  /** 'hatch' = steel utility door with hazard stripes, 'door' = ordinary blue door. */
  style?: 'hatch' | 'door';
}

export interface BuiltFloor {
  group: THREE.Group;
  collider: RoomCollider;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Things the player can use on this storey. */
  spots: FloorSpot[];
  /** Highlight frame per door key (hidden by default) for waypoint guidance. */
  highlights: Map<string, THREE.Object3D>;
  dispose(): void;
}

export interface FloorBuildInfo {
  /** Lines for the lobby directory board. */
  directory: string[];
  /** Door keys that have photos (their sign gets a small marker). */
  photoKeys: Set<string>;
  /** Extra doors at the east end of the corridor (all floors; filtered by PortalDoor.floor here). */
  portals?: PortalDoor[];
}

/** Where the player stands in front of portal `index` (0 or 1) of `count` on a floor whose corridor ends at x1. */
export function portalSpot(x1: number, index: number, count: number): { x: number; z: number } {
  return { x: x1 - 0.9, z: count > 1 ? (index === 0 ? -0.9 : 0.9) : 0 };
}

const WALL_T = 0.2;
const ALCOVE = { x0: 1.0, x1: 3.8, depth: 3.2 };
/** Prompt spots of the stair flights: [x of "up", x of "down", radius]. Two flights never overlap; one takes the whole mouth. */
export function stairSpots(hasUp: boolean, hasDown: boolean, midX = (ALCOVE.x0 + ALCOVE.x1) / 2): [number, number, number] {
  return hasUp && hasDown ? [midX - 1.05, midX + 1.05, 1.0] : [midX, midX, 1.5];
}
const C = {
  floor: '#b9b4a6', lobbyFloor: '#cfc7b3', wall: '#ece6d8', wallLow: '#b7ad98', ceiling: '#f3f1ea', door: '#7a5230', doorGeneric: '#8b8f96',
  frame: '#3b2a1c', exit: '#2f7d46', steel: '#a9b0b8', step: '#8e8a80', dark: '#2a2f36', gold: '#ffd100', blue: '#2774ae',
};

export function buildFloor(plan: InteriorPlan, fp: FloorPlan, info: FloorBuildInfo): BuiltFloor {
  const group = new THREE.Group();
  group.name = `floor:${fp.floor}`;
  const y0 = fp.y, hw = CORRIDOR_W / 2, H = CEILING_H;
  const collider = new RoomCollider();
  collider.ceilY = y0 + H;
  const gb = new GeomBuilder();      // lit, vertex-coloured
  const glow = new GeomBuilder();    // unlit (light panels)
  const spots: FloorSpot[] = [];
  const highlights = new Map<string, THREE.Object3D>();
  const hasUp = !!floorOf(plan, fp.floor + 1), hasDown = !!floorOf(plan, fp.floor - 1);
  const L = plan.lobby, lw = L.width / 2;

  const wall = (minX: number, maxX: number, minZ: number, maxZ: number): void => {
    const sx = maxX - minX, sz = maxZ - minZ;
    gb.box((minX + maxX) / 2, y0, (minZ + maxZ) / 2, 0, 0, H / 2, 0, sx, H, sz, C.wall);
    // skirting board
    gb.box((minX + maxX) / 2, y0, (minZ + maxZ) / 2, 0, 0, 0.06, 0, sx + 0.04, 0.12, sz + 0.04, C.wallLow);
    collider.addRect(minX, maxX, minZ, maxZ, y0 - 1, y0 + H);
  };
  const slab = (minX: number, maxX: number, minZ: number, maxZ: number, color: string): void => {
    gb.box((minX + maxX) / 2, y0, (minZ + maxZ) / 2, 0, 0, -0.1, 0, maxX - minX, 0.2, maxZ - minZ, color);
    gb.box((minX + maxX) / 2, y0, (minZ + maxZ) / 2, 0, 0, H + 0.1, 0, maxX - minX, 0.2, maxZ - minZ, C.ceiling);
  };

  // ---- corridor shell ----
  slab(0, fp.x1, -hw, hw, C.floor);
  wall(0, ALCOVE.x0, -hw - WALL_T, -hw);                 // north wall, west of the stairs alcove
  wall(ALCOVE.x1, fp.x1, -hw - WALL_T, -hw);             // north wall, east of it
  wall(0, fp.x1, hw, hw + WALL_T);                       // south wall
  wall(fp.x1, fp.x1 + WALL_T, -hw - WALL_T, hw + WALL_T); // east end
  // floor stripe + ceiling lights
  gb.box(fp.x1 / 2, y0, 0, 0, 0, 0.006, 0, fp.x1 - 0.6, 0.012, 0.22, C.blue);
  for (let x = 2.5; x < fp.x1 - 1; x += 4.6) glow.box(x, y0, 0, 0, 0, H - 0.03, 0, 1.6, 0.05, 0.5, '#fffbe8');

  // ---- stairs alcove (north side) ----
  const az0 = -hw - ALCOVE.depth, midX = (ALCOVE.x0 + ALCOVE.x1) / 2;
  slab(ALCOVE.x0, ALCOVE.x1, az0, -hw, C.floor);
  wall(ALCOVE.x0 - WALL_T, ALCOVE.x0, az0 - WALL_T, -hw - WALL_T);
  wall(ALCOVE.x1, ALCOVE.x1 + WALL_T, az0 - WALL_T, -hw - WALL_T);
  wall(ALCOVE.x0, ALCOVE.x1, az0 - WALL_T, az0);
  gb.box(midX, y0, -hw - ALCOVE.depth / 2, 0, 0, 0.55, 0, 0.1, 1.1, ALCOVE.depth - 0.8, C.steel); // central railing
  const steps = 7, run = (ALCOVE.depth - 1.0) / steps;
  for (let i = 0; i < steps; i++) {
    const z = -hw - 0.9 - (i + 0.5) * run;
    if (hasUp) gb.box((ALCOVE.x0 + midX) / 2, y0, z, 0, 0, (i + 1) * 0.11, 0, midX - ALCOVE.x0 - 0.1, (i + 1) * 0.22, run, C.step);
    if (hasDown) gb.box((midX + ALCOVE.x1) / 2, y0, z, 0, 0, 0.01, 0, ALCOVE.x1 - midX - 0.1, 0.02, run, i % 2 ? '#55585e' : '#3c3f45');
  }
  collider.addRect(ALCOVE.x0, ALCOVE.x1, az0, -hw - 0.9, y0 - 1, y0 + H); // the flights themselves are not walkable
  const stairSign = (text: string, x: number, color: string): void => {
    const m = signMesh(signTexture([{ text, size: 44, color: '#ffffff', wrap: false, align: 'center' }], { width: 256, height: 80, background: color, vcenter: true }), 1.15, 0.36);
    m.position.set(x, y0 + 2.55, az0 + 0.02); group.add(m);
  };
  // One clear prompt per flight (fun review r1: the two circles overlapped, so 1 m from "Stairs down" the prompt read
  // "Stairs up", and neither reached the corridor). With both flights the spots sit either side of the railing and
  // do not overlap; a single flight takes the whole alcove mouth. Both reach about a metre into the corridor.
  const [upX, downX, stairR] = stairSpots(hasUp, hasDown, midX);
  if (hasUp) {
    stairSign(`▲ ${floorOf(plan, fp.floor + 1)!.label}`, (ALCOVE.x0 + midX) / 2, C.blue);
    spots.push({ kind: 'stairs-up', x: upX, z: -hw - 0.1, radius: stairR, prompt: `Stairs — up to ${floorOf(plan, fp.floor + 1)!.label}` });
  }
  if (hasDown) {
    stairSign(`▼ ${floorOf(plan, fp.floor - 1)!.label}`, (midX + ALCOVE.x1) / 2, '#4a4f57');
    spots.push({ kind: 'stairs-down', x: downX, z: -hw - 0.1, radius: stairR, prompt: `Stairs — down to ${floorOf(plan, fp.floor - 1)!.label}` });
  }

  // ---- elevator (south wall) ----
  if (plan.floors.length > 1) {
    const ex = fp.elevator.x;
    gb.box(ex, y0, hw, 0, 0, 1.1, -0.03, 1.9, 2.2, 0.06, C.dark);
    gb.box(ex - 0.45, y0, hw, 0, 0, 1.05, -0.07, 0.86, 2.1, 0.04, C.steel);
    gb.box(ex + 0.45, y0, hw, 0, 0, 1.05, -0.07, 0.86, 2.1, 0.04, C.steel);
    glow.box(ex + 1.15, y0, hw, 0, 0, 1.2, -0.03, 0.12, 0.2, 0.04, C.gold);
    const m = signMesh(signTexture([{ text: `Elevator · ${fp.label}`, size: 40, color: '#ffffff', wrap: false, align: 'center' }], { width: 384, height: 80, background: C.dark, vcenter: true }), 1.7, 0.36);
    m.position.set(ex, y0 + 2.55, hw - 0.02); m.rotation.y = faceYaw(0, -1); group.add(m);
    spots.push({ kind: 'elevator', x: ex, z: hw - 0.7, radius: 1.3, prompt: 'Elevator — choose a floor' });
  }

  // ---- west end: lobby on the entry floor, a wall with the floor name elsewhere ----
  let minX = 0;
  if (fp.hasLobby) {
    minX = -L.depth;
    slab(-L.depth, 0, -lw, lw, C.lobbyFloor);
    wall(-L.depth - WALL_T, -L.depth, -lw - WALL_T, lw + WALL_T);   // west (exits)
    wall(-L.depth, 0, -lw - WALL_T, -lw);                           // north
    wall(-L.depth, 0, lw, lw + WALL_T);                             // south
    wall(-WALL_T, 0, -lw, -hw - WALL_T);                            // east, north of the corridor mouth
    wall(-WALL_T, 0, hw + WALL_T, lw);                              // east, south of it
    for (let x = -L.depth + 2; x < -1; x += 4) for (const z of [-lw / 2, lw / 2]) glow.box(x, y0, z, 0, 0, H - 0.03, 0, 1.2, 0.05, 1.2, '#fffbe8');
    // reception desk + benches + planters (solid)
    const prop = (x: number, z: number, sx: number, sy: number, sz: number, color: string): void => {
      gb.box(x, y0, z, 0, 0, sy / 2, 0, sx, sy, sz, color);
      collider.addRect(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, y0 - 1, y0 + sy);
    };
    prop(-L.depth / 2, -lw + 1.0, Math.min(3.2, L.depth - 3), 1.05, 0.8, C.blue);
    gb.box(-L.depth / 2, y0, -lw + 1.0, 0, 0, 1.08, 0, Math.min(3.4, L.depth - 2.8), 0.06, 1.0, C.gold);
    prop(-L.depth / 2, lw - 0.6, Math.min(3.0, L.depth - 3), 0.45, 0.6, '#6b4a2e');
    for (const z of [-lw + 0.6, lw - 0.6]) {
      prop(-0.7, z, 0.7, 0.6, 0.7, '#5d5b55');
      gb.box(-0.7, y0, z, 0, 0, 1.2, 0, 0.9, 1.2, 0.9, '#3f7d3a');
    }
    // exits
    for (const e of plan.exits) {
      gb.box(e.x, y0, e.z, 0, 0.04, 1.1, 0, 0.08, 2.2, 1.9, C.frame);
      gb.box(e.x, y0, e.z - 0.46, 0, 0.08, 1.08, 0, 0.06, 2.08, 0.86, '#9fc4dc');
      gb.box(e.x, y0, e.z + 0.46, 0, 0.08, 1.08, 0, 0.06, 2.08, 0.86, '#9fc4dc');
      const m = signMesh(signTexture([{ text: 'EXIT', size: 54, color: '#ffffff', wrap: false, align: 'center', weight: 800 }], { width: 192, height: 80, background: C.exit, vcenter: true }), 0.9, 0.38);
      m.position.set(e.x + 0.03, y0 + 2.55, e.z); m.rotation.y = faceYaw(1, 0); group.add(m);
      spots.push({ kind: 'exit', x: e.x + 1.0, z: e.z, radius: 1.5, prompt: 'Exit to campus', exit: e });
    }
    // directory board (north-east wall) and the "about" notice (south-east wall), both facing west
    const boardW = Math.min(2.6, lw - hw - 0.6), boardH = 2.1;
    const dir = signMesh(signTexture([
      { text: plan.title, size: 56, weight: 800, color: '#ffffff', wrap: true },
      { text: 'DIRECTORY', size: 28, color: C.gold, gap: 6 },
      ...info.directory.map((t) => ({ text: t, size: info.directory.length > 8 ? 26 : 32, color: '#e8eef5', gap: info.directory.length > 8 ? 3 : 8, wrap: false })),
    ], { width: 640, height: Math.round(640 * boardH / boardW), background: '#12304d', accent: C.gold, padding: 30 }), boardW, boardH);
    dir.position.set(-WALL_T - 0.02, y0 + 1.7, -(hw + lw) / 2 - 0.1); dir.rotation.y = faceYaw(-1, 0); group.add(dir);
    const note = signMesh(signTexture([
      { text: 'About this interior', size: 48, weight: 800, color: '#12304d' },
      { text: 'Real floor plans are not public. This lobby, the corridors and the room layouts are generated procedurally from the building outline, its number of levels and its classroom list — an approximation, not the real floor plan.', size: 31, weight: 500, gap: 12 },
      { text: 'Room numbers, capacities, equipment and photos are real (UCLA Registrar / Digital & Technology Solutions).', size: 31, weight: 500, gap: 12 },
      { text: 'Elevator or stairs: change floor.  E: use doors.', size: 31, weight: 700, color: C.blue, gap: 12 },
    ], { width: 640, height: Math.round(640 * boardH / boardW), background: '#f4f1e8', accent: C.blue, padding: 30 }), boardW, boardH);
    note.position.set(-WALL_T - 0.02, y0 + 1.7, (hw + lw) / 2 + 0.1); note.rotation.y = faceYaw(-1, 0); group.add(note);
  } else {
    wall(-WALL_T, 0, -hw - WALL_T, hw + WALL_T);
    const m = signMesh(signTexture([
      { text: fp.label.toUpperCase(), size: 60, weight: 800, color: '#ffffff', wrap: false, align: 'center' },
      { text: plan.title, size: 28, color: C.gold, wrap: false, align: 'center', gap: 4 },
    ], { width: 512, height: 200, background: '#12304d', vcenter: true }), 2.4, 0.94);
    m.position.set(0.02, y0 + 1.9, 0); m.rotation.y = faceYaw(1, 0); group.add(m);
  }
  // floor name over the corridor mouth, facing the rooms' side too
  {
    const m = signMesh(signTexture([{ text: `${fp.label} · ${fp.classroomCount} classroom${fp.classroomCount === 1 ? '' : 's'}`, size: 34, color: '#ffffff', wrap: false, align: 'center' }], { width: 512, height: 64, background: C.blue, vcenter: true }), 2.6, 0.33, true);
    m.position.set(5.2, y0 + H - 0.3, 0); m.rotation.y = faceYaw(-1, 0); group.add(m);
  }

  // ---- doors ----
  const frameGeo = new THREE.BoxGeometry(1.5, 2.5, 0.1);
  const frameMat = new THREE.MeshBasicMaterial({ color: C.gold, transparent: true, opacity: 0.85 });
  for (const d of fp.doors) {
    const s = d.side, wz = s * hw;           // wall plane; the corridor is on the -s side
    const isClass = d.kind === 'classroom';
    if (d.kind === 'special') {
      // landmark room: gold frame, sign ABOVE the door (there is no room for one beside it in the corridor core)
      gb.box(d.x, y0, wz, 0, 0, 1.14, -s * 0.03, 1.36, 2.28, 0.06, C.gold);
      gb.box(d.x, y0, wz, 0, 0, 1.06, -s * 0.07, 1.08, 2.12, 0.05, C.door);
      gb.box(d.x + 0.4, y0, wz, 0, 0, 1.05, -s * 0.11, 0.08, 0.16, 0.05, C.gold);
      gb.box(d.x - 0.2, y0, wz, 0, 0, 1.55, -s * 0.1, 0.32, 0.6, 0.02, '#bfd9ea');
      const top = signMesh(signTexture([
        { text: d.label, size: 64, weight: 800, color: '#12304d', wrap: false, align: 'center' },
        { text: d.sub, size: 26, weight: 700, color: '#3a3f47', wrap: false, align: 'center', gap: 2 },
      ], { width: 448, height: 150, background: '#fff6cf', border: C.gold, vcenter: true }), 1.5, 0.5);
      top.position.set(d.x, y0 + 2.72, wz - s * 0.02); top.rotation.y = faceYaw(0, -s); group.add(top);
      const hl = new THREE.Mesh(frameGeo, frameMat);
      hl.position.set(d.x, y0 + 1.25, wz - s * 0.02); hl.visible = false; hl.name = `highlight:${d.key}`;
      group.add(hl); highlights.set(d.key, hl);
      spots.push({ kind: 'door', x: d.x, z: s * (hw - 0.75), radius: 1.1, prompt: `Enter ${d.label} — ${d.sub}`, door: d });
      continue;
    }
    gb.box(d.x, y0, wz, 0, 0, 1.12, -s * 0.03, 1.3, 2.24, 0.06, C.frame);
    gb.box(d.x, y0, wz, 0, 0, 1.06, -s * 0.07, 1.08, 2.12, 0.05, isClass ? C.door : C.doorGeneric);
    gb.box(d.x + 0.4, y0, wz, 0, 0, 1.05, -s * 0.11, 0.08, 0.16, 0.05, C.gold);              // handle
    if (isClass) gb.box(d.x - 0.2, y0, wz, 0, 0, 1.55, -s * 0.1, 0.32, 0.6, 0.02, '#bfd9ea'); // window
    const hasPhoto = info.photoKeys.has(d.key);
    // wall sign beside the door
    const wallSign = signMesh(signTexture([
      { text: d.label, size: isClass ? 76 : 44, weight: 800, color: isClass ? '#12304d' : '#3a3f47', wrap: false, align: 'center' },
      { text: d.sub + (hasPhoto ? ' · photo' : ''), size: 26, weight: 600, color: '#3a3f47', wrap: false, align: 'center', gap: 2 },
    ], { width: 384, height: 176, background: '#f7f4ea', border: isClass ? C.blue : '#8b8f96', vcenter: true }), 1.3, 0.6);
    wallSign.position.set(d.x - 1.55, y0 + 1.75, wz - s * 0.02); wallSign.rotation.y = faceYaw(0, -s); group.add(wallSign);
    // blade sign sticking out over the door, readable while walking along the corridor
    const blade = signMesh(signTexture([{ text: d.kind === 'classroom' ? d.label : d.label.replace(/ G\w+$/, ''), size: 54, weight: 800, color: '#ffffff', wrap: false, align: 'center' }],
      { width: 256, height: 96, background: isClass ? C.blue : '#5d6168', vcenter: true }), 0.8, 0.3);
    blade.position.set(d.x - 0.02, y0 + 2.62, wz - s * 0.42); blade.rotation.y = faceYaw(-1, 0); group.add(blade);
    const blade2 = signMesh((blade.material as THREE.MeshBasicMaterial).map!, 0.8, 0.3);
    blade2.position.set(d.x + 0.02, y0 + 2.62, wz - s * 0.42); blade2.rotation.y = faceYaw(1, 0); group.add(blade2);
    // waypoint highlight
    const hl = new THREE.Mesh(frameGeo, frameMat);
    hl.position.set(d.x, y0 + 1.25, wz - s * 0.02); hl.visible = false; hl.name = `highlight:${d.key}`;
    group.add(hl); highlights.set(d.key, hl);
    spots.push({ kind: 'door', x: d.x, z: s * (hw - 0.75), radius: 1.45, prompt: isClass ? `Enter room ${d.label} (${d.sub})` : `Enter ${d.label}`, door: d });
  }

  // ---- portals (east end wall): tunnels hatch, residence floors ... ----
  const portals = (info.portals ?? []).filter((p) => p.floor === fp.floor).slice(0, 2);
  portals.forEach((p, i) => {
    const at = portalSpot(fp.x1, i, portals.length), hatch = p.style !== 'door';
    gb.box(fp.x1, y0, at.z, 0, -0.03, 1.12, 0, 0.06, 2.24, 1.3, hatch ? '#3a3f45' : C.frame);
    gb.box(fp.x1, y0, at.z, 0, -0.07, 1.06, 0, 0.05, 2.12, 1.08, hatch ? '#7d848c' : C.blue);
    gb.box(fp.x1, y0, at.z + 0.38, 0, -0.11, 1.05, 0, 0.05, 0.22, 0.1, C.gold);                  // handle
    if (hatch) for (const yy of [0.25, 1.95]) glow.box(fp.x1, y0, at.z, 0, -0.1, yy, 0, 0.02, 0.14, 1.08, '#e0b020'); // hazard bands
    const m = signMesh(signTexture([
      { text: p.label, size: 46, weight: 800, color: '#ffffff', wrap: false, align: 'center' },
      ...(p.lines ?? []).slice(0, 2).map((t) => ({ text: t, size: 30, weight: 700, color: '#ffe9a6', wrap: false, align: 'center' as const, gap: 4 })),
    ], { width: 448, height: 150, background: hatch ? '#2a2f36' : '#12304d', border: C.gold, vcenter: true }), portals.length > 1 ? 1.45 : 1.7, portals.length > 1 ? 0.49 : 0.57);
    m.position.set(fp.x1 - 0.02, y0 + 2.72, at.z); m.rotation.y = faceYaw(-1, 0); m.name = `portal:${p.id}`; group.add(m);
    spots.push({ kind: 'portal', x: at.x, z: at.z, radius: 1.15, prompt: p.prompt, portal: p });
  });

  const lit = new THREE.Mesh(gb.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  lit.name = 'floor-shell';
  const unlit = new THREE.Mesh(glow.build(), new THREE.MeshBasicMaterial({ vertexColors: true }));
  group.add(lit, unlit);
  group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });

  const bounds = { minX: minX - 0.5, maxX: fp.x1 + 0.5, minZ: Math.min(-lw, az0) - 0.5, maxZ: Math.max(lw, hw) + 0.5 };
  return { group, collider, bounds, spots, highlights, dispose: () => { disposeTree(group); } };
}
