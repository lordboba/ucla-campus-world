// The data the generators read, plus small geometry helpers and the landmark resolver.
// Generators never touch files: the caller loads world/*.json and passes the pieces in.
import type {
  BusStop, Classroom, ClassroomFile, Dorm, DormFile, Fact, FactFile, FactPlace, Poi, PoiFile, TunnelFile, TunnelNode,
  TunnelStamp, XZ, Zone, ZoneId,
} from '../types.ts';
import type { QuestPlace } from './types.ts';
import { buildingImportance, importanceContext, type ImportanceCtx } from '../importance.ts';

/** The slice of a Building the quests need (a full `Building` is assignable to this). */
export interface BuildingSummary {
  id: string; name?: string; code?: string; kind?: string;
  centroid: XZ; entrances: XZ[]; height: number; levels?: number;
  /** Outline (Building.footprint). Optional, but the time trials need it to keep rings out of solid buildings. */
  footprint?: XZ[];
}
export interface ZoneSummary {
  id: ZoneId;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  spawn?: XZ;
  buildings: BuildingSummary[];
  busStops: BusStop[];
}
/** A seating section of the Rose Bowl landmark model (ids/positions come from the integrator's model). */
export interface SeatSection { id: string; label?: string; pos: XZ; y?: number; radius?: number }
/** A named spot the tour / time trials can use. `height` = roof height above ground when it is a building. */
export interface LandmarkRef {
  id: string; name: string; zone: ZoneId; pos: XZ; height?: number;
  buildingId?: string; poiId?: string; classroomId?: string; blurb?: string;
}

export interface QuestData {
  zones: Partial<Record<ZoneId, ZoneSummary>>;
  classrooms: Classroom[];
  dorms?: Dorm[];
  /** dining.json venues (THE ENTERABLE RULE: a venue's own building opens its restaurant). */
  diningVenues?: ReadonlyArray<{ buildingId?: string | null; entry?: string }>;
  facts?: Fact[];
  factPlaces?: FactPlace[];
  pois?: Poi[];
  tunnelStamps?: TunnelStamp[];
  tunnelNodes?: (Pick<TunnelNode, 'id' | 'pos' | 'y'> & Partial<Pick<TunnelNode, 'kind' | 'accessKind' | 'buildingId'>>)[];
  /**
   * THE ENTERABLE RULE's context (shared/importance.ts). Optional: when absent it is derived from the data above
   * (`importanceOfQuestData`). The client passes its installed context so the stamp book, the doors and the Almanac
   * agree even when a registry was extended at run time.
   */
  importance?: ImportanceCtx;
  /** Rose Bowl seat sections from the landmark model (see `ringSections` for a stand-in). */
  seatSections?: SeatSection[];
  /** Goal-post geometry of the Rose Bowl model; regulation dimensions are used when absent. */
  goalPosts?: { width: number; crossbarHeight: number; uprightHeight?: number };
  /** Extra / overriding landmarks by id (e.g. 'jackie-robinson-stadium', or model plaque positions). */
  landmarks?: LandmarkRef[];
}

/** Builds QuestData straight from the published world files (any optional file may be missing). */
export function questDataFromFiles(files: {
  ucla: Zone; rosebowl?: Zone | null; /** Jackie Robinson Stadium zone (stamps only; no quest is generated there). */ jrs?: Zone | null; classrooms: ClassroomFile; dorms?: DormFile | null; facts?: FactFile | null;
  pois?: PoiFile | null; dining?: { venues: ReadonlyArray<{ buildingId?: string | null; entry?: string }> } | null; tunnels?: TunnelFile | null;
  seatSections?: SeatSection[]; goalPosts?: QuestData['goalPosts']; landmarks?: LandmarkRef[];
}): QuestData {
  const zs = (z: Zone): ZoneSummary => ({ id: z.id, bounds: z.bounds, spawn: z.spawn, buildings: z.buildings, busStops: z.busStops });
  const data: QuestData = { zones: { ucla: zs(files.ucla) }, classrooms: files.classrooms.classrooms };
  if (files.rosebowl) data.zones.rosebowl = zs(files.rosebowl);
  if (files.jrs) data.zones.jrs = zs(files.jrs);
  if (files.dorms) data.dorms = files.dorms.dorms;
  if (files.dining) data.diningVenues = files.dining.venues;
  if (files.facts) { data.facts = files.facts.facts; data.factPlaces = files.facts.places; }
  if (files.pois) data.pois = files.pois.pois;
  if (files.tunnels) { data.tunnelStamps = files.tunnels.stamps; data.tunnelNodes = files.tunnels.nodes; }
  if (files.seatSections) data.seatSections = files.seatSections;
  if (files.goalPosts) data.goalPosts = files.goalPosts;
  if (files.landmarks) data.landmarks = files.landmarks;
  return data;
}

