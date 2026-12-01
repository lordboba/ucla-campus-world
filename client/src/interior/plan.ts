// Deterministic interior generator (pure: no three.js, no DOM, no randomness
// other than hashes of the building id). Real UCLA floor plans are not public,
// so every interior is a procedural approximation derived ONLY from:
//   building id, footprint bounding size, levels, kind, number of entrances
//   and the list of classrooms hosted by the building.
// The same inputs give the same plan on every client, so players meet at the
// same doors. Classroom input order does not matter (rooms are sorted here).
//
// Local interior coordinates (metres), shared by every storey:
//   x = along the central corridor (0 = west end, grows east)
//   z = across it (0 = corridor centre line; -z = "north" side, +z = "south" side)
//   y = (floor - ENTRY_FLOOR) * FLOOR_H   — storeys are stacked FLOOR_H apart
// The lobby (entry floor only) lies west of the corridor: x in [-lobby.depth, 0].

import type { Building, Classroom } from '../../../shared/types.ts';

/** Vertical distance between storeys (net/remotePlayers.ts hides players more than 3 m apart in y indoors). */
export const FLOOR_H = 4;
/** Storey number of the street-level floor (US convention; 0 / -1 / -2 are the lower levels A / B / C). */
export const ENTRY_FLOOR = 1;
export const CORRIDOR_W = 3.6;
/** Clear height of corridors and the lobby. */
export const CEILING_H = 3.3;
/** Corridor length reserved at the west end for the stairs and the elevator. */
export const CORE_LEN = 6;
/** Distance between neighbouring doors on one side of the corridor. */
const DOOR_PITCH = 4.6;
/** Storeys generated for a building without classrooms above this level are skipped (tall towers). */
export const MAX_GENERIC_LEVELS = 8;
const MAX_EXITS = 3;

export type GenericKind = 'office' | 'lounge' | 'meeting' | 'study' | 'unit' | 'shop' | 'storage';

/**
 * A dedicated room that is not in the registrar list (e.g. the Boelter 3420 landmark lab). Its door sits in the
 * corridor "core" between the stairs / elevator and the first classroom door, so classroom slots (Classroom.door)
 * are left untouched. At most two per floor (north wall first, then south).
 */
export interface SpecialRoom {
  /** Door key, unique in the building; also LocalState.room while inside (use a Classroom.id-like id such as "BOELTER-3420"). */
  key: string;
  floor: number;
  /** Door sign: room number / short name, and the line under it. */
  label: string;
  sub: string;
}
/** X of the special doors on the north / south corridor wall (clear of the stairs alcove, the elevator and slot 0). */
export const SPECIAL_DOOR_X: Record<-1 | 1, number> = { [-1]: 4.95, [1]: 5.3 };

export interface DoorSlot {
  /** Unique within the building: Classroom.id for classrooms, `${buildingId}#${floor}:${index}` otherwise. */
  key: string;
  kind: 'classroom' | 'generic' | 'special';
  classroomId?: string;
  generic?: GenericKind;
  /** Door sign, first line: the room number ("3400") or a generic name ("Office 214"). */
  label: string;
  /** Door sign, second line: "174 seats · Classroom" etc. */
  sub: string;
  floor: number;
  /** -1 = north wall of the corridor (z < 0), 1 = south wall. */
  side: -1 | 1;
  /** Slot index along the corridor on that side (0 = nearest the stairs); -1 for 'special' doors. */
  index: number;
  /** Door centre on the corridor wall, local coordinates. */
  x: number; z: number;
  /** Signature interiors: where the player stands in front of the door (leaving the room puts them here, facing yaw). */
  out?: { x: number; y: number; z: number; yaw: number };
}

export interface FloorPlan {
  floor: number;
  /** "Floor 3", "Lower level A" ... */
  label: string;
  /** Short label for the floor selector: "3", "A", "B". */
  short: string;
  /** Height of this storey's floor slab. */
  y: number;
  /** Corridor extent along x (x0 is always 0). */
  x0: number; x1: number;
  doors: DoorSlot[];
  classroomCount: number;
  /** Where the player stands to use the stairs / elevator (local coordinates). */
  stairs: { x: number; z: number };
  elevator: { x: number; z: number };
  hasLobby: boolean;
}

