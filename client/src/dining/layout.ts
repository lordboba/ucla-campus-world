// PURE dining-hall layout generator: DiningVenue (world/dining.json) -> DiningLayout. No three.js, no DOM.
//
// All-you-care-to-eat restaurants (style 'ayce'):
//   south wall: entry doors -> stanchion lane -> host podium (BruinCard tap) -> tray / plate stack,
//               dish-return conveyor window on the other side of the doors;
//   north band ("servery"): one staffed station per published station along the back wall (cook line or
//               oven behind, sneeze-guarded counter in front, menu board above), self-serve islands (salad,
//               desserts, soft-serve, cereal) in front of them, a beverage wall on a side wall;
//   the rest:   seating zones — booths along the side walls, communal long tables, four-tops and rounds,
//               high-top window counters, a lounge corner — around a clear central aisle; columns on a grid;
//   patio:      outside one wall through glass doors, umbrella tables, railing.
// Quick-service spots (style 'quick-service'): an order counter with POS and menu boards across the back,
//   a pickup shelf, a grab-and-go cooler, café tables and a window counter, optional patio.
// Nothing here is a real floor plan: the station list, seating style, patio side and size follow the dossier
// (data/hill/refs), the arrangement is procedural.

import type { DiningSide, DiningStation, DiningStationKind, DiningVenue } from '../../../shared/dining.ts';
import type { XZ } from '../../../shared/types.ts';
import { hashString, mulberry32, r3 } from '../dorms/geom.ts';
import { pruneUnreachableSeats } from './geom.ts';
import type {
  DRect, DiningItem, DiningItemKind, DiningLayout, DiningQueuePath, DiningSeat, DiningStationSpot, DiningWallOpening, DiningZone,
} from './types.ts';

export interface ItemSpec { w: number; d: number; h: number; solid: boolean; y?: number; }

/** Nominal sizes (w across the front, d front-to-back, h) and whether the player collides with it. */
export const DINING_ITEMS: Record<DiningItemKind, ItemSpec> = {
  'station-counter': { w: 3.0, d: 0.9, h: 1.45, solid: true },
  'cook-line': { w: 3.0, d: 0.85, h: 1.0, solid: true },
  'pizza-oven': { w: 1.7, d: 1.3, h: 2.1, solid: true },
  'grill-hood': { w: 3.0, d: 0.9, h: 2.6, solid: true },
  'wok-range': { w: 2.6, d: 0.9, h: 2.6, solid: true },
  'salad-island': { w: 3.6, d: 1.4, h: 1.45, solid: true },
  'dessert-case': { w: 2.4, d: 1.0, h: 1.4, solid: true },
  'soft-serve': { w: 1.6, d: 0.8, h: 1.6, solid: true },
  'beverage-wall': { w: 4.0, d: 0.8, h: 2.0, solid: true },
  'cereal-bar': { w: 2.2, d: 0.7, h: 1.6, solid: true },
  'coffee-bar': { w: 2.0, d: 0.75, h: 1.5, solid: true },
  'grab-cooler': { w: 2.4, d: 0.8, h: 2.0, solid: true },
  'bakery-case': { w: 1.8, d: 0.9, h: 1.3, solid: true },
  'tray-stack': { w: 0.9, d: 0.6, h: 1.05, solid: true },
  'dish-return': { w: 2.8, d: 0.6, h: 1.1, solid: true },
  'pos-counter': { w: 5.0, d: 0.9, h: 1.1, solid: true },
  'pickup-shelf': { w: 1.6, d: 0.6, h: 1.5, solid: true },
  'host-podium': { w: 0.9, d: 0.6, h: 1.15, solid: true },
  'stanchion': { w: 2.0, d: 0.1, h: 0.95, solid: true },
  'condiments': { w: 1.4, d: 0.6, h: 1.0, solid: true },
  'booth': { w: 2.1, d: 1.3, h: 1.15, solid: false },  // only its table blocks (diningColliders)
  'table-long': { w: 4.8, d: 0.9, h: 0.75, solid: true },
  'table-4': { w: 1.0, d: 1.0, h: 0.75, solid: true },
  'table-round': { w: 1.2, d: 1.2, h: 0.75, solid: true },
  'high-top': { w: 3.0, d: 0.5, h: 1.05, solid: true },
  'chair': { w: 0.46, d: 0.46, h: 0.85, solid: false },
  'stool': { w: 0.4, d: 0.4, h: 0.78, solid: false },
  'bench-seat': { w: 1.4, d: 0.45, h: 0.45, solid: false },
  'lounge-sofa': { w: 2.0, d: 0.9, h: 0.8, solid: true },
  'armchair': { w: 0.9, d: 0.85, h: 0.8, solid: true },
  'coffee-table': { w: 1.1, d: 0.6, h: 0.42, solid: true },
  'patio-table': { w: 1.0, d: 1.0, h: 0.74, solid: true },
  'umbrella': { w: 2.4, d: 2.4, h: 2.5, solid: false },
  'planter': { w: 1.6, d: 0.5, h: 0.95, solid: true },
  'partition': { w: 2.0, d: 0.12, h: 1.2, solid: true },
  'column': { w: 0.5, d: 0.5, h: 3.6, solid: true },
  'railing': { w: 2.0, d: 0.08, h: 1.05, solid: true },
  'trash-station': { w: 1.4, d: 0.55, h: 1.2, solid: true },
  'hand-sink': { w: 0.6, d: 0.45, h: 1.0, solid: true },
  'plant': { w: 0.55, d: 0.55, h: 1.5, solid: true },
  'fireplace': { w: 1.9, d: 0.6, h: 2.3, solid: true },
  'menu-board': { w: 2.2, d: 0.05, h: 0.7, solid: false, y: 2.3 },
  'hours-sign': { w: 0.8, d: 0.04, h: 1.0, solid: false, y: 0.9 },
  'art-panel': { w: 1.6, d: 0.04, h: 1.1, solid: false, y: 1.3 },
  'pendant': { w: 0.5, d: 0.5, h: 0.3, solid: false, y: 2.6 },
};

