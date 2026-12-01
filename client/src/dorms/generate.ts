// PURE dorm layout generator: Dorm (world/dorms.json) -> DormLayout. No three.js, no DOM.
//
// Halls, plazas and apartments: every floor is a double-loaded corridor bar — a north and a south row of rooms
// on either side of an east-west corridor, a stair core at each end and an elevator alcove next to the west stairs.
// Suites (Hitch, Saxon: "outside entrances to each unit", no indoor hallways or lounges) are single-loaded: one row
// of suites along an open-air walkway ('gallery' room, no ceiling, railing on the open side).
//
// Ground floor (halls / plazas): lobby (exit, plaque; a staffed front desk only in the four desk buildings, a card
// -access vestibule + "Front desk: <building>" sign everywhere else — reslife.ts), lounge, study lounge, laundry,
// men's + women's restrooms in communal-bath buildings, a mail room only where the Housing Mail Center is, and —
// when dorm.dining is non-empty — a dining foyer with the venue doors. Upper floors: resident rooms, a men's and a
// women's communal bathroom (communal-bath types), floor lounge, study lounge and RA room. Room sizes follow the
// dossier's estimated square footage (data/hill/refs/hall-types.json). Nothing here is a real floor plan.

import type { Dorm, DormRoomType, XZ } from '../../../shared/types.ts';
import type {
  DormConnector, DormDoor, DormDoorKind, DormFloor, DormGenOptions, DormLayout, DormRect, DormRoom, DormRoomKind, DormUnit,
} from './types.ts';
import { doorInside, doorsOfRoom, hashString, r3 } from './geom.ts';
import { LLC_BY_DORM, MAIL_CENTER_DORM, frontDeskFor } from './reslife.ts';
import { furnishFloor } from './furnish.ts';
import type { BedroomCfg } from './furnish.ts';

export const HOUSING_LABEL: Record<Dorm['housingType'], string> = {
  'classic-hall': 'Classic Residence Hall',
  'deluxe-hall': 'Deluxe Residence Hall',
  'plaza': 'Residential Plaza',
  'suite': 'Residential Suites',
  'apartment': 'University Apartments',
};

// rd = room depth (one row), cw = corridor / walkway width, width = default floor length; grow = how much deeper a
// wide footprint may make the rooms (halls stay tight: a classic triple is ~210 sq ft).
const STYLE: Record<Dorm['housingType'], { rd: number; cw: number; width: number; grow: number }> = {
  'classic-hall': { rd: 4.8, cw: 2.0, width: 58, grow: 0.5 },
  'deluxe-hall': { rd: 5.2, cw: 2.0, width: 58, grow: 0.5 },
  'plaza': { rd: 7.0, cw: 2.0, width: 54, grow: 1.0 },
  'suite': { rd: 9.6, cw: 1.8, width: 46, grow: 1.0 },
  'apartment': { rd: 8.6, cw: 1.8, width: 52, grow: 1.2 },
};

/**
 * Resident room width (along the corridor) for one-room units with a communal bath, by occupancy. With the row
 * depth this gives the dossier's estimates: classic single ~130 / double ~175 / triple ~210 sq ft, deluxe double
 * ~200 / triple ~250 sq ft.
 */
const HALL_ROOM_W: Record<'classic' | 'other', number[]> = { classic: [2.6, 2.6, 3.4, 4.1, 4.6], other: [2.9, 2.9, 3.6, 4.5, 5.0] };

export const DORM_MIN_WIDTH = 40;
export const DORM_MAX_WIDTH = 76;
const STAIR_W = 3.0, ELEV_W = 2.6;
const DOOR_W = 1.0;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Row-local frame: u runs east from x0 (mirrored when flip), v runs from the corridor wall into the row. */
interface Frame { x0: number; w: number; zc: number; sign: 1 | -1; corridor: string; flip: boolean; }

interface Slot { w: number; build(f: Frame, w: number): void; /** Never stretched or squeezed (stairs / elevator must line up between floors). */ rigid?: boolean; }
type RowPlan = (Slot | 'units')[];

class FloorBuilder {
  readonly rooms: DormRoom[] = [];
  readonly doors: DormDoor[] = [];
  readonly units: DormUnit[] = [];
  readonly connectors: DormConnector[] = [];
  private ids = new Set<string>();
  private unitSeq = 0;
  constructor(readonly g: Gen, readonly index: number) {}
  get level(): number { return this.index + 1; }