const IMPORTANCE = new WeakMap<QuestData, ImportanceCtx>();
/** The enterable rule over this data: `data.importance` when given, else derived from the loaded files (cached). */
export function importanceOfQuestData(data: QuestData): ImportanceCtx {
  if (data.importance) return data.importance;
  let ctx = IMPORTANCE.get(data);
  if (!ctx) {
    ctx = importanceContext({ zones: data.zones, classrooms: data.classrooms, dorms: data.dorms, dining: data.diningVenues, tunnelNodes: data.tunnelNodes, factPlaces: data.factPlaces, pois: data.pois });
    IMPORTANCE.set(data, ctx);
  }
  return ctx;
}

// ---------------- geometry ----------------
/**
 * m/s the quest clocks are budgeted for: the AVATAR's walking speed (client/src/player/controller.ts walks at 5 and
 * runs at 10.5 m/s). A real-world 1.4 m/s here gave 40-minute delivery clocks that could not be missed; with the
 * avatar's pace and the default generosity (2.2x the straight line, which also pays for corners, stairs and
 * finding the room) a timed leg is comfortable at a walk and tight only if you dawdle.
 */
export const WALK_SPEED = 5;

export function distXZ(a: XZ, b: XZ): number { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
export function inBounds(zone: ZoneSummary, pos: XZ): boolean {
  const b = zone.bounds;
  return Number.isFinite(pos[0]) && Number.isFinite(pos[1]) && pos[0] >= b.minX && pos[0] <= b.maxX && pos[1] >= b.minZ && pos[1] <= b.maxZ;
}
export function clampToBounds(zone: ZoneSummary, pos: XZ, margin = 2): XZ {
  const b = zone.bounds;
  return [Math.min(b.maxX - margin, Math.max(b.minX + margin, pos[0])), Math.min(b.maxZ - margin, Math.max(b.minZ + margin, pos[1]))];
}
/** Time to walk a straight line at WALK_SPEED, times a generosity factor, in ms. */
export function walkMs(a: XZ, b: XZ, factor = 1): number { return Math.round((distXZ(a, b) / WALK_SPEED) * factor * 1000); }
const r1 = (v: number): number => Math.round(v * 10) / 10 + 0; // + 0: never -0 (it does not survive JSON)
/** Round to 0.1 (never -0, so plans survive a JSON round trip unchanged). */
export function round1(v: number): number { return r1(v); }
export function roundXZ(p: XZ): XZ { return [r1(p[0]), r1(p[1])]; }

/** A rough, human "which part of campus" for hints. Zone 'ucla' only. */
export function campusArea(pos: XZ): string {
  const [x, z] = pos;
  if (x < -420 && z < 420) return 'the Hill (northwest residential area)';
  if (z > 700) return 'Westwood Village, south of campus';
  if (z > 380) return 'the health sciences end of South Campus';
  if (z > 130) return 'South Campus';
  if (z < -330) return 'the far north of North Campus';
  if (z < -100) return x > 240 ? 'the northeast corner of North Campus' : 'North Campus';
  return x < -120 ? 'the athletics side of central campus' : 'central campus, between Bruin Walk and the main quad';
}

// ---------------- index ----------------
export interface QuestIndex {
  ucla: ZoneSummary | undefined;
  buildings: Map<string, BuildingSummary>;          // zone 'ucla'
  /** On-campus classrooms whose building exists, has a door and lies in the zone. */
  rooms: Classroom[];
  roomsByBuilding: Map<string, Classroom[]>;
  roomById: Map<string, Classroom>;
}
const INDEX = new WeakMap<QuestData, QuestIndex>();

/** Entrance used for a waypoint: the building's entrance `i` (or 0), falling back to the centroid. */
export function entranceOf(b: BuildingSummary, i = 0): XZ { return b.entrances[i] ?? b.entrances[0] ?? b.centroid; }

export function indexQuestData(data: QuestData): QuestIndex {
  const hit = INDEX.get(data);
  if (hit) return hit;
  const ucla = data.zones.ucla;
  const buildings = new Map<string, BuildingSummary>();
  for (const b of ucla?.buildings ?? []) buildings.set(b.id, b);
  const rooms: Classroom[] = [];
  const roomsByBuilding = new Map<string, Classroom[]>();
  const roomById = new Map<string, Classroom>();
  // only rooms a player can walk into: the host building must be enterable (THE ENTERABLE RULE, shared/importance.ts)
  const importance = importanceOfQuestData(data);
  for (const c of data.classrooms ?? []) {
    if (!c || typeof c.id !== 'string' || c.offCampusId !== undefined || c.osmBuildingId === undefined) continue;
    const b = buildings.get(c.osmBuildingId);
    if (!b || !ucla || b.entrances.length === 0 || !inBounds(ucla, entranceOf(b, c.door?.entrance))) continue;
    if (!buildingImportance(b, importance).enterable) continue;
    if (roomById.has(c.id)) continue;
    rooms.push(c);
    roomById.set(c.id, c);
    const list = roomsByBuilding.get(b.id);
    if (list) list.push(c); else roomsByBuilding.set(b.id, [c]);
  }
  const idx: QuestIndex = { ucla, buildings, rooms, roomsByBuilding, roomById };
  INDEX.set(data, idx);
  return idx;
}

export function buildingPlace(b: BuildingSummary, label: string, entrance = 0, radius = 12): QuestPlace {
  return { zone: 'ucla', pos: roundXZ(entranceOf(b, entrance)), radius, label, buildingId: b.id };
}
export function classroomPlace(idx: QuestIndex, c: Classroom): QuestPlace {
  const b = idx.buildings.get(c.osmBuildingId!)!;
  return { ...buildingPlace(b, `${c.buildingName} ${c.room}`, c.door?.entrance ?? 0), floor: c.floor };
}
export function floorName(floor: number): string {
  if (floor >= 1) return `floor ${floor}`;
  return floor === 0 ? 'the A level (one below the entrance floor)' : `basement level ${String.fromCharCode(65 - floor)}`;
}

// ---------------- landmarks ----------------
const BEAR_POI = 'node/566579946';
const WOODEN_POI = 'node/8039231557';

interface LandmarkRule {
  id: string; name: string; zone: ZoneId; blurb?: string;
  building?: { code?: string; name?: RegExp };
  poi?: { id?: string; name?: RegExp; kinds?: string[] };
  classroomId?: string;
}
const RULES: LandmarkRule[] = [
  { id: 'royce-hall', name: 'Royce Hall', zone: 'ucla', building: { code: 'ROYCE', name: /^royce hall/i } },
  { id: 'powell-library', name: 'Powell Library', zone: 'ucla', building: { code: 'POWELL', name: /^powell library/i } },
  { id: 'janss-steps', name: 'Janss Steps', zone: 'ucla', poi: { name: /^janss steps/i } },
  { id: 'bruin-bear', name: 'The Bruin Bear', zone: 'ucla', poi: { id: BEAR_POI, name: /^(the )?bruin bear$/i, kinds: ['statue', 'artwork'] } },
  { id: 'inverted-fountain', name: 'Inverted Fountain', zone: 'ucla', poi: { name: /inverted fountain/i } },
  { id: 'pauley-pavilion', name: 'Pauley Pavilion', zone: 'ucla', building: { name: /pauley pavilion/i } },
  // the bronze of Coach Wooden on Pauley's north plaza (the map's statue node "John R. Wooden")
  { id: 'wooden-statue', name: 'John Wooden statue', zone: 'ucla', poi: { id: WOODEN_POI, name: /^john r\.? wooden$/i, kinds: ['statue'] } },
  { id: 'boelter-3420', name: 'Boelter Hall 3420', zone: 'ucla', blurb: 'Birthplace of the Internet', classroomId: 'BOELTER-3420', building: { code: 'BOELTER', name: /^boelter hall/i } },
  { id: 'fox-theater', name: 'Fox Westwood Village Theater', zone: 'ucla', poi: { name: /\bfox\b.*theat|village theat/i, kinds: ['cinema', 'theatre', 'historic', 'attraction'] } },
  { id: 'rose-bowl', name: 'Rose Bowl Stadium', zone: 'rosebowl', poi: { name: /^rose bowl stadium/i }, building: { name: /^rose bowl stadium/i } },
  { id: 'jackie-robinson-field', name: 'Jackie Robinson Field (Brookside Park)', zone: 'rosebowl', poi: { name: /^jackie robinson (memorial )?field/i } },
  // zone 'jrs' (only resolved when that zone is loaded); the stamp is earned at the stadium entrance
  { id: 'jackie-robinson-stadium', name: 'Jackie Robinson Stadium', zone: 'jrs', building: { name: /^jackie robinson stadium$/i } },
  // extra anchors for the time trials
  { id: 'boelter-hall', name: 'Boelter Hall', zone: 'ucla', blurb: 'Birthplace of the Internet', building: { code: 'BOELTER', name: /^boelter hall/i } },
  { id: 'founders-rock', name: "Founders' Rock", zone: 'ucla', poi: { name: /^founders.? rock/i } },
  { id: 'kerckhoff-hall', name: 'Kerckhoff Hall', zone: 'ucla', building: { name: /^kerckhoff hall/i } },
  { id: 'sculpture-garden', name: 'Murphy Sculpture Garden', zone: 'ucla', poi: { name: /murphy sculpture garden/i } },
];

const LANDMARKS = new WeakMap<QuestData, Map<string, LandmarkRef>>();

/**
 * Resolves the well-known spots against the data actually loaded. A landmark that cannot be found is
 * simply absent (the tour skips it). `data.landmarks` entries win over the built-in matching, which is
 * how the integrator supplies 'jackie-robinson-stadium' or exact plaque positions from landmark models.
 */
export function resolveLandmarks(data: QuestData): Map<string, LandmarkRef> {
  const hit = LANDMARKS.get(data);
  if (hit) return hit;
  const out = new Map<string, LandmarkRef>();
  const pois = data.pois ?? [];
  for (const rule of RULES) {
    const zone = data.zones[rule.zone];
    if (!zone) continue;
    let ref: LandmarkRef | null = null;
    if (rule.classroomId !== undefined) {
      const fp = (data.factPlaces ?? []).find((p) => p.classroomId === rule.classroomId && p.zone === rule.zone);
      if (fp) ref = { id: rule.id, name: rule.name, zone: rule.zone, pos: fp.pos, classroomId: rule.classroomId };
      if (ref && fp?.buildingId !== undefined && zone.buildings.some((b) => b.id === fp.buildingId)) ref.buildingId = fp.buildingId;
    }
    if (!ref && rule.poi) {
      const m = rule.poi;
      const p = (m.id !== undefined ? pois.find((q) => q.id === m.id && q.zone === rule.zone) : undefined)
        ?? pois.find((q) => q.zone === rule.zone && q.name !== undefined && m.name !== undefined && m.name.test(q.name) && (!m.kinds || m.kinds.includes(q.kind)));
      if (p) ref = { id: rule.id, name: rule.name, zone: rule.zone, pos: p.pos, poiId: p.id };
    }
    if (!ref && rule.building) {
      const m = rule.building;
      const b = zone.buildings.find((q) => m.code !== undefined && q.code === m.code)
        ?? zone.buildings.find((q) => q.name !== undefined && m.name !== undefined && m.name.test(q.name) && q.kind !== 'part');
      if (b) ref = { id: rule.id, name: rule.name, zone: rule.zone, pos: entranceOf(b), height: b.height, buildingId: b.id };
    }
    if (!ref || !inBounds(zone, ref.pos)) continue;
    if (rule.blurb !== undefined) ref.blurb = rule.blurb;
    out.set(rule.id, ref);
  }
  for (const extra of data.landmarks ?? []) {
    const zone = data.zones[extra.zone];
    if (zone && inBounds(zone, extra.pos)) out.set(extra.id, extra);
  }
  LANDMARKS.set(data, out);
  return out;
}

export function findBruinBear(data: QuestData): LandmarkRef | null { return resolveLandmarks(data).get('bruin-bear') ?? null; }

/** Stand-in seat sections on an ellipse around the stadium centre, numbered 1..count clockwise from north. */
export function ringSections(center: XZ, radiusX: number, radiusZ: number, count = 28, y = 8): SeatSection[] {
  const out: SeatSection[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    out.push({ id: String(i + 1), label: `Section ${i + 1}`, pos: roundXZ([center[0] + Math.sin(a) * radiusX, center[1] - Math.cos(a) * radiusZ]), y, radius: 10 });
  }
  return out;
}