/** Items that never block placement (chairs are kept clear through the table-group shadows). */
const PLACE_IGNORE = new Set<DiningItemKind>(['chair', 'stool', 'bench-seat', 'umbrella', 'menu-board', 'hours-sign', 'art-panel', 'pendant']);
/** Wall-mounted / hanging: no footprint at all. */
export const isMounted = (k: DiningItemKind): boolean => k === 'menu-board' || k === 'hours-sign' || k === 'art-panel' || k === 'pendant';

/** Island (self-serve) station kinds in an all-you-care-to-eat servery. */
const ISLAND_KINDS = new Set<DiningStationKind>(['salad', 'dessert', 'soft-serve', 'cereal', 'grab-go', 'coffee', 'smoothie', 'bakery']);
const SELF_SERVE = new Set<DiningStationKind>(['salad', 'dessert', 'soft-serve', 'cereal', 'grab-go', 'beverage', 'coffee', 'smoothie', 'bakery']);

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Footprint of an item (rotations are multiples of π/2). */
export function itemRect(it: { x: number; z: number; rot: number; w: number; d: number }): DRect {
  const q = (Math.round(it.rot / (Math.PI / 2)) & 1) === 1;
  const hw = (q ? it.d : it.w) / 2, hd = (q ? it.w : it.d) / 2;
  return { x0: it.x - hw, x1: it.x + hw, z0: it.z - hd, z1: it.z + hd };
}
export const isSolidItem = (k: DiningItemKind): boolean => DINING_ITEMS[k].solid;
const overlap = (a: DRect, b: DRect, eps = 1e-4): boolean => a.x0 < b.x1 - eps && a.x1 > b.x0 + eps && a.z0 < b.z1 - eps && a.z1 > b.z0 + eps;
const grow = (r: DRect, g: number): DRect => ({ x0: r.x0 - g, z0: r.z0 - g, x1: r.x1 + g, z1: r.z1 + g });

class Builder {
  readonly items: DiningItem[] = [];
  readonly seats: DiningSeat[] = [];
  readonly solids: DRect[] = [];
  /** Areas nothing solid may occupy (aisles, door swings, queue lanes). */
  readonly keep: DRect[] = [];
  private tables = 0;
  constructor(readonly rand: () => number, readonly area: DRect) {}

  free(r: DRect, gap = 0.05, area: DRect = this.area): boolean {
    if (r.x0 < area.x0 - 1e-6 || r.x1 > area.x1 + 1e-6 || r.z0 < area.z0 - 1e-6 || r.z1 > area.z1 + 1e-6) return false;
    const g = grow(r, gap);
    for (const s of this.solids) if (overlap(g, s)) return false;
    for (const k of this.keep) if (overlap(r, k)) return false;
    return true;
  }
  add(kind: DiningItemKind, x: number, z: number, rot: number, o: Partial<DiningItem> = {}): DiningItem {
    const s = DINING_ITEMS[kind];
    const it: DiningItem = { kind, x: r3(x), z: r3(z), rot, w: o.w ?? s.w, d: o.d ?? s.d, h: o.h ?? s.h, variant: o.variant ?? Math.floor(this.rand() * 1024) };
    const y = o.y ?? s.y;
    if (y) it.y = y;
    if (o.stationId) it.stationId = o.stationId;
    if (o.label) it.label = o.label;
    if (o.outdoor) it.outdoor = true;
    this.items.push(it);
    if (!PLACE_IGNORE.has(kind)) this.solids.push(itemRect(it));
    return it;
  }
  /** Add only if the footprint (plus `gap`) is free. */
  tryAdd(kind: DiningItemKind, x: number, z: number, rot: number, o: Partial<DiningItem> = {}, gap = 0.05, area?: DRect): DiningItem | null {
    const s = DINING_ITEMS[kind];
    const r = itemRect({ x, z, rot, w: o.w ?? s.w, d: o.d ?? s.d });
    if (!PLACE_IGNORE.has(kind) && !this.free(r, gap, area)) return null;
    return this.add(kind, x, z, rot, o);
  }
  tableId(): string { return `t${++this.tables}`; }
  seat(x: number, z: number, rot: number, zone: DiningZone, tableId: string, chair: 'chair' | 'stool' | null = 'chair', outdoor = false): void {
    if (chair) this.add(chair, x, z, rot, { variant: this.seats.length, outdoor });
    this.seats.push({ id: `s${this.seats.length + 1}`, x: r3(x), y: 0, z: r3(z), rot, zone, tableId });
  }

