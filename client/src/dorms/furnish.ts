// Furniture placement (pure). A greedy wall-anchored placer that respects door keep-outs and
// never overlaps solid furniture, plus one furnishing recipe per room kind.

import type { DormDoor, DormFloor, DormFurniture, DormFurnitureKind, DormRect, DormRoom, DormSign } from './types.ts';
import { WALL_T } from './types.ts';
import { DESK_TOP_Y, FURNITURE } from './furnitureKinds.ts';
import { OPPOSITE, doorBands, doorKeepouts, doorSide, doorsOfRoom, furnitureRect, hashInts, mulberry32, r3, rectsOverlap, roomWindows, windowZone } from './geom.ts';
import type { Side } from './geom.ts';
import { roomWalkable } from './validate.ts';

const INSET = WALL_T / 2 + 0.03;
const GAP = 0.04;
const STEP = 0.05;
const ROT: Record<Side, number> = { N: Math.PI, S: 0, W: -Math.PI / 2, E: Math.PI / 2 };
/** Elevated beds: UCLA ResLife — bunks and lofts must not stand directly in front of a window. */
const ELEVATED = new Set<DormFurnitureKind>(['bunk-bed', 'loft-bed']);

interface PlaceOpts {
  from?: 'start' | 'end' | 'center';
  /** Preferred coordinate along the wall (tried first, then nearest free). */
  at?: number;
  w?: number; d?: number; h?: number;
  variant?: number;
  /** Extra distance from the wall. */
  off?: number;
  y?: number;
  /** Only search within this distance of the preferred position. */
  reach?: number;
  /** Wall-mounted above everything else (string lights): ignore furniture, still keep off doors. */
  overlay?: boolean;
  /** Non-solid floor clutter: may not overlap solid furniture or door keep-outs (but blocks nothing). */
  clear?: boolean;
  /** Placed on top of another item (not hung on the wall). */
  onTop?: boolean;
}

export class Placer {
  readonly items: DormFurniture[] = [];
  private boxes: { r: DormRect; h: number }[] = [];
  /** Wall-mounted decor already hung (footprint strip + height range): later pieces keep off it. */
  private hung: { r: DormRect; y0: number; y1: number }[] = [];
  private keepouts: DormRect[];
  private inner: DormRect;
  /** Wall strips beside door openings (wall-mounted decor keeps off them). */
  bands: DormRect[] = [];
  /** Wall strips in front of windows: [strip, sill, head] (wall-mounted decor between those heights keeps off). */
  windowBands: { r: DormRect; y0: number; y1: number }[] = [];
  /** Floor in front of windows (elevated beds keep off). */
  windowZones: DormRect[] = [];
  /** Tall solid furniture keeps off the window zones too (bedrooms, living rooms). */
  tallAvoidsWindows = false;

  constructor(readonly room: DormRoom, keepouts: DormRect[], readonly rand: () => number) {
    this.keepouts = keepouts.slice();
    const r = room.rect;
    this.inner = { x0: r.x0 + INSET, x1: r.x1 - INSET, z0: r.z0 + INSET, z1: r.z1 - INSET };
  }

  addKeepout(r: DormRect): void { this.keepouts.push(r); }
  /** Take back the last placed item. */
  pop(): void {
    const it = this.items.pop();
    if (it && FURNITURE[it.kind].solid) this.boxes.pop();
    else if (it && (it.y ?? 0) > 0 && this.hung.length && this.hung[this.hung.length - 1].y0 === it.y) this.hung.pop();
  }
  wallLength(side: Side): number { const r = this.room.rect; return side === 'N' || side === 'S' ? r.x1 - r.x0 : r.z1 - r.z0; }

  /** null = fits; a rect = the obstacle in the way (sliding may skip past it); true = can never fit. */
  private blocker(rect: DormRect, kind: DormFurnitureKind, o: PlaceOpts, h: number): DormRect | true | null {
    const i = this.inner;
    if (rect.x0 < i.x0 - 1e-6 || rect.x1 > i.x1 + 1e-6 || rect.z0 < i.z0 - 1e-6 || rect.z1 > i.z1 + 1e-6) return true;
    const spec = FURNITURE[kind];
    const y = o.y ?? spec.y ?? 0;
    const grow = (r: DormRect): DormRect => ({ x0: r.x0 - GAP, x1: r.x1 + GAP, z0: r.z0 - GAP, z1: r.z1 + GAP });
    if (!spec.solid && y > 0) {
      // wall-mounted: never across a door opening, never over a window it would cover
      for (const b of this.bands) if (rectsOverlap(rect, b)) return b;
      for (const wb of this.windowBands) if (y < wb.y1 && y + h > wb.y0 && rectsOverlap(rect, wb.r)) return wb.r;
      for (const it of this.hung) if (y < it.y1 + 0.04 && y + h > it.y0 - 0.04) { const g = grow(it.r); if (rectsOverlap(rect, g)) return g; }
      if (o.overlay) return null;
      for (const b of this.boxes) if (b.h >= 1.1) { const g = grow(b.r); if (rectsOverlap(rect, g)) return g; }
      return null;
    }
    if (!spec.solid && !o.clear) return null;
    for (const b of this.boxes) { const g = spec.solid ? grow(b.r) : b.r; if (rectsOverlap(rect, g)) return g; }
    for (const k of this.keepouts) if (rectsOverlap(rect, k)) return k;
    // elevated beds (ResLife rule) and, in rooms people live in, anything tall (wardrobes, shelves) keep clear of windows
    if (ELEVATED.has(kind) || (this.tallAvoidsWindows && spec.solid && h >= 1.4)) for (const z of this.windowZones) if (rectsOverlap(rect, z)) return z;
    return null;
  }
  private fits(rect: DormRect, kind: DormFurnitureKind, o: PlaceOpts, h: number): boolean { return this.blocker(rect, kind, o, h) === null; }