export interface ExitDoor {
  /** Index of this door among the lobby exits. */
  index: number;
  /** Building.entrances index this door leads to by default. */
  entranceIndex: number;
  /** Door centre on the lobby's west wall. */
  x: number; z: number;
  /** Signature interiors: where the player appears when entering through this door. */
  spawn?: { x: number; y: number; z: number; yaw: number };
}

export interface InteriorPlan {
  buildingId: string;
  title: string;
  seed: number;
  entryFloor: number;
  /** Sorted ascending, contiguous. */
  floors: FloorPlan[];
  lobby: { depth: number; width: number };
  exits: ExitDoor[];
  corridorWidth: number;
  classroomCount: number;
  /** True for generated interiors; false for hand-authored signature interiors (interior/signature/). */
  procedural: boolean;
  /** Signature interiors: registry key, and Building.entrances index → exits index. */
  signature?: string;
  entranceMap?: number[];
  /**
   * Where a feature may stand its own free-standing info plaque (app/features/facts.ts lobby plaque), in scene
   * coordinates; unset = the generated lobby's corner. Signature interiors set it (their plan has no lobby box).
   */
  infoSpot?: { x: number; y: number; z: number };
}

export type PlanBuilding = Pick<Building, 'id' | 'name' | 'kind' | 'footprint' | 'levels' | 'entrances'> & Pick<Partial<Building>, 'basementLevels'>;

// ---------------------------------------------------------------- helpers
/** FNV-1a (same as core/math.ts hashString; duplicated to keep this module dependency-free). */
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const round1 = (v: number): number => Math.round(v * 10) / 10;

