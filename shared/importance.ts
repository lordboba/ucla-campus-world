// THE ENTERABLE RULE (owner decision: "places that are not that important don't necessarily need a door to a
// generic space"). ONE pure function decides, from the published data, which buildings get a door and an interior:
//
//   buildingImportance(building, ctx) -> { enterable, reasons, hasDoor }
//
// A building is IMPORTANT when at least one of these holds (a building may have several reasons):
//   (a) 'classroom'         it hosts a registrar classroom (classrooms.json osmBuildingId, or it is the building of an
//                           off-campus site such as the Clark Library);
//   (b) 'dorm'              it is a housing building of dorms.json (any osmBuildingIds entry);
//   (c) 'signature'         it has a bespoke signature interior (SIGNATURE_INTERIOR_BUILDINGS + ImportanceInput.signature),
//       'landmark'          it is a landmark model (LANDMARK_BUILDINGS + ImportanceInput.landmarkBuildings),
//       'landmark-room'     it holds a landmark room (LANDMARK_ROOM_BUILDINGS: Boelter 3420);
//   (d) 'quest:tunnel-door' a tunnel basement door comes up inside it (tunnels.json access nodes, accessKind 'basement-door'),
//       'quest:minigame'    it is a minigame venue (MINIGAME_VENUE_BUILDINGS),
//       'quest:fact'        a fact place lies INSIDE it (facts.json place with buildingId that is not the building itself
//                           nor a dorm: an exhibit / a room, e.g. the Athletic Hall of Fame);
//   (e) 'public:<kind>'     it is a NAMED building on the UCLA campus (centroid inside the campus outline, POI
//                           relation/7493269 of pois.json; or registrar-coded) of a public kind — see PUBLIC_KINDS.
//   'dining'                it is the own building of a dining venue (dining.json venue with entry 'own': De Neve, Covel).
//   'venue'                 it is a stadium-zone venue whose model is the place (VENUE_BUILDINGS: the Rose Bowl, Jackie
//                           Robinson Stadium), or a campus building whose interior is a bespoke feature module
//                           (FEATURE_INTERIOR_BUILDINGS: Ackerman Union, John Wooden Center).
// A building is ENTERABLE only when it has a FLESHED-OUT interior (owner decision: "only the places with fleshed-out
// interiors can be opened") — one of the reasons in FLESHED_OUT_REASONS: a signature interior, a dorm, a dining
// venue or a stadium-zone venue — AND has a usable door (`hasDoor`: not a building:part, a ground-level outline with at least one entrance).
// The other reasons (classrooms, landmarks, quests, public kinds) still mark a building important for reports and the
// directory, but no longer give it a door to a generated generic interior.
// A WALK-IN VENUE (WALK_IN_VENUE_BUILDINGS: an open-air stadium whose landmark model is itself the place) is never
// entered either: the player walks in through its gates, so it has no door prompt and no generated interior; its
// "entrance" stays in the data as the gate that waypoints and plaques use.
// Everything else — unnamed outlines, houses and apartments, sheds, utility buildings, parking structures, building
// parts — is EXTERIOR ONLY: a solid building with collision, no door marker, no "Enter" prompt, no interior.
//
// Used by: client/src/data/campus.ts (isEnterable / the directory), the exterior scene's doors, interior entry,
// the stamp books (shared/quests/stamps.ts and client/src/facts), tools/src/placement-lib.ts (classroom hosts),
// client/scripts/check-interiors.ts and the server (server/src/worldAnchors.ts: interior entries).
// No I/O, no three.js, no DOM: the caller loads the files.
import type { XZ, ZoneId } from './types.ts';

export type PublicKind = 'library' | 'student-union' | 'museum' | 'theatre' | 'gym-arena' | 'dining' | 'store' | 'conference' | 'medical';
export type ImportanceReason =
  | 'classroom' | 'dorm' | 'dining' | 'signature' | 'venue' | 'landmark' | 'landmark-room'
  | 'quest:tunnel-door' | 'quest:minigame' | 'quest:fact' | `public:${PublicKind}`;
