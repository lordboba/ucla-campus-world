// Dorm interior layout contract (pure data, no three.js). Produced by generate.ts, consumed by
// buildFloor.ts (meshes), scene.ts (GameScene) and the tests.
//
// Local coordinates: metres, x east, z south (same handedness as the world), origin at the
// north-west corner of the floor plate: every floor occupies x ∈ [0, width], z ∈ [0, depth].
// The main entrance is on the south wall (z = depth). Each floor is modelled at y = 0;
// DormFloor.y says where it would sit in a stacked building.
// Furniture `rot` is a three.js rotation.y (yaw): 0 = front faces north (−z), +π/2 = front faces west.

import type { XZ } from '../../../shared/types.ts';

export interface DormRect { x0: number; z0: number; x1: number; z1: number; }

export type DormRoomKind =
  | 'corridor' | 'gallery' | 'stairs' | 'elevator'
  | 'lobby' | 'mail' | 'lounge' | 'laundry' | 'dining' | 'kitchen-back' | 'study' | 'storage'
  | 'communal-bath' | 'ra'
  | 'bedroom' | 'entry' | 'bath' | 'living' | 'kitchen';

export type DormFurnitureKind =
  | 'bed' | 'bunk-bed' | 'loft-bed' | 'desk' | 'chair' | 'wardrobe' | 'fridge' | 'ac-unit' | 'rug' | 'poster'
  | 'bin' | 'plant' | 'bookshelf' | 'sofa' | 'armchair' | 'coffee-table' | 'tv-stand' | 'game-table'
  | 'front-desk' | 'mailboxes' | 'parcel-shelf' | 'washer' | 'dryer' | 'folding-table'
  | 'serving-counter' | 'salad-bar' | 'drink-station' | 'tray-return' | 'dining-set' | 'cashier'
  | 'study-set' | 'whiteboard' | 'toilet-stall' | 'shower-stall' | 'sink-counter' | 'toilet' | 'bench'
  | 'kitchen-counter' | 'stove' | 'kitchen-sink' | 'fridge-tall' | 'dinette'
  | 'stair-flight' | 'elevator-door' | 'shelf' | 'boxes' | 'plaque' | 'notice-board' | 'vending'
  | 'dresser' | 'vestibule' | 'banner' | 'sign-board' | 'thermostat'
  // lived-in clutter (never solid; shown per quality preset, see FurnitureSpec.detail)
  | 'laptop' | 'books' | 'desk-lamp' | 'mug' | 'plant-small' | 'shoes' | 'laundry-basket' | 'string-lights' | 'door-deco' | 'sconce';

export interface DormFurniture {
  kind: DormFurnitureKind;
  /** Centre of the footprint. */
  x: number; z: number;
  /** Yaw, a multiple of π/2. Footprint is w (across the front) × d (front to back) before rotation. */
  rot: number;
  w: number; d: number; h: number;
  /** Deterministic style index (bedding colour, poster art, ...). */
  variant: number;
  /** Height of the underside above the floor (wall-mounted things); 0 when omitted. */
  y?: number;
}

export type DormDoorKind = 'door' | 'open' | 'exit';
export interface DormDoor {
  id: string;
  /** Centre of the opening, on the wall line shared by rooms a and b. */
  x: number; z: number;
  /** Direction the WALL runs: 'x' = wall along x (you cross it walking north/south), 'z' = wall along z. */
  axis: 'x' | 'z';
  width: number;
  /** 'door' = hinged door, 'open' = cased opening without a leaf, 'exit' = the way out of the building. */
  kind: DormDoorKind;
  /** Room on the approach side (corridor side); 'outside' for the exit. */
  a: string;
  /** Room entered through this door. */
  b: string;
}

export interface DormSpawn { x: number; z: number; yaw: number; }