  private commit(kind: DormFurnitureKind, x: number, z: number, rot: number, w: number, d: number, h: number, o: PlaceOpts): DormFurniture {
    const spec = FURNITURE[kind];
    const item: DormFurniture = { kind, x: r3(x), z: r3(z), rot, w, d, h, variant: o.variant ?? Math.floor(this.rand() * 1024) };
    const y = o.y ?? spec.y;
    if (y) item.y = y;
    this.items.push(item);
    if (spec.solid) this.boxes.push({ r: furnitureRect(item), h: (y ?? 0) + h });
    else if ((y ?? 0) > 0 && !o.onTop) this.hung.push({ r: furnitureRect(item), y0: y ?? 0, y1: (y ?? 0) + h });
    return item;
  }

  /** Place with the back against `side`, sliding along the wall until it fits. */
  wall(side: Side, kind: DormFurnitureKind, o: PlaceOpts = {}): DormFurniture | null {
    const spec = FURNITURE[kind];
    const w = o.w ?? spec.w, d = o.d ?? spec.d, h = o.h ?? spec.h;
    const r = this.room.rect;
    const horiz = side === 'N' || side === 'S';
    const lo = (horiz ? r.x0 : r.z0) + INSET + w / 2, hi = (horiz ? r.x1 : r.z1) - INSET - w / 2;
    if (hi < lo - 1e-6) return null;
    const off = INSET + (o.off ?? 0) + d / 2;
    const perp = side === 'N' ? r.z0 + off : side === 'S' ? r.z1 - off : side === 'W' ? r.x0 + off : r.x1 - off;
    const from = o.at !== undefined ? 'center' : o.from ?? 'start';
    const t0 = o.at !== undefined ? Math.min(hi, Math.max(lo, o.at)) : from === 'start' ? lo : from === 'end' ? hi : (lo + hi) / 2;
    const reach = o.reach ?? Infinity;
    // Candidates on a STEP lattice around t0, in the order: t0, +1, −1, +2, −2 ... ('center') or one direction.
    // When a candidate is blocked by an obstacle, the lattice points that still overlap it are skipped (they
    // could not fit either), so the result is the same as testing every point, in a fraction of the time.
    let up = from === 'end' ? -1 : 0, dn = from === 'start' ? -1 : from === 'end' ? 0 : 1;  // next index per direction (−1 = closed)
    for (let guard = 0; guard < 4000; guard++) {
      if (up >= 0 && (t0 + up * STEP > hi + 1e-6 || up * STEP > reach + 1e-9)) up = -1;
      if (dn >= 0 && (t0 - dn * STEP < lo - 1e-6 || dn * STEP > reach + 1e-9)) dn = -1;
      if (up < 0 && dn < 0) return null;
      const goUp = up >= 0 && (dn < 0 || up <= dn);
      const t = goUp ? t0 + up * STEP : t0 - dn * STEP;
      const x = horiz ? t : perp, z = horiz ? perp : t;
      const rect: DormRect = horiz ? { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 } : { x0: x - d / 2, x1: x + d / 2, z0: z - w / 2, z1: z + w / 2 };
      const bl = this.blocker(rect, kind, o, h);
      if (bl === null) return this.commit(kind, x, z, ROT[side], w, d, h, o);
      if (bl === true) { if (goUp) up++; else dn++; continue; }
      const b0 = horiz ? bl.x0 : bl.z0, b1 = horiz ? bl.x1 : bl.z1;
      if (goUp) up = Math.max(up + 1, Math.ceil((b1 + w / 2 - t0) / STEP) - 1);
      else dn = Math.max(dn + 1, Math.ceil((t0 - (b0 - w / 2)) / STEP) - 1);
    }
    return null;
  }

  /** Try several walls in order. */
  walls(sides: Side[], kind: DormFurnitureKind, o: PlaceOpts = {}): DormFurniture | null {
    for (const s of sides) { const f = this.wall(s, kind, o); if (f) return f; }
    return null;
  }

  /** Free-standing placement at an exact spot (no sliding). */
  spot(kind: DormFurnitureKind, x: number, z: number, rot: number, o: PlaceOpts = {}): DormFurniture | null {
    const spec = FURNITURE[kind];
    const w = o.w ?? spec.w, d = o.d ?? spec.d, h = o.h ?? spec.h;
    const q = (Math.round(rot / (Math.PI / 2)) & 1) === 1;
    const hw = (q ? d : w) / 2, hd = (q ? w : d) / 2;
    if (!this.fits({ x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd }, kind, { ...o, y: o.y ?? 0 }, h)) return null;
    return this.commit(kind, x, z, rot, w, d, h, o);
  }

  /**
   * Small non-solid item standing on top of another (desk clutter): local offsets in the base's frame
   * (x across its front, z toward its back), same yaw. Never collides with anything.
   */
  onTop(base: DormFurniture, kind: DormFurnitureKind, lx: number, lz: number, y: number, o: PlaceOpts = {}): DormFurniture | null {
    const spec = FURNITURE[kind];
    if (spec.solid) return null;
    const c = Math.cos(base.rot), s = Math.sin(base.rot);
    const x = base.x + lx * c + lz * s, z = base.z - lx * s + lz * c;
    const w = o.w ?? spec.w, d = o.d ?? spec.d, h = o.h ?? spec.h;
    const q = (Math.round(base.rot / (Math.PI / 2)) & 1) === 1;
    const hw = (q ? d : w) / 2, hd = (q ? w : d) / 2;
    const i = this.inner;
    if (x - hw < i.x0 || x + hw > i.x1 || z - hd < i.z0 || z + hd > i.z1) return null;
    return this.commit(kind, x, z, base.rot, w, d, h, { ...o, y, onTop: true });
  }