/** The five clauses of the rule, for reports. */
export type ImportanceClause = 'a' | 'b' | 'c' | 'd' | 'e';
export function clauseOf(r: ImportanceReason): ImportanceClause {
  if (r === 'classroom') return 'a';
  if (r === 'dorm' || r === 'dining') return 'b';
  if (r === 'signature' || r === 'landmark' || r === 'landmark-room' || r === 'venue') return 'c';
  if (r.startsWith('quest:')) return 'd';
  return 'e';
}

/** The slice of a Building the rule reads (a full `Building` is assignable). */
export interface ImportanceBuilding {
  id: string; name?: string; code?: string; kind?: string;
  footprint?: ReadonlyArray<XZ>; entrances?: ReadonlyArray<XZ>; minHeight?: number; centroid?: XZ;
}

// ---------------------------------------------------------------- registries (plain data)
/** Buildings with a bespoke signature interior (client/src/interior/signature). More plug in through ImportanceInput.signature. */
export const SIGNATURE_INTERIOR_BUILDINGS: Readonly<Record<string, string>> = {
  'way/422876626': 'Powell Library',
  'way/422876632': 'Royce Hall',
  'way/422876581': 'Kerckhoff Hall',
};
/** The reasons that come with a fleshed-out interior: only these make a building enterable. */
export const FLESHED_OUT_REASONS: ReadonlySet<ImportanceReason> = new Set<ImportanceReason>(['signature', 'dorm', 'dining', 'venue']);
export function hasFleshedOutInterior(reasons: ReadonlyArray<ImportanceReason>): boolean {
  return reasons.some((r) => FLESHED_OUT_REASONS.has(r));
}
/** The stadium-zone venues: their landmark model is the place (stands, field, minigame), so they stay enterable. */
export const VENUE_BUILDINGS: Readonly<Record<string, string>> = {
  'relation/1640891': 'Rose Bowl Stadium',
  'way/232920641': 'Jackie Robinson Stadium',
};
/**
 * Campus buildings whose fleshed-out interior is a bespoke feature module (an InteriorProvider registered by a
 * client/src/app/features module that claims the building): they count as venues. Ackerman Union:
 * app/features/ackermanInterior.ts (B-Level UCLA Store, A-Level esports lounge and textbooks, 1st floor food court);
 * John Wooden Center: app/features/gymInteriors.ts (Collins Court, climbing wall, weight and cardio rooms).
 */
export const FEATURE_INTERIOR_BUILDINGS: Readonly<Record<string, string>> = {
  'way/422876518': 'Ackerman Union',
  'way/422876578': 'John Wooden Center',
};
/** Buildings that ARE a landmark model (the landmark registry: client/src/app/features/landmarks.ts, world/landmarks). */
export const LANDMARK_BUILDINGS: Readonly<Record<string, string>> = {
  'way/422876632': 'Royce Hall',
  'way/422876626': 'Powell Library',
  'way/422876581': 'Kerckhoff Hall',
  'way/422876622': 'Pauley Pavilion',
  'way/665447306': 'Drake Stadium',
  'way/425181752': 'Fox Westwood Village Theater',
  'way/425181743': 'Bruin Theater',
  'relation/1640891': 'Rose Bowl Stadium',
  'way/232920641': 'Jackie Robinson Stadium',
};
/** Buildings that hold a landmark room. */
export const LANDMARK_ROOM_BUILDINGS: Readonly<Record<string, string>> = { 'relation/6287582': 'Boelter Hall 3420' };
/** Minigame venues (client/src/app/features/minigames.ts spots: free throws at Pauley, field goals in the Rose Bowl, the derby at Jackie Robinson). */
export const MINIGAME_VENUE_BUILDINGS: Readonly<Record<string, string>> = {
  'way/422876622': 'Free-Throw Shootout (Pauley Pavilion)',
  'relation/1640891': 'Field Goal (Rose Bowl)',
  'way/232920641': 'Home Run Derby (Jackie Robinson Stadium)',
};
/**
 * Walk-in venues: buildings whose landmark model is walked INTO through open gates (stands, track and field are the
 * model's own floors). Never "entered": no door prompt, no interior, on the client and on the server alike. They stay
 * important (their reasons are reported), which is why they are not listed as "important but without a door".
 * (The Rose Bowl and Jackie Robinson Stadium are walked into as well, but stay enterable by this rule: they are
 * minigame venues whose interior entry the server accepts; their zones' own modules decide their doors.)
 */