export interface DormRoom {
  id: string;
  /** Floor index (0 = ground). */
  floor: number;
  kind: DormRoomKind;
  rect: DormRect;
  /** Text for the door plate: room number for resident rooms, name for common rooms. Never a person's name. */
  label: string;
  /** Resident room / unit number (level * 100 + n). Rooms of one suite/apartment share it. */
  number?: number;
  /** DormUnit.id for rooms that belong to a resident unit. */
  unitId?: string;
  /** DormRoomType.id the room was generated from. */
  roomTypeId?: string;
  /** For kind 'bath': who uses it. */
  bathKind?: 'private' | 'shared';
  /** Sleeping places designed into this room (0 for non-bedrooms). */
  beds: number;
  furniture: DormFurniture[];
  /** A free standing spot just inside the room's main door (teleport target). */
  spawn: DormSpawn;
}

/** One front door: a hall room, a plaza room with its entry/bath, a suite or an apartment. */
export interface DormUnit {
  id: string;
  number: number;
  roomTypeId: string;
  layout: 'room' | 'suite' | 'apartment';
  /** Residents the unit sleeps. */
  occupancy: number;
  roomIds: string[];
  /** Room behind the front door. */
  entryRoomId: string;
}

export interface DormConnector {
  /** Same id on every floor: 'stairs-w' | 'stairs-e' | 'elevator'. */
  id: string;
  kind: 'stairs' | 'elevator';
  roomId: string;
  /** Where the player stands to use it / arrives. */
  x: number; z: number; yaw: number;
}

/** Text on a wall-mounted sign / banner (drawn from the door-plate atlas). Never a person's name. */
export interface DormSign {
  text: string;
  style: 'desk' | 'llc' | 'info';
  roomId: string;
  /** Centre of the sign board, its yaw (front faces −z rotated like furniture), size and underside height. */
  x: number; z: number; rot: number; w: number; h: number; y: number;
}

export interface DormFloor {
  index: number;
  /** 1-based level used in room numbers. */
  level: number;
  /** Height of this floor in a stacked building. */
  y: number;
  kind: 'ground' | 'resident';
  bbox: DormRect;
  rooms: DormRoom[];
  doors: DormDoor[];
  units: DormUnit[];
  /** Corridor outlines (closed rings). */
  corridors: XZ[][];
  connectors: DormConnector[];
  /** Wall signs with text: "Front desk: …" in lobbies without a desk, Living Learning Community banners. */
  signs?: DormSign[];
}

export interface DormPlaque {
  name: string;
  shortName?: string;
  complex?: string;
  housingType: string;
  housingTypeLabel: string;
  roomTypes: string[];
  dining: string[];
  capacity?: number;
  yearOpened?: number;
  floors: number;
  sourceUrl: string;
  /** Always present: the interior is procedural, not a real floor plan. */
  disclaimer: string;
  /** Where the plaque hangs (ground floor) and where to stand to read it. */
  floor: number; x: number; z: number;
}

export interface DormLayout {
  dormId: string;
  name: string;
  housingType: string;
  seed: number;
  width: number;
  depth: number;
  floorHeight: number;
  ceilingHeight: number;
  floors: DormFloor[];
  /** Just inside the exit door on the ground floor, facing into the building. */
  entrance: DormSpawn & { floor: number };
  /** Door id of the exit (ground floor). */
  exitDoorId: string;
  plaque: DormPlaque;
  /** Staffed front desk serving this building (reslife.ts); `here` = the desk is in this building's lobby. */
  frontDesk?: { name: string; here: boolean } | null;
  /** Living Learning Communities housed here, each with a themed corridor on one floor (reslife.ts). */
  llcFloors?: { name: string; floor: number }[];
}

export interface FootprintHint { width: number; depth: number; }

export interface DormGenOptions {
  /** Bounding box of the real building footprint (metres); the longer side becomes the floor width. Clamped. */
  footprintHint?: FootprintHint;
  /** Safety clamp on the number of floors generated (default 40). */
  maxFloors?: number;
}

export const WALL_T = 0.12;
export const DOOR_H = 2.1;
