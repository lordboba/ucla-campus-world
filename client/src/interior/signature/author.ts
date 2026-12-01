// The authoring API of signature interiors (pure: no three.js, no DOM, so node
// scripts and unit tests can compile and validate every building).
//
//   export default defineSignature({ key, buildingId, title, build(b, env) { ... } });
//
// `build` receives an Author `b` and records spaces, openings, stairs, parts and
// classroom doors; compileSignature() runs it and returns a SignatureLayout. See
// signature/index.ts for the step-by-step guide.

import type { Classroom } from '../../../../shared/types.ts';
import { boundsOf, centroidOf, dirVec, inPoly, inwardNormal, nearestEdge, normPoly, strip, type Bounds, type Dir, type Shape, type Vec2 } from './geom.ts';
import type {
  CeilingSpec, ClassroomDoorRec, ColumnOpts, ColumnOrder, EdgeKind, EntranceRec, Fact, LightRec, OpeningOpts, OpeningRec, PartRec, PartSpec, SeatingSpec,
  SignatureLayout, SolidRec, SpaceOpts, SpaceRec, SpotRec, StairOpts, StairRec, WindowOpts, FloorSpec, WallSpec, WainscotSpec,
} from './types.ts';

/** Default storey height of signature interiors (monumental buildings have tall floors). */
export const SIG_FLOOR_H = 4.5;
/** Highest step the player can climb (same value as core/game.ts MAX_CLIMB; that module needs a DOM). */
export const SIG_MAX_CLIMB = 0.55;
/** Default riser of generated stairs. */
const RISER = 0.17;

/** What build() gets besides the Author. */
export interface AuthorEnv {
  /** Every registrar classroom hosted by this building (data.roomsOf(buildingId)), sorted naturally by room. */
  classrooms: Classroom[];
}

export interface SignatureDef {
  /** File name under buildings/ (and the registry key), e.g. 'powell'. */
  key: string;
  /** Building.id in zone 'ucla', e.g. 'way/422876626'. */
  buildingId: string;
  /** Title shown in the HUD (default: the building's display name). */
  title?: string;
  /** One line shown in a toast on entry. */
  summary?: string;
  /** References used for the design (shown in describe(), validated as URLs). */
  sources?: { label: string; url: string }[];
  /** Floor labels for the elevator panel / HUD ("Main floor", "Mezzanine"). Default "Floor N". */
  floorLabels?: Record<number, string>;
  /** TEST FIXTURES ONLY (the demo): classrooms this interior brings along instead of registrar data. */
  fixtureClassrooms?: Classroom[];
  build(b: Author, env: AuthorEnv): void;
}

/** Identity helper that gives build() its types. */
export const defineSignature = (def: SignatureDef): SignatureDef => def;

/** A space as returned by Author.space(): read-only facts handy while authoring. */
export interface SpaceHandle {
  readonly id: string;
  readonly y: number;
  readonly floor: number;
  readonly height: number;
  readonly pts: readonly Vec2[];
  readonly bounds: Bounds;
  readonly center: Vec2;
}

export interface StairHandle { readonly id: string; /** Centre of the top end. */ readonly end: Vec2; readonly length: number; readonly shape: Shape }

export interface WingOpts {
  /** Space the corridor opens from (a doorway is cut between them at `start`). */
  from: string;
  /** Storey of the wing (classrooms whose `floor` equals it are placed). */
  floor: number;
  /** Centre of the corridor's start edge (normally on `from`'s wall). */
  start: Vec2;
  /** Direction the corridor runs. */
  dir: Dir;
  /** Classrooms to place (default: env classrooms on `floor`). */
  rooms?: Classroom[];
  id?: string;
  name?: string;
  width?: number;
  /** Door spacing along each side. */
  pitch?: number;
  height?: number;
  /** Floor height (default: `from`'s y). */
  y?: number;
  /** Extra corridor length after the last door. */
  tail?: number;
  /** 'both' (default) alternates left/right; 'left' / 'right' puts every door on one side. */
  sides?: 'both' | 'left' | 'right';
  floorMat?: FloorSpec; wallMat?: WallSpec; wainscot?: WainscotSpec; ceiling?: CeilingSpec;
  /** Doorway between `from` and the corridor. */
  entry?: OpeningOpts;
  /** Ceiling lamps every n metres (0 = none). Default 6. */
  lamps?: number;
}

