// Furniture placement (pure). A greedy wall-anchored placer that respects door keep-outs and
// never overlaps solid furniture, plus one furnishing recipe per room kind.

import type { DormDoor, DormFloor, DormFurniture, DormFurnitureKind, DormRect, DormRoom } from './types.ts';
import { WALL_T } from './types.ts';
import { FURNITURE } from './furnitureKinds.ts';
import { OPPOSITE, doorKeepouts, doorSide, doorsOfRoom, furnitureRect, hashInts, mulberry32, r3, rectsOverlap } from './geom.ts';
import type { Side } from './geom.ts';
import { roomWalkable } from './validate.ts';

const INSET = WALL_T / 2 + 0.03;
const GAP = 0.04;
const STEP = 0.05;
const ROT: Record<Side, number> = { N: Math.PI, S: 0, W: -Math.PI / 2, E: Math.PI / 2 };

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
}

export class Placer {
  readonly items: DormFurniture[] = [];
  private boxes: { r: DormRect; h: number }[] = [];
  private keepouts: DormRect[];
  private inner: DormRect;

  constructor(readonly room: DormRoom, keepouts: DormRect[], readonly rand: () => number) {
    this.keepouts = keepouts.slice();
    const r = room.rect;
    this.inner = { x0: r.x0 + INSET, x1: r.x1 - INSET, z0: r.z0 + INSET, z1: r.z1 - INSET };
  }

  addKeepout(r: DormRect): void { this.keepouts.push(r); }
  wallLength(side: Side): number { const r = this.room.rect; return side === 'N' || side === 'S' ? r.x1 - r.x0 : r.z1 - r.z0; }

  private fits(rect: DormRect, solid: boolean, tallOnly: boolean): boolean {
    const i = this.inner;
    if (rect.x0 < i.x0 - 1e-6 || rect.x1 > i.x1 + 1e-6 || rect.z0 < i.z0 - 1e-6 || rect.z1 > i.z1 + 1e-6) return false;
    if (!solid && !tallOnly) return true;
    const g: DormRect = { x0: rect.x0 - GAP, x1: rect.x1 + GAP, z0: rect.z0 - GAP, z1: rect.z1 + GAP };
    for (const b of this.boxes) { if (tallOnly && b.h < 1.1) continue; if (rectsOverlap(g, b.r)) return false; }
    if (solid) for (const k of this.keepouts) if (rectsOverlap(rect, k)) return false;
    return true;
  }