export const WALK_IN_VENUE_BUILDINGS: Readonly<Record<string, string>> = {
  'way/665447306': 'Drake Stadium',
};
/** The POI whose ring is the UCLA campus outline (world/pois.json, zone 'ucla'). */
export const CAMPUS_OUTLINE_POI = 'relation/7493269';

/**
 * (e) Public kinds of a NAMED campus building. A building matches a kind when its OSM building=* value is listed in
 * `osm`, OR a POI linked to it (Poi.buildingId) has a `kind` or `kind/sub` listed in `poi`, OR its name matches `name`.
 */
export interface PublicKindRule { kind: PublicKind; label: string; osm?: readonly string[]; poi?: readonly string[]; name?: RegExp }
export const PUBLIC_KINDS: readonly PublicKindRule[] = [
  { kind: 'library', label: 'Library', poi: ['library'], name: /\blibrary\b/i },
  { kind: 'student-union', label: 'Student union / student centre', poi: ['food_court', 'service/community_centre', 'service/post_office'], name: /\b(union|student cent(er|re)|student activities|commons)\b/i },
  { kind: 'museum', label: 'Museum / gallery', poi: ['museum', 'gallery'], name: /\b(museum|gallery)\b/i },
  { kind: 'theatre', label: 'Theatre / cinema / auditorium', osm: ['auditorium'], poi: ['theatre', 'cinema', 'service/planetarium'], name: /\b(theat(er|re)|playhouse|auditorium)\b/i },
  { kind: 'gym-arena', label: 'Gym / arena', poi: ['sports_venue/fitness_centre', 'sports_venue/sports_centre', 'sports_venue/sports_hall'], name: /\b(arena|gym(nasium)?|recreation cent(er|re)|basketball cent(er|re)|wooden cent(er|re))\b/i },
  { kind: 'dining', label: 'Dining hall / café', poi: ['restaurant', 'cafe', 'fast_food', 'bar'], name: /\b(dining|caf[eé]|coffee house)\b/i },
  { kind: 'store', label: 'Store', poi: ['shop'], name: /\b(store|bookstore)\b/i },
  { kind: 'conference', label: 'Conference centre / guest house', poi: ['hotel'], name: /\b(conference cent(er|re)|faculty cent(er|re)|guest house|alumni cent(er|re))\b/i },
  { kind: 'medical', label: 'Medical centre (public lobby)', osm: ['hospital'], poi: ['service/hospital', 'service/clinic', 'service/pharmacy', 'campus/hospital'], name: /\b(medical cent(er|re)|hospital|health cent(er|re)|clinic|medical building)\b/i },
];
/** Never public by (e), whatever is mapped inside: parking structures, canopies, sheds, greenhouses, plant rooms. */
export const NEVER_PUBLIC_KINDS: ReadonlySet<string> = new Set(['parking', 'garage', 'garages', 'roof', 'carport', 'shed', 'greenhouse', 'part', 'industrial', 'warehouse', 'tent']);
export const NEVER_PUBLIC_NAME = /^parking\b|\b(steam plant|cogen|modular units|kiosk)\b/i;