const DEFAULT_CEILING: CeilingSpec = { kind: 'flat' };
const sub = (c: Classroom): string => [c.capacity ? `${c.capacity} seats` : '', c.type ?? 'Classroom'].filter(Boolean).join(' · ');
const compareRooms = (a: Classroom, b: Classroom): number => a.room.localeCompare(b.room, 'en', { numeric: true, sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export class Author {
  readonly spaces: SpaceRec[] = [];
  readonly openings: OpeningRec[] = [];
  readonly stairs: StairRec[] = [];
  readonly parts: PartRec[] = [];
  readonly solids: SolidRec[] = [];
  readonly lights: LightRec[] = [];
  readonly doors: ClassroomDoorRec[] = [];
  readonly entrances: EntranceRec[] = [];
  readonly lifts: SpotRec[] = [];
  readonly plaques: SignatureLayout['plaques'] = [];
  readonly errors: string[] = [];
  readonly floorLabels: Record<number, string> = {};
  readonly custom: Array<(kit: unknown) => unknown> = [];
  private byId = new Map<string, SpaceRec>();
  private n = 0;

  constructor(readonly env: AuthorEnv) {}

  // ================================================================== spaces
  /** Add a named space (room, hall, corridor, landing ...). Ids must be unique. */
  space(id: string, o: SpaceOpts): SpaceHandle {
    if (this.byId.has(id)) this.errors.push(`duplicate space id "${id}"`);
    const pts = normPoly(o.shape.pts);
    const n = pts.length;
    let edges: EdgeKind[];
    if (typeof o.edges === 'string') edges = Array(n).fill(o.edges);
    else if (Array.isArray(o.edges)) edges = Array.from({ length: n }, (_, i) => (o.edges as EdgeKind[])[i] ?? 'wall');
    else { edges = Array(n).fill('wall'); for (const [k, v] of Object.entries(o.edges ?? {})) if (+k >= 0 && +k < n) edges[+k] = v; }
    const rec: SpaceRec = {
      id, name: o.name, floor: o.floor, y: o.y ?? (o.floor - 1) * SIG_FLOOR_H, height: o.height, pts, round: o.shape.round, edges,
      floorMat: o.floorMat ?? 'terrazzo', wallMat: o.wallMat ?? 'plaster', wainscot: o.wainscot, ceiling: o.ceiling ?? DEFAULT_CEILING,
      wallT: o.wallT ?? 0.3, tiers: o.tiers, facts: o.facts ?? [], hud: o.hud ?? true, light: o.light ?? 1, cuts: [],
    };
    if (o.tiers && o.tiers.rise > 0.5) this.errors.push(`space ${id}: tier rise ${o.tiers.rise} m is not walkable (max 0.5)`);
    this.spaces.push(rec); this.byId.set(id, rec);
    return this.handle(rec);
  }

  /** A small landing (stair half-landing, gallery bridge): railed edges, no ceiling, no HUD name. */
  landing(id: string, shape: Shape, floor: number, y: number, opts: Partial<SpaceOpts> = {}): SpaceHandle {
    return this.space(id, { name: opts.name ?? 'Landing', shape, floor, y, height: opts.height ?? 3, edges: 'rail', ceiling: { kind: 'none' }, hud: false, floorMat: 'stone', ...opts });
  }

  /** Look up a recorded space (throws a readable error). */
  get(id: string): SpaceRec {
    const s = this.byId.get(id);
    if (!s) throw new Error(`signature: unknown space "${id}"`);
    return s;
  }

  /** Change the kind of the edge nearest to `at` (e.g. make one side of a gallery a railing). */
  edge(space: string, at: Vec2, kind: EdgeKind): number {
    const s = this.get(space), e = nearestEdge(s.pts, at[0], at[1]);
    if (e.d > 1) this.errors.push(`edge(${space}): no edge near (${at[0]}, ${at[1]}) (nearest ${e.d.toFixed(2)} m)`);
    else s.edges[e.index] = kind;
    return e.index;
  }

  /** Index of the edge nearest to a point and the point's distance along it. */
  edgeAt(space: string, at: Vec2): { index: number; s: number; len: number; d: number } { return nearestEdge(this.get(space).pts, at[0], at[1]); }

  floorLabel(floor: number, label: string): void { this.floorLabels[floor] = label; }

  /** Attach a fact to a space (listed by describe(), shown once as a toast when the player first walks in). */
  fact(space: string, f: Fact): void { this.get(space).facts.push(f); }

  // ================================================================== openings
  private cut(space: SpaceRec, at: Vec2, o: { width: number; bottom: number; top: number; shape: 'flat' | 'round' | 'pointed'; kind: 'door' | 'window' | 'arch'; id: string }, tol = 0.9): boolean {
    const e = nearestEdge(space.pts, at[0], at[1]);
    if (e.d > tol) { this.errors.push(`${o.kind} ${o.id}: (${at[0].toFixed(2)}, ${at[1].toFixed(2)}) is ${e.d.toFixed(2)} m from the nearest edge of space "${space.id}"`); return false; }
    const s0 = Math.max(0, e.s - o.width / 2), s1 = Math.min(e.len, e.s + o.width / 2);
    if (s1 - s0 < o.width - 0.05) this.errors.push(`${o.kind} ${o.id}: does not fit on edge ${e.index} of "${space.id}" (edge ${e.len.toFixed(2)} m)`);
    space.cuts.push({ edge: e.index, s0, s1, bottom: o.bottom, top: o.top, shape: o.shape, kind: o.kind, opening: o.id });
    return true;
  }

  /**
   * Doorway / archway between two spaces whose outlines touch at `at` (both walls are cut).
   * A wide arch between a hall and its aisle is the same call with a big width and top 'round'.
   */
  door(a: string, b: string, at: Vec2, o: OpeningOpts = {}): string {
    const id = `op${this.n++}`, A = this.get(a), B = this.get(b);
    const width = o.width ?? 1.8, height = o.height ?? 2.7, top = o.top ?? 'flat';
    const kind = width > 2.6 || top !== 'flat' ? 'arch' : 'door';
    const yb = Math.max(A.y, B.y) + (o.sill ?? 0), yt = yb + height;
    for (const s of [A, B]) this.cut(s, at, { width, bottom: yb - s.y, top: yt - s.y, shape: top, kind, id });
    this.cutThrough(at, width, yb, yt, top, kind, id, [A, B]);
    this.openings.push({ id, kind, spaces: [a, b], at, width, height, sill: o.sill ?? 0, top, frame: o.frame, leaves: o.leaves });
    return id;
  }

  /**
   * A doorway also pierces the walls of any OTHER space standing on the same line at that height
   * (e.g. the wall of a double-height stair hall behind an upper-floor door).
   */
  private cutThrough(at: Vec2, width: number, yb: number, yt: number, shape: 'flat' | 'round' | 'pointed', kind: 'door' | 'arch', id: string, skip: SpaceRec[]): void {
    for (const s of this.spaces) {
      if (skip.includes(s) || s.y >= yt - 0.1 || s.y + s.height <= yb + 0.1) continue;
      const e = nearestEdge(s.pts, at[0], at[1]);
      if (e.d < 0.45 && s.edges[e.index] !== 'open') this.cut(s, at, { width, bottom: yb - s.y, top: yt - s.y, shape, kind, id });
    }
  }

  /** Cut one space's wall only (a passage into an 'open' neighbour, a niche, a serving hatch with sill). */
  opening(space: string, at: Vec2, o: OpeningOpts = {}): string {
    const id = `op${this.n++}`, width = o.width ?? 1.8, height = o.height ?? 2.7, top = o.top ?? 'flat';
    const kind = width > 2.6 || top !== 'flat' ? 'arch' : 'door';
    this.cut(this.get(space), at, { width, bottom: o.sill ?? 0, top: (o.sill ?? 0) + height, shape: top, kind, id });
    this.openings.push({ id, kind, spaces: [space], at, width, height, sill: o.sill ?? 0, top, frame: o.frame, leaves: o.leaves });
    return id;
  }

  /** A window in the wall nearest to `at` (glazing + reveal; daylight enters the room). */
  window(space: string, at: Vec2, o: WindowOpts = {}): string {
    const id = `win${this.n++}`, width = o.width ?? 1.6, height = o.height ?? 3, sill = o.sill ?? 1.1, top = o.top ?? 'flat';
    this.cut(this.get(space), at, { width, bottom: sill, top: sill + height, shape: top, kind: 'window', id });
    this.openings.push({ id, kind: 'window', spaces: [space], at, width, height, sill, top, glass: o.glass ?? 'clear', shaft: o.shaft, palette: o.palette });
    return id;
  }

  /** `count` evenly spaced windows on the edge of `space` nearest to `near`. */
  windows(space: string, near: Vec2, count: number, o: WindowOpts & { margin?: number } = {}): string[] {
    const s = this.get(space), e = nearestEdge(s.pts, near[0], near[1]);
    const a = s.pts[e.index], b = s.pts[(e.index + 1) % s.pts.length], m = o.margin ?? 1, len = e.len - 2 * m, out: string[] = [];
    for (let i = 0; i < count; i++) {
      const t = (m + (len * (i + 0.5)) / count) / e.len;
      out.push(this.window(space, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], o));
    }
    return out;
  }

  // ================================================================== vertical circulation
  /** A straight walkable flight from `from` (bottom) to `to` (top). Ends near a wall/rail cut it automatically. */
  stair(o: StairOpts): StairHandle { return this.flight(o, 'stair'); }

  /** Like stair() but a smooth slope (accessible ramps, raked aisles between levels). */
  ramp(o: StairOpts): StairHandle { return this.flight(o, 'ramp'); }

  private flight(o: StairOpts, kind: 'stair' | 'ramp'): StairHandle {
    const id = `${kind}${this.n++}`, from = this.get(o.from), to = this.get(o.to);
    const baseY = o.baseY ?? from.y, topY = o.topY ?? to.y, dy = topY - baseY;
    const dir = dirVec(o.dir);
    const steps = kind === 'ramp' ? 1 : Math.max(1, o.steps ?? Math.ceil(Math.abs(dy) / RISER));
    const length = kind === 'ramp' ? (o.run ?? Math.max(1, Math.abs(dy) * 12)) : steps * (o.run ?? 0.3);
    if (kind === 'stair' && Math.abs(dy) / steps > 0.25) this.errors.push(`${id}: riser ${(Math.abs(dy) / steps).toFixed(2)} m is too tall (max 0.25)`);
    if (kind === 'ramp' && Math.abs(dy) / length > 0.25) this.errors.push(`${id}: ramp slope ${(Math.abs(dy) / length).toFixed(2)} is too steep (max 1:4)`);
    const rec: StairRec = {
      id, from: o.from, to: o.to, kind, start: o.start, dir, width: o.width, length, steps, baseY, topY,
      rails: o.rails ?? 'both', style: o.style ?? 'stone', balustrade: o.balustrade ?? 'balusters', color: o.color,
    };
    this.stairs.push(rec);
    const end: Vec2 = [o.start[0] + dir[0] * length, o.start[1] + dir[1] * length];
    // open the walls / rails where the flight meets them
    for (const [sp, p, rel] of [[from, o.start, baseY - from.y], [to, end, topY - to.y]] as const) {
      const e = nearestEdge(sp.pts, p[0], p[1]);
      if (e.d >= 0.6) continue;
      const a = sp.pts[e.index], c = sp.pts[(e.index + 1) % sp.pts.length];
      const across = Math.abs(((c[0] - a[0]) * dir[0] + (c[1] - a[1]) * dir[1]) / (e.len || 1)) < 0.5; // only an edge the flight runs through
      if (across) this.cut(sp, p, { width: o.width + 0.2, bottom: rel, top: rel + 2.8, shape: 'flat', kind: 'door', id });
    }
    return { id, end, length, shape: strip(o.start, dir, length, o.width) };
  }

  /** Elevator / landing spot used by the floor picker (one per storey; the first wins). */
  lift(space: string, at: Vec2, facing: Dir = 'n'): void {
    const s = this.get(space), [x, z] = dirVec(facing);
    this.lifts.push({ space, at, y: s.y, yaw: Math.atan2(-x, -z) });
  }

  // ================================================================== entrances
  /**
   * Street door. `inward` points into the building; the player spawns 1.6 m inside, facing it.
   * `entrances` lists the Building.entrances indices that lead here (default: by order).
   */
  entrance(space: string, at: Vec2, inward: Dir, o: { label?: string; entrances?: number[]; width?: number; height?: number; top?: 'flat' | 'round' | 'pointed' } = {}): void {
    const s = this.get(space), width = o.width ?? 2.2;
    this.cut(s, at, { width, bottom: 0, top: o.height ?? 3, shape: o.top ?? 'flat', kind: 'door', id: `entrance${this.entrances.length}` });
    this.entrances.push({ space, at, inward: dirVec(inward), y: s.y, label: o.label ?? 'Exit to campus', entrances: o.entrances ?? [], width });
  }

  // ================================================================== classrooms
  /** One classroom door on the wall of `space` nearest to `at` (the door leads to the classroom scene). */
  classroomDoor(space: string, c: Classroom, at: Vec2): void {
    const s = this.get(space), e = nearestEdge(s.pts, at[0], at[1]);
    if (e.d > 0.9) this.errors.push(`classroom ${c.id}: door point is ${e.d.toFixed(2)} m from the walls of "${space}"`);
    const a = s.pts[e.index], b = s.pts[(e.index + 1) % s.pts.length], t = e.s / (e.len || 1);
    const wallPt: Vec2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    this.doors.push({ classroom: c, space, at: wallPt, normal: inwardNormal(a, b), y: s.y, floor: s.floor });
  }

  /**
   * Lay out a classroom corridor: a straight corridor space starting at `start` on `from`'s wall,
   * running `dir`, long enough for every room (doors alternate sides, `pitch` apart), with a
   * doorway into `from`. Returns the corridor space.
   */
  classroomWing(o: WingOpts): SpaceHandle {
    const rooms = [...(o.rooms ?? this.env.classrooms.filter((c) => Math.round(c.floor) === o.floor))].sort(compareRooms);
    const from = this.get(o.from), width = o.width ?? 3.2, pitch = o.pitch ?? 4.2, sides = o.sides ?? 'both';
    const perSide = sides === 'both' ? Math.ceil(rooms.length / 2) : rooms.length;
    const length = 1.6 + Math.max(1, perSide) * pitch + (o.tail ?? 1.2);
    const id = o.id ?? `wing${o.floor}_${this.n++}`, dir = dirVec(o.dir);
    const shape = strip(o.start, dir, length, width);
    const y = o.y ?? from.y;
    const sp = this.space(id, {
      name: o.name ?? `Classroom corridor · floor ${o.floor}`, shape, floor: o.floor, y, height: o.height ?? 3.4,
      floorMat: o.floorMat ?? { kind: 'terrazzo', color: '#c9c0ad' }, wallMat: o.wallMat ?? 'plaster', wainscot: o.wainscot ?? { height: 1.1, kind: 'wood' },
      ceiling: o.ceiling ?? { kind: 'flat' }, wallT: 0.25,
    });
    this.door(o.from, id, o.start, { width: Math.min(width - 0.6, 2.2), height: 2.8, ...o.entry });
    // left of the walking direction = (dz, -dx) rotated: left normal (−dz, dx) points to +left in maths orientation
    const lx = dir[1], lz = -dir[0];
    rooms.forEach((c, i) => {
      const side = sides === 'left' ? 1 : sides === 'right' ? -1 : i % 2 === 0 ? 1 : -1;
      const slot = sides === 'both' ? i >> 1 : i;
      const along = 1.6 + (slot + 0.5) * pitch;
      const at: Vec2 = [o.start[0] + dir[0] * along + lx * side * (width / 2), o.start[1] + dir[1] * along + lz * side * (width / 2)];
      this.classroomDoor(id, c, at);
    });
    const lamps = o.lamps ?? 6;
    if (lamps > 0) for (let d = lamps / 2; d < length; d += lamps) {
      this.chandelier(id, [o.start[0] + dir[0] * d, o.start[1] + dir[1] * d], { style: 'pendant', radius: 0.35, drop: 0.5, intensity: 6, range: 9 });
    }
    return sp;
  }

  // ================================================================== kit of parts
  private part(space: string, spec: PartSpec): void { this.get(space); this.parts.push({ space, spec }); }
  private solidBox(space: string, at: Vec2, rot: number, w: number, d: number, bottom: number, top: number, tag: string): void {
    const c = Math.cos(rot), s = Math.sin(rot), hw = w / 2, hd = d / 2;
    const pts: Vec2[] = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [at[0] + x * c + z * s, at[1] - x * s + z * c] as Vec2);
    this.solids.push({ pts: normPoly(pts), bottom, top, tag, space });
  }
  private solidSeg(space: string, a: Vec2, b: Vec2, depth: number, bottom: number, top: number, tag: string): void {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.solidBox(space, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], Math.atan2(-(b[1] - a[1]), b[0] - a[0]), len, depth, bottom, top, tag);
  }

  /** Free-standing columns (collision included unless solid: false). Height defaults to the space height. */
  columns(space: string, points: Vec2[], o: ColumnOpts = {}): void {
    const s = this.get(space), radius = o.radius ?? 0.35, height = o.height ?? s.height;
    this.part(space, { type: 'columns', points, y: s.y, opts: { ...o, radius, height } });
    if (o.solid !== false) for (const p of points) this.solidBox(space, p, 0, radius * 2.3, radius * 2.3, s.y - 0.1, s.y + height, 'column');
  }

  /** Flat pilasters on the wall nearest the segment a→b (visual only). */
  pilasters(space: string, a: Vec2, b: Vec2, count: number, o: { width?: number; depth?: number; height?: number; order?: ColumnOrder; color?: string } = {}): void {
    const s = this.get(space);
    this.part(space, { type: 'pilasters', a, b, count, y: s.y, height: o.height ?? s.height, width: o.width ?? 0.6, depth: o.depth ?? 0.12, order: o.order ?? 'doric', color: o.color });
  }

  /** A row of arches on columns from a to b (columns at both ends and between bays are solid). */
  arcade(space: string, a: Vec2, b: Vec2, bays: number, o: { spring?: number; top?: 'round' | 'pointed'; columnRadius?: number; depth?: number; wallAbove?: number; color?: string; order?: ColumnOrder } = {}): void {
    const s = this.get(space), columnRadius = o.columnRadius ?? 0.3, spring = o.spring ?? Math.min(s.height - 1.5, 4);
    this.part(space, { type: 'arcade', a, b, bays, y: s.y, spring, top: o.top ?? 'round', columnRadius, depth: o.depth ?? 0.5, wallAbove: o.wallAbove ?? 0, color: o.color, order: o.order ?? 'romanesque' });
    for (let i = 0; i <= bays; i++) {
      const t = i / bays;
      this.solidBox(space, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], 0, columnRadius * 2.4, columnRadius * 2.4, s.y - 0.1, s.y + spring + 1, 'arcade');
    }
  }

  /** A dome over a centre point (use ceiling: { kind: 'dome' } for a dome over a whole space). */
  dome(space: string, center: Vec2, radius: number, o: { springY?: number; rise?: number; drum?: number; drumWindows?: number; lantern?: boolean; oculus?: number; ribs?: number; coffered?: boolean; color?: string; accent?: string; pattern?: 'plain' | 'tiles' | 'stars' | 'rays' } = {}): void {
    const s = this.get(space);
    this.part(space, {
      type: 'dome', center, radius, springY: o.springY ?? s.y + s.height, rise: o.rise ?? radius, drum: o.drum ?? 0, drumWindows: o.drumWindows ?? 0, lantern: o.lantern ?? false,
      oculus: o.oculus ?? 0, ribs: o.ribs ?? 0, coffered: o.coffered ?? false, color: o.color, accent: o.accent, pattern: o.pattern ?? 'plain',
    });
  }

  /** Point light source with no fixture (fill light, daylight bounce). */
  light(space: string, at: Vec2, y: number, o: { color?: string; intensity?: number; range?: number; kind?: 'warm' | 'cool' } = {}): void {
    this.get(space);
    this.lights.push({ x: at[0], y, z: at[1], color: o.color ?? '#ffd9a8', intensity: o.intensity ?? 30, range: o.range ?? 14, space, kind: o.kind ?? 'warm' });
  }

  /** Hanging light fixture with a warm light. `drop` = distance below the ceiling. */
  chandelier(space: string, at: Vec2, o: { style?: 'ring' | 'tiered' | 'lantern' | 'globe' | 'pendant'; radius?: number; drop?: number; color?: string; intensity?: number; range?: number; light?: boolean } = {}): void {
    const s = this.get(space), drop = o.drop ?? Math.min(3, s.height * 0.3), ceilY = s.y + s.height, y = ceilY - drop;
    this.part(space, { type: 'chandelier', at, y, style: o.style ?? 'ring', radius: o.radius ?? 0.9, color: o.color, drop, ceilY });
    if (o.light !== false) this.lights.push({ x: at[0], y: y - 0.3, z: at[1], color: '#ffcf8a', intensity: o.intensity ?? 60, range: o.range ?? Math.max(12, s.height * 2.2), space, kind: 'warm' });
  }

  /** Wall sconces evenly spaced on the edge nearest to `near`. */
  sconces(space: string, near: Vec2, count: number, o: { height?: number; color?: string; light?: boolean; margin?: number } = {}): void {
    const s = this.get(space), e = nearestEdge(s.pts, near[0], near[1]);
    const a = s.pts[e.index], b = s.pts[(e.index + 1) % s.pts.length], nrm = inwardNormal(a, b), m = o.margin ?? 1;
    for (let i = 0; i < count; i++) {
      const t = (m + ((e.len - 2 * m) * (i + 0.5)) / count) / e.len;
      const at: Vec2 = [a[0] + (b[0] - a[0]) * t + nrm[0] * s.wallT, a[1] + (b[1] - a[1]) * t + nrm[1] * s.wallT];
      const y = s.y + (o.height ?? 2.6);
      this.part(space, { type: 'sconce', at, y, facing: nrm, color: o.color });
      if (o.light && i % 2 === 0) this.lights.push({ x: at[0] + nrm[0] * 0.5, y, z: at[1] + nrm[1] * 0.5, color: '#ffc985', intensity: 8, range: 7, space, kind: 'warm' });
    }
  }

  /** A run of bookshelves along a→b (solid). doubleSided = free-standing stack. */
  bookshelves(space: string, a: Vec2, b: Vec2, o: { height?: number; depth?: number; doubleSided?: boolean; color?: string } = {}): void {
    const s = this.get(space), height = o.height ?? 2.3, depth = o.depth ?? (o.doubleSided ? 0.6 : 0.35);
    this.part(space, { type: 'bookshelf', a, b, y: s.y, height, depth, doubleSided: o.doubleSided ?? false, color: o.color });
    this.solidSeg(space, a, b, depth, s.y - 0.1, s.y + height, 'bookshelf');
  }

  /** Parallel free-standing stacks filling a rectangle; `dir` is the direction the ranges run. */
  stacks(space: string, x0: number, z0: number, x1: number, z1: number, o: { dir?: 'x' | 'z'; spacing?: number; height?: number; depth?: number; color?: string } = {}): void {
    const dir = o.dir ?? 'x', sp = o.spacing ?? 1.6, depth = o.depth ?? 0.6;
    if (dir === 'x') for (let z = z0 + depth / 2; z <= z1 - depth / 2 + 1e-6; z += sp) this.bookshelves(space, [x0, z], [x1, z], { doubleSided: true, depth, height: o.height, color: o.color });
    else for (let x = x0 + depth / 2; x <= x1 - depth / 2 + 1e-6; x += sp) this.bookshelves(space, [x, z0], [x, z1], { doubleSided: true, depth, height: o.height, color: o.color });
  }

  /** Reading / dining table with optional chairs and green-shaded lamps. rot = radians (0: long side along x). */
  table(space: string, at: Vec2, o: { rot?: number; length?: number; width?: number; height?: number; lamps?: number; chairs?: boolean; color?: string; lampColor?: string; round?: boolean } = {}): void {
    const s = this.get(space), length = o.length ?? 3.6, width = o.width ?? 1.2, rot = o.rot ?? 0;
    this.part(space, { type: 'table', at, y: s.y, rot, length, width, height: o.height ?? 0.76, lamps: o.lamps ?? 0, chairs: o.chairs ?? true, color: o.color, lampColor: o.lampColor, round: o.round });
    const ch = o.chairs ?? true ? 1.0 : 0;
    if (o.round) this.solidBox(space, at, 0, length, length, s.y - 0.1, s.y + 0.8, 'table');
    else this.solidBox(space, at, rot, length + 0.2, width + ch, s.y - 0.1, s.y + 0.8, 'table');
  }

  /** Several reading tables in a grid (nx × nz) filling a rectangle. */
  readingTables(space: string, x0: number, z0: number, x1: number, z1: number, nx: number, nz: number, o: Parameters<Author['table']>[2] = {}): void {
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) this.table(space, [x0 + ((i + 0.5) * (x1 - x0)) / nx, z0 + ((j + 0.5) * (z1 - z0)) / nz], o);
  }

  /** Theatre seating on the space's tiers (curved or straight rows, aisles kept walkable). */
  seating(space: string, spec: SeatingSpec, o: { color?: string } = {}): void {
    const s = this.get(space);
    this.part(space, { type: 'seating', spec, y: s.y, tiers: s.tiers, color: o.color });
    const aisleW = spec.aisleWidth ?? 1.3, first = spec.firstRow ?? 0;
    for (let r = first; r < spec.rows; r++) {
      const hRow = s.y + tierRise(s, r);
      if (spec.kind === 'radial') {
        const rIn = spec.r0 + r * spec.rowDepth + 0.3, rOut = spec.r0 + (r + 1) * spec.rowDepth - 0.05;
        for (const [a0, a1] of seatingSegments(spec.a0, spec.a1, (spec.aisles ?? []).map((a) => [a, aisleW / ((rIn + rOut) / 2)]))) {
          const n = Math.max(2, Math.ceil(((a1 - a0) * rOut) / 1.5)), pts: Vec2[] = [];
          for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; pts.push([spec.center[0] + rOut * Math.cos(a), spec.center[1] + rOut * Math.sin(a)]); }
          for (let i = n; i >= 0; i--) { const a = a0 + ((a1 - a0) * i) / n; pts.push([spec.center[0] + rIn * Math.cos(a), spec.center[1] + rIn * Math.sin(a)]); }
          this.solids.push({ pts: normPoly(pts), bottom: hRow - 0.05, top: hRow + 0.85, tag: 'seats', space });
        }
      } else {
        const d = dirVec(spec.dir), nx = -d[1], nz = d[0], hw = spec.width / 2;
        const z0 = r * spec.rowDepth + 0.3, z1 = (r + 1) * spec.rowDepth - 0.05;
        for (const [u0, u1] of seatingSegments(-hw, hw, (spec.aisles ?? []).map((u) => [u, aisleW]))) {
          const P = (u: number, v: number): Vec2 => [spec.origin[0] + nx * u + d[0] * v, spec.origin[1] + nz * u + d[1] * v];
          this.solids.push({ pts: normPoly([P(u0, z0), P(u1, z0), P(u1, z1), P(u0, z1)]), bottom: hRow - 0.05, top: hRow + 0.85, tag: 'seats', space });
        }
      }
    }
  }

  /**
   * Proscenium frame on the line a→b (the stage opening; the stage is on the RIGHT of a→b seen from above,
   * i.e. opposite the inward normal side — put a→b so that the audience is on the left). `height` is the
   * opening height (with top 'round', the springing height of a semicircular head). Curtains hang on the stage side.
   */
  proscenium(space: string, a: Vec2, b: Vec2, o: { height?: number; depth?: number; curtain?: string; color?: string; top?: 'flat' | 'round' } = {}): void {
    const s = this.get(space);
    this.part(space, { type: 'proscenium', a, b, y: s.y, height: o.height ?? Math.min(s.height - 1, 9), depth: o.depth ?? 1, curtain: o.curtain, color: o.color, top: o.top ?? 'flat' });
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / d, uz = (b[1] - a[1]) / d;
    for (const [p, sgn] of [[a, -1], [b, 1]] as const) this.solidSeg(space, p, [p[0] + ux * sgn * 1.2, p[1] + uz * sgn * 1.2], o.depth ?? 1, s.y - 0.1, s.y + 6, 'proscenium');
  }

  /**
   * Organ pipe facade against a wall; `facing` = direction the pipes face (into the room). `at` is the centre of
   * the organ's FRONT on the floor: the case extends 1.1 m behind it, so put `at` >= 1.1 m in front of the wall face.
   */
  organ(space: string, at: Vec2, facing: Dir, o: { width?: number; height?: number; color?: string } = {}): void {
    const s = this.get(space), f = dirVec(facing), width = o.width ?? 8;
    this.part(space, { type: 'organ', at, facing: f, y: s.y, width, height: o.height ?? 8, color: o.color });
    this.solidBox(space, [at[0] - f[0] * 0.6, at[1] - f[1] * 0.6], Math.atan2(f[0], f[1]), width, 1.2, s.y - 0.1, s.y + (o.height ?? 8), 'organ');
  }

  /** Service counter / circulation desk along a→b (solid). */
  counter(space: string, a: Vec2, b: Vec2, o: { height?: number; depth?: number; color?: string; top?: string } = {}): void {
    const s = this.get(space), depth = o.depth ?? 0.7, height = o.height ?? 1.05;
    this.part(space, { type: 'counter', a, b, y: s.y, height, depth, color: o.color, top: o.top });
    this.solidSeg(space, a, b, depth, s.y - 0.1, s.y + height, 'counter');
  }

  /** Small round café tables with two chairs each. */
  cafeTables(space: string, points: Vec2[], o: { color?: string } = {}): void {
    for (const p of points) this.table(space, p, { round: true, length: 0.8, width: 0.8, height: 0.74, color: o.color ?? '#3d3a36', chairs: true });
  }

  /** Sofa (solid); rot in radians, 0 = facing north (-z). */
  sofa(space: string, at: Vec2, o: { rot?: number; length?: number; color?: string } = {}): void {
    const s = this.get(space), length = o.length ?? 2.2, rot = o.rot ?? 0;
    this.part(space, { type: 'sofa', at, y: s.y, rot, length, color: o.color });
    this.solidBox(space, at, rot, length, 0.95, s.y - 0.1, s.y + 0.9, 'sofa');
  }

  /** Glass display case on a plinth (solid). */
  displayCase(space: string, at: Vec2, o: { rot?: number; w?: number; d?: number; h?: number; color?: string } = {}): void {
    const s = this.get(space), w = o.w ?? 1.6, d = o.d ?? 0.8, h = o.h ?? 1.5, rot = o.rot ?? 0;
    this.part(space, { type: 'displayCase', at, y: s.y, rot, w, d, h, color: o.color });
    this.solidBox(space, at, rot, w, d, s.y - 0.1, s.y + h, 'displayCase');
  }

  /**
   * Wall plaque at `at` (put it on a wall: 5 cm in front of the wall face), facing into the room.
   * The player can read it with E; text + source come from the author's dossier.
   */
  plaque(space: string, at: Vec2, facing: Dir, fact: Fact, o: { y?: number; w?: number; h?: number } = {}): void {
    const s = this.get(space), y = s.y + (o.y ?? 1.6);
    this.part(space, { type: 'plaque', at, y, facing: dirVec(facing), fact, w: o.w ?? 0.9, h: o.h ?? 0.6 });
    const f = dirVec(facing);
    this.plaques.push({ space, at: [at[0] + f[0] * 0.9, at[1] + f[1] * 0.9], y: s.y, fact });
  }

  /** Painted / hanging sign. */
  sign(space: string, at: Vec2, facing: Dir, text: string, o: { sub?: string; y?: number; w?: number; h?: number; color?: string; background?: string } = {}): void {
    const s = this.get(space);
    this.part(space, { type: 'sign', at, y: s.y + (o.y ?? 2.6), facing: dirVec(facing), text, sub: o.sub, w: o.w ?? 1.8, h: o.h ?? 0.45, color: o.color, background: o.background });
  }

  /**
   * Placeholder for a real artwork (mural, painting): an ORIGINAL abstract pattern plus a label
   * naming the real work. Never reproduce the artwork itself.
   */
  artwork(space: string, at: Vec2, facing: Dir, o: { w: number; h: number; title: string; credit?: string; y?: number; palette?: string[] }): void {
    const s = this.get(space);
    this.part(space, { type: 'artwork', at, y: s.y + (o.y ?? 2.2), facing: dirVec(facing), w: o.w, h: o.h, title: o.title, credit: o.credit, palette: o.palette, seed: this.n++ });
  }

  /** Plain box (plinth, dais, cabinet, pier ...). rot radians. solid default true. */
  box(space: string, at: Vec2, o: { w: number; d: number; h: number; rot?: number; y?: number; color?: string; mat?: 'stone' | 'wood' | 'marble' | 'plaster'; solid?: boolean }): void {
    const s = this.get(space), y = s.y + (o.y ?? 0), rot = o.rot ?? 0;
    this.part(space, { type: 'box', at, y, rot, w: o.w, d: o.d, h: o.h, color: o.color ?? '#9b8f7c', mat: o.mat });
    if (o.solid !== false) this.solidBox(space, at, rot, o.w, o.d, y - 0.1, y + o.h, 'box');
  }

  /** Rug / floor inlay (visual). */
  rug(space: string, shape: Shape, o: { color?: string; color2?: string } = {}): void {
    const s = this.get(space);
    this.part(space, { type: 'rug', shape: shape.pts, y: s.y, color: o.color ?? '#7a2e2e', color2: o.color2 });
  }

  /** Potted plant (solid). */
  plant(space: string, at: Vec2, size = 1): void {
    const s = this.get(space);
    this.part(space, { type: 'plant', at, y: s.y, size });
    this.solidBox(space, at, 0, 0.6 * size, 0.6 * size, s.y - 0.1, s.y + 1, 'plant');
  }

  /** Free-standing balustrade a→b (solid, 1 m). Edges of kind 'rail' get one automatically. */
  rail(space: string, a: Vec2, b: Vec2, o: { height?: number; style?: 'balusters' | 'solid' | 'metal'; color?: string } = {}): void {
    const s = this.get(space), height = o.height ?? 1.0;
    this.part(space, { type: 'rail', a, b, y: s.y, height, style: o.style ?? 'balusters', color: o.color });
    this.solidSeg(space, a, b, 0.25, s.y - 0.1, s.y + height, 'rail');
  }

  /**
   * Escape hatch (browser only): `fn(kit)` returns a THREE.Object3D placed as-is (local coordinates).
   * kit is a render/kit.ts RenderKit. Add collision separately with box(..., { solid }) if needed.
   */
  customPart(space: string, fn: (kit: unknown) => unknown): void {
    this.part(space, { type: 'custom', id: this.custom.push(fn) - 1 });
  }

  // ================================================================== output
  private handle(s: SpaceRec): SpaceHandle {
    return { id: s.id, y: s.y, floor: s.floor, height: s.height, pts: s.pts, bounds: boundsOf(s.pts), center: centroidOf(s.pts) };
  }
}