  // ---- table groups: try to place the whole group (table + chair footprints), return success
  group(kind: 'table-4' | 'table-round' | 'table-long' | 'patio-table', x: number, z: number, alongX: boolean, zone: DiningZone, area?: DRect, outdoor = false): boolean {
    const s = DINING_ITEMS[kind];
    const tw = alongX ? s.w : s.d, td = alongX ? s.d : s.w;
    const chairDepth = 0.62;
    const foot: DRect = kind === 'table-long'
      ? (alongX ? { x0: x - tw / 2, x1: x + tw / 2, z0: z - td / 2 - chairDepth, z1: z + td / 2 + chairDepth } : { x0: x - tw / 2 - chairDepth, x1: x + tw / 2 + chairDepth, z0: z - td / 2, z1: z + td / 2 })
      : { x0: x - tw / 2 - chairDepth, x1: x + tw / 2 + chairDepth, z0: z - td / 2 - chairDepth, z1: z + td / 2 + chairDepth };
    if (!this.freeFoot(foot, area)) return false;
    const id = this.tableId();
    this.add(kind, x, z, alongX ? 0 : Math.PI / 2, { outdoor });
    // chairs keep their (non-solid) footprint clear of later solids
    this.solidsShadow(foot);
    const cd = chairDepth / 2 + 0.06;
    if (kind === 'table-long') {
      const n = Math.max(2, Math.floor(s.w / 0.65));
      for (let i = 0; i < n; i++) {
        const u = -s.w / 2 + (s.w * (i + 0.5)) / n;
        if (alongX) { this.seat(x + u, z - td / 2 - cd, Math.PI, zone, id); this.seat(x + u, z + td / 2 + cd, 0, zone, id); }
        else { this.seat(x - tw / 2 - cd, z + u, -Math.PI / 2, zone, id); this.seat(x + tw / 2 + cd, z + u, Math.PI / 2, zone, id); }
      }
    } else {
      // north chair faces south (π), south chair faces north (0), west chair faces east (−π/2), east chair faces west
      this.seat(x, z - td / 2 - cd, Math.PI, zone, id, 'chair', outdoor);
      this.seat(x, z + td / 2 + cd, 0, zone, id, 'chair', outdoor);
      this.seat(x - tw / 2 - cd, z, -Math.PI / 2, zone, id, 'chair', outdoor);
      this.seat(x + tw / 2 + cd, z, Math.PI / 2, zone, id, 'chair', outdoor);
    }
    return true;
  }
  private shadows: DRect[] = [];
  private freeFoot(r: DRect, area?: DRect): boolean {
    if (!this.free(r, 0.12, area)) return false;
    for (const s of this.shadows) if (overlap(grow(r, 0.12), s)) return false;
    return true;
  }
  private solidsShadow(r: DRect): void { this.shadows.push(r); }
  /** Is a rect clear of solids, keep-outs AND chair shadows? */
  clear(r: DRect, gap = 0.1, area?: DRect): boolean { return this.freeFoot(grow(r, gap - 0.12), area); }
  shadow(r: DRect): void { this.shadows.push(r); }
}

function stationSpot(st: DiningStation, serve: { x: number; z: number; yaw: number }, staff: { x: number; z: number; yaw: number } | null): DiningStationSpot {
  return {
    id: st.id, name: st.name, kind: st.kind, dishes: st.dishes.slice(), named: st.named,
    serve: { x: r3(serve.x), z: r3(serve.z), yaw: serve.yaw }, staff: staff && { x: r3(staff.x), z: r3(staff.z), yaw: staff.yaw }, selfServe: !staff,
  };
}

/** Wall equipment behind a staffed counter. */
function equipmentFor(kind: DiningStationKind): DiningItemKind {
  switch (kind) {
    case 'pizza': return 'pizza-oven';
    case 'grill': case 'breakfast': return 'grill-hood';
    case 'wok': return 'wok-range';
    default: return 'cook-line';
  }
}

export interface DiningGenOptions { /** Override the venue size (tests). */ size?: { w: number; d: number }; }