/** Natural order for room numbers: "A2" < "A18" < "121" < "1200" < "1200B". */
function compareRooms(a: Classroom, b: Classroom): number {
  return a.room.localeCompare(b.room, 'en', { numeric: true, sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function floorLabel(floor: number): string {
  if (floor >= 1) return `Floor ${floor}`;
  return `Lower level ${String.fromCharCode(65 - floor)}`; // 0 -> A, -1 -> B, -2 -> C
}
function floorShort(floor: number): string {
  return floor >= 1 ? String(floor) : String.fromCharCode(65 - floor);
}

function footprintSize(footprint: readonly (readonly [number, number])[]): { long: number; short: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of footprint) {
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1];
  }
  if (!Number.isFinite(minX)) return { long: 10, short: 8 };
  const w = maxX - minX, d = maxZ - minZ;
  return { long: Math.max(w, d), short: Math.min(w, d) };
}

const RESIDENTIAL = new Set(['house', 'apartments', 'residential', 'dormitory', 'hotel', 'detached', 'semidetached_house', 'terrace', 'bungalow']);
const SHOPS = new Set(['retail', 'commercial', 'supermarket', 'kiosk']);
const UTILITY = new Set(['garage', 'garages', 'parking', 'industrial', 'warehouse', 'shed', 'service', 'greenhouse', 'roof', 'carport']);

const GENERIC_NAMES: Record<GenericKind, string> = {
  office: 'Office', lounge: 'Lounge', meeting: 'Meeting Room', study: 'Study Room', unit: 'Unit', shop: 'Shop', storage: 'Storage',
};

function genericKindFor(buildingKind: string, h: number): GenericKind {
  if (RESIDENTIAL.has(buildingKind)) return h % 5 === 0 ? 'lounge' : 'unit';
  if (SHOPS.has(buildingKind)) return h % 3 === 0 ? 'office' : 'shop';
  if (UTILITY.has(buildingKind)) return h % 3 === 0 ? 'office' : 'storage';
  const pick: GenericKind[] = ['office', 'office', 'study', 'meeting', 'lounge', 'office'];
  return pick[h % pick.length];
}

function classroomSub(c: Pick<Classroom, 'capacity' | 'type' | 'photos'>): string {
  const parts: string[] = [];
  if (c.capacity) parts.push(`${c.capacity} seats`);
  parts.push(c.type ?? 'Classroom');
  return parts.join(' · ');
}

// ---------------------------------------------------------------- generator
/**
 * Build the interior plan of one building.
 * Guarantees (unit tested and checked over the whole data set by scripts/check-interiors.ts):
 *  - every classroom passed in gets exactly one door, on the storey equal to its `floor`;
 *  - floors are contiguous and include the entry floor;
 *  - there is at least one exit and at least one room door on every floor;
 *  - the result depends only on the inputs (classroom order is irrelevant);
 *  - Building.basementLevels adds the storeys below the entry floor (0 = "A level", -1 = "B level" ...);
 *  - every SpecialRoom on an existing floor gets one 'special' door in the corridor core (max two per floor).
 */
export function generateInterior(building: PlanBuilding, classrooms: readonly Classroom[] = [], specials: readonly SpecialRoom[] = []): InteriorPlan {
  const seed = hash32(building.id);
  const { long, short } = footprintSize(building.footprint);
  const levels = Math.max(1, Math.floor(Number.isFinite(building.levels) ? building.levels : 1));

  // de-duplicate by id (defensive) and sort naturally
  const seen = new Set<string>();
  const rooms = [...classrooms].filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).sort(compareRooms);
  const byFloor = new Map<number, Classroom[]>();
  for (const c of rooms) {
    const f = Number.isFinite(c.floor) ? Math.round(c.floor) : ENTRY_FLOOR;
    const list = byFloor.get(f);
    if (list) list.push(c); else byFloor.set(f, [c]);
  }
  // basements published in the zone data (Building.basementLevels): floors 0, -1, ... below the entry floor
  const basements = Number.isFinite(building.basementLevels) ? clamp(Math.floor(building.basementLevels as number), 0, 6) : 0;
  let lo = ENTRY_FLOOR - basements, hi = Math.min(levels, MAX_GENERIC_LEVELS);
  for (const f of byFloor.keys()) { if (f < lo) lo = f; if (f > hi) hi = f; }
  for (const sp of specials) { const f = Math.round(sp.floor); if (f >= lo && f <= levels && f > hi) hi = f; }

  // generic rooms per corridor side, from the footprint's long side
  const basePerSide = clamp(Math.round(long / 12), 1, 5);
  const lobby = { depth: round1(clamp(short * 0.45, 7, 14)), width: round1(clamp(long * 0.3, 9, 18)) };

  const floors: FloorPlan[] = [];
  for (let f = lo; f <= hi; f++) {
    const list = byFloor.get(f) ?? [];
    const perSide = Math.max(basePerSide, Math.ceil(list.length / 2));
    const doors: DoorSlot[] = [];
    let genericNo = 0;
    for (let slot = 0; slot < perSide * 2; slot++) {
      const side: -1 | 1 = slot % 2 === 0 ? -1 : 1;
      const index = slot >> 1;
      const x = round1(CORE_LEN + DOOR_PITCH * (index + 0.5));
      const z = side * CORRIDOR_W / 2;
      const c = list[slot];
      if (c) {
        doors.push({ key: c.id, kind: 'classroom', classroomId: c.id, label: c.room, sub: classroomSub(c), floor: f, side, index, x, z });
      } else {
        const h = hash32(`${building.id}|${f}|${slot}`);
        const generic = genericKindFor(building.kind, h);
        genericNo++;
        const num = `${floorShort(f)}${String(80 + genericNo).padStart(2, '0')}`; // 181, 182 … kept apart from real numbers by the "G" prefix
        doors.push({
          key: `${building.id}#${f}:${slot}`, kind: 'generic', generic, label: `${GENERIC_NAMES[generic]} G${num}`,
          sub: 'not a scheduled classroom', floor: f, side, index, x, z,
        });
      }
    }
    // special rooms (landmark rooms): doors in the corridor core, sorted by key so the input order is irrelevant
    const sides: Array<-1 | 1> = [-1, 1];
    [...specials].filter((sp) => Math.round(sp.floor) === f).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(0, 2).forEach((sp, i) => {
      const side = sides[i];
      doors.push({ key: sp.key, kind: 'special', label: sp.label, sub: sp.sub, floor: f, side, index: -1, x: SPECIAL_DOOR_X[side], z: side * CORRIDOR_W / 2 });
    });
    floors.push({
      floor: f, label: floorLabel(f), short: floorShort(f), y: (f - ENTRY_FLOOR) * FLOOR_H,
      x0: 0, x1: round1(CORE_LEN + DOOR_PITCH * perSide + 1.2), doors, classroomCount: list.length,
      stairs: { x: 2.4, z: -(CORRIDOR_W / 2 + 0.2) }, elevator: { x: 3.6, z: CORRIDOR_W / 2 - 0.6 },
      hasLobby: f === ENTRY_FLOOR,
    });
  }

  const nEnt = Math.max(1, building.entrances?.length ?? 0);
  const nExits = Math.min(nEnt, MAX_EXITS);
  const exits: ExitDoor[] = [];
  for (let i = 0; i < nExits; i++) {
    const z = round1((i - (nExits - 1) / 2) * Math.min(3.4, (lobby.width - 2.4) / nExits));
    exits.push({ index: i, entranceIndex: i, x: -lobby.depth, z });
  }

  return {
    buildingId: building.id, title: building.name ?? 'Building', seed, entryFloor: ENTRY_FLOOR, floors, lobby, exits,
    corridorWidth: CORRIDOR_W, classroomCount: rooms.length, procedural: true,
  };
}