// ---------------------------------------------------------------- context
/** Parsed world files (any optional piece may be missing: its clause then simply never applies). */
export interface ImportanceInput {
  /** Zone buildings (only zone 'ucla' is used: to find which buildings stand on the campus). */
  zones?: Partial<Record<ZoneId, { buildings: ReadonlyArray<ImportanceBuilding> } | null | undefined>>;
  classrooms?: ReadonlyArray<{ osmBuildingId?: string; offCampusId?: string }> | null;
  /** ClassroomFile.offCampus: sites whose building hosts classrooms outside every zone. */
  offCampus?: ReadonlyArray<{ id: string; building: { id: string } }> | null;
  dorms?: ReadonlyArray<{ osmBuildingIds?: ReadonlyArray<string> | null }> | null;
  /** dining.json venues: a venue with entry 'own' opens its restaurant interior from its own building. */
  dining?: ReadonlyArray<{ buildingId?: string | null; entry?: string }> | null;
  tunnelNodes?: ReadonlyArray<{ kind?: string; accessKind?: string; buildingId?: string }> | null;
  factPlaces?: ReadonlyArray<{ id: string; buildingId?: string; dormId?: string }> | null;
  pois?: ReadonlyArray<{ id: string; kind: string; sub?: string; zone?: string; buildingId?: string; ring?: ReadonlyArray<XZ> }> | null;
  /** Extra signature-interior building ids (the signature registry of the client plugs in here). */
  signature?: Iterable<string> | null;
  /** Extra landmark-model building ids (the runtime landmark registry). */
  landmarkBuildings?: Iterable<string> | null;
}

export interface ImportanceCtx {
  classroomBuildings: ReadonlySet<string>;
  dormBuildings: ReadonlySet<string>;
  diningBuildings: ReadonlySet<string>;
  signature: ReadonlySet<string>;
  landmarkBuildings: ReadonlySet<string>;
  landmarkRoomBuildings: ReadonlySet<string>;
  tunnelDoorBuildings: ReadonlySet<string>;
  minigameVenues: ReadonlySet<string>;
  /** Walk-in venues (WALK_IN_VENUE_BUILDINGS): important, but never enterable. */
  walkInVenues: ReadonlySet<string>;
  indoorFactBuildings: ReadonlySet<string>;
  /** Building.id -> POI kinds linked to it ('cafe', 'service/clinic', ...). */
  poiKinds: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Buildings of zone 'ucla' that stand on the UCLA campus (clause (e) only applies to these). */
  campusBuildings: ReadonlySet<string>;
}