/** Generate a venue interior. Deterministic: same venue => identical layout. Never throws on odd data. */
export function generateDiningLayout(venue: DiningVenue, opts: DiningGenOptions = {}): DiningLayout {
  const seed = hashString(venue.id);
  const rand = mulberry32(seed);
  const qs = venue.style === 'quick-service';
  const size = opts.size ?? venue.size;
  const W = r3(clamp(Number(size?.w) || (qs ? 14 : 30), qs ? 10 : 18, qs ? 30 : 52));
  const D = r3(clamp(Number(size?.d) || (qs ? 11 : 24), qs ? 8 : 16, qs ? 24 : 40));
  const ceiling = clamp(Number(venue.look.height) || (qs ? 3.2 : 3.8), 2.9, 8);
  const hall: DRect = { x0: 0.08, z0: 0.08, x1: W - 0.08, z1: D - 0.08 };
  const b = new Builder(rand, hall);
  const openings: DiningWallOpening[] = [];
  const queues: DiningQueuePath[] = [];
  const stations: DiningStationSpot[] = [];
  const list = venue.stations.length ? venue.stations : [{ id: 'main', name: venue.shortName || venue.name, kind: 'hot-line' as const, dishes: [], named: false }];

  // ---- entry (south wall) -----------------------------------------------------------------------
  const ex = r3(clamp(W * (0.5 + (rand() - 0.5) * 0.2), 4.2, W - 4.2));
  const doorW = 2.4;
  openings.push({ side: 'S', a: ex - doorW / 2, b: ex + doorW / 2, kind: 'entry' });
  // door swing / landing stays clear
  b.keep.push({ x0: ex - doorW / 2 - 0.2, x1: ex + doorW / 2 + 0.2, z0: D - 1.4, z1: D });

  // ---- patio -----------------------------------------------------------------------------------
  let patio: DiningLayout['patio'] = null;
  const pside = venue.seating.patio?.side;
  if (pside) {
    const along = pside === 'N' || pside === 'S' ? W : D;
    const len = r3(clamp(along * 0.7, 6, 18));
    const pd = 6.5;
    let c = along / 2;
    if (pside === 'S') c = ex < W / 2 ? W - len / 2 - 0.6 : len / 2 + 0.6;          // beside the entry doors
    if (pside === 'E' || pside === 'W') c = clamp(D * 0.6, len / 2 + 0.5, D - len / 2 - 0.5);
    const a0 = r3(c - len / 2), a1 = r3(c + len / 2);
    const rect: DRect = pside === 'N' ? { x0: a0, x1: a1, z0: -pd, z1: 0 } : pside === 'S' ? { x0: a0, x1: a1, z0: D, z1: D + pd }
      : pside === 'W' ? { x0: -pd, x1: 0, z0: a0, z1: a1 } : { x0: W, x1: W + pd, z0: a0, z1: a1 };
    patio = { ...rect, side: pside, view: venue.seating.patio?.view ?? '' };
    const oc = (a0 + a1) / 2;
    openings.push({ side: pside, a: r3(oc - 1.2), b: r3(oc + 1.2), kind: 'patio' });
    // landing inside the patio doors
    const land = 1.4;
    b.keep.push(pside === 'N' ? { x0: oc - 1.4, x1: oc + 1.4, z0: 0, z1: land } : pside === 'S' ? { x0: oc - 1.4, x1: oc + 1.4, z0: D - land, z1: D }
      : pside === 'W' ? { x0: 0, x1: land, z0: oc - 1.4, z1: oc + 1.4 } : { x0: W - land, x1: W, z0: oc - 1.4, z1: oc + 1.4 });
  }

  // door to the rest of the building on a side wall near the entry (own-building venues only)
  let sideDoor: DiningLayout['sideDoor'] = null;
  if (venue.entry === 'own') {
    const wall: 'W' | 'E' = pside === 'W' ? 'E' : 'W';
    const z = D - 2.6;
    sideDoor = { x: wall === 'W' ? 0.7 : W - 0.7, z, yaw: wall === 'W' ? -Math.PI / 2 : Math.PI / 2, wall };
    b.keep.push(wall === 'W' ? { x0: 0, x1: 1.6, z0: z - 1.0, z1: z + 1.0 } : { x0: W - 1.6, x1: W, z0: z - 1.0, z1: z + 1.0 });
  }
  let podium = { x: ex + 1.2, z: D - 3.6, yaw: -Math.PI / 2 };
  let trays = { x: ex + 1.6, z: D - 5.0, yaw: 0 };
  let dishReturn = { x: ex - 3.5, z: D - 1.2, yaw: Math.PI };
  let servery: DRect;

  if (!qs) {
    // ---- servery band ---------------------------------------------------------------------------
    const islands = list.filter((s) => ISLAND_KINDS.has(s.kind));
    const bev = list.filter((s) => s.kind === 'beverage');
    let perim = list.filter((s) => !ISLAND_KINDS.has(s.kind) && s.kind !== 'beverage');
    const maxPerim = Math.max(1, Math.floor((W - 3) / 3.0));
    while (perim.length > maxPerim) { const o = perim.pop()!; islands.push(o); }
    if (!perim.length && islands.length) perim = [islands.shift()!];
    const S = islands.length ? 9.2 : 6.4;
    servery = { x0: 0, z0: 0, x1: W, z1: Math.min(S, D * 0.5) };
    const counterZ = 2.4;                               // counter centre line
    const span = W - 3, sw = span / perim.length;
    perim.forEach((st, i) => {
      const cx = 1.5 + sw * (i + 0.5), cw = Math.min(4.2, sw - 0.6);
      const eq = equipmentFor(st.kind);
      const ew = eq === 'pizza-oven' ? DINING_ITEMS['pizza-oven'].w : cw;
      const ed = DINING_ITEMS[eq].d;
      b.add(eq, cx, 0.1 + ed / 2, 0, { w: ew, stationId: st.id });
      if (eq === 'pizza-oven' && cw > 2.6) b.add('cook-line', cx + ew / 2 + (cw - ew) / 4, 0.1 + 0.85 / 2, 0, { w: Math.max(0.5, (cw - ew) / 2 - 0.1), stationId: st.id });
      b.add('station-counter', cx, counterZ, 0, { w: cw, stationId: st.id });
      b.add('menu-board', cx, 0.1, Math.PI, { w: Math.min(2.6, cw - 0.4), stationId: st.id, label: st.name, y: 2.75 });
      stations.push(stationSpot(st, { x: cx, z: counterZ + 0.45 + 0.55, yaw: 0 }, { x: cx, z: (0.1 + ed + counterZ - 0.45) / 2, yaw: Math.PI }));
      const pts: XZ[] = [[cx, counterZ + 1.0]];
      for (let k = 1; k <= 4; k++) pts.push([r3(cx + k * 0.7 * (i % 2 ? -1 : 1)), r3(counterZ + 1.45)]);
      queues.push({ id: `q:${st.id}`, kind: 'station', stationId: st.id, points: pts.map(([x, z]) => [r3(clamp(x, 0.6, W - 0.6)), z] as XZ), spacing: 0.7 });
    });
    // customer aisle in front of the counters stays clear
    b.keep.push({ x0: 0.9, x1: W - 0.9, z0: counterZ + 0.46, z1: counterZ + 2.2 });
    // beverage wall: a side wall of the servery (west unless the patio is there)
    const bevSide: DiningSide = pside === 'W' ? 'E' : 'W';
    const bevStations = bev.length ? bev : [{ id: 'beverages', name: 'Beverages', kind: 'beverage' as const, dishes: ['water', 'juice', 'milk', 'soda', 'tea'], named: false }];
    {
      const st = bevStations[0];
      const len = clamp(servery.z1 - 4.8, 2.4, 4.4);
      const zc = counterZ + 2.2 + len / 2 + 0.1;
      const x = bevSide === 'W' ? 0.1 + 0.4 : W - 0.1 - 0.4;
      if (zc + len / 2 < servery.z1 + 1.5) {
        b.add('beverage-wall', x, zc, bevSide === 'W' ? -Math.PI / 2 : Math.PI / 2, { w: len, stationId: st.id, label: st.name });
        const sx = bevSide === 'W' ? 1.4 : W - 1.4;
        stations.push(stationSpot(st, { x: sx, z: zc, yaw: bevSide === 'W' ? Math.PI / 2 : -Math.PI / 2 }, null));
        queues.push({ id: `q:${st.id}`, kind: 'station', stationId: st.id, points: [[r3(sx), r3(zc)], [r3(sx), r3(zc + 0.7)], [r3(sx), r3(zc + 1.4)]], spacing: 0.7 });
      }
    }
    // islands in a row in front of the counters
    if (islands.length) {
      const iz = counterZ + 2.2 + 0.75 + 0.1;
      const x0 = 3.2, x1 = W - 3.2, step = (x1 - x0) / islands.length;
      islands.forEach((st, i) => {
        const kind: DiningItemKind = st.kind === 'salad' ? 'salad-island' : st.kind === 'dessert' ? 'dessert-case' : st.kind === 'soft-serve' ? 'soft-serve'
          : st.kind === 'cereal' ? 'cereal-bar' : st.kind === 'coffee' ? 'coffee-bar' : st.kind === 'bakery' ? 'bakery-case' : st.kind === 'grab-go' ? 'grab-cooler' : 'salad-island';
        const spec = DINING_ITEMS[kind];
        const w = Math.min(spec.w, step - 1.4);
        let cx = x0 + step * (i + 0.5);
        if (Math.abs(cx - ex) < w / 2 + 1.2) cx = cx < ex ? ex - w / 2 - 1.25 : ex + w / 2 + 1.25; // keep the main aisle
        const it = b.tryAdd(kind, cx, iz + spec.d / 2 - 0.7, 0, { w, stationId: st.id }, 0.3);
        if (!it) return;
        b.add('menu-board', cx, it.z, 0, { w: Math.min(1.8, w), stationId: st.id, label: st.name, y: 2.55, d: 0.05 });
        const sz = it.z + it.d / 2 + 0.55;
        const self = SELF_SERVE.has(st.kind);
        stations.push(stationSpot(st, { x: cx, z: sz, yaw: 0 }, self ? null : { x: cx, z: it.z - it.d / 2 - 0.5, yaw: Math.PI }));
        queues.push({ id: `q:${st.id}`, kind: 'station', stationId: st.id, points: [[r3(cx), r3(sz)], [r3(cx + 0.7), r3(sz + 0.2)], [r3(cx + 1.4), r3(sz + 0.2)]], spacing: 0.7 });
      });
    }

    // ---- entry: stanchion lane -> podium -> trays; dish return across the doors ---------------------
    const laneTop = D - 3.9;
    b.add('stanchion', ex - 0.8, (D - 1.3 + laneTop) / 2, Math.PI / 2, { w: D - 1.3 - laneTop });
    b.add('stanchion', ex + 0.8, (D - 1.3 + laneTop) / 2, Math.PI / 2, { w: D - 1.3 - laneTop });
    b.keep.push({ x0: ex - 0.75, x1: ex + 0.75, z0: laneTop - 1.6, z1: D });
    const pod = b.add('host-podium', ex + 1.3, laneTop - 0.5, Math.PI / 2);
    podium = { x: r3(ex + 0.45), z: r3(pod.z), yaw: -Math.PI / 2 };
    b.add('hours-sign', ex + 1.3 + 0.5, D - 0.1, 0, { label: 'hours' });
    queues.push({ id: 'q:entry', kind: 'entry', points: [[r3(ex), r3(pod.z)], [r3(ex), r3(pod.z + 0.7)], [r3(ex), r3(pod.z + 1.4)], [r3(ex), r3(pod.z + 2.1)], [r3(ex), r3(D - 0.6)]], spacing: 0.7 });
    const tr = b.tryAdd('tray-stack', ex + 2.1, laneTop - 2.0, Math.PI / 2, {}, 0.1) ?? b.tryAdd('tray-stack', ex - 2.1, laneTop - 2.0, -Math.PI / 2, {}, 0.1);
    if (tr) trays = { x: r3(tr.x + (tr.rot > 0 ? -0.75 : 0.75)), z: tr.z, yaw: tr.rot > 0 ? -Math.PI / 2 : Math.PI / 2 };
    // dish return: conveyor window in the south wall on the far side of the doors
    const drx = ex > W / 2 ? clamp(ex - 4.6, 2.2, W - 2.2) : clamp(ex + 4.6, 2.2, W - 2.2);
    const dr = b.tryAdd('dish-return', drx, D - 0.1 - 0.3, 0, {}, 0.05);
    if (dr) {
      dishReturn = { x: dr.x, z: r3(D - 1.2), yaw: Math.PI };
      b.keep.push({ x0: dr.x - 1.5, x1: dr.x + 1.5, z0: D - 2.0, z1: D - 0.7 });
      b.tryAdd('trash-station', drx + (drx < ex ? -2.3 : 2.3), D - 0.1 - 0.28, 0, {}, 0.05);
      queues.push({ id: 'q:dish-return', kind: 'dish-return', points: [[dr.x, r3(D - 1.2)], [r3(dr.x + (drx < ex ? -0.7 : 0.7)), r3(D - 1.6)], [r3(dr.x + (drx < ex ? -1.4 : 1.4)), r3(D - 1.6)]], spacing: 0.7 });
    }
    b.tryAdd('hand-sink', ex - 2.0, D - 0.1 - 0.23, 0, {}, 0.05);
    // main aisle from the doors to the servery
    b.keep.push({ x0: ex - 1.2, x1: ex + 1.2, z0: servery.z1 - 0.6, z1: D });
    // servery / seating divider: planters with gaps
    for (let x = 2.4; x < W - 2.4; x += 6.0) {
      if (Math.abs(x - ex) < 2.6) continue;
      b.tryAdd('planter', x, servery.z1 + 0.3, 0, {}, 0.1);
    }
    fillSeating(b, venue, W, D, { x0: 0.1, z0: servery.z1 + 1.0, x1: W - 0.1, z1: D - 2.0 }, ex, rand);
  } else {
    // ---- quick-service: order counter across the back --------------------------------------------
    servery = { x0: 0, z0: 0, x1: W, z1: 4.4 };
    const posW = clamp(W * 0.45, 3.2, 7.0);
    const posX = clamp(ex + (rand() < 0.5 ? -1 : 1) * 1.2, posW / 2 + 1.6, W - posW / 2 - 1.6);
    const counterZ = 2.7;
    // back line: equipment per staffed station along the wall
    const staffed = list.filter((s) => !(s.kind === 'grab-go' || s.kind === 'beverage'));
    const back = staffed.length ? staffed : list;
    const bw = (W - 1.2) / Math.max(1, back.length);
    back.forEach((st, i) => {
      const cx = 0.6 + bw * (i + 0.5);
      const eq: DiningItemKind = st.kind === 'coffee' || st.kind === 'smoothie' ? 'coffee-bar' : st.kind === 'bakery' ? 'bakery-case' : equipmentFor(st.kind);
      b.add(eq, cx, 0.1 + DINING_ITEMS[eq].d / 2, 0, { w: Math.min(DINING_ITEMS[eq].w, bw - 0.2), stationId: st.id });
      b.add('menu-board', cx, 0.1, Math.PI, { w: Math.min(2.4, bw - 0.3), stationId: st.id, label: st.name });
    });
    b.add('pos-counter', posX, counterZ, 0, { w: posW });
    const pk = b.add('pickup-shelf', posX + posW / 2 + 0.95, counterZ, 0);
    for (const st of list) {
      if (st.kind === 'grab-go' || st.kind === 'beverage') continue;
      stations.push(stationSpot(st, { x: posX - posW / 4, z: counterZ + 1.0, yaw: 0 }, { x: posX - posW / 4, z: counterZ - 0.95, yaw: Math.PI }));
    }
    queues.push({ id: 'q:order', kind: 'station', stationId: list[0].id, points: [[r3(posX - posW / 4), r3(counterZ + 1.0)], [r3(posX - posW / 4 - 0.1), r3(counterZ + 1.7)], [r3(posX - posW / 4 - 0.2), r3(counterZ + 2.4)], [r3(posX - posW / 4 - 0.3), r3(counterZ + 3.1)]], spacing: 0.7 });
    queues.push({ id: 'q:pickup', kind: 'pickup', points: [[pk.x, r3(counterZ + 0.9)], [r3(pk.x + 0.7), r3(counterZ + 1.1)]], spacing: 0.7 });
    b.keep.push({ x0: 0.6, x1: W - 0.6, z0: counterZ + 0.46, z1: counterZ + 2.0 });
    // grab-and-go cooler + beverages on a side wall
    const coolSide: DiningSide = posX > W / 2 ? 'W' : 'E';
    const cool = list.find((s) => s.kind === 'grab-go') ?? list.find((s) => s.kind === 'beverage') ?? { id: 'grab-and-go', name: 'Grab & Go', kind: 'grab-go' as const, dishes: ['salads', 'sandwiches', 'drinks'], named: false };
    const cz = counterZ + 2.6;
    const cx = coolSide === 'W' ? 0.1 + 0.4 : W - 0.1 - 0.4;
    if (cz + 1.2 < D - 1.6) {
      b.add('grab-cooler', cx, cz, coolSide === 'W' ? -Math.PI / 2 : Math.PI / 2, { stationId: cool.id, label: cool.name });
      stations.push(stationSpot(cool, { x: coolSide === 'W' ? 1.4 : W - 1.4, z: cz, yaw: coolSide === 'W' ? Math.PI / 2 : -Math.PI / 2 }, null));
    }
    podium = { x: r3(posX + posW / 4), z: r3(counterZ + 1.0), yaw: 0 };
    trays = { x: pk.x, z: r3(counterZ + 0.9), yaw: 0 };
    b.tryAdd('condiments', pk.x + 0.2, cz + 0.2, coolSide === 'W' ? Math.PI / 2 : -Math.PI / 2, {}, 0.1);
    const tsx = coolSide === 'W' ? W - 1.0 : 1.0;
    const ts = b.tryAdd('trash-station', tsx, D - 0.1 - 0.28, 0, {}, 0.05) ?? b.tryAdd('trash-station', W / 2 + (ex < W / 2 ? 3 : -3), D - 0.38, 0, {}, 0.05);
    dishReturn = ts ? { x: ts.x, z: r3(D - 1.2), yaw: Math.PI } : { x: r3(ex), z: r3(D - 1.6), yaw: Math.PI };
    b.add('hours-sign', ex + 1.7, D - 0.1, 0, { label: 'hours' });
    b.keep.push({ x0: ex - 1.0, x1: ex + 1.0, z0: counterZ + 0.5, z1: D });
    fillSeating(b, venue, W, D, { x0: 0.1, z0: counterZ + 2.2, x1: W - 0.1, z1: D - 0.1 }, ex, rand);
  }

  // ---- patio furniture ------------------------------------------------------------------------------
  if (patio) fillPatio(b, patio);

  // ---- decor: wall art, pendants over tables, plants in corners --------------------------------------
  const art = Math.max(1, Math.floor(W / 9));
  for (let i = 0; i < art; i++) {
    const x = (W * (i + 0.5)) / art;
    if (Math.abs(x - ex) > 2.6 && !(pside === 'S' && patio && x > patio.x0 - 1 && x < patio.x1 + 1)) b.add('art-panel', x, D - 0.1, 0, { variant: i, y: 1.35 });
  }
  for (const [x, z] of [[0.55, D - 0.55], [W - 0.55, D - 0.55]] as XZ[]) b.tryAdd('plant', x, z, 0, {}, 0.05);

  const spawn = { x: r3(ex), z: r3(D - 0.9), yaw: 0 };
  const bounds: DRect = { x0: Math.min(0, patio?.x0 ?? 0), z0: Math.min(0, patio?.z0 ?? 0), x1: Math.max(W, patio?.x1 ?? W), z1: Math.max(D, patio?.z1 ?? D) };
  const layout: DiningLayout = {
    venueId: venue.id, name: venue.name, style: venue.style, seed, width: W, depth: D, ceiling,
    servery: { x0: 0, z0: 0, x1: W, z1: r3(servery.z1) }, patio, openings: openings.map((o) => ({ ...o, a: r3(o.a), b: r3(o.b) })),
    items: b.items, seats: b.seats, stations, queues, entry: { x: r3(ex), z: D }, spawn,
    podium: { x: r3(podium.x), z: r3(podium.z), yaw: podium.yaw }, trays, dishReturn, sideDoor,
    wander: [], bounds,
  };
  pruneUnreachableSeats(layout);
  layout.wander = wanderPoints(layout);
  return layout;
}