/** The lobby door used for a given building entrance (several entrances can share one door). */
export function exitForEntrance(plan: InteriorPlan, entranceIndex: number): ExitDoor {
  const mapped = plan.entranceMap?.[entranceIndex];
  if (mapped !== undefined && plan.exits[mapped]) return plan.exits[mapped];
  const n = plan.exits.length;
  return plan.exits[((entranceIndex % n) + n) % n];
}

export function floorOf(plan: InteriorPlan, floor: number): FloorPlan | undefined {
  return plan.floors[floor - plan.floors[0].floor];
}

/** Door of a classroom (or generic room key) in a plan. */
export function findDoor(plan: InteriorPlan, key: string): DoorSlot | undefined {
  for (const f of plan.floors) for (const d of f.doors) if (d.key === key) return d;
  return undefined;
}

/**
 * Validate a plan against the classroom list it was generated from.
 * Returns a list of human-readable problems (empty = valid).
 */
export function validatePlan(plan: InteriorPlan, classrooms: readonly Classroom[]): string[] {
  const errs: string[] = [];
  if (!plan.floors.length) errs.push('no floors');
  if (!plan.exits.length) errs.push('no exit');
  if (!plan.floors.some((f) => f.floor === plan.entryFloor && f.hasLobby)) errs.push('entry floor missing');
  const count = new Map<string, number>();
  const keys = new Set<string>();
  plan.floors.forEach((f, i) => {
    if (i > 0 && f.floor !== plan.floors[i - 1].floor + 1) errs.push(`floors not contiguous at ${f.floor}`);
    if (!f.doors.length) errs.push(`floor ${f.floor} has no doors`);
    const spots = new Set<string>();
    for (const d of f.doors) {
      if (keys.has(d.key)) errs.push(`duplicate door key ${d.key}`);
      keys.add(d.key);
      const spot = `${d.side}:${d.index}`;
      if (spots.has(spot)) errs.push(`two doors share slot ${spot} on floor ${f.floor}`);
      spots.add(spot);
      if (d.floor !== f.floor) errs.push(`door ${d.key} listed on the wrong floor`);
      if (d.kind === 'special') { if (d.x !== SPECIAL_DOOR_X[d.side]) errs.push(`special door ${d.key} is not in the corridor core`); }
      else if (!(d.x > CORE_LEN && d.x < f.x1)) errs.push(`door ${d.key} outside the corridor`);
      if (!Number.isFinite(d.x) || !Number.isFinite(d.z)) errs.push(`door ${d.key} has no position`);
      if (d.classroomId) count.set(d.classroomId, (count.get(d.classroomId) ?? 0) + 1);
    }
  });
  const ids = new Set<string>();
  for (const c of classrooms) {
    if (ids.has(c.id)) continue;
    ids.add(c.id);
    const n = count.get(c.id) ?? 0;
    if (n !== 1) { errs.push(`classroom ${c.id} has ${n} doors`); continue; }
    const d = findDoor(plan, c.id)!;
    if (d.floor !== Math.round(c.floor)) errs.push(`classroom ${c.id} is on floor ${d.floor}, expected ${c.floor}`);
    if (d.label !== c.room) errs.push(`classroom ${c.id} door label "${d.label}" != room "${c.room}"`);
  }
  for (const id of count.keys()) if (!ids.has(id)) errs.push(`door for unknown classroom ${id}`);
  return errs;
}