  /** A chair pulled up to the front of a desk-like item. */
  chairFor(desk: DormFurniture): DormFurniture | null {
    const c = FURNITURE.chair;
    const dist = desk.d / 2 + GAP + 0.02 + c.d / 2;
    const fx = -Math.sin(desk.rot), fz = -Math.cos(desk.rot), rx = Math.cos(desk.rot), rz = -Math.sin(desk.rot);
    // straight in front, else slid along the desk front
    for (const slide of [0, -0.25, 0.25, -0.4, 0.4]) {
      if (Math.abs(slide) > desk.w / 2 - c.w / 2 + 0.05) continue;
      const ch = this.spot('chair', desk.x + fx * dist + rx * slide, desk.z + fz * dist + rz * slide, desk.rot + Math.PI);
      if (ch) return ch;
    }
    return null;
  }
}

/** Walls of a room relative to its main door. */
interface Orient { front: Side; back: Side; left: Side; right: Side; toBack: 'start' | 'end'; toFront: 'start' | 'end'; }
function orient(front: Side): Orient {
  const back = OPPOSITE[front];
  const horiz = front === 'N' || front === 'S';
  const left: Side = horiz ? 'W' : 'N', right: Side = horiz ? 'E' : 'S';
  const toBack = back === 'S' || back === 'E' ? 'end' : 'start';
  return { front, back, left, right, toBack, toFront: toBack === 'end' ? 'start' : 'end' };
}

export interface BedroomCfg { beds: number; lofted?: boolean; ac?: boolean; wardrobes?: number; fridge?: boolean; desks?: number; extras?: 'studio' | 'ra'; }

function sleepKinds(n: number, lofted: boolean, variant: number): DormFurnitureKind[] {
  if (n <= 0) return [];
  if (n === 1) return [lofted && variant % 2 === 0 ? 'loft-bed' : 'bed'];
  if (n === 2) return lofted ? (variant % 2 === 0 ? ['loft-bed', 'loft-bed'] : ['bunk-bed']) : ['bed', 'bed'];
  // Standard UCLA triple layout (Dykstra / Classic / Deluxe): always 1 bunk bed + 1 loft bed (with under-loft desk & closet)
  if (n === 3) return ['bunk-bed', 'loft-bed'];
  const out: DormFurnitureKind[] = [];
  let left = n;
  while (left >= 2) { out.push('bunk-bed'); left -= 2; }
  if (left) out.push('loft-bed');
  return out;
}

/** Lived-in clutter on a desk (laptop, books, lamp, mug, a small plant on the hutch); deterministic per room. */
function deskClutter(p: Placer, desk: DormFurniture): void {
  const r = p.rand;
  if (r() < 0.85) p.onTop(desk, 'laptop', -0.08 + (r() - 0.5) * 0.12, -0.11, DESK_TOP_Y);
  if (r() < 0.7) p.onTop(desk, 'books', -0.42, -0.07, DESK_TOP_Y);
  if (r() < 0.55) p.onTop(desk, 'desk-lamp', 0.43, -0.02, DESK_TOP_Y);
  else if (r() < 0.5) p.onTop(desk, 'books', 0.41, -0.07, DESK_TOP_Y);
  if (r() < 0.6) p.onTop(desk, 'mug', 0.22, -0.2, DESK_TOP_Y);
  if (r() < 0.3) p.onTop(desk, 'plant-small', 0.32 - r() * 0.6, 0.18, 1.3);
}