  uid(base: string): string {
    let id = `f${this.level}.${base}`, n = 2;
    while (this.ids.has(id)) id = `f${this.level}.${base}-${n++}`;
    this.ids.add(id);
    return id;
  }
  room(kind: DormRoomKind, rect: DormRect, label: string, base: string, extra: Partial<DormRoom> = {}): DormRoom {
    const r: DormRoom = {
      id: this.uid(base), floor: this.index, kind,
      rect: { x0: r3(rect.x0), z0: r3(rect.z0), x1: r3(rect.x1), z1: r3(rect.z1) },
      label, beds: 0, furniture: [], spawn: { x: 0, z: 0, yaw: 0 }, ...extra,
    };
    this.rooms.push(r);
    return r;
  }
  door(a: string, b: string, x: number, z: number, axis: 'x' | 'z', width: number, kind: DormDoorKind = 'door'): DormDoor {
    const d: DormDoor = { id: `f${this.level}.d${this.doors.length}`, x: r3(x), z: r3(z), axis, width, kind, a, b };
    this.doors.push(d);
    return d;
  }
  nextNumber(): number { return this.level * 100 + ++this.unitSeq; }
  unit(number: number, rt: DormRoomType, occupancy: number, rooms: DormRoom[], entry: DormRoom): void {
    const u: DormUnit = { id: `f${this.level}.u${number}`, number, roomTypeId: rt.id, layout: rt.layout, occupancy, roomIds: rooms.map((r) => r.id), entryRoomId: entry.id };
    for (const r of rooms) { r.unitId = u.id; r.number = number; r.roomTypeId = rt.id; }
    this.units.push(u);
  }
}

const fx = (f: Frame, u: number): number => f.x0 + (f.flip ? f.w - u : u);
const fz = (f: Frame, v: number): number => f.zc + f.sign * v;
function R(f: Frame, u0: number, v0: number, u1: number, v1: number): DormRect {
  const xa = fx(f, u0), xb = fx(f, u1), za = fz(f, v0), zb = fz(f, v1);
  return { x0: Math.min(xa, xb), x1: Math.max(xa, xb), z0: Math.min(za, zb), z1: Math.max(za, zb) };
}

class Gen {
  readonly rd: number; readonly cw: number; readonly W: number; readonly D: number;
  readonly types: DormRoomType[];
  readonly bedroomCfg = new Map<string, BedroomCfg>();
  readonly entryWardrobes = new Map<string, number>();
  readonly kitchenLiving = new Set<string>();
  readonly hasCommunal: boolean;
  /** Suites: single-loaded open-air walkway instead of an indoor corridor. */
  readonly gallery: boolean;
  readonly ac: boolean;
  readonly desk: { name: string; here: boolean } | null;
  cursor = 0;
  plaqueRoom: DormRoom | null = null;
  exitDoor: DormDoor | null = null;

  constructor(readonly dorm: Dorm, opts: DormGenOptions) {
    const st = STYLE[dorm.housingType] ?? STYLE['classic-hall'];
    this.types = dorm.roomTypes.length ? dorm.roomTypes : [{ id: 'room', label: 'Room', occupancy: 2, bath: 'communal', layout: 'room', floorPlans: [], photos: [], sourceUrl: dorm.sourceUrls[0] ?? '' }];
    let rd = st.rd;
    for (const t of this.types) {
      if (t.layout !== 'room') rd = Math.max(rd, 8.6);
      else if (t.bath !== 'communal') rd = Math.max(rd, 7.0);
    }
    this.gallery = dorm.housingType === 'suite';
    const hint = opts.footprintHint;
    let W = st.width;
    if (hint && hint.width > 0 && hint.depth > 0) {
      W = clamp(Math.max(hint.width, hint.depth), DORM_MIN_WIDTH, DORM_MAX_WIDTH);
      const spare = this.gallery ? Math.min(hint.width, hint.depth) - st.cw : (Math.min(hint.width, hint.depth) - st.cw) / 2;
      rd = clamp(spare, rd, rd + st.grow);
    }
    this.rd = r3(rd); this.cw = st.cw; this.W = Math.round(W * 10) / 10;
    this.D = r3(this.gallery ? this.rd + this.cw : 2 * this.rd + this.cw);
    this.hasCommunal = this.types.some((t) => t.bath === 'communal');
    // AC: deluxe and plaza only (classic halls and suites have none; apartments vary and get none here)
    this.ac = dorm.housingType === 'deluxe-hall' || dorm.housingType === 'plaza';
    this.desk = frontDeskFor(dorm.id);
  }

  // ------------------------------------------------------------ unit sizing

  private aptBeds(rt: DormRoomType): number[] {
    const n = rt.bedrooms ?? (rt.livingRoom ? 1 : 0);
    if (n <= 0) return [];
    const occ = Math.max(1, rt.occupancy);
    if (rt.occupancyScope !== 'unit') return new Array<number>(n).fill(clamp(occ, 1, 4));
    const out: number[] = [];
    let left = Math.max(occ, n);
    for (let i = 0; i < n; i++) { const b = Math.ceil(left / (n - i)); out.push(clamp(b, 1, 4)); left -= b; }
    return out;
  }
  private aptBaths(rt: DormRoomType): number { return rt.bath === 'private' && (rt.bedrooms ?? 0) >= 2 ? 2 : 1; }
  private podRooms(rt: DormRoomType): number { return rt.bath === 'shared' ? Math.max(2, rt.bathSharedByRooms ?? 2) : 1; }