/** Seating zones in `area` (hall-local), keeping the central aisle at x = ex clear. */
function fillSeating(b: Builder, venue: DiningVenue, W: number, D: number, area: DRect, ex: number, rand: () => number): void {
  const s = venue.seating;
  const qs = venue.style === 'quick-service';
  const aisle: DRect = { x0: ex - 1.2, x1: ex + 1.2, z0: area.z0 - 2, z1: D };
  b.keep.push(aisle);
  // structural columns on a ~8 m grid (large halls only)
  if (!qs && W > 22 && D > 18) {
    for (let x = 8; x < W - 4; x += 8) for (let z = area.z0 + 3; z < area.z1 - 1; z += 7) {
      if (Math.abs(x - ex) < 1.6) continue;
      b.tryAdd('column', x, z, 0, { h: venue.look.height ?? 3.8 }, 0.05);
    }
  }
  // side walls: booths (or high-top counters) in a strip along W and E walls
  for (const side of ['W', 'E'] as const) {
    if (venue.seating.patio?.side === side) continue;
    const x = side === 'W' ? 0.1 : W - 0.1;
    const rot = side === 'W' ? -Math.PI / 2 : Math.PI / 2;          // front faces into the hall
    if (s.booths) {
      const bw = DINING_ITEMS.booth.w, bd = DINING_ITEMS.booth.d;
      for (let z = area.z0 + bw / 2; z + bw / 2 <= area.z1; z += bw + 0.1) {
        const cx = side === 'W' ? x + bd / 2 : x - bd / 2;
        const it = b.tryAdd('booth', cx, z, rot, {}, 0.02);
        if (!it) continue;
        const id = b.tableId();
        // two benches across the booth table, two places each (benches are part of the booth mesh)
        for (const dz of [-1, 1]) for (const dx of [0.35, 0.95]) {
          const sx = side === 'W' ? x + dx : x - dx;
          b.seat(sx, z + dz * 0.72, dz < 0 ? Math.PI : 0, 'booth', id, null);
        }
      }
    } else if (s.highTops) {
      const len = DINING_ITEMS['high-top'].w;
      for (let z = area.z0 + len / 2; z + len / 2 <= area.z1; z += len + 0.6) {
        const cx = side === 'W' ? x + 0.25 : x - 0.25;
        const it = b.tryAdd('high-top', cx, z, rot, {}, 0.02);
        if (!it) continue;
        const id = b.tableId();
        for (let k = 0; k < 4; k++) {
          const sz = z - len / 2 + (len * (k + 0.5)) / 4;
          b.seat(side === 'W' ? x + 0.8 : x - 0.8, sz, side === 'W' ? Math.PI / 2 : -Math.PI / 2, 'high-top', id, 'stool');
        }
      }
    }
  }
  // south (entry) wall window counter for quick-service spots: stools facing the windows
  if (qs || s.highTops) {
    const len = DINING_ITEMS['high-top'].w;
    for (const dir of [-1, 1]) {
      let it: DiningItem | null = null, x = 0;
      for (let k = 0; k < 24 && !it; k++) {
        x = ex + dir * (1.8 + len / 2 + k * 0.4);
        if (x - len / 2 < 1.0 || x + len / 2 > W - 1.0) break;
        it = b.tryAdd('high-top', x, D - 0.1 - 0.25, 0, {}, 0.02, { x0: 0, z0: area.z0, x1: W, z1: D });
      }
      if (!it) continue;
      b.shadow({ x0: x - len / 2, x1: x + len / 2, z0: D - 1.4, z1: D });
      const id = b.tableId();
      for (let k = 0; k < 4; k++) b.seat(x - len / 2 + (len * (k + 0.5)) / 4, D - 0.1 - 0.85, Math.PI, 'counter', id, 'stool');
    }
  }
  // lounge corner (soft seating) near the servery on the side away from the beverage wall
  const inner: DRect = { x0: area.x0 + (s.booths || s.highTops ? 1.6 : 0.4), x1: area.x1 - (s.booths || s.highTops ? 1.6 : 0.4), z0: area.z0, z1: area.z1 };
  if (s.lounge) {
    const lx = W > 20 ? inner.x1 - 2.2 : inner.x1 - 1.6, lz = inner.z0 + 1.4;
    const sofa = b.tryAdd('lounge-sofa', lx, lz - 0.2, Math.PI, {}, 0.1);
    if (sofa) {
      const id = b.tableId();
      b.seat(lx - 0.5, lz - 0.2, Math.PI, 'lounge', id, null); b.seat(lx + 0.5, lz - 0.2, Math.PI, 'lounge', id, null);
      b.tryAdd('coffee-table', lx, lz + 0.85, 0, {}, 0.05);
      if (b.tryAdd('armchair', lx - 1.6, lz + 0.9, -Math.PI / 2, {}, 0.05)) b.seat(lx - 1.6, lz + 0.9, -Math.PI / 2, 'lounge', id, null);
      if (b.tryAdd('armchair', lx + 1.6, lz + 0.9, Math.PI / 2, {}, 0.05)) b.seat(lx + 1.6, lz + 0.9, Math.PI / 2, 'lounge', id, null);
      b.shadow({ x0: lx - 2.2, x1: lx + 2.2, z0: lz - 0.8, z1: lz + 1.6 });
    }
  }
  // a fireplace with armchairs on the wall opposite the patio / cooler side (The Study, The Drey: dossier photos)
  if (venue.look.fireplace) {
    const side: DiningSide = venue.seating.patio?.side === 'E' ? 'W' : 'E';
    const fz = (area.z0 + area.z1) / 2, fx = side === 'E' ? W - 0.1 - 0.3 : 0.1 + 0.3;
    const fp = b.tryAdd('fireplace', fx, fz, side === 'E' ? Math.PI / 2 : -Math.PI / 2, {}, 0.1, { x0: 0, z0: area.z0, x1: W, z1: area.z1 });
    if (fp) {
      const id = b.tableId(), ax = side === 'E' ? fx - 1.9 : fx + 1.9;
      for (const dz of [-0.9, 0.9]) if (b.tryAdd('armchair', ax, fz + dz, side === 'E' ? Math.PI / 2 : -Math.PI / 2, {}, 0.05)) b.seat(ax, fz + dz, side === 'E' ? Math.PI / 2 : -Math.PI / 2, 'lounge', id, null);
      b.shadow({ x0: Math.min(fx, ax) - 0.8, x1: Math.max(fx, ax) + 0.8, z0: fz - 1.6, z1: fz + 1.6 });
    }
  }
  // middle: communal long tables closest to the servery, then a mix of four-tops and rounds
  const rows: number[] = [];
  const rowStep = 2.55;
  for (let z = inner.z0 + 1.2; z + 1.1 <= inner.z1; z += rowStep) rows.push(z);
  rows.forEach((z, ri) => {
    const communal = s.communal && ri < Math.max(1, Math.round(rows.length * 0.4));
    for (const half of [0, 1]) {
      const x0 = half ? ex + 1.25 : inner.x0, x1 = half ? inner.x1 : ex - 1.25;
      if (x1 - x0 < 2.3) continue;
      if (communal) {
        const lw = DINING_ITEMS['table-long'].w;
        for (let x = x0 + lw / 2 + 0.1; x + lw / 2 <= x1 - 0.1; x += lw + 0.9) b.group('table-long', x, z, true, 'communal');
        continue;
      }
      const cell = 2.55;
      const n = Math.floor((x1 - x0) / cell);
      for (let i = 0; i < n; i++) {
        const x = x0 + (x1 - x0 - n * cell) / 2 + cell * (i + 0.5);
        const round = ((i + ri + (rand() < 0.3 ? 1 : 0)) % 3) === 0;
        b.group(round ? 'table-round' : 'table-4', x, z, true, round ? 'round' : 'table');
      }
    }
  });
}