function furnishBedroom(p: Placer, o: Orient, cfg: BedroomCfg, variant: number): void {
  const sides: Side[] = variant & 2 ? [o.left, o.right] : [o.right, o.left];
  const anyWall: Side[] = [sides[0], sides[1], o.back, o.front];
  let builtInDesks = 0;
  // one twin XL per resident along the side walls from the window end; bunks / lofts (Housing staff only) never
  // in front of a window (Placer.windowZones)
  const beds: DormFurniture[] = [];
  sleepKinds(cfg.beds, !!cfg.lofted, variant).forEach((kind, i) => {
    const a = sides[i % 2], b = sides[(i + 1) % 2];
    const f = p.wall(a, kind, { from: o.toBack }) ?? p.wall(b, kind, { from: o.toBack }) ?? p.wall(o.back, kind, { from: 'center' }) ?? p.wall(o.front, kind, { from: 'center' })
      ?? p.wall(a, kind, { from: o.toFront }) ?? p.wall(b, kind, { from: o.toFront });
    if (f) { builtInDesks += FURNITURE[kind].desks ?? 0; beds.push(f); }
  });
  // desk (with hutch) + desk chair per resident
  const desks = Math.max(0, (cfg.desks ?? cfg.beds) - builtInDesks);
  // a full room (three or more residents) uses the compact desk / wardrobe of the built-in sets
  const tight = cfg.beds >= 3;
  const deskO: PlaceOpts = tight ? { w: 1.0 } : {}, wardW = tight ? 0.72 : undefined;
  for (let j = 0; j < desks; j++) {
    const a = sides[(j + 1) % 2], b = sides[j % 2];
    // beds on both side walls: one desk goes under the window between them
    const underWindow = j === 0 && desks >= 3 ? p.wall(o.back, 'desk', { ...deskO, from: 'center' }) : null;
    const d = underWindow ?? p.wall(a, 'desk', { ...deskO, from: o.toBack }) ?? p.wall(b, 'desk', { ...deskO, from: o.toBack }) ?? p.wall(o.back, 'desk', { ...deskO, from: 'center' })
      ?? p.wall(o.front, 'desk', { ...deskO, from: 'center' }) ?? p.wall(o.front, 'desk', { ...deskO, from: 'end' });
    if (d) { p.chairFor(d); deskClutter(p, d); }
  }
  // closet per resident (wardrobe with drawers), the room's one MicroFridge (mini fridge + microwave on top)
  const wardrobes = cfg.wardrobes ?? cfg.beds;
  for (let j = 0; j < wardrobes; j++) {
    const a = sides[j % 2], b = sides[(j + 1) % 2];
    const wo: PlaceOpts = { w: wardW };
    void (p.wall(a, 'wardrobe', { ...wo, from: o.toFront }) ?? p.wall(b, 'wardrobe', { ...wo, from: o.toFront }) ?? p.wall(o.front, 'wardrobe', { ...wo, from: 'center' })
      ?? p.wall(o.front, 'wardrobe', { ...wo, from: 'end' }) ?? p.wall(o.front, 'wardrobe', { ...wo, from: 'start' }) ?? p.wall(o.back, 'wardrobe', { ...wo, from: 'center' })
      ?? p.wall(a, 'wardrobe', { ...wo, from: o.toBack }) ?? p.wall(b, 'wardrobe', { ...wo, from: o.toBack }));
  }
  // Most UCLA dorm rooms have a rented black UCLA Store MicroFridge by the window, but not every single room (~2/3)
  if (cfg.fridge !== false && variant % 3 !== 0) {
    p.walls([o.back, o.front, sides[0], sides[1]], 'fridge', { from: variant & 4 ? 'start' : 'end' });
  }
  if (cfg.extras === 'studio') {
    const sofa = p.walls([o.back, sides[1], sides[0]], 'sofa', { from: 'center' });
    if (sofa) p.spot('coffee-table', sofa.x - Math.sin(sofa.rot) * 1.1, sofa.z - Math.cos(sofa.rot) * 1.1, sofa.rot);
    p.walls(anyWall, 'tv-stand', { from: 'center' });
  }
  if (cfg.extras === 'ra') p.walls([o.back, sides[0], sides[1]], 'armchair', { from: 'center' });
  // a dresser per resident where the room has the space (roomier deluxe / plaza rooms)
  const r = p.room.rect;
  const area = (r.x1 - r.x0) * (r.z1 - r.z0);
  if (area / Math.max(1, cfg.beds) >= 7) for (let j = 0; j < cfg.beds; j++) p.walls([sides[j % 2], o.back, sides[(j + 1) % 2]], 'dresser', { from: o.toFront });
  // ---- lived-in clutter (never solid; quality presets hide the detail > 0 kinds)
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const horiz = o.front === 'N' || o.front === 'S';
  p.spot('rug', cx, cz, horiz ? Math.PI / 2 : 0, { w: Math.min(2.2, (horiz ? r.z1 - r.z0 : r.x1 - r.x0) - 2.2), d: Math.min(1.5, (horiz ? r.x1 - r.x0 : r.z1 - r.z0) - 2.3) });
  p.wall(sides[0], 'poster', { from: 'center' });
  p.wall(sides[1], 'poster', { from: variant & 8 ? 'start' : 'center' });
  if (variant & 16) p.wall(o.back, 'poster', { from: 'start' });
  p.walls([o.front, sides[0], sides[1]], 'bin', { from: 'start', clear: true }) ?? p.walls([o.back], 'bin', { from: 'center', clear: true }) ?? p.walls(anyWall, 'bin', { from: 'end' });
  if (cfg.ac) {
    p.wall(o.back, 'ac-unit', { from: 'center' }) ?? p.walls([sides[0], sides[1]], 'ac-unit', { from: o.toBack });
    p.walls([o.front, sides[0], sides[1]], 'thermostat', { from: 'end' });
  }
  if (variant & 1) {
    const bed = beds[0];
    const side = bed ? (Math.abs(bed.rot - ROT[sides[0]]) < 1e-6 ? sides[0] : sides[1]) : sides[0];
    p.wall(side, 'string-lights', { from: o.toBack, overlay: true });
  }
  p.walls([o.front, sides[1], sides[0]], 'shoes', { from: variant & 32 ? 'end' : 'start', clear: true });
  if (variant & 4) p.walls([sides[1], sides[0], o.back], 'laundry-basket', { from: o.toFront, clear: true });
  if (variant & 64) p.walls([o.back, sides[1]], 'plant-small', { from: 'end', clear: true });
}

function freeWallsFirst(room: DormRoom, doors: DormDoor[]): Side[] {
  const count: Record<Side, number> = { N: 0, S: 0, W: 0, E: 0 };
  for (const d of doors) count[doorSide(room, d)]++;
  const len = (s: Side): number => (s === 'N' || s === 'S' ? room.rect.x1 - room.rect.x0 : room.rect.z1 - room.rect.z0);
  return (['N', 'S', 'W', 'E'] as Side[]).sort((a, b) => count[a] - count[b] || len(b) - len(a) || a.localeCompare(b));
}

/** Walls without any door (falls back to all walls, least doors first). */
function doorFreeWalls(room: DormRoom, doors: DormDoor[]): Side[] {
  const used = new Set(doors.map((d) => doorSide(room, d)));
  const out = freeWallsFirst(room, doors).filter((s) => !used.has(s));
  if (!out.length) return freeWallsFirst(room, doors);
  // equal-length candidates: prefer the wall farthest from the room's first door
  const d0 = doors[0], r = room.rect;
  const dist = (s: Side): number => (!d0 ? 0 : s === 'N' ? d0.z - r.z0 : s === 'S' ? r.z1 - d0.z : s === 'W' ? d0.x - r.x0 : r.x1 - d0.x);
  const len = (s: Side): number => (s === 'N' || s === 'S' ? r.x1 - r.x0 : r.z1 - r.z0);
  return out.sort((a, b) => len(b) - len(a) || dist(b) - dist(a) || a.localeCompare(b));
}