  unitWidth(rt: DormRoomType): number {
    if (rt.layout === 'suite') return Math.max(2, rt.bedrooms ?? 2) * 3.3;
    if (rt.layout === 'apartment') {
      const beds = this.aptBeds(rt);
      if (!beds.length) return 4.8;
      return Math.max(7.2, beds.reduce((s, b) => s + (b <= 2 ? 3.4 : 3.9), 0) + this.aptBaths(rt) * 2.0);
    }
    const occ = clamp(rt.occupancy, 1, 4);
    // plaza: ~200 / 260 sq ft rooms plus a ~45 sq ft bath (private pod or jack-and-jill between two rooms)
    if (rt.bath === 'private') return occ <= 1 ? 3.6 : occ === 2 ? 3.8 : 4.4;
    if (rt.bath === 'shared') {
      const k = this.podRooms(rt);
      return k === 2 ? (occ <= 2 ? 7.6 : 8.6) : k * (occ <= 1 ? 2.6 : 3.6) + 2.6;
    }
    return HALL_ROOM_W[this.dorm.housingType === 'classic-hall' ? 'classic' : 'other'][occ];
  }

  // ------------------------------------------------------------ unit builders

  private bedroom(fb: FloorBuilder, rect: DormRect, label: string, base: string, rt: DormRoomType, cfg: BedroomCfg): DormRoom {
    const room = fb.room('bedroom', rect, label, base, { beds: cfg.beds });
    this.bedroomCfg.set(room.id, { lofted: rt.loftedBeds, ...cfg });
    return room;
  }