function fillPatio(b: Builder, p: DRect & { side: DiningSide }): void {
  const area: DRect = { x0: p.x0 + 0.15, x1: p.x1 - 0.15, z0: p.z0 + 0.15, z1: p.z1 - 0.15 };
  // railing on the three outer edges
  const rails: [number, number, number, number][] = [];
  if (p.side !== 'S') rails.push([p.x0, p.z0, p.x1, p.z0]);
  if (p.side !== 'N') rails.push([p.x0, p.z1, p.x1, p.z1]);
  if (p.side !== 'E') rails.push([p.x0, p.z0, p.x0, p.z1]);
  if (p.side !== 'W') rails.push([p.x1, p.z0, p.x1, p.z1]);
  for (const [ax, az, bx, bz] of rails) {
    const horiz = az === bz, len = horiz ? bx - ax : bz - az - 0.24;   // side rails stop short of the corners
    const inset = 0.06;
    const x = horiz ? (ax + bx) / 2 : ax + (ax === p.x0 ? inset : -inset), z = horiz ? az + (az === p.z0 ? inset : -inset) : (az + bz) / 2;
    b.add('railing', x, z, horiz ? 0 : Math.PI / 2, { w: len, outdoor: true });
  }
  // keep the patio doors' landing clear
  const nx = Math.max(1, Math.floor((area.x1 - area.x0) / 3.0)), nz = Math.max(1, Math.floor((area.z1 - area.z0) / 3.0));
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = area.x0 + ((area.x1 - area.x0) * (i + 0.5)) / nx, z = area.z0 + ((area.z1 - area.z0) * (j + 0.5)) / nz;
    const near = p.side === 'N' ? z > area.z1 - 2.0 : p.side === 'S' ? z < area.z0 + 2.0 : p.side === 'W' ? x > area.x1 - 2.0 : x < area.x0 + 2.0;
    const mid = p.side === 'N' || p.side === 'S' ? Math.abs(x - (p.x0 + p.x1) / 2) < 1.6 : Math.abs(z - (p.z0 + p.z1) / 2) < 1.6;
    if (near && mid) continue;
    if (b.group('patio-table', x, z, true, 'patio', { x0: p.x0 + 0.1, x1: p.x1 - 0.1, z0: p.z0 + 0.1, z1: p.z1 - 0.1 }, true)) b.add('umbrella', x, z, 0, { y: 0, outdoor: true });
  }
}