  private commit(kind: DormFurnitureKind, x: number, z: number, rot: number, w: number, d: number, h: number, o: PlaceOpts): DormFurniture {
    const spec = FURNITURE[kind];
    const item: DormFurniture = { kind, x: r3(x), z: r3(z), rot, w, d, h, variant: o.variant ?? Math.floor(this.rand() * 1024) };
    const y = o.y ?? spec.y;
    if (y) item.y = y;
    this.items.push(item);
    if (spec.solid) this.boxes.push({ r: furnitureRect(item), h: (y ?? 0) + h });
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
    const n = Math.ceil((hi - lo) / STEP) + 1;
    const wallMounted = !spec.solid && (o.y ?? spec.y ?? 0) > 0;
    for (let k = 0; k <= n * 2; k++) {
      let t: number;
      if (from === 'start') t = t0 + k * STEP;
      else if (from === 'end') t = t0 - k * STEP;
      else t = t0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * STEP;
      if (t < lo - 1e-6 || t > hi + 1e-6) { if (from !== 'center') break; continue; }
      if (o.reach !== undefined && Math.abs(t - t0) > o.reach) continue;
      const x = horiz ? t : perp, z = horiz ? perp : t;
      const rect: DormRect = horiz ? { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 } : { x0: x - d / 2, x1: x + d / 2, z0: z - w / 2, z1: z + w / 2 };
      if (this.fits(rect, spec.solid, wallMounted)) return this.commit(kind, x, z, ROT[side], w, d, h, o);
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
    if (!this.fits({ x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd }, spec.solid, false)) return null;
    return this.commit(kind, x, z, rot, w, d, h, o);
  }

  /** A chair pulled up to the front of a desk-like item. */
  chairFor(desk: DormFurniture): DormFurniture | null {
    const c = FURNITURE.chair;
    const dist = desk.d / 2 + GAP + 0.02 + c.d / 2;
    return this.spot('chair', desk.x - Math.sin(desk.rot) * dist, desk.z - Math.cos(desk.rot) * dist, desk.rot + Math.PI);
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
  if (n === 3) return ['bunk-bed', variant % 2 === 0 ? 'loft-bed' : 'bed'];
  const out: DormFurnitureKind[] = [];
  let left = n;
  while (left >= 2) { out.push('bunk-bed'); left -= 2; }
  if (left) out.push('bed');
  return out;
}

function furnishBedroom(p: Placer, o: Orient, cfg: BedroomCfg, variant: number): void {
  const sides: Side[] = variant & 2 ? [o.left, o.right] : [o.right, o.left];
  const anyWall: Side[] = [sides[0], sides[1], o.back, o.front];
  let builtInDesks = 0;
  sleepKinds(cfg.beds, !!cfg.lofted, variant).forEach((kind, i) => {
    const a = sides[i % 2], b = sides[(i + 1) % 2];
    const f = p.wall(a, kind, { from: o.toBack }) ?? p.wall(b, kind, { from: o.toBack }) ?? p.wall(o.back, kind, { from: 'center' }) ?? p.wall(o.front, kind, { from: 'center' });
    if (f) builtInDesks += FURNITURE[kind].desks ?? 0;
  });
  const desks = Math.max(0, (cfg.desks ?? cfg.beds) - builtInDesks);
  for (let j = 0; j < desks; j++) {
    const a = sides[(j + 1) % 2], b = sides[j % 2];
    const d = p.wall(a, 'desk', { from: o.toBack }) ?? p.wall(b, 'desk', { from: o.toBack }) ?? p.wall(o.back, 'desk', { from: 'center' }) ?? p.wall(o.front, 'desk', { from: 'center' });
    if (d) p.chairFor(d);
  }
  const wardrobes = cfg.wardrobes ?? cfg.beds;
  for (let j = 0; j < wardrobes; j++) {
    const a = sides[j % 2], b = sides[(j + 1) % 2];
    void (p.wall(a, 'wardrobe', { from: o.toFront }) ?? p.wall(b, 'wardrobe', { from: o.toFront }) ?? p.wall(o.front, 'wardrobe', { from: 'center' }) ?? p.wall(o.back, 'wardrobe', { from: 'center' }));
  }
  if (cfg.fridge !== false) p.walls([o.front, o.back, sides[0], sides[1]], 'fridge', { from: variant & 4 ? 'start' : 'end' });
  if (cfg.extras === 'studio') {
    const sofa = p.walls([o.back, sides[1], sides[0]], 'sofa', { from: 'center' });
    if (sofa) p.spot('coffee-table', sofa.x - Math.sin(sofa.rot) * 1.1, sofa.z - Math.cos(sofa.rot) * 1.1, sofa.rot);
    p.walls(anyWall, 'tv-stand', { from: 'center' });
  }
  if (cfg.extras === 'ra') p.walls([o.back, sides[0], sides[1]], 'armchair', { from: 'center' });
  p.walls([o.back, sides[0], sides[1]], 'bookshelf', { from: 'center', reach: 0.8 });
  // lived-in clutter (never blocks anything)
  const r = p.room.rect;
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const horiz = o.front === 'N' || o.front === 'S';
  p.spot('rug', cx, cz, horiz ? Math.PI / 2 : 0, { w: Math.min(2.2, (horiz ? r.z1 - r.z0 : r.x1 - r.x0) - 2.2), d: Math.min(1.5, (horiz ? r.x1 - r.x0 : r.z1 - r.z0) - 2.3) });
  p.wall(sides[0], 'poster', { from: 'center' });
  p.wall(sides[1], 'poster', { from: variant & 8 ? 'start' : 'center' });
  if (variant & 16) p.wall(o.back, 'poster', { from: 'start' });
  p.walls([o.front, sides[0]], 'bin', { from: 'start' });
  if (cfg.ac) p.wall(o.back, 'ac-unit', { from: 'center' });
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

function fillWall(p: Placer, side: Side, kind: DormFurnitureKind, max: number, from: 'start' | 'end' = 'start', o: PlaceOpts = {}): number {
  let n = 0;
  while (n < max && p.wall(side, kind, { ...o, from })) n++;
  return n;
}

function furnishRoom(p: Placer, room: DormRoom, doors: DormDoor[], main: DormDoor | undefined, ctx: FurnishCtx, variant: number): void {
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
      const n = ctx.entryWardrobes(room);
      for (let i = 0; i < n; i++) p.walls(free, 'wardrobe', { from: 'start' });
      if (n < 2) p.walls(free, 'fridge', { from: 'start' });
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
      const stalls = Math.max(2, Math.min(6, Math.floor((p.wallLength(o.left) - 1.2) / 1.0)));
      fillWall(p, o.left, 'toilet-stall', stalls, o.toBack);
      fillWall(p, o.right, 'shower-stall', stalls, o.toBack);
      fillWall(p, o.back, 'sink-counter', 6, 'start');
      if (Math.min(W, D) > 5) p.spot('bench', cx, cz, o.left === 'W' ? Math.PI / 2 : 0);
      break;
    }
    case 'living': {
      const df = doorFreeWalls(room, doors);
      const sides: Side[] = [o.left, o.right];
      const sofaSide = sides.find((sd) => df.includes(sd)) ?? df[0];
      const horiz = sofaSide === 'N' || sofaSide === 'S';
      const sofa = p.wall(sofaSide, 'sofa', { from: 'center' }) ?? p.walls(all, 'sofa', { from: 'center' });
      if (sofa) {
        p.spot('coffee-table', sofa.x - Math.sin(sofa.rot) * 1.15, sofa.z - Math.cos(sofa.rot) * 1.15, sofa.rot);
        const at = horiz ? sofa.x : sofa.z;
        const opp = OPPOSITE[sofaSide];
        const span = horiz ? D : W;
        // TV opposite the sofa when that wall is free and close enough, otherwise on a wall next to it
        void ((span <= 5.5 ? p.wall(opp, 'tv-stand', { at, reach: 0.9 }) : null)
          ?? p.wall(o.front, 'tv-stand', { from: sofaSide === o.left ? o.toFront === 'start' ? 'start' : 'start' : 'end' })
          ?? p.walls([o.back, opp], 'tv-stand', { from: 'center' }));
      }
      if (ctx.hasKitchen(room)) {
        const awayX = sofaSide === 'W' ? 0.25 : sofaSide === 'E' ? -0.25 : 0;
        for (const fr of [0.5 - awayX * 1.2, 0.5, 0.35, 0.65]) {
          if (p.spot('dinette', r.x0 + W * (0.5 - awayX * 1.4) , r.z0 + D * fr, 0) ?? p.spot('dinette', r.x0 + W * fr, cz, 0)) break;
        }
      } else {
        p.walls([o.back, o.front, OPPOSITE[sofaSide]], 'armchair', { from: 'center' });
        p.walls(all, 'desk', { from: 'end' });
      }
      p.walls([o.back, o.front, o.right, o.left], 'bookshelf', { from: 'start' });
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
      const desk = p.wall(deskSide, 'front-desk', { from: 'center', off: 0.95 });
      if (desk) { p.wall(deskSide, 'chair', { at: deskSide === 'N' || deskSide === 'S' ? desk.x : desk.z, off: 0.25 }); p.wall(deskSide, 'notice-board', { from: 'center' }); }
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
      p.spot('rug', cx, cz, 0, { w: Math.min(3.0, W - 2.5), d: Math.min(2.0, D - 2.5) });
      break;
    }
    case 'laundry': {
      fillWall(p, o.left, 'washer', 7, o.toBack);
      fillWall(p, o.right, 'dryer', 7, o.toBack);
      if (Math.min(W, D) >= 4.6) p.spot('folding-table', cx, cz + (o.front === 'N' ? 0.5 : o.front === 'S' ? -0.5 : 0), o.left === 'W' || o.left === 'E' ? Math.PI / 2 : 0);
      else p.wall(o.back, 'folding-table', { from: 'center' });
      p.wall(o.front, 'bin', { from: 'end' });
      p.wall(o.back, 'notice-board', { from: 'center' });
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
      // serving line along the north wall, seating to the south
      const nServe = Math.max(2, Math.min(5, Math.floor((W - 3) / 3.4)));
      for (let i = 0; i < nServe; i++) p.wall('N', 'serving-counter', { at: r.x0 + 1.5 + ((W - 3) * (i + 0.5)) / nServe, off: 0.9, reach: 0.6 });
      p.spot('salad-bar', cx, r.z0 + 4.4, 0);
      p.wall('E', 'drink-station', { from: 'start' });
      p.wall('E', 'drink-station', { from: 'start' });
      const entry = main ? doorSide(room, main) : 'W';
      p.wall(entry, 'tray-return', { from: 'end' });
      if (main) p.wall(entry, 'cashier', { at: (entry === 'W' || entry === 'E' ? main.z : main.x) - 1.9, off: 0.6, reach: 1.0 });
      const set = FURNITURE['dining-set'];
      const z0 = r.z0 + 6.2, z1 = r.z1 - 0.4;
      const nx = Math.max(1, Math.floor((W - 1.4) / (set.w + 1.0))), nz = Math.max(1, Math.floor((z1 - z0) / (set.d + 0.9)));
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        p.spot('dining-set', r.x0 + 0.7 + ((W - 1.4) * (i + 0.5)) / nx, z0 + ((z1 - z0) * (j + 0.5)) / nz, 0, { variant: (i + j) % 4 });
      }
      p.wall('S', 'plant', { from: 'start' });
      p.wall('S', 'plant', { from: 'end' });
      p.wall('S', 'notice-board', { from: 'center' });
      p.wall('E', 'poster', { from: 'end' });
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
    default:
      break;
  }
}

/** Decor that may be removed to keep a room walkable, least important last. */
const EXPENDABLE: DormFurnitureKind[] = ['sofa', 'tv-stand', 'dinette', 'game-table', 'folding-table', 'chair', 'armchair', 'coffee-table', 'shelf', 'vending', 'bookshelf', 'boxes', 'bench', 'plant'];

export interface FurnishCtx {
  seed: number;
  bedroomCfg(room: DormRoom): BedroomCfg;
  entryWardrobes(room: DormRoom): number;
  hasKitchen(room: DormRoom): boolean;
}

/** Furnish every room of a floor in place. The room's main door is the first door that enters it. */
export function furnishFloor(floor: DormFloor, ctx: FurnishCtx): void {
  floor.rooms.forEach((room, idx) => {
    const doors = doorsOfRoom(floor, room.id);
    const main = doors.find((d) => d.b === room.id) ?? doors[0];
    const variant = hashInts(ctx.seed, floor.index, room.number ?? 0, idx);
    const p = new Placer(room, doors.flatMap((d) => doorKeepouts(room, d)), mulberry32(variant));
    furnishRoom(p, room, doors, main, ctx, variant >>> 8);
    room.furniture = p.items;
    // Safety net: if decor ended up pinching the way between two doors, drop decor until it is clear.
    for (let guard = 0; guard < 12 && doors.length > 1 && !roomWalkable(floor, room); guard++) {
      let pick = -1, rank = -1;
      room.furniture.forEach((f, i) => { const k = EXPENDABLE.indexOf(f.kind); if (k > rank || (k === rank && k >= 0)) { rank = k; pick = i; } });
      if (rank < 0) break;
      room.furniture.splice(pick, 1);
    }
  });
}