  buildUnit(fb: FloorBuilder, f: Frame, w: number, rt: DormRoomType): void {
    const rd = this.rd, num = fb.nextNumber(), occ = Math.max(1, rt.occupancy);
    const ac = this.ac;
    const lofted = rt.loftedBeds ?? (rt.layout === 'room' && occ >= 3);
    if (rt.layout === 'suite') {
      // living room behind the front door (couch, chairs, coffee table, multipurpose table), the bathroom the
      // bedrooms share beside it, bedrooms behind (hall-types.json: ~190 sq ft living, 170 / 220 sq ft bedrooms)
      const nb = Math.max(2, rt.bedrooms ?? 2), bw = w / nb, Ld = r3(clamp(rd * 0.4, 3.4, 4.2));
      const bathW = r3(clamp(w - (nb - 1) * bw - 1.3, 1.6, 2.2));
      const living = fb.room('living', R(f, 0, 0, w - bathW, Ld), `${num}`, `${num}`);
      const bath = fb.room('bath', R(f, w - bathW, 0, w, Ld), 'Bath', `${num}.bath`, { bathKind: 'shared' });
      fb.door(f.corridor, living.id, fx(f, (w - bathW) / 2), fz(f, 0), 'x', DOOR_W);
      fb.door(living.id, bath.id, fx(f, w - bathW), fz(f, Ld * 0.62), 'z', DOOR_W);
      const rooms = [living, bath];
      for (let i = 0; i < nb; i++) {
        const b = this.bedroom(fb, R(f, i * bw, Ld, (i + 1) * bw, rd), `${num}${String.fromCharCode(65 + i)}`, `${num}${String.fromCharCode(97 + i)}`, rt, { beds: clamp(occ, 1, 4), lofted, ac });
        const lo = i * bw + 0.58, hi = Math.min((i + 1) * bw, w - bathW) - 0.58;
        const u = lo <= hi ? clamp(i * bw + (i === 0 ? 1.0 : bw / 2), lo, hi) : (lo + hi) / 2;
        fb.door(living.id, b.id, fx(f, u), fz(f, Ld), 'x', DOOR_W);
        rooms.push(b);
      }
      fb.unit(num, rt, clamp(occ, 1, 4) * nb, rooms, living);
      return;
    }
    if (rt.layout === 'apartment') {
      const beds = this.aptBeds(rt);
      if (!beds.length) {
        // studio: kitchenette by the door, bath beside it, one main room
        const Bd = 2.6, bathW = 2.0, n = clamp(occ, 1, 3);
        const kitchen = fb.room('kitchen', R(f, 0, 0, w - bathW, Bd), `${num}`, `${num}`);
        const bath = fb.room('bath', R(f, w - bathW, 0, w, Bd), 'Bath', `${num}.bath`, { bathKind: 'private' });
        const main = this.bedroom(fb, R(f, 0, Bd, w, rd), `${num}`, `${num}.studio`, rt, { beds: n, lofted: false, ac, fridge: false, wardrobes: 1, desks: 1, extras: 'studio' });
        fb.door(f.corridor, kitchen.id, fx(f, w - bathW - 0.85), fz(f, 0), 'x', DOOR_W);
        fb.door(kitchen.id, main.id, fx(f, (w - bathW) / 2 + 0.45), fz(f, Bd), 'x', Math.min(1.6, w - bathW - 1.2), 'open');
        fb.door(main.id, bath.id, fx(f, w - bathW / 2), fz(f, Bd), 'x', DOOR_W);
        fb.unit(num, rt, n, [kitchen, bath, main], kitchen);
        return;
      }
      const Bd = 4.2, kW = 2.6, nBath = this.aptBaths(rt), bathW = 2.0;
      const nominal = beds.map((b) => (b <= 2 ? 3.4 : 3.9));
      const scale = (w - nBath * bathW) / nominal.reduce((s, v) => s + v, 0);
      const kitchen = fb.room('kitchen', R(f, 0, 0, kW, Bd), 'Kitchen', `${num}.kitchen`);
      const living = fb.room('living', R(f, kW, 0, w, Bd), `${num}`, `${num}`);
      this.kitchenLiving.add(living.id);
      fb.door(f.corridor, living.id, fx(f, kW + 1.0), fz(f, 0), 'x', DOOR_W);
      fb.door(living.id, kitchen.id, fx(f, kW), fz(f, Bd / 2 + 0.2), 'z', 2.2, 'open');
      const rooms = [living, kitchen];
      let u = 0;
      beds.forEach((nb, i) => {
        const bw = nominal[i] * scale;
        const b = this.bedroom(fb, R(f, u, Bd, u + bw, rd), `${num}${String.fromCharCode(65 + i)}`, `${num}${String.fromCharCode(97 + i)}`, rt, { beds: nb, lofted: nb >= 3, ac, fridge: false, desks: Math.min(nb, 3) });
        let c = u + bw / 2;
        if (Math.abs(c - kW) < 0.7) c = u + bw >= kW + 1.35 ? kW + 0.7 : kW - 0.7;
        const from = c < kW ? kitchen : living;
        fb.door(from.id, b.id, fx(f, c), fz(f, Bd), 'x', DOOR_W);
        rooms.push(b);
        u += bw;
      });
      for (let i = 0; i < nBath; i++) {
        const bath = fb.room('bath', R(f, u, Bd, u + bathW, rd), 'Bath', `${num}.bath`, { bathKind: rt.bath === 'private' ? 'private' : 'shared' });
        fb.door(living.id, bath.id, fx(f, u + bathW / 2), fz(f, Bd), 'x', DOOR_W);
        rooms.push(bath);
        u += bathW;
      }
      fb.unit(num, rt, beds.reduce((s, v) => s + v, 0), rooms, living);
      return;
    }
    // ---- single rooms (halls and plazas)
    const beds = clamp(occ, 1, 4);
    if (rt.bath === 'private') {
      const podW = 1.8, podD = 2.7;
      const entry = fb.room('entry', R(f, podW, 0, w, podD), `${num}`, `${num}`);
      const bath = fb.room('bath', R(f, 0, 0, podW, podD), 'Bath', `${num}.bath`, { bathKind: 'private' });
      const bed = this.bedroom(fb, R(f, 0, podD, w, rd), `${num}`, `${num}.room`, rt, { beds, lofted, ac, wardrobes: beds - Math.min(2, beds) });
      this.entryWardrobes.set(entry.id, Math.min(2, beds));
      fb.door(f.corridor, entry.id, fx(f, podW + 0.68), fz(f, 0), 'x', DOOR_W);
      fb.door(entry.id, bath.id, fx(f, podW), fz(f, 1.75), 'z', DOOR_W);
      fb.door(entry.id, bed.id, fx(f, (podW + 0.1 + w - 0.75) / 2), fz(f, podD), 'x', Math.max(1, w - podW - 0.85), 'open');
      fb.unit(num, rt, beds, [entry, bath, bed], entry);
      return;
    }
    if (rt.bath === 'shared') {
      const k = this.podRooms(rt);
      if (k === 2) {
        // two rooms, one bathroom between their entries with a door on each side
        const hw = w / 2, bathW = 2.4, hallD = 2.7, eW = hw - bathW / 2;
        const bath = fb.room('bath', R(f, eW, 0, eW + bathW, hallD), 'Bath', `${num}.bath`, { bathKind: 'shared' });
        const num2 = fb.nextNumber();
        const mk = (n: number, u0: number, u1: number, e0: number, e1: number, doorU: number, bathU: number, first: boolean): DormRoom[] => {
          const entry = fb.room('entry', R(f, e0, 0, e1, hallD), `${n}`, `${n}`);
          const bed = this.bedroom(fb, R(f, u0, hallD, u1, rd), `${n}`, `${n}.room`, rt, { beds, lofted, ac, wardrobes: beds - Math.min(2, beds) });
          this.entryWardrobes.set(entry.id, Math.min(2, beds));
          fb.door(f.corridor, entry.id, fx(f, doorU), fz(f, 0), 'x', DOOR_W);
          fb.door(entry.id, bath.id, fx(f, bathU), fz(f, 1.75), 'z', DOOR_W);
          fb.door(entry.id, bed.id, fx(f, (e0 + e1) / 2 + (first ? 0.325 : -0.325)), fz(f, hallD), 'x', e1 - e0 - 0.85, 'open');
          const rooms = first ? [entry, bed, bath] : [entry, bed];
          fb.unit(n, rt, beds, rooms, entry);
          return rooms;
        };
        mk(num, 0, hw, 0, eW, eW - 0.72, eW, true);
        mk(num2, hw, w, eW + bathW, w, eW + bathW + 0.72, eW + bathW, false);
        return;
      }
      // pod: k rooms in a row sharing one bathroom that opens onto the corridor
      const bathW = 2.6, rw = (w - bathW) / k, split = Math.floor(k / 2);
      let u = 0;
      for (let i = 0; i < k; i++) {
        if (i === split) {
          const bath = fb.room('bath', R(f, u, 0, u + bathW, rd), 'Bath', `${num}.bath`, { bathKind: 'shared', number: num });
          fb.door(f.corridor, bath.id, fx(f, u + bathW / 2), fz(f, 0), 'x', DOOR_W);
          u += bathW;
        }
        const n = i === 0 ? num : fb.nextNumber();
        const bed = this.bedroom(fb, R(f, u, 0, u + rw, rd), `${n}`, `${n}`, rt, { beds, lofted, ac });
        fb.door(f.corridor, bed.id, fx(f, u + 0.75), fz(f, 0), 'x', DOOR_W);
        fb.unit(n, rt, beds, [bed], bed);
        u += rw;
      }
      return;
    }
    const bed = this.bedroom(fb, R(f, 0, 0, w, rd), `${num}`, `${num}`, rt, { beds, lofted, ac });
    fb.door(f.corridor, bed.id, fx(f, 0.75), fz(f, 0), 'x', DOOR_W);
    fb.unit(num, rt, beds, [bed], bed);
  }