/** A sparse set of free floor points (NPC idle / wander targets): grid points away from every solid. */
function wanderPoints(l: DiningLayout): XZ[] {
  const solids = l.items.filter((i) => isSolidItem(i.kind)).map((i) => grow(itemRect(i), 0.45));
  const chairs = l.items.filter((i) => i.kind === 'chair' || i.kind === 'stool').map((i) => grow(itemRect(i), 0.3));
  const out: XZ[] = [];
  const inside = (x: number, z: number): boolean => (x > 0.6 && x < l.width - 0.6 && z > 0.6 && z < l.depth - 0.6)
    || (!!l.patio && x > l.patio.x0 + 0.6 && x < l.patio.x1 - 0.6 && z > l.patio.z0 + 0.6 && z < l.patio.z1 - 0.6);
  for (let x = l.bounds.x0 + 1; x < l.bounds.x1; x += 2.5) for (let z = l.bounds.z0 + 1; z < l.bounds.z1; z += 2.5) {
    if (!inside(x, z)) continue;
    const pt = { x0: x, x1: x, z0: z, z1: z };
    if (solids.some((s) => overlap(pt, s, -1e-6)) || chairs.some((s) => overlap(pt, s, -1e-6))) continue;
    out.push([r3(x), r3(z)]);
  }
  return out;
}