function fillWall(p: Placer, side: Side, kind: DormFurnitureKind, max: number, from: 'start' | 'end' | 'center' = 'start', o: PlaceOpts = {}): number {
  let n = 0;
  while (n < max && p.wall(side, kind, { ...o, from })) n++;
  return n;
}

function furnishRoom(p: Placer, room: DormRoom, doors: DormDoor[], main: DormDoor | undefined, ctx: RoomCtx, variant: number): void {
  const o = orient(main ? doorSide(room, main) : 'S');
  const r = room.rect;
  const W = r.x1 - r.x0, D = r.z1 - r.z0, cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const free = freeWallsFirst(room, doors);
  const all: Side[] = [o.back, o.left, o.right, o.front];
  switch (room.kind) {
    case 'bedroom':
    case 'ra': {
      const cfg = ctx.bedroomCfg(room);
      furnishBedroom(p, o, cfg, variant);
      break;
    }
    case 'entry': {
      // plaza entry: the residents' closets by the door (the room's MicroFridge is in the bedroom)
      const n = ctx.entryWardrobes(room);
      for (let i = 0; i < n; i++) p.walls(free, 'wardrobe', { from: 'start' });
      p.walls(free, 'shoes', { from: 'end', clear: true });
      break;
    }
    case 'bath': {
      p.walls(free, 'shower-stall', { from: variant & 1 ? 'start' : 'end' });
      p.walls(free, 'toilet', { from: variant & 1 ? 'end' : 'start' });
      const sinkW = W * D < 7 ? 0.55 : undefined;
      p.walls(free, 'sink-counter', { from: variant & 1 ? 'end' : 'start', w: sinkW }) ?? p.walls(free, 'sink-counter', { from: 'center', w: 0.5 });
      if (W * D > 8) p.walls(free, 'sink-counter', { from: 'center' });
      break;
    }
    case 'communal-bath': {
      // gender-specific community bathroom (classic / deluxe: 4-6 toilets, showers and sinks): toilet stalls along
      // the back wall, shower stalls either side of the door, a sink run on the side walls
      const sideLen = p.wallLength(o.left);
      if (sideLen >= 4.2) {
        fillWall(p, o.back, 'toilet-stall', 5, 'start');
        fillWall(p, o.front, 'shower-stall', 6, 'start');
        fillWall(p, o.left, 'sink-counter', 3, o.toBack);
        fillWall(p, o.right, 'sink-counter', 3, o.toBack);
      } else {
        // shallow row (odd footprints): stalls and showers on the side walls
        fillWall(p, o.left, 'toilet-stall', 4, o.toBack);
        fillWall(p, o.right, 'shower-stall', 4, o.toBack);
        fillWall(p, o.back, 'sink-counter', 6, 'start');
      }
      if (countIn(p, 'toilet-stall') < 2) fillWall(p, o.back, 'toilet-stall', 2, 'end');
      if (countIn(p, 'shower-stall') < 2) for (const sd of [o.left, o.right, o.back]) fillWall(p, sd, 'shower-stall', 2 - countIn(p, 'shower-stall'), 'end');
      if (countIn(p, 'sink-counter') < 2) for (const sd of [o.back, o.left, o.right]) fillWall(p, sd, 'sink-counter', 2 - countIn(p, 'sink-counter'), 'center');
      p.walls([o.left, o.right, o.front], 'bin', { from: 'end', clear: true });
      break;
    }
    case 'living': {
      const df = doorFreeWalls(room, doors);
      const sides: Side[] = [o.left, o.right];
      const sofaSide = sides.find((sd) => df.includes(sd)) ?? df[0];
      const horiz = sofaSide === 'N' || sofaSide === 'S';
      const sofa = p.wall(sofaSide, 'sofa', { from: 'center' }) ?? p.walls(all, 'sofa', { from: 'center' });
      const tv = (): void => {
        if (!sofa) return;
        const at = horiz ? sofa.x : sofa.z;
        const opp = OPPOSITE[sofaSide];
        const span = horiz ? D : W;
        // TV opposite the sofa when it fits there, otherwise on a neighbouring wall
        void (p.wall(opp, 'tv-stand', { at, reach: span <= 5.5 ? 1.2 : 2.5 })
          ?? p.wall(o.front, 'tv-stand', { from: 'center' })
          ?? p.walls([o.back, opp], 'tv-stand', { from: 'center' }));
      };
      if (sofa) p.spot('coffee-table', sofa.x - Math.sin(sofa.rot) * 1.15, sofa.z - Math.cos(sofa.rot) * 1.15, sofa.rot);
      if (ctx.hasKitchen(room)) {
        tv();
        const awayX = sofaSide === 'W' ? 0.25 : sofaSide === 'E' ? -0.25 : 0;
        for (const fr of [0.5 - awayX * 1.2, 0.5, 0.35, 0.65]) {
          if (p.spot('dinette', r.x0 + W * (0.5 - awayX * 1.4) , r.z0 + D * fr, 0) ?? p.spot('dinette', r.x0 + W * fr, cz, 0)) break;
        }
      } else {
        // suite living room (UCLA Housing): couch, chairs, coffee table and a multipurpose table — each kept only
        // where the way between the room's doors stays clear
        const keep = (f: DormFurniture | null): boolean => { if (!f) return false; if (ctx.walkable(p.items)) return true; p.pop(); return false; };
        search: for (const sz of [1.5, 1.2, 1.0]) for (const fz of [0.5, 0.35, 0.65, 0.25, 0.75]) for (const fx of [0.72, 0.28, 0.5, 0.82, 0.18]) {
          if (keep(p.spot('dinette', r.x0 + W * fx, r.z0 + D * fz, 0, { w: sz, d: sz }))) break search;
        }
        let chairs = 0;
        for (const sd of [OPPOSITE[sofaSide], o.back, o.front, sofaSide]) for (const from of ['center', 'start', 'end'] as const) {
          if (chairs < 2 && keep(p.wall(sd, 'armchair', { from }))) chairs++;
        }
        const n = p.items.length;
        tv();
        if (p.items.length > n && !ctx.walkable(p.items)) p.pop();
      }
      p.walls([o.back, o.front, o.right, o.left], 'bookshelf', { from: 'start' });
      p.walls([o.front, o.back], 'bin', { from: 'start', clear: true });
      p.walls([o.front, o.back], 'plant', { from: 'end' });
      p.spot('rug', cx, cz, 0, { w: Math.min(2.6, W - 2), d: Math.min(1.8, D - 2) });
      p.wall(sofaSide, 'poster', { from: 'center' });
      break;
    }
    case 'kitchen': {
      const kf = doorFreeWalls(room, doors);
      const run = kf[0];
      const sw = W * D < 9 ? 0.7 : undefined;
      p.wall(run, 'fridge-tall', { from: 'start' }) ?? p.walls(kf, 'fridge-tall', { from: 'end' });
      p.wall(run, 'stove', { from: 'start' }) ?? p.walls(kf, 'stove', { from: 'start' });
      p.wall(run, 'kitchen-sink', { from: 'start', w: sw }) ?? p.walls(kf, 'kitchen-sink', { from: 'start', w: sw });
      fillWall(p, run, 'kitchen-counter', 3, 'start');
      if (kf[1]) fillWall(p, kf[1], 'kitchen-counter', 2, 'start');
      p.walls(kf, 'bin', { from: 'end' });
      break;
    }
    case 'kitchen-back': {
      fillWall(p, o.left, 'kitchen-counter', 3, o.toBack);
      p.wall(o.back, 'fridge-tall', { from: 'start' });
      p.wall(o.back, 'fridge-tall', { from: 'start' });
      fillWall(p, o.right, 'shelf', 2, o.toBack);
      break;
    }
    case 'lobby': {
      const exit = doors.find((d) => d.kind === 'exit');
      const front = exit ? doorSide(room, exit) : o.front;
      const lo = orient(front);
      const plaque = p.wall(front, 'plaque', { at: (exit ? (front === 'N' || front === 'S' ? exit.x : exit.z) : cx) + (variant & 1 ? 1.9 : -1.9) });
      if (plaque) {
        const fx = -Math.sin(plaque.rot), fz = -Math.cos(plaque.rot);
        p.addKeepout({ x0: plaque.x + fx * 0.6 - 0.6, x1: plaque.x + fx * 0.6 + 0.6, z0: plaque.z + fz * 0.6 - 0.6, z1: plaque.z + fz * 0.6 + 0.6 });
      }
      const deskSide = variant & 2 ? lo.left : lo.right, sofaSide = OPPOSITE[deskSide];
      const desk = ctx.frontDesk;
      if (desk?.here) {
        // one of the four staffed front desks (reslife.ts): granite counter, chair, notice board, "Front Desk" sign
        const fd = p.wall(deskSide, 'front-desk', { from: 'center', off: 0.95 });
        if (fd) {
          p.wall(deskSide, 'chair', { at: deskSide === 'N' || deskSide === 'S' ? fd.x : fd.z, off: 0.25 });
          const sb = p.wall(deskSide, 'sign-board', { at: deskSide === 'N' || deskSide === 'S' ? fd.x : fd.z, reach: 1.5 });
          if (sb) ctx.sign(sb, 'Front Desk', 'desk');
        }
        p.wall(deskSide, 'notice-board', { from: lo.toBack });
      } else {
        // no staffed desk here: a card-access vestibule inside the entrance, a notice board and a sign naming the
        // front desk that serves the building
        if (exit) {
          const v = FURNITURE.vestibule, inward = INSET + v.d / 2;
          const p0 = { x: exit.x, z: exit.z };
          if (front === 'N') p0.z += inward; else if (front === 'S') p0.z -= inward; else if (front === 'W') p0.x += inward; else p0.x -= inward;
          p.spot('vestibule', p0.x, p0.z, ROT[front], { w: Math.min(v.w, exit.width + 0.8) });
        }
        p.wall(deskSide, 'notice-board', { from: 'center' });
        if (desk) {
          const sb = p.wall(deskSide, 'sign-board', { from: 'center', y: 2.02 }) ?? p.wall(sofaSide, 'sign-board', { from: 'center', y: 2.02 });
          if (sb) ctx.sign(sb, `Front desk: ${desk.name}`, 'desk');
        }
      }
      const sofa = p.wall(sofaSide, 'sofa', { from: 'center' });
      if (sofa) p.spot('coffee-table', sofa.x - Math.sin(sofa.rot) * 1.15, sofa.z - Math.cos(sofa.rot) * 1.15, sofa.rot);
      p.wall(sofaSide, 'armchair', { from: lo.toBack });
      p.wall(sofaSide, 'plant', { from: lo.toFront });
      p.wall(deskSide, 'plant', { from: lo.toFront });
      p.wall(deskSide, 'vending', { from: lo.toBack });
      p.spot('rug', cx, cz, 0, { w: Math.min(3.2, W - 3), d: Math.min(2.2, D - 2.4) });
      break;
    }
    case 'mail': {
      fillWall(p, o.left, 'mailboxes', 3, o.toBack);
      fillWall(p, o.right, 'mailboxes', 3, o.toBack);
      p.wall(o.back, 'parcel-shelf', { from: 'center' });
      p.wall(o.front, 'bin', { from: 'start' });
      break;
    }
    case 'lounge': {
      const tv = p.wall(o.left, 'tv-stand', { from: 'center' });
      if (tv) {
        const fx = -Math.sin(tv.rot), fz = -Math.cos(tv.rot);
        const sofa = p.spot('sofa', tv.x + fx * 3.0, tv.z + fz * 3.0, tv.rot + Math.PI) ?? p.spot('sofa', tv.x + fx * 2.4, tv.z + fz * 2.4, tv.rot + Math.PI);
        if (sofa) p.spot('coffee-table', tv.x + fx * 1.75, tv.z + fz * 1.75, tv.rot);
      }
      if (Math.max(W, D) >= 7 && Math.min(W, D) >= 5) {
        const horiz = o.right === 'E' || o.right === 'W';
        void (p.spot('game-table', horiz ? (o.right === 'E' ? r.x1 - 2.3 : r.x0 + 2.3) : cx, horiz ? cz : (o.right === 'S' ? r.z1 - 2.3 : r.z0 + 2.3), horiz ? Math.PI / 2 : 0)
          ?? p.wall(o.right, 'sofa', { from: 'center' }));
      } else p.wall(o.right, 'sofa', { from: 'center' });
      p.wall(o.back, 'sofa', { from: 'center' });
      p.wall(o.back, 'armchair', { from: 'start' });
      p.wall(o.back, 'bookshelf', { from: 'end' });
      p.wall(o.back, 'plant', { from: 'end' });
      p.wall(o.front, 'vending', { from: 'end' });
      p.wall(o.front, 'plant', { from: 'start' });
      p.wall(o.right, 'notice-board', { from: 'center' });
      p.wall(o.back, 'poster', { from: 'center' });
      p.walls([o.back, o.right, o.front], 'whiteboard', { from: 'start' });
      p.spot('rug', cx, cz, 0, { w: Math.min(3.0, W - 2.5), d: Math.min(2.0, D - 2.5) });
      break;
    }
    case 'laundry': {
      // white stacked washer / dryer towers along both side walls, a dark granite folding counter in the middle
      fillWall(p, o.left, 'dryer', 7, o.toBack);
      fillWall(p, o.right, 'dryer', 7, o.toBack);
      if (Math.min(W, D) >= 4.6) p.spot('folding-table', cx, cz + (o.front === 'N' ? 0.5 : o.front === 'S' ? -0.5 : 0), o.left === 'W' || o.left === 'E' ? Math.PI / 2 : 0);
      else p.wall(o.back, 'folding-table', { from: 'center' });
      p.wall(o.front, 'bin', { from: 'end' });
      p.wall(o.back, 'notice-board', { from: 'center' });
      p.wall(o.front, 'laundry-basket', { from: 'start', clear: true });
      break;
    }
    case 'study': {
      const set = FURNITURE['study-set'];
      const nx = Math.max(1, Math.floor((W - 1.0) / (set.w + 0.9))), nz = Math.max(1, Math.floor((D - 1.6) / (set.d + 0.9)));
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
        p.spot('study-set', r.x0 + (W * (i + 0.5)) / nx, r.z0 + 0.3 * (o.front === 'N' ? 1 : -1) + (D * (j + 0.5)) / nz, 0);
      }
      p.wall(o.back, 'whiteboard', { from: 'center' });
      p.walls([o.left, o.right], 'bookshelf', { from: o.toBack });
      p.walls([o.right, o.left], 'plant', { from: o.toFront });
      break;
    }
    case 'storage': {
      fillWall(p, o.back, 'shelf', 3, 'start');
      fillWall(p, o.left, 'shelf', 2, o.toBack);
      p.wall(o.right, 'boxes', { from: o.toBack });
      p.wall(o.right, 'boxes', { from: o.toBack });
      break;
    }
    case 'dining': {
      // foyer in front of the restaurant doors (north / south wall centres stay clear for the venue doors):
      // benches and plants along the side walls, an hours / menu board, a hand-sanitiser stand by the doors
      const doorClear = (z: number): DormRect => ({ x0: cx - 1.6, x1: cx + 1.6, z0: z - 1.8, z1: z + 1.8 });
      p.addKeepout(doorClear(r.z0)); p.addKeepout(doorClear(r.z1));
      for (const side of ['W', 'E'] as Side[]) {
        p.wall(side, 'bench', { from: 'start' }); p.wall(side, 'bench', { from: 'end' });
        p.wall(side, 'plant', { from: 'start' }); p.wall(side, 'plant', { from: 'end' });
      }
      p.wall('N', 'notice-board', { at: cx - 2.4, reach: 1.5 }) ?? p.wall('N', 'notice-board', { from: 'start' });
      p.wall('S', 'notice-board', { at: cx + 2.4, reach: 1.5 });
      p.spot('rug', cx, cz, 0, { w: Math.min(2.6, W - 3), d: Math.min(3.2, D - 4) });
      break;
    }
    case 'stairs': {
      const depth = Math.min(3.0, p.wallLength(o.left) - 2.0);
      p.wall(o.back, 'stair-flight', { from: 'center', d: depth, w: Math.min(2.4, p.wallLength(o.back) - 0.4) });
      break;
    }
    case 'elevator': {
      p.wall(o.back, 'elevator-door', { from: 'center' });
      p.walls([o.left, o.right], 'plant', { from: o.toBack });
      p.walls([o.right, o.left], 'notice-board', { from: 'center' });
      break;
    }
    case 'corridor':
    case 'gallery': {
      const horiz = W >= D;
      const along = (d: DormDoor): number => (horiz ? d.x : d.z);
      const len = horiz ? W : D, a0 = horiz ? r.x0 : r.z0;
      const longSides: Side[] = horiz ? ['N', 'S'] : ['W', 'E'];
      // the walkway's open side is a railing: lights and boards only on the building wall
      const wallSides: Side[] = room.kind === 'gallery' ? [longSides[0]] : longSides;
      // Living Learning Community banner (theme floor), then notice boards and wall sconces
      for (const text of ctx.banners) {
        const b = p.wall(wallSides[0], 'banner', { at: a0 + len * 0.5, reach: len * 0.45 }) ?? p.walls(wallSides, 'banner', { from: 'center' });
        if (b) ctx.sign(b, text, 'llc');
      }
      // a dry-erase board with doodles and blank coloured name tags beside every resident's front door
      for (const d of doors) {
        const b = ctx.roomById(d.a === room.id ? d.b : d.a);
        if (!b || !b.unitId || b.kind === 'bath') continue;
        const side = doorSide(room, d), t = along(d), off = d.width / 2 + 0.36;
        p.wall(side, 'door-deco', { at: t + off, reach: 0.3 }) ?? p.wall(side, 'door-deco', { at: t - off, reach: 0.3 });
      }
      if (room.kind === 'corridor') for (let t = 7, k = 0; t < len - 2; t += 13, k++) p.wall(wallSides[k % wallSides.length], 'notice-board', { at: a0 + t, reach: 3 });
      if (len >= 3) for (let t = 2.5, k = 0; t < len - 1; t += 5.5, k++) p.wall(wallSides[k % wallSides.length], 'sconce', { at: a0 + t, reach: 1.5 });
      break;
    }
    default:
      break;
  }
}