  // ------------------------------------------------------------ common-room slots

  simple(fb: FloorBuilder, kind: DormRoomKind, label: string, w: number, doorKind: DormDoorKind = 'door', doorW = DOOR_W): Slot {
    return {
      w,
      build: (f, ww) => {
        const room = fb.room(kind, R(f, 0, 0, ww, this.rd), label, kind);
        fb.door(f.corridor, room.id, fx(f, ww / 2), fz(f, 0), 'x', Math.min(doorW, ww - 0.8), doorKind);
      },
    };
  }
  raRoom(fb: FloorBuilder): Slot {
    return {
      w: 3.3,
      build: (f, ww) => {
        const room = fb.room('ra', R(f, 0, 0, ww, this.rd), 'RA', 'ra', { beds: 1 });
        this.bedroomCfg.set(room.id, { beds: 1, extras: 'ra', ac: this.ac });
        fb.door(f.corridor, room.id, fx(f, 0.75), fz(f, 0), 'x', DOOR_W);
      },
    };
  }
  stairs(fb: FloorBuilder, id: string): Slot {
    return {
      w: STAIR_W, rigid: true,
      build: (f, ww) => {
        const room = fb.room('stairs', R(f, 0, 0, ww, this.rd), 'Stairs', id);
        const d = fb.door(f.corridor, room.id, fx(f, ww / 2), fz(f, 0), 'x', 1.2);
        const p = doorInside(room, d, 0.75);
        fb.connectors.push({ id, kind: 'stairs', roomId: room.id, x: r3(p.x), z: r3(p.z), yaw: p.yaw });
      },
    };
  }
  elevator(fb: FloorBuilder): Slot {
    return {
      w: ELEV_W, rigid: true,
      build: (f, ww) => {
        const room = fb.room('elevator', R(f, 0, 0, ww, this.rd), 'Elevator', 'elevator');
        const d = fb.door(f.corridor, room.id, fx(f, ww / 2), fz(f, 0), 'x', 1.7, 'open');
        const p = doorInside(room, d, 0.6);
        fb.connectors.push({ id: 'elevator', kind: 'elevator', roomId: room.id, x: r3(p.x), z: r3(p.z), yaw: p.yaw });
      },
    };
  }
  /** Gender-specific communal bathroom (classic / deluxe: 4-6 toilets, showers and sinks). */
  restroom(fb: FloorBuilder, who: 'Men' | 'Women'): Slot {
    return this.simple(fb, 'communal-bath', `${who}'s Restroom`, 6.2);
  }
  lobby(fb: FloorBuilder, label = 'Lobby', w = 9): Slot {
    return {
      w,
      build: (f, ww) => {
        const room = fb.room('lobby', R(f, 0, 0, ww, this.rd), label, 'lobby');
        fb.door(f.corridor, room.id, fx(f, ww / 2), fz(f, 0), 'x', Math.min(3.2, ww - 1.5), 'open');
        this.exitDoor = fb.door('outside', room.id, fx(f, ww / 2), fz(f, this.rd), 'x', 1.9, 'exit');
        this.plaqueRoom = room;
      },
    };
  }