/** Height of row `r` (0-based) above the space floor for a tiered space. */
export function tierRise(s: Pick<SpaceRec, 'tiers'>, r: number): number {
  const t = s.tiers;
  return t ? Math.min(t.rows, r + 1) * t.rise : 0;
}

/** Split [a0, a1] around aisle gaps [centre, width]. */
function seatingSegments(a0: number, a1: number, gaps: [number, number][]): [number, number][] {
  let segs: [number, number][] = [[a0, a1]];
  for (const [c, w] of gaps) {
    const g0 = c - w / 2, g1 = c + w / 2, next: [number, number][] = [];
    for (const [s0, s1] of segs) {
      if (g1 <= s0 || g0 >= s1) { next.push([s0, s1]); continue; }
      if (g0 > s0) next.push([s0, g0]);
      if (g1 < s1) next.push([g1, s1]);
    }
    segs = next;
  }
  return segs.filter(([s0, s1]) => s1 - s0 > 0.05);
}
export { seatingSegments };

/** Run a definition's build() and return its layout. */
export function compileSignature(def: SignatureDef, env: AuthorEnv, title?: string): SignatureLayout {
  const b = new Author({ classrooms: [...env.classrooms].sort(compareRooms) });
  try { def.build(b, b.env); } catch (err) { b.errors.push(`build() threw: ${(err as Error).message}`); }
  for (const [f, l] of Object.entries(def.floorLabels ?? {})) b.floorLabels[+f] ??= l;
  return {
    key: def.key, buildingId: def.buildingId, title: def.title ?? title ?? def.key, summary: def.summary, sources: def.sources ?? [], floorLabels: b.floorLabels,
    spaces: b.spaces, openings: b.openings, stairs: b.stairs, parts: b.parts, solids: b.solids, lights: b.lights, doors: b.doors, entrances: b.entrances,
    lifts: b.lifts, plaques: b.plaques, classrooms: b.env.classrooms, authorErrors: b.errors, custom: b.custom,
  };
}

export { classroomSubtitle };
function classroomSubtitle(c: Classroom): string { return sub(c); }

/** True when a point lies inside a space outline. */
export const inSpace = (s: Pick<SpaceRec, 'pts'>, p: Vec2): boolean => inPoly(p[0], p[1], s.pts);