function pointInRing(x: number, z: number, ring: ReadonlyArray<XZ>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Index the data once; `buildingImportance` is then a handful of set lookups. */
export function importanceContext(input: ImportanceInput = {}): ImportanceCtx {
  const classroomBuildings = new Set<string>();
  const sites = new Map((input.offCampus ?? []).map((s) => [s.id, s.building.id]));
  for (const c of input.classrooms ?? []) {
    if (!c) continue;
    if (typeof c.osmBuildingId === 'string' && c.osmBuildingId) classroomBuildings.add(c.osmBuildingId);
    else if (typeof c.offCampusId === 'string') { const b = sites.get(c.offCampusId); if (b) classroomBuildings.add(b); }
  }
  const dormBuildings = new Set<string>();
  for (const d of input.dorms ?? []) for (const id of d?.osmBuildingIds ?? []) if (typeof id === 'string') dormBuildings.add(id);
  const diningBuildings = new Set<string>();
  for (const v of input.dining ?? []) if (v && v.entry === 'own' && typeof v.buildingId === 'string' && v.buildingId) diningBuildings.add(v.buildingId);
  const tunnelDoorBuildings = new Set<string>();
  for (const n of input.tunnelNodes ?? []) if (n && n.kind === 'access' && n.accessKind === 'basement-door' && n.buildingId) tunnelDoorBuildings.add(n.buildingId);
  const indoorFactBuildings = new Set<string>();
  for (const p of input.factPlaces ?? []) if (p && p.buildingId && p.id !== p.buildingId && !p.dormId) indoorFactBuildings.add(p.buildingId);
  const poiKinds = new Map<string, string[]>();
  let outline: ReadonlyArray<XZ> | null = null;
  for (const p of input.pois ?? []) {
    if (!p) continue;
    if (p.id === CAMPUS_OUTLINE_POI && p.ring && p.ring.length >= 3) outline = p.ring;
    if (!p.buildingId) continue;
    const list = poiKinds.get(p.buildingId) ?? [];
    for (const k of p.sub ? [p.kind, `${p.kind}/${p.sub}`] : [p.kind]) if (!list.includes(k)) list.push(k);
    poiKinds.set(p.buildingId, list);
  }
  const campusBuildings = new Set<string>();
  for (const b of input.zones?.ucla?.buildings ?? []) {
    if (b.code || (outline && b.centroid && pointInRing(b.centroid[0], b.centroid[1], outline))) campusBuildings.add(b.id);
  }
  return {
    classroomBuildings, dormBuildings, diningBuildings, tunnelDoorBuildings, indoorFactBuildings, poiKinds, campusBuildings,
    signature: new Set([...Object.keys(SIGNATURE_INTERIOR_BUILDINGS), ...(input.signature ?? [])]),
    landmarkBuildings: new Set([...Object.keys(LANDMARK_BUILDINGS), ...(input.landmarkBuildings ?? [])]),
    landmarkRoomBuildings: new Set(Object.keys(LANDMARK_ROOM_BUILDINGS)),
    minigameVenues: new Set(Object.keys(MINIGAME_VENUE_BUILDINGS)),
    walkInVenues: new Set(Object.keys(WALK_IN_VENUE_BUILDINGS)),
  };
}

// ---------------------------------------------------------------- the rule
/** The structural part: a ground-level outline (not a building:part) with at least one door. */
export function hasUsableDoor(b: ImportanceBuilding): boolean {
  // (a summary without an outline — quest fixtures — is judged by its entrances alone)
  return b.kind !== 'part' && (b.entrances?.length ?? 0) > 0 && (b.footprint === undefined || b.footprint.length >= 3) && (b.minHeight ?? 0) <= 1;
}

/** (e): the public kinds of a named campus building (empty when it is not one). */
export function publicKinds(b: ImportanceBuilding, ctx: ImportanceCtx): PublicKind[] {
  if (!b.name || !ctx.campusBuildings.has(b.id)) return [];
  if (NEVER_PUBLIC_KINDS.has(b.kind ?? '') || NEVER_PUBLIC_NAME.test(b.name)) return [];
  const pois = ctx.poiKinds.get(b.id) ?? [];
  const out: PublicKind[] = [];
  for (const rule of PUBLIC_KINDS) {
    if ((rule.osm && b.kind !== undefined && rule.osm.includes(b.kind)) || (rule.poi && rule.poi.some((k) => pois.includes(k))) || (rule.name && rule.name.test(b.name))) out.push(rule.kind);
  }
  return out;
}

export interface Importance {
  /** Gets a door and an interior: a fleshed-out interior (FLESHED_OUT_REASONS) AND a usable door AND not a walk-in venue. */
  enterable: boolean;
  /** A walk-in venue (WALK_IN_VENUE_BUILDINGS): walked into through its gates, never "entered". */
  walkIn?: boolean;
  /** Why it is important (empty: exterior only). */
  reasons: ImportanceReason[];
  /** The structural rule alone (a door exists in the data). */
  hasDoor: boolean;
}

export function buildingImportance(b: ImportanceBuilding, ctx: ImportanceCtx): Importance {
  const reasons: ImportanceReason[] = [];
  if (ctx.classroomBuildings.has(b.id)) reasons.push('classroom');
  if (ctx.dormBuildings.has(b.id)) reasons.push('dorm');
  if (ctx.diningBuildings.has(b.id)) reasons.push('dining');
  if (ctx.signature.has(b.id)) reasons.push('signature');
  if (b.id in VENUE_BUILDINGS || b.id in FEATURE_INTERIOR_BUILDINGS) reasons.push('venue');
  if (ctx.landmarkBuildings.has(b.id)) reasons.push('landmark');
  if (ctx.landmarkRoomBuildings.has(b.id)) reasons.push('landmark-room');
  if (ctx.tunnelDoorBuildings.has(b.id)) reasons.push('quest:tunnel-door');
  if (ctx.minigameVenues.has(b.id)) reasons.push('quest:minigame');
  if (ctx.indoorFactBuildings.has(b.id)) reasons.push('quest:fact');
  for (const k of publicKinds(b, ctx)) reasons.push(`public:${k}`);
  const hasDoor = hasUsableDoor(b);
  if (ctx.walkInVenues.has(b.id)) return { enterable: false, reasons, hasDoor, walkIn: true };
  return { enterable: hasDoor && hasFleshedOutInterior(reasons), reasons, hasDoor };
}

/** `(building) => enterable` over a context (what the doors, the directory and the stamp books use). */
export function enterablePredicate(ctx: ImportanceCtx): (b: ImportanceBuilding) => boolean {
  return (b) => buildingImportance(b, ctx).enterable;
}

export interface ImportanceSummary {
  buildings: number;
  /** Structural rule alone (what used to get a door). */
  withDoor: number;
  enterable: number;
  /** With a fleshed-out interior but without a usable door (a building:part, an enclosed outline ...). */
  importantNoDoor: string[];
  byClause: Record<ImportanceClause, number>;
  byReason: Partial<Record<ImportanceReason, number>>;
  exteriorOnly: number;
  namedExteriorOnly: { id: string; name: string; kind?: string }[];
  /** Walk-in venues among the buildings (counted in exteriorOnly: they have no interior; never in importantNoDoor). */
  walkIn: string[];
}

/** Counts for reports and gates. */
export function summarizeImportance(buildings: ReadonlyArray<ImportanceBuilding>, ctx: ImportanceCtx): ImportanceSummary {
  const s: ImportanceSummary = { buildings: buildings.length, withDoor: 0, enterable: 0, importantNoDoor: [], byClause: { a: 0, b: 0, c: 0, d: 0, e: 0 }, byReason: {}, exteriorOnly: 0, namedExteriorOnly: [], walkIn: [] };
  for (const b of buildings) {
    const imp = buildingImportance(b, ctx);
    if (imp.hasDoor) s.withDoor++;
    if (imp.enterable) {
      s.enterable++;
      for (const c of new Set(imp.reasons.map(clauseOf))) s.byClause[c]++;
      for (const r of imp.reasons) s.byReason[r] = (s.byReason[r] ?? 0) + 1;
    } else {
      if (imp.walkIn) s.walkIn.push(b.id);
      else if (hasFleshedOutInterior(imp.reasons)) s.importantNoDoor.push(b.id);
      if (b.kind !== 'part') { s.exteriorOnly++; if (b.name) s.namedExteriorOnly.push({ id: b.id, name: b.name, kind: b.kind }); }
    }
  }
  return s;
}

/**
 * Class Rush targets (and anything else that sends the player INTO a room): the rooms whose building is enterable.
 * `enterable(buildingId)`: the rule's answer for that building, undefined when it is not known (then the room stays:
 * nothing to check it against). One filter for the server (server/src/worldAnchors.ts reachableRooms) and the client's
 * offline Class Rush (client/src/game/rushMode.ts).
 */
export function roomsInEnterableBuildings<T extends { osmBuildingId?: string }>(rooms: readonly T[], enterable: (buildingId: string) => boolean | undefined): T[] {
  return rooms.filter((c) => !c.osmBuildingId || enterable(c.osmBuildingId) !== false);
}