  // ------------------------------------------------------------ rows

  /** Lay `plan` out along [x0, x1] of one row: fixed slots keep their width, 'units' entries share the rest. */
  layoutRow(fb: FloorBuilder, side: 'N' | 'S', corridor: string, x0: number, x1: number, plan: RowPlan): void {
    const L = x1 - x0;
    const fixed = plan.filter((s): s is Slot => s !== 'units');
    const F = fixed.reduce((s, v) => s + v.w, 0);
    const nFlex = plan.length - fixed.length;
    const flexLen = nFlex ? Math.max(0, L - F) / nFlex : 0;
    type Piece = { w: number; build(f: Frame, w: number): void; fixed: boolean; rigid?: boolean };
    const pieces: Piece[] = [];
    for (const s of plan) {
      if (s !== 'units') { pieces.push({ ...s, fixed: true }); continue; }
      const picked: { rt: DormRoomType; w: number }[] = [];
      let rem = flexLen;
      const T = this.types.length;
      for (;;) {
        let found = -1;
        for (let k = 0; k < T; k++) {
          const rt = this.types[(this.cursor + k) % T];
          if (this.unitWidth(rt) <= rem * 1.04 + 1e-6) { found = k; break; }
        }
        if (found < 0) break;
        const rt = this.types[(this.cursor + found) % T];
        this.cursor += found + 1;
        const w = this.unitWidth(rt);
        picked.push({ rt, w });
        rem -= w;
      }
      const sum = picked.reduce((a, v) => a + v.w, 0);
      let fillerW = 0;
      if (rem >= 2.6 || (!picked.length && flexLen >= 2.2 && !fixed.length)) fillerW = rem;
      else if (!picked.length) continue; // too short for anything: the fixed slots absorb it below
      const k = picked.length ? (flexLen - fillerW) / sum : 1;
      for (const u of picked) pieces.push({ w: u.w * k, fixed: false, build: (f, w) => this.buildUnit(fb, f, w, u.rt) });
      if (fillerW > 0) {
        const kind: DormRoomKind = fillerW >= 4.5 ? 'study' : 'storage';
        const sl = this.simple(fb, kind, kind === 'study' ? 'Study Nook' : 'Storage', fillerW);
        pieces.push({ ...sl, fixed: false });
      }
    }
    // distribute unclaimed length (or shrink when over-full)
    const total = pieces.reduce((a, v) => a + v.w, 0);
    if (Math.abs(total - L) > 1e-6 && pieces.length) {
      const soft = pieces.filter((p) => !p.rigid);
      const targets = soft.some((p) => p.fixed) && total < L ? soft.filter((p) => p.fixed) : soft;
      const tsum = targets.reduce((a, v) => a + v.w, 0);
      const k = (tsum + (L - total)) / tsum;
      for (const p of targets) p.w *= k;
    }
    const rd = this.rd, zc = side === 'N' ? rd : rd + this.cw, sign = side === 'N' ? -1 : 1;
    let x = x0, i = 0;
    for (const p of pieces) {
      const xe = i === pieces.length - 1 ? x1 : r3(x + p.w);
      // alternate mirroring so wet walls / bath pods sit back to back
      p.build({ x0: x, w: xe - x, zc, sign, corridor, flip: (i + fb.index) % 2 === 1 }, xe - x);
      x = xe; i++;
    }
  }

  // ------------------------------------------------------------ floors