function countIn(p: Placer, kind: DormFurnitureKind): number { return p.items.filter((f) => f.kind === kind).length; }

/** Decor that may be removed to keep a room walkable, least important last. */
const EXPENDABLE: DormFurnitureKind[] = ['dining-set', 'study-set', 'salad-bar', 'cashier', 'sofa', 'tv-stand', 'dinette', 'game-table', 'folding-table', 'dresser', 'chair', 'armchair', 'coffee-table', 'shelf', 'vending', 'bookshelf', 'boxes', 'bench', 'plant'];

export interface FurnishCtx {
  seed: number;
  bedroomCfg(room: DormRoom): BedroomCfg;
  entryWardrobes(room: DormRoom): number;
  hasKitchen(room: DormRoom): boolean;
  /** Front desk serving the building (reslife.ts); null = none known. */
  frontDesk?: { name: string; here: boolean } | null;
  /** Living Learning Community banners for this floor's main corridor. */
  banners?: string[];
}

interface RoomCtx extends FurnishCtx {
  frontDesk: { name: string; here: boolean } | null;
  banners: string[];
  roomById(id: string): DormRoom | undefined;
  /** Would the room stay walkable between its doors with these items? */
  walkable(items: DormFurniture[]): boolean;
  sign(item: DormFurniture, text: string, style: DormSign['style']): void;
}