  buildFloor(index: number): DormFloor {
    if (this.gallery) return this.buildGalleryFloor(index);
    const fb = new FloorBuilder(this, index);
    const { W, D, rd, cw } = this;
    const dorm = this.dorm;
    const ground = index === 0;
    const dining = ground && dorm.dining.length > 0;
    this.cursor = index * 2;
    const halls = dorm.housingType === 'classic-hall' || dorm.housingType === 'deluxe-hall' || dorm.housingType === 'plaza';
    let xEnd = W;
    const corridors: XZ[][] = [];
    const ring = (r: DormRect): XZ[] => [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]];
    if (dining) {
      // a foyer with the venue doors; the restaurant interiors are separate scenes (client/src/dining)
      const dw = clamp(W * 0.14, 7, 9);
      xEnd = r3(W - STAIR_W - dw);
    }
    const corridor = fb.room('corridor', { x0: 0, z0: rd, x1: xEnd, z1: rd + cw }, 'Hall', 'corridor');
    corridors.push(ring(corridor.rect));
    const north: RowPlan = [this.stairs(fb, 'stairs-w'), this.elevator(fb)];
    const south: RowPlan = [];
    const study = (): Slot => this.simple(fb, 'study', 'Study Lounge', 4.6);
    if (ground) {
      north.push(this.simple(fb, 'laundry', 'Laundry', 5.6));
      // mail goes to the Housing Mail Center in Delta Terrace (reslife.ts); apartments keep their own mailboxes
      if (dorm.id === MAIL_CENTER_DORM) north.push(this.simple(fb, 'mail', 'Mail Center', 4.4));
      else if (dorm.housingType === 'apartment') north.push(this.simple(fb, 'mail', 'Mail', 3.8));
      if (halls) north.push(study());
      if (this.hasCommunal) north.push(this.restroom(fb, 'Men'), this.restroom(fb, 'Women'));
      north.push('units');
      const sEnd = dining ? xEnd : W - STAIR_W;
      if (sEnd >= 34) south.push('units');
      south.push(this.simple(fb, 'lounge', 'Lounge', 7.6, 'open', 2.4), this.lobby(fb), 'units');
    } else {
      north.push('units');
      if (this.hasCommunal) north.push(this.restroom(fb, 'Men'), this.restroom(fb, 'Women'), 'units');
      south.push('units');
      if (dorm.housingType === 'apartment') south.push(this.simple(fb, 'storage', 'Trash & Recycling', 3.0));
      else south.push(this.simple(fb, 'lounge', 'Floor Lounge', 6.4, 'open', 2.2));
      if (halls) south.push(study(), this.raRoom(fb));
      south.push('units');
    }
    if (dining) {
      const hall = fb.room('dining', { x0: xEnd, z0: 0, x1: W - STAIR_W, z1: D }, dorm.dining[0], 'dining');
      fb.door(corridor.id, hall.id, xEnd, rd + cw / 2, 'z', cw - 0.3, 'open');
      const stub = fb.room('corridor', { x0: W - STAIR_W, z0: rd, x1: W, z1: rd + cw }, 'Hall', 'corridor');
      corridors.push(ring(stub.rect));
      fb.door(hall.id, stub.id, W - STAIR_W, rd + cw / 2, 'z', Math.min(1.4, cw - 0.4), 'open');
      const back = fb.room('kitchen-back', { x0: W - STAIR_W, z0: 0, x1: W, z1: rd }, 'Kitchen', 'kitchen-back');
      fb.door(stub.id, back.id, W - STAIR_W / 2, rd, 'x', DOOR_W);
      this.layoutRow(fb, 'N', corridor.id, 0, xEnd, north);
      this.layoutRow(fb, 'S', corridor.id, 0, xEnd, south);
      // east stairs hang off the stub; never mirrored
      this.stairs(fb, 'stairs-e').build({ x0: W - STAIR_W, w: STAIR_W, zc: rd + cw, sign: 1, corridor: stub.id, flip: false }, STAIR_W);
    } else {
      this.layoutRow(fb, 'N', corridor.id, 0, W, north);
      this.layoutRow(fb, 'S', corridor.id, 0, W - STAIR_W, south);
      this.stairs(fb, 'stairs-e').build({ x0: W - STAIR_W, w: STAIR_W, zc: rd + cw, sign: 1, corridor: corridor.id, flip: false }, STAIR_W);
    }
    const floor: DormFloor = {
      index, level: index + 1, y: 0, kind: ground ? 'ground' : 'resident',
      bbox: { x0: 0, z0: 0, x1: W, z1: D }, rooms: fb.rooms, doors: fb.doors, units: fb.units, corridors, connectors: fb.connectors,
    };
    return floor;
  }

  /**
   * Suites: one row of units along an open-air walkway on the south side (outside entrance to every suite, no indoor
   * hallway, no lounges). Ground floor: a breezeway through the building is the "lobby" (exit, plaque, notice board).
   */
  buildGalleryFloor(index: number): DormFloor {
    const fb = new FloorBuilder(this, index);
    const { W, D, rd, cw } = this;
    const ground = index === 0;
    const dining = ground && this.dorm.dining.length > 0;
    this.cursor = index * 2;
    const corridors: XZ[][] = [];
    const ring = (r: DormRect): XZ[] => [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]];
    const xEnd = dining ? r3(W - STAIR_W - clamp(W * 0.14, 7, 9)) : W;
    const walk = fb.room('gallery', { x0: 0, z0: rd, x1: xEnd, z1: rd + cw }, 'Walkway', 'walkway');
    corridors.push(ring(walk.rect));
    const north: RowPlan = [this.stairs(fb, 'stairs-w'), this.elevator(fb)];
    if (ground) north.push(this.lobby(fb, 'Breezeway', 4.6));
    if (this.hasCommunal) north.push(this.restroom(fb, 'Men'), this.restroom(fb, 'Women'));
    north.push('units');
    this.layoutRow(fb, 'N', walk.id, 0, dining ? xEnd : W - STAIR_W, north);
    let stairsFrom = walk.id;
    if (dining) {
      const hall = fb.room('dining', { x0: xEnd, z0: 0, x1: W - STAIR_W, z1: D }, this.dorm.dining[0], 'dining');
      fb.door(walk.id, hall.id, xEnd, rd + cw / 2, 'z', cw - 0.3, 'open');
      const stub = fb.room('gallery', { x0: W - STAIR_W, z0: rd, x1: W, z1: rd + cw }, 'Walkway', 'walkway');
      corridors.push(ring(stub.rect));
      fb.door(hall.id, stub.id, W - STAIR_W, rd + cw / 2, 'z', Math.min(1.4, cw - 0.4), 'open');
      stairsFrom = stub.id;
    }
    this.stairs(fb, 'stairs-e').build({ x0: W - STAIR_W, w: STAIR_W, zc: rd, sign: -1, corridor: stairsFrom, flip: false }, STAIR_W);
    return {
      index, level: index + 1, y: 0, kind: ground ? 'ground' : 'resident',
      bbox: { x0: 0, z0: 0, x1: W, z1: D }, rooms: fb.rooms, doors: fb.doors, units: fb.units, corridors, connectors: fb.connectors,
    };
  }
}