/** Furnish every room of a floor in place. The room's main door is the first door that enters it. */
export function furnishFloor(floor: DormFloor, ctx: FurnishCtx): void {
  const byId = new Map(floor.rooms.map((r) => [r.id, r]));
  const signs = (floor.signs ??= []);
  let banners = ctx.banners ?? [];
  floor.rooms.forEach((room, idx) => {
    const doors = doorsOfRoom(floor, room.id);
    const main = doors.find((d) => d.b === room.id) ?? doors[0];
    const variant = hashInts(ctx.seed, floor.index, room.number ?? 0, idx);
    const p = new Placer(room, doors.flatMap((d) => doorKeepouts(room, d)), mulberry32(variant));
    p.bands = doorBands(room, doors);
    p.tallAvoidsWindows = room.kind === 'bedroom' || room.kind === 'ra' || room.kind === 'living';
    for (const w of roomWindows(floor, room)) {
      p.windowZones.push(windowZone(w));
      p.windowBands.push({ r: windowZone(w, 0.4), y0: w.y0 - 0.1, y1: w.y1 + 0.1 });
    }
    const main1 = room.kind === 'corridor' || room.kind === 'gallery';
    const rc: RoomCtx = {
      ...ctx, frontDesk: ctx.frontDesk ?? null, banners: main1 ? banners : [], roomById: (id) => byId.get(id),
      walkable: (items) => { const keep = room.furniture; room.furniture = items; const ok = doors.length < 2 || roomWalkable(floor, room); room.furniture = keep; return ok; },
      sign: (item, text, style) => signs.push({ text, style, roomId: room.id, x: item.x, z: item.z, rot: item.rot, w: item.w, h: item.h, y: item.y ?? 0 }),
    };
    if (main1) banners = [];
    furnishRoom(p, room, doors, main, rc, variant >>> 8);
    room.furniture = p.items;
    // Safety net: if decor ended up pinching the way between two doors, drop decor until it is clear — first the
    // single piece whose removal clears the way (least important first), else the least important piece.
    for (let guard = 0; guard < 12 && doors.length > 1 && !roomWalkable(floor, room); guard++) {
      const cand = room.furniture.map((f, i) => ({ i, k: EXPENDABLE.indexOf(f.kind) })).filter((c) => c.k >= 0).sort((a, b) => b.k - a.k || b.i - a.i);
      if (!cand.length) break;
      const all = room.furniture;
      let pick = cand[0].i;
      for (const c of cand) {
        room.furniture = all.filter((_f, j) => j !== c.i);
        const ok = roomWalkable(floor, room);
        room.furniture = all;
        if (ok) { pick = c.i; break; }
      }
      room.furniture = all.filter((_f, j) => j !== pick);
    }
  });
}