/** Generate the whole building. Deterministic: same dorm + options => identical layout. */
export function generateDormBuilding(dorm: Dorm, opts: DormGenOptions = {}): DormLayout {
  const g = new Gen(dorm, opts);
  const seed = hashString(dorm.id);
  const maxFloors = Number.isFinite(opts.maxFloors) ? Math.max(1, Math.floor(opts.maxFloors as number)) : 40;
  const nFloors = clamp(Math.round(dorm.floors) || 1, 1, maxFloors);
  const floorHeight = 3.2, ceilingHeight = 2.7;
  const floors: DormFloor[] = [];
  // one themed corridor per Living Learning Community, on the upper floors in list order
  const llcFloors = (LLC_BY_DORM[dorm.id] ?? []).map((name, i) => ({ name, floor: nFloors > 1 ? 1 + (i % (nFloors - 1)) : 0 }));
  for (let i = 0; i < nFloors; i++) {
    const floor = g.buildFloor(i);
    floor.y = r3(i * floorHeight);
    floor.signs = [];
    furnishFloor(floor, {
      seed,
      bedroomCfg: (room) => g.bedroomCfg.get(room.id) ?? { beds: room.beds },
      entryWardrobes: (room) => g.entryWardrobes.get(room.id) ?? 0,
      hasKitchen: (room) => g.kitchenLiving.has(room.id),
      frontDesk: g.desk,
      banners: llcFloors.filter((l) => l.floor === i).map((l) => l.name),
    });
    for (const room of floor.rooms) {
      const doors = doorsOfRoom(floor, room.id);
      const main = doors.find((d) => d.b === room.id) ?? doors[0];
      if (room.kind === 'corridor' || room.kind === 'gallery' || !main) {
        room.spawn = { x: r3((room.rect.x0 + room.rect.x1) / 2), z: r3((room.rect.z0 + room.rect.z1) / 2), yaw: Math.PI / 2 };
      } else {
        const p = doorInside(room, main, 0.6);
        room.spawn = { x: r3(p.x), z: r3(p.z), yaw: p.yaw };
      }
    }
    floors.push(floor);
  }
  const lobby = g.plaqueRoom!, exit = g.exitDoor!;
  const inside = doorInside(lobby, exit, 0.9);
  const pq = lobby.furniture.find((f) => f.kind === 'plaque');
  const px = pq ? pq.x - Math.sin(pq.rot) * 0.7 : inside.x, pz = pq ? pq.z - Math.cos(pq.rot) * 0.7 : inside.z;
  return {
    dormId: dorm.id, name: dorm.name, housingType: dorm.housingType, seed,
    width: g.W, depth: g.D, floorHeight, ceilingHeight, floors,
    entrance: { floor: 0, x: r3(inside.x), z: r3(inside.z), yaw: inside.yaw },
    exitDoorId: exit.id,
    plaque: {
      name: dorm.name, shortName: dorm.shortName, complex: dorm.complex,
      housingType: dorm.housingType, housingTypeLabel: HOUSING_LABEL[dorm.housingType] ?? dorm.housingType,
      roomTypes: dorm.roomTypes.map((t) => t.label), dining: dorm.dining.slice(),
      capacity: dorm.capacity, yearOpened: dorm.yearOpened, floors: nFloors,
      sourceUrl: dorm.sourceUrls[0] ?? '',
      disclaimer: 'Interior is a generic procedural layout for this housing type, not a real floor plan.',
      floor: 0, x: r3(px), z: r3(pz),
    },
    frontDesk: g.desk ? { ...g.desk } : null,
    llcFloors,
  };
}
