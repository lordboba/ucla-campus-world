// Pure helpers of the fun-facts pipeline (tools/src/facts.ts): validation of verified fact candidates, place
// resolution (building / dorm / classroom / named OSM feature / documented coordinate table), duplicate detection
// and coverage-gap computation. No file or network access in here.
import type { Building, ClassroomFile, Dorm, DormFile, Fact, FactFile, FactPlace, XZ, Zone, ZoneId } from '../../shared/types.ts';
import type { OsmData } from './osm-fetch.ts';
import { nearestOnRing, pointInRing, project, r1, type LatLon } from './osm-geo.ts';

// ---------------------------------------------------------------- constants

/** Hosts a published fact may cite (the hosts the research + verification passes were allowed to read). */
export const FACT_SOURCE_HOSTS = [
  'registrar.ucla.edu', 'sa.ucla.edu', 'dts.ucla.edu', 'housing.ucla.edu', 'portal.housing.ucla.edu', 'reslife.ucla.edu',
  'newsroom.ucla.edu', 'www.ucla.edu', 'en.wikipedia.org',
];
/** Date of the independent verification pass that produced data/facts/verified/*.json. */
export const VERIFIED_AT = '2026-11-30';
export const CATEGORIES: Fact['category'][] = ['history', 'architecture', 'sports', 'science', 'culture', 'legend', 'housing', 'olympics'];
export const LIMITS = { titleMin: 3, titleMax: 60, textMin: 40, textMax: 400, sentencesMax: 3 };
/** A fact flagged `legend` (or in category 'legend') must say in its own text that it is lore. */
export const LORE_WORDING = /\b(legend|legends|lore|myth|myths|rumou?r|rumou?red|superstition|tale|tradition holds|supposedly|is said to)\b/i;
/** How far outside the footprint a building marker is pushed (metres). */
export const ENTRANCE_PUSH = 2;
/** A hinted lat/lon may be at most this far from the building it is matched to by name before a warning is logged. */
export const NAME_MATCH_WARN_M = 150;
/** "Nearest building to lat/lon" is only accepted within this distance of a footprint. */
export const NEAREST_BUILDING_MAX_M = 40;

// ---------------------------------------------------------------- documented tables

/**
 * Places that the automatic resolution cannot find. Every row says where its position comes from.
 *  - `osmName`: the place is the named OSM feature / building with this name (the candidate used another spelling,
 *    or the fact is about something that stands in / next to that feature);
 *  - `latLon`: the place is not mapped in OSM under a name; the coordinate is the candidate's hint, sanity-checked
 *    against the surrounding OSM features named in `why`;
 *  - `anchor: 'spawn'`: a campus-wide fact with no single location, shown at the zone's spawn point.
 */
export interface PlaceOverride {
  match: RegExp;               // against the candidate's placeName
  zone: ZoneId;
  slug?: string;               // place/<slug> (not for building matches)
  name?: string;               // display name
  osmName?: string;
  latLon?: LatLon;
  anchor?: 'spawn';
  why: string;
}
export const PLACE_OVERRIDES: PlaceOverride[] = [
  {
    match: /^UCLA campus \(/i, zone: 'ucla', slug: 'ucla-campus', name: 'UCLA campus', anchor: 'spawn',
    why: 'campus-wide fact (origins, the Bruin name, the alma mater) with no single location; shown at the zone spawn in Bruin Plaza',
  },
  {
    match: /^The Hill \(UCLA residence halls\)$/i, zone: 'ucla', slug: 'the-hill', name: 'The Hill (residence halls)',
    osmName: 'Sproul Plaza',
    why: '"the Hill" is the whole northwest residential area and is not a named OSM feature; the marker stands on the OSM street "Sproul Plaza", which runs through the middle of it between Sproul Cove, Sproul Landing and Rieber Hall',
  },
  {
    match: /^Flagpole at Dickson Court$/i, zone: 'ucla', slug: 'dickson-court-flagpole', name: 'Flagpole at Dickson Court',
    latLon: { lat: 34.0721977, lon: -118.440895 },
    why: 'the flagpole is not a named OSM feature; the point is on the Royce-Powell axis at the west end of Dickson Court (between OSM "Dickson Plaza" and "Dickson Court North/South")',
  },
  {
    match: /^Meyerhoff Park$/i, zone: 'ucla', slug: 'meyerhoff-park', name: 'Meyerhoff Park',
    latLon: { lat: 34.07075, lon: -118.44355 },
    why: 'Meyerhoff Park (the free-speech lawn) is not named in OSM; the point is the lawn directly north of Kerckhoff Hall on Bruin Walk',
  },
  {
    match: /^Anderson School courtyard/i, zone: 'ucla', osmName: 'Mullin Management Commons',
    why: 'the La Force pillar stands in the Anderson complex courtyard; attached to the Anderson complex building the other Anderson fact uses',
  },
  {
    match: /^John Wooden statue$/i, zone: 'ucla', slug: 'john-wooden-statue', name: 'John Wooden statue', osmName: 'John R. Wooden',
    why: 'the bronze of Coach Wooden on the north plaza of Pauley Pavilion is the OSM statue node "John R. Wooden" (node/8039231557); the place keeps its own id and the name people call it by (the game stands the plaque in front of the plinth, client/src/facts/reach.ts anchorPlaces)',
  },
  {
    match: /^Dickson Court$/i, zone: 'ucla', slug: 'dickson-court', name: 'Dickson Court', osmName: 'Dickson Court North',
    why: 'OSM maps Dickson Court as two lawns ("Dickson Court North" / "Dickson Court South"); the marker uses the north lawn',
  },
];

// ---------------------------------------------------------------- candidates

export interface PlaceHint {
  lat?: number | null; lon?: number | null; osmName?: string | null; registrarCode?: string | null;
  classroomId?: string | null; dormId?: string | null; zone?: string | null;
}
export interface Candidate {
  id: string; placeName: string; placeKind: string; placeHint: PlaceHint;
  title: string; text: string; sourceUrl: string; sourceQuote?: string;
  category: string; legend?: boolean;
  verification?: { evidenceQuote?: string; checkedUrl?: string; trimmed?: boolean; note?: string };
  file?: string;               // verified file the candidate came from (set by the loader)
}
export interface Drop { id: string; file?: string; placeName?: string; reason: string }

export function isAllowedSource(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && FACT_SOURCE_HOSTS.includes(u.hostname);
  } catch { return false; }
}

/** Sentence count that does not trip over initials ("I.M. Pei"), abbreviations and decimals. */
export function sentenceCount(text: string): number {
  const t = text
    .replace(/\b(?:[A-Z]\.\s?)+(?=["“]?[A-Z])/g, m => m.replace(/\./g, ''))      // C.C. "Didi", I.M. Pei, U.S. News
    .replace(/\b(Dr|Mr|Mrs|Ms|St|Jr|Sr|Prof|Gov|Sen|Rep|Gen|Col|Lt|vs|No|Inc|Co|Ave|Blvd|approx)\./g, '$1')
    .replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.(?=\s*\d)/g, '$1')                  // "Feb. 19, 1926"
    .replace(/(\d)\.(\d)/g, '$1$2')
    .replace(/\b([ap])\.m\.(?=\s+[a-z0-9])/g, '$1m');                                             // "1 p.m. to 5 p.m."
  // a sentence ends at . ! ? (plus closing quotes / brackets) followed by the end or by a new capitalised start
  const parts = t.split(/[.!?]+["”’')\]]*(?:\s+(?=["“‘'(\[]?[A-Z0-9])|\s*$)/).filter(s => s.trim().length > 0);
  return parts.length;
}

/** Problems that make a verified candidate unpublishable (empty = fine). */
export function candidateProblems(c: Candidate): string[] {
  const out: string[] = [];
  const str = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  if (!str(c.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.id)) out.push('id is not a slug');
  if (!str(c.placeName)) out.push('no placeName');
  if (!str(c.title) || c.title.length < LIMITS.titleMin || c.title.length > LIMITS.titleMax) out.push(`title length outside ${LIMITS.titleMin}-${LIMITS.titleMax}`);
  if (!str(c.text) || c.text.length < LIMITS.textMin || c.text.length > LIMITS.textMax) out.push(`text length outside ${LIMITS.textMin}-${LIMITS.textMax}`);
  else if (sentenceCount(c.text) > LIMITS.sentencesMax) out.push(`text has more than ${LIMITS.sentencesMax} sentences`);
  if (!str(c.sourceUrl) || !isAllowedSource(c.sourceUrl)) out.push(`sourceUrl host not allow-listed (${c.sourceUrl})`);
  if (!CATEGORIES.includes(c.category as Fact['category'])) out.push(`unknown category "${c.category}"`);
  const v = c.verification;
  if (!v || !str(v.evidenceQuote) || !str(v.checkedUrl)) out.push('no verification record (evidenceQuote + checkedUrl)');
  else if (!isAllowedSource(v.checkedUrl!)) out.push(`verification checkedUrl host not allow-listed (${v.checkedUrl})`);
  if ((c.legend === true || c.category === 'legend') && str(c.text) && !LORE_WORDING.test(c.text)) out.push('legend fact without lore wording in its text');
  return out;
}

// ---------------------------------------------------------------- names / geometry

export const slugify = (s: string): string =>
  s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Name key for matching: case, accents, punctuation, a leading "the" and a leading "UCLA" do not matter. */
export function nameKey(s: string): string {
  return slugify(s).replace(/^the-/, '').replace(/^ucla-/, '').replace(/-/g, ' ');
}

const dist = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const inBounds = (p: XZ, b: Zone['bounds'], margin = 0) =>
  p[0] >= b.minX + margin && p[0] <= b.maxX - margin && p[1] >= b.minZ + margin && p[1] <= b.maxZ - margin;

/** Distance from a point to a building footprint (0 when inside). */
export function distToBuilding(p: XZ, b: Building): number {
  return pointInRing(p, b.footprint) ? 0 : nearestOnRing(b.footprint, p).dist;
}

/**
 * Marker position of a building: its main entrance (entrances[0], or entrances[`entrance`] for a room place so that
 * it does not sit on top of the building's own marker; buildings without one use the footprint point
 * nearest to `toward`, else the middle of the longest edge) pushed ENTRANCE_PUSH metres out of the footprint.
 */
export function entranceOutside(b: Building, toward?: XZ, push = ENTRANCE_PUSH, entrance = 0, others: Building[] = []): XZ {
  // prefer the requested entrance; when its marker would land inside ANOTHER building (podiums, parking decks,
  // attached commons) take the next entrance whose marker is in the open
  const n = b.entrances.length;
  const order = n ? Array.from({ length: n }, (_, i) => (Math.min(entrance, n - 1) + i) % n) : [0];
  let first: XZ | undefined;
  const clear = (p: XZ) => !others.some(o => o.id !== b.id && o.kind !== 'part' && pointInRing(p, o.footprint));
  for (const i of order) {
    const p = pushedEntrance(b, toward, push, i);
    first ??= p;
    if (clear(p)) return p;
  }
  // every entrance opens into another footprint: the footprint point nearest to the main entrance whose
  // pushed-out marker is in the open (sampled every ~3 m along the outline)
  const main = b.entrances[order[0]] ?? first!;
  const ring = b.footprint;
  const samples: { p: XZ; d: number }[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length];
    const len = dist(a, c);
    if (len < 0.5) continue;
    const nrm: XZ = [(c[1] - a[1]) / len, -(c[0] - a[0]) / len];
    const steps = Math.max(1, Math.round(len / 3));
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const e: XZ = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
      for (const sgn of [1, -1]) {
        const q: XZ = [r1(e[0] + nrm[0] * push * sgn), r1(e[1] + nrm[1] * push * sgn)];
        if (!pointInRing(q, ring) && nearestOnRing(ring, q).dist >= push * 0.75) samples.push({ p: q, d: dist(e, main) });
      }
    }
  }
  samples.sort((x, y) => x.d - y.d || x.p[0] - y.p[0] || x.p[1] - y.p[1]);
  return samples.find(sm => clear(sm.p))?.p ?? first!;
}

function pushedEntrance(b: Building, toward: XZ | undefined, push: number, entrance: number): XZ {
  const ring = b.footprint;
  let e: XZ;
  if (b.entrances.length) e = b.entrances[Math.min(entrance, b.entrances.length - 1)];
  else if (toward && !pointInRing(toward, ring)) e = nearestOnRing(ring, toward).point;
  else {
    let best = 0, bestL = -1;
    for (let i = 0; i < ring.length; i++) {
      const l = dist(ring[i], ring[(i + 1) % ring.length]);
      if (l > bestL) { bestL = l; best = i; }
    }
    const a = ring[best], c = ring[(best + 1) % ring.length];
    e = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
  }
  const { edge } = nearestOnRing(ring, e);
  const a = ring[edge], c = ring[(edge + 1) % ring.length];
  const len = dist(a, c) || 1;
  const n: XZ = [(c[1] - a[1]) / len, -(c[0] - a[0]) / len];
  const fromC: XZ = [e[0] - b.centroid[0], e[1] - b.centroid[1]];
  const fl = Math.hypot(fromC[0], fromC[1]) || 1;
  const dirs: XZ[] = [n, [-n[0], -n[1]], [fromC[0] / fl, fromC[1] / fl]];
  for (const reach of [push, push * 2, push * 4]) {
    for (const d of dirs) {
      const p: XZ = [e[0] + d[0] * reach, e[1] + d[1] * reach];
      if (!pointInRing(p, ring) && nearestOnRing(ring, p).dist >= Math.min(push, reach) * 0.75) return [r1(p[0]), r1(p[1])];
    }
  }
  return [r1(e[0] + dirs[0][0] * push), r1(e[1] + dirs[0][1] * push)];
}

// ---------------------------------------------------------------- named OSM features (non-building spots)

export interface OsmFeature { id: string; zone: ZoneId; name: string; keys: string[]; pos: XZ; kind: string }

const FEATURE_KIND_KEYS = ['tourism', 'historic', 'amenity', 'leisure', 'highway', 'natural', 'landuse', 'man_made', 'place', 'shop', 'memorial', 'bridge'];
const NAME_KEYS = ['name', 'alt_name', 'official_name', 'short_name', 'old_name', 'name:en', 'loc_name'];

function midAlong(pts: XZ[]): XZ {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1], pts[i]);
    if (run + l >= total / 2 && l > 0) {
      const t = (total / 2 - run) / l;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    }
    run += l;
  }
  return pts[0];
}
const mean = (pts: XZ[]): XZ => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

/**
 * Every named OSM element of a zone that is NOT a building (statues, artworks, fountains, steps, plazas, parks,
 * gardens, pitches, cafes, ...), with a marker position: the node itself, the midpoint along an open way, the vertex
 * mean of a closed way / multipolygon. Only features whose position is inside the zone bounds. Sorted by id.
 */
export function namedOsmFeatures(data: OsmData, zone: Zone): OsmFeature[] {
  const out: OsmFeature[] = [];
  const proj = (id: string): XZ | undefined => {
    const n = data.nodes.get(id);
    return n ? project(n.lat, n.lon, zone.origin) : undefined;
  };
  const add = (id: string, tags: Record<string, string>, pos: XZ | undefined) => {
    if (!pos || !tags.name) return;
    if ((tags.building && tags.building !== 'no') || tags['building:part']) return;
    if (!inBounds(pos, zone.bounds, 1)) return;
    const names = NAME_KEYS.map(k => tags[k]).filter(Boolean).flatMap(v => v.split(';')).map(v => v.trim()).filter(Boolean);
    const kindKey = FEATURE_KIND_KEYS.find(k => tags[k]);
    out.push({
      id, zone: zone.id, name: tags.name, keys: [...new Set(names.map(nameKey))], pos: [r1(pos[0]), r1(pos[1])],
      kind: kindKey ? `${kindKey}=${tags[kindKey]}` : 'other',
    });
  };
  for (const n of data.nodes.values()) if (n.tags?.name) add(`node/${n.id}`, n.tags, project(n.lat, n.lon, zone.origin));
  for (const w of data.ways.values()) {
    if (!w.tags?.name) continue;
    const pts = w.nodes.map(proj).filter((p): p is XZ => !!p);
    if (pts.length < 2) continue;
    const closed = w.nodes.length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
    add(`way/${w.id}`, w.tags, closed ? mean(pts.slice(1)) : midAlong(pts));
  }
  for (const rel of data.relations.values()) {
    if (!rel.tags?.name || rel.tags.type !== 'multipolygon') continue;
    const pts: XZ[] = [];
    for (const m of rel.members) {
      if (m.type !== 'way' || m.role === 'inner') continue;
      const w = data.ways.get(m.ref);
      if (w) for (const id of w.nodes) { const p = proj(id); if (p) pts.push(p); }
    }
    if (pts.length) add(`relation/${rel.id}`, rel.tags, mean(pts));
  }
  const num = (id: string) => Number(id.split('/')[1]);
  return out.sort((a, b) => a.id.split('/')[0].localeCompare(b.id.split('/')[0]) || num(a.id) - num(b.id));
}

// ---------------------------------------------------------------- resolution

export interface BuildingIndexEntry { id: string; name?: string; altNames?: string[]; poiNames?: string[] }
export interface ResolveContext {
  zones: Record<ZoneId, Zone>;
  classrooms: ClassroomFile;
  dorms: DormFile;
  buildingsIndex: BuildingIndexEntry[];      // data/buildings-index.json (zone 'ucla')
  features: OsmFeature[];                    // namedOsmFeatures of every zone
}
export interface Resolution {
  place: FactPlace;
  method: string;              // how the place was found (kept in data/facts/facts-report.json)
  warnings: string[];
}
export type ResolveResult = { ok: true; res: Resolution } | { ok: false; reason: string };

interface Indexes {
  buildingById: Record<ZoneId, Map<string, Building>>;
  buildingsByName: Record<ZoneId, Map<string, Building[]>>;
  dormById: Map<string, Dorm>;
  dormByBuilding: Map<string, Dorm>;         // primary building -> dorm
  codeToBuilding: Map<string, string>;       // registrar code -> Building.id (zone 'ucla')
  classroomById: Map<string, ClassroomFile['classrooms'][number]>;
  offZoneDorms: string[];                    // sorted ids, for stable off-campus marker slots
}
const indexCache = new WeakMap<ResolveContext, Indexes>();

function indexes(ctx: ResolveContext): Indexes {
  let ix = indexCache.get(ctx);
  if (ix) return ix;
  const buildingById = {} as Indexes['buildingById'];
  const buildingsByName = {} as Indexes['buildingsByName'];
  for (const z of Object.values(ctx.zones)) {
    buildingById[z.id] = new Map(z.buildings.map(b => [b.id, b]));
    const m = new Map<string, Building[]>();
    const put = (name: string | undefined, b: Building) => {
      if (!name) return;
      const k = nameKey(name);
      if (!k) return;
      const list = m.get(k) ?? [];
      if (!list.includes(b)) list.push(b);
      m.set(k, list);
    };
    for (const b of z.buildings) put(b.name, b);
    if (z.id === 'ucla') {
      for (const e of ctx.buildingsIndex) {
        const b = buildingById.ucla.get(e.id);
        if (!b) continue;
        put(e.name, b);
        for (const n of e.altNames ?? []) put(n, b);
      }
      // POI names inside a building are the weakest evidence: only when no building carries that name itself
      for (const e of ctx.buildingsIndex) {
        const b = buildingById.ucla.get(e.id);
        if (b) for (const n of e.poiNames ?? []) if (!m.has(nameKey(n))) put(n, b);
      }
    }
    buildingsByName[z.id] = m;
  }
  const codeVotes = new Map<string, Map<string, number>>();
  for (const c of ctx.classrooms.classrooms) {
    if (!c.osmBuildingId) continue;
    const v = codeVotes.get(c.buildingCode) ?? new Map<string, number>();
    v.set(c.osmBuildingId, (v.get(c.osmBuildingId) ?? 0) + 1);
    codeVotes.set(c.buildingCode, v);
  }
  const codeToBuilding = new Map<string, string>();
  for (const b of ctx.zones.ucla.buildings) if (b.code && !codeToBuilding.has(b.code)) codeToBuilding.set(b.code, b.id);
  for (const [code, v] of codeVotes) {
    // the building holding most of the code's rooms wins (ties: smaller id); classrooms.json beats Building.code
    const best = [...v].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    codeToBuilding.set(code, best);
  }
  ix = {
    buildingById, buildingsByName, codeToBuilding,
    dormById: new Map(ctx.dorms.dorms.map(d => [d.id, d])),
    dormByBuilding: new Map(ctx.dorms.dorms.filter(d => d.primaryOsmBuildingId).map(d => [d.primaryOsmBuildingId!, d])),
    classroomById: new Map(ctx.classrooms.classrooms.map(c => [c.id, c])),
    offZoneDorms: ctx.dorms.dorms.filter(d => !d.inZone || !d.primaryOsmBuildingId).map(d => d.id).sort(),
  };
  indexCache.set(ctx, ix);
  return ix;
}

/** The registrar code -> Building.id table the resolver uses (exported for the coverage report and tests). */
export function registrarBuildings(ctx: ResolveContext): Map<string, string> { return indexes(ctx).codeToBuilding; }

function hintPos(h: PlaceHint, zone: Zone): XZ | undefined {
  if (typeof h.lat !== 'number' || typeof h.lon !== 'number') return undefined;
  return project(h.lat, h.lon, zone.origin);
}

/** The zone's off-campus anchor: the bus stop nearest to the spawn point (the spawn itself when there is none). */
export function offCampusAnchor(zone: Zone): { pos: XZ; name: string } {
  let best: { pos: XZ; name: string } = { pos: zone.spawn, name: 'spawn' };
  let bestD = Infinity;
  for (const s of [...zone.busStops].sort((a, b) => a.id.localeCompare(b.id))) {
    const d = dist(s.pos, zone.spawn);
    if (d < bestD) { bestD = d; best = { pos: s.pos, name: s.name }; }
  }
  return best;
}

/** Slot `i` of `n` on a small ring around the anchor, so off-campus markers do not stack; never inside a building. */
export function offCampusSlot(zone: Zone, i: number, n: number): XZ {
  const a = offCampusAnchor(zone).pos;
  for (const radius of [6, 9, 12, 16]) {
    const ang = (2 * Math.PI * i) / Math.max(n, 1);
    const p: XZ = [r1(a[0] + Math.cos(ang) * radius), r1(a[1] + Math.sin(ang) * radius)];
    if (inBounds(p, zone.bounds, 1) && !zone.buildings.some(b => b.kind !== 'part' && pointInRing(p, b.footprint))) return p;
  }
  return [r1(a[0]), r1(a[1])];
}

function pickBuilding(list: Building[] | undefined, near: XZ | undefined): Building | undefined {
  if (!list?.length) return undefined;
  const ranked = [...list].sort((a, b) => {
    const pa = a.kind === 'part' ? 1 : 0, pb = b.kind === 'part' ? 1 : 0;
    if (pa !== pb) return pa - pb;
    if (near) { const d = distToBuilding(near, a) - distToBuilding(near, b); if (Math.abs(d) > 1e-6) return d; }
    return a.id.localeCompare(b.id);
  });
  return ranked[0];
}

function nearestBuilding(zone: Zone, p: XZ): { b: Building; d: number } | undefined {
  let best: { b: Building; d: number } | undefined;
  for (const b of zone.buildings) {
    if (b.kind === 'part') continue;
    const d = distToBuilding(p, b);
    // a named building within 5 m beats an unnamed one that is marginally nearer
    const score = d + (b.name ? 0 : 5);
    if (!best || score < best.d + (best.b.name ? 0 : 5)) best = { b, d };
  }
  return best;
}

function buildingPlace(ix: Indexes, zone: Zone, b: Building, near: XZ | undefined): FactPlace {
  const dorm = zone.id === 'ucla' ? ix.dormByBuilding.get(b.id) : undefined;
  const place: FactPlace = {
    id: b.id,
    name: dorm ? (dorm.shortName ?? dorm.name) : (b.name ?? 'Building'),
    zone: zone.id,
    pos: entranceOutside(b, near, ENTRANCE_PUSH, 0, zone.buildings),
    buildingId: b.id,
  };
  if (dorm) place.dormId = dorm.id;
  return place;
}

function findFeature(ctx: ResolveContext, zone: Zone, names: (string | null | undefined)[], near: XZ | undefined): OsmFeature | undefined {
  for (const n of names) {
    if (!n) continue;
    const k = nameKey(n);
    const hits = ctx.features.filter(f => f.zone === zone.id && f.keys.includes(k));
    if (!hits.length) continue;
    if (!near) return hits[0];
    return [...hits].sort((a, b) => dist(a.pos, near) - dist(b.pos, near) || a.id.localeCompare(b.id))[0];
  }
  return undefined;
}

/** Place of a named OSM feature. A point feature (node) inside a building footprint is "in" that building. */
function featurePlace(zone: Zone, f: OsmFeature, id: string, name: string): FactPlace {
  const place: FactPlace = { id, name, zone: zone.id, pos: f.pos };
  const host = zone.buildings.filter(b => b.kind !== 'part' && pointInRing(f.pos, b.footprint)).sort((a, b) => a.id.localeCompare(b.id))[0];
  if (!host) return place;
  if (f.id.startsWith('node/')) {
    if (host.name) place.buildingId = host.id;
  } else {
    // an area feature whose middle happens to fall on a building standing in it (a stadium inside a sports
    // centre): the marker goes to that building's door instead of inside its walls; the place is not "in" it
    place.pos = entranceOutside(host, undefined, ENTRANCE_PUSH, 0, zone.buildings);
  }
  return place;
}

/** Resolve one candidate to a FactPlace, or say why it cannot be placed. */
export function resolvePlace(c: Candidate, ctx: ResolveContext): ResolveResult {
  const ix = indexes(ctx);
  const h = c.placeHint ?? {};
  const zoneId = (h.zone ?? 'ucla') as ZoneId;
  const zone = ctx.zones[zoneId];
  if (!zone) return { ok: false, reason: `unknown zone "${h.zone}"` };
  const near = hintPos(h, zone);
  const warnings: string[] = [];
  const done = (place: FactPlace, method: string): ResolveResult => {
    if (!inBounds(place.pos, zone.bounds)) return { ok: false, reason: `resolved position ${place.pos} is outside zone ${zone.id} bounds (${method})` };
    return { ok: true, res: { place, method, warnings } };
  };
  const viaBuilding = (b: Building, method: string): ResolveResult => {
    if (near) {
      const d = distToBuilding(near, b);
      if (d > NAME_MATCH_WARN_M) warnings.push(`hint lat/lon is ${Math.round(d)} m from ${b.name ?? b.id}`);
    }
    return done(buildingPlace(ix, zone, b, near), method);
  };

  // 1. a specific classroom: its own place inside the classroom's building
  if (h.classroomId) {
    const room = ix.classroomById.get(h.classroomId);
    if (!room) {
      // A real room that is not a schedulable registrar classroom (e.g. the Kleinrock Internet Heritage Site in
      // Boelter 3420): its own place in the building, WITHOUT a classroomId (there is no Classroom to point at).
      const m = /^(.*)-([A-Z0-9]+)$/.exec(h.classroomId);
      const code = h.registrarCode ?? m?.[1];
      const id = code ? ix.codeToBuilding.get(code) : undefined;
      const b = (id ? ix.buildingById.ucla.get(id) : undefined) ?? (h.osmName ? pickBuilding(ix.buildingsByName.ucla.get(nameKey(h.osmName)), near) : undefined);
      if (!b || !m || zone.id !== 'ucla') return { ok: false, reason: `classroomId ${h.classroomId} is not in classrooms.json and its building could not be resolved` };
      warnings.push(`room ${h.classroomId} is not in classrooms.json (not a registrar classroom): placed at ${b.name ?? b.id} without classroomId`);
      return done({ id: `place/${slugify(h.classroomId)}`, name: `${b.name ?? code} ${m[2]}`, zone: 'ucla', pos: entranceOutside(b, near, ENTRANCE_PUSH, 1, ctx.zones.ucla.buildings), buildingId: b.id },
        `room ${h.classroomId} (not in classrooms.json) -> building of registrar code ${code}`);
    }
    const b = room.osmBuildingId ? ix.buildingById.ucla.get(room.osmBuildingId) : undefined;
    if (!b || zone.id !== 'ucla') return { ok: false, reason: `classroom ${room.id} has no building in zone ucla` };
    return done({
      id: `place/${slugify(room.id)}`, name: `${b.name ?? room.buildingName} ${room.room}`, zone: 'ucla',
      pos: entranceOutside(b, near, ENTRANCE_PUSH, 1, ctx.zones.ucla.buildings), buildingId: b.id, classroomId: room.id,
    }, `classroomId ${room.id} -> classrooms.json osmBuildingId`);
  }

  // 2. a dorm
  if (h.dormId) {
    const dorm = ix.dormById.get(h.dormId);
    if (!dorm) return { ok: false, reason: `dormId ${h.dormId} is not in dorms.json` };
    const b = dorm.inZone && dorm.primaryOsmBuildingId ? ix.buildingById.ucla.get(dorm.primaryOsmBuildingId) : undefined;
    if (b) return done(buildingPlace(ix, ctx.zones.ucla, b, undefined), `dormId ${dorm.id} -> dorms.json primaryOsmBuildingId`);
    if (dorm.inZone) return { ok: false, reason: `dorm ${dorm.id} is in the zone but its primary building is missing from ucla.json` };
    const slot = ix.offZoneDorms.indexOf(dorm.id);
    const anchor = offCampusAnchor(ctx.zones.ucla);
    return done({
      id: `place/off-campus-${dorm.id}`, name: `${dorm.shortName ?? dorm.name} (off campus)`, zone: 'ucla',
      pos: offCampusSlot(ctx.zones.ucla, slot, ix.offZoneDorms.length), dormId: dorm.id,
    }, `dormId ${dorm.id} lies outside the zone -> off-campus marker at bus stop "${anchor.name}"`);
  }

  // 3. documented table
  const ov = PLACE_OVERRIDES.find(o => o.zone === zone.id && o.match.test(c.placeName));
  if (ov) {
    if (ov.anchor === 'spawn') {
      return done({ id: `place/${ov.slug}`, name: ov.name!, zone: zone.id, pos: [r1(zone.spawn[0]), r1(zone.spawn[1])] }, `table: ${ov.why}`);
    }
    if (ov.latLon) {
      const p = project(ov.latLon.lat, ov.latLon.lon, zone.origin);
      return done({ id: `place/${ov.slug}`, name: ov.name!, zone: zone.id, pos: [r1(p[0]), r1(p[1])] }, `table (coordinate): ${ov.why}`);
    }
    if (ov.osmName) {
      const f = findFeature(ctx, zone, [ov.osmName], near);
      if (f && ov.slug) return done(featurePlace(zone, f, `place/${ov.slug}`, ov.name ?? f.name), `table -> OSM ${f.id} "${f.name}" (${f.kind}): ${ov.why}`);
      const b = pickBuilding(ix.buildingsByName[zone.id].get(nameKey(ov.osmName)), near);
      if (b) return viaBuilding(b, `table -> building "${ov.osmName}": ${ov.why}`);
      return { ok: false, reason: `override for "${c.placeName}" names "${ov.osmName}", which is neither an OSM feature nor a building` };
    }
  }

  const isSpot = c.placeKind === 'spot';

  // 4. spots: a named non-building OSM feature
  if (isSpot) {
    // ... unless a building of the zone carries exactly that name itself (OSM maps e.g. the Rose Bowl both as a
    // leisure=stadium area and as a building): then the spot IS the building and shares its place
    for (const n of [h.osmName, c.placeName]) {
      const own = n ? zone.buildings.filter(b => b.name && nameKey(b.name) === nameKey(n)) : [];
      const b = pickBuilding(own, near);
      if (b) return viaBuilding(b, `building name "${n}"`);
    }
    const f = findFeature(ctx, zone, [h.osmName, c.placeName], near);
    if (f) {
      if (near && dist(f.pos, near) > NAME_MATCH_WARN_M) warnings.push(`hint lat/lon is ${Math.round(dist(f.pos, near))} m from OSM ${f.id}`);
      return done(featurePlace(zone, f, `place/${slugify(f.name)}`, f.name), `OSM ${f.id} "${f.name}" (${f.kind})`);
    }
  }

  // 5. registrar code (classrooms.json osmBuildingId, else Building.code)
  if (h.registrarCode && zone.id === 'ucla') {
    const id = ix.codeToBuilding.get(h.registrarCode);
    const b = id ? ix.buildingById.ucla.get(id) : undefined;
    if (b) {
      const byName = h.osmName ? pickBuilding(ix.buildingsByName.ucla.get(nameKey(h.osmName)), near) : undefined;
      if (byName && byName.id !== b.id) {
        // the candidate names a specific building that shares a registrar code with others: the name is more specific
        return viaBuilding(byName, `osmName "${h.osmName}" (registrar code ${h.registrarCode} maps to ${b.name ?? b.id})`);
      }
      return viaBuilding(b, `registrarCode ${h.registrarCode}`);
    }
    warnings.push(`registrarCode ${h.registrarCode} has no building`);
  }

  // 6. building by name (zone file names, then data/buildings-index.json alt / POI names)
  for (const n of [h.osmName, c.placeName]) {
    if (!n) continue;
    const b = pickBuilding(ix.buildingsByName[zone.id].get(nameKey(n)), near);
    if (b) return viaBuilding(b, `building name "${n}"`);
  }

  // 7. non-spots may still be a named OSM feature that is not a building (stadium grounds, courts, ...)
  if (!isSpot) {
    const f = findFeature(ctx, zone, [h.osmName, c.placeName], near);
    if (f) return done(featurePlace(zone, f, `place/${slugify(f.name)}`, f.name), `OSM ${f.id} "${f.name}" (${f.kind})`);
  }

  // 8. nearest building to the hinted coordinate (facts about a building only)
  if (!isSpot && near) {
    if (!inBounds(near, zone.bounds)) return { ok: false, reason: `"${c.placeName}" lies outside zone ${zone.id} and has no in-zone anchor` };
    const nb = nearestBuilding(zone, near);
    if (nb && nb.d <= NEAREST_BUILDING_MAX_M) {
      warnings.push(`matched by position only: "${c.placeName}" -> ${nb.b.name ?? nb.b.id} (${Math.round(nb.d)} m)`);
      return done(buildingPlace(ix, zone, nb.b, near), `nearest building to hint lat/lon (${Math.round(nb.d)} m)`);
    }
  }
  return { ok: false, reason: `could not resolve place "${c.placeName}" (osmName ${h.osmName ?? '-'}, kind ${c.placeKind})` };
}

// ---------------------------------------------------------------- duplicates

const STOP = new Set(('the a an and or of in on at to for from by with as is was were are be been it its that this which who whom has had have ' +
  'ucla hall building campus university into than then also their there they when where while after before over under more most first one two').split(' '));
export function claimTokens(text: string): Set<string> {
  const words = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']s\b/g, '').match(/[a-z]+|\d[\d,.]*\d|\d/g) ?? [];
  return new Set(words.map(w => w.replace(/[,.]/g, '')).filter(w => w.length > 1 && !STOP.has(w)));
}
export function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / ((a.size + b.size - inter) || 1);
}
/** Share of the smaller token set that is contained in the larger one. */
export function containment(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (Math.min(a.size, b.size) || 1);
}
export const DUP_JACCARD = 0.5;
export const DUP_CONTAINMENT = 0.75;
/** The same sentence told at two DIFFERENT places (e.g. two buildings that opened together) is a duplicate above this. */
export const DUP_CROSS_PLACE_JACCARD = 0.6;

/** Same claim twice: same anchor (place or building) and heavily overlapping wording. */
export function sameClaim(a: string, b: string): boolean {
  const ta = claimTokens(a), tb = claimTokens(b);
  return jaccard(ta, tb) >= DUP_JACCARD || containment(ta, tb) >= DUP_CONTAINMENT;
}

/**
 * Pairs the wording heuristic cannot see (different wording, same claim) or wrongly flags, decided by reading both
 * facts. `drop` is removed in favour of `keep`; `distinct` pairs are both kept.
 */
export const MANUAL_DUPLICATES: { drop: string; keep: string; why: string }[] = [];
export const MANUAL_DISTINCT: [string, string][] = [];

// ---------------------------------------------------------------- build

export interface BuildResult {
  file: Omit<FactFile, 'generatedAt'>;
  dropped: Drop[];
  resolutions: { placeId: string; name: string; zone: ZoneId; pos: XZ; methods: string[]; placeNames: string[]; facts: number }[];
  warnings: string[];
  candidates: number;
}

export function buildFacts(candidates: Candidate[], ctx: ResolveContext, extraSources: string[] = []): BuildResult {
  const dropped: Drop[] = [];
  const warnings: string[] = [];
  const places = new Map<string, FactPlace>();
  const meta = new Map<string, { methods: Set<string>; placeNames: Set<string> }>();
  const kept: { fact: Fact; anchor: string }[] = [];
  const seenIds = new Set<string>();
  const manualDrop = new Map(MANUAL_DUPLICATES.map(m => [m.drop, m]));
  const distinct = new Set(MANUAL_DISTINCT.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));

  // deterministic input order: verified file name, then position in the file (the loader keeps both)
  for (const c of candidates) {
    const drop = (reason: string) => dropped.push({ id: c.id, file: c.file, placeName: c.placeName, reason });
    const problems = candidateProblems(c);
    if (problems.length) { drop(`invalid: ${problems.join('; ')}`); continue; }
    if (seenIds.has(c.id)) { drop('duplicate id'); continue; }
    const r = resolvePlace(c, ctx);
    if (!r.ok) { drop(`unplaced: ${r.reason}`); continue; }
    const { place, method } = r.res;
    for (const w of r.res.warnings) warnings.push(`${c.id}: ${w}`);
    const anchor = place.buildingId ?? place.id;
    const md = manualDrop.get(c.id);
    if (md && candidates.some(o => o.id === md.keep)) { drop(`duplicate of ${md.keep}: ${md.why}`); continue; }
    const twin = kept.find(k => k.anchor === anchor && !distinct.has(`${k.fact.id}|${c.id}`) && sameClaim(k.fact.text, c.text));
    if (twin) { drop(`duplicate of ${twin.fact.id} (same claim at the same place)`); continue; }
    seenIds.add(c.id);

    const prev = places.get(place.id);
    if (!prev) places.set(place.id, place);
    else if (prev.name !== place.name || prev.zone !== place.zone) warnings.push(`${c.id}: place ${place.id} already named "${prev.name}" (this fact says "${place.name}")`);
    const m = meta.get(place.id) ?? { methods: new Set<string>(), placeNames: new Set<string>() };
    m.methods.add(method); m.placeNames.add(c.placeName);
    meta.set(place.id, m);

    const fact: Fact = {
      id: c.id, placeId: place.id, title: c.title.trim(), text: c.text.trim(), sourceUrl: c.sourceUrl,
      category: c.category as Fact['category'],
      ...(c.legend === true || c.category === 'legend' ? { legend: true } : {}),
      verifiedAt: VERIFIED_AT,
    };
    kept.push({ fact, anchor });
  }

  // The same claim told at two different places: drop the later one, but never take a place's only fact away
  // (then the claim is that place's whole entry; both stay and the pair is logged).
  const tokens = new Map(kept.map(k => [k.fact.id, claimTokens(k.fact.text)]));
  const perPlace = new Map<string, number>();
  for (const k of kept) perPlace.set(k.fact.placeId, (perPlace.get(k.fact.placeId) ?? 0) + 1);
  const gone = new Set<string>();
  for (let i = 0; i < kept.length; i++) {
    for (let j = i + 1; j < kept.length; j++) {
      const a = kept[i].fact, b = kept[j].fact;
      if (gone.has(a.id) || gone.has(b.id) || kept[i].anchor === kept[j].anchor || distinct.has(`${a.id}|${b.id}`)) continue;
      if (jaccard(tokens.get(a.id)!, tokens.get(b.id)!) < DUP_CROSS_PLACE_JACCARD) continue;
      const victim = perPlace.get(b.placeId)! > 1 ? b : perPlace.get(a.placeId)! > 1 ? a : undefined;
      if (!victim) { warnings.push(`${a.id} / ${b.id}: same claim at two places, both kept (each is the only fact of its place)`); continue; }
      const other = victim === a ? b : a;
      gone.add(victim.id);
      perPlace.set(victim.placeId, perPlace.get(victim.placeId)! - 1);
      const src = candidates.find(c => c.id === victim.id);
      dropped.push({ id: victim.id, file: src?.file, placeName: src?.placeName, reason: `duplicate of ${other.id} (same claim told at another place; this place keeps ${perPlace.get(victim.placeId)} other fact(s))` });
    }
  }

  const facts = kept.map(k => k.fact).filter(f => !gone.has(f.id)).sort((a, b) => a.id.localeCompare(b.id));
  const used = new Set(facts.map(f => f.placeId));
  const placeList = [...places.values()].filter(p => used.has(p.id)).sort((a, b) => a.id.localeCompare(b.id));
  const sources = [...new Set([...facts.map(f => f.sourceUrl), ...extraSources])].sort();
  const count = new Map<string, number>();
  for (const f of facts) count.set(f.placeId, (count.get(f.placeId) ?? 0) + 1);
  return {
    file: { sources, places: placeList, facts },
    dropped,
    warnings,
    candidates: candidates.length,
    resolutions: placeList.map(p => ({
      placeId: p.id, name: p.name, zone: p.zone, pos: p.pos,
      methods: [...meta.get(p.id)!.methods].sort(), placeNames: [...meta.get(p.id)!.placeNames].sort(), facts: count.get(p.id) ?? 0,
    })),
  };
}

// ---------------------------------------------------------------- validation of a FactFile

export function validateFactFile(file: Pick<FactFile, 'places' | 'facts'>, ctx: Pick<ResolveContext, 'zones' | 'classrooms' | 'dorms'>): string[] {
  const out: string[] = [];
  const placeById = new Map<string, FactPlace>();
  const dormIds = new Set(ctx.dorms.dorms.map(d => d.id));
  const roomById = new Map(ctx.classrooms.classrooms.map(c => [c.id, c]));
  for (const p of file.places) {
    if (placeById.has(p.id)) out.push(`place ${p.id}: duplicate id`);
    placeById.set(p.id, p);
    const zone = ctx.zones[p.zone];
    if (!zone) { out.push(`place ${p.id}: unknown zone ${p.zone}`); continue; }
    if (!/^(way|relation|node)\/\d+$/.test(p.id) && !/^place\/[a-z0-9]+(-[a-z0-9]+)*$/.test(p.id)) out.push(`place ${p.id}: bad id`);
    if (!p.name?.trim()) out.push(`place ${p.id}: no name`);
    if (!Array.isArray(p.pos) || p.pos.length !== 2 || !p.pos.every(Number.isFinite) || !inBounds(p.pos, zone.bounds)) out.push(`place ${p.id}: pos outside zone bounds`);
    const ids = new Set(zone.buildings.map(b => b.id));
    if (!p.id.startsWith('place/') && p.buildingId !== p.id) out.push(`place ${p.id}: a building place must carry buildingId = id`);
    if (p.buildingId && !ids.has(p.buildingId)) out.push(`place ${p.id}: buildingId ${p.buildingId} not in ${p.zone}.json`);
    if (p.dormId && !dormIds.has(p.dormId)) out.push(`place ${p.id}: dormId ${p.dormId} not in dorms.json`);
    if (p.classroomId) {
      const room = roomById.get(p.classroomId);
      if (!room) out.push(`place ${p.id}: classroomId ${p.classroomId} not in classrooms.json`);
      else if (room.osmBuildingId !== p.buildingId) out.push(`place ${p.id}: classroom ${room.id} is in ${room.osmBuildingId}, not ${p.buildingId}`);
    }
  }
  const seen = new Set<string>();
  for (const f of file.facts) {
    if (seen.has(f.id)) out.push(`fact ${f.id}: duplicate id`);
    seen.add(f.id);
    if (!placeById.has(f.placeId)) out.push(`fact ${f.id}: placeId ${f.placeId} is not a place`);
    if (!isAllowedSource(f.sourceUrl)) out.push(`fact ${f.id}: sourceUrl not allow-listed`);
    if (!CATEGORIES.includes(f.category)) out.push(`fact ${f.id}: bad category`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.verifiedAt)) out.push(`fact ${f.id}: verifiedAt is not an ISO date`);
    if (f.title.length < LIMITS.titleMin || f.title.length > LIMITS.titleMax) out.push(`fact ${f.id}: title length`);
    if (f.text.length < LIMITS.textMin || f.text.length > LIMITS.textMax) out.push(`fact ${f.id}: text length`);
    if (sentenceCount(f.text) > LIMITS.sentencesMax) out.push(`fact ${f.id}: more than ${LIMITS.sentencesMax} sentences`);
    if ((f.legend || f.category === 'legend') && !LORE_WORDING.test(f.text)) out.push(`fact ${f.id}: legend without lore wording`);
    if (f.category === 'legend' && f.legend !== true) out.push(`fact ${f.id}: category legend without legend flag`);
  }
  for (const p of file.places) if (!file.facts.some(f => f.placeId === p.id)) out.push(`place ${p.id}: no fact`);
  return out;
}

// ---------------------------------------------------------------- coverage gaps

export interface Landmark { key: string; label: string; test: (f: Fact, p: FactPlace) => boolean }
const placeIs = (re: RegExp) => (_f: Fact, p: FactPlace) => re.test(p.name);
/** Landmarks that must have at least one fact (tools/src/facts.test.ts asserts it). */
export const REQUIRED_LANDMARKS: Landmark[] = [
  { key: 'royce', label: 'Royce Hall', test: placeIs(/^Royce Hall$/i) },
  { key: 'powell', label: 'Powell Library', test: placeIs(/^Powell Library/i) },
  { key: 'kerckhoff', label: 'Kerckhoff Hall', test: placeIs(/^Kerckhoff Hall$/i) },
  { key: 'janss-steps', label: 'Janss Steps', test: placeIs(/^Janss Steps$/i) },
  { key: 'bruin-bear', label: 'Bruin Bear', test: placeIs(/^(The )?Bruin Bear$/i) },
  { key: 'pauley', label: 'Pauley Pavilion', test: placeIs(/Pauley Pavilion/i) },
  { key: 'drake', label: 'Drake Stadium', test: placeIs(/Drake Stadium/i) },
  { key: 'inverted-fountain', label: 'Inverted Fountain', test: placeIs(/^Inverted Fountain$/i) },
  { key: 'boelter-3420', label: 'Boelter Hall 3420', test: (_f, p) => p.id === 'place/boelter-3420' || p.classroomId === 'BOELTER-3420' },
  { key: 'rose-bowl', label: 'Rose Bowl', test: (_f, p) => p.zone === 'rosebowl' && /Rose Bowl/i.test(p.name) },
  { key: 'la28-village', label: 'LA 2028 Olympic Village', test: f => /2028/.test(f.text) && /Olympic(?: and Paralympic)? Village/i.test(f.text) },
];

export interface Gaps {
  dormsWithoutFact: { id: string; name: string; inZone: boolean }[];
  classroomBuildingsWithoutFact: { code: string; buildingName: string; classrooms: number; osmBuildingIds: string[] }[];
  landmarksWithoutFact: string[];
  total: { published: number; target: number; short: number };
}
export const TARGET_TOTAL = 80;
export const CLASSROOM_GAP_MIN_ROOMS = 8;

export function computeGaps(file: Pick<FactFile, 'places' | 'facts'>, ctx: Pick<ResolveContext, 'classrooms' | 'dorms'>): Gaps {
  const placeById = new Map(file.places.map(p => [p.id, p]));
  const usedPlaces = file.facts.map(f => placeById.get(f.placeId)).filter((p): p is FactPlace => !!p);
  const dormsWith = new Set(usedPlaces.map(p => p.dormId).filter(Boolean));
  const buildingsWith = new Set(usedPlaces.map(p => p.buildingId).filter(Boolean));
  const byCode = new Map<string, { name: string; n: number; ids: Set<string> }>();
  for (const c of ctx.classrooms.classrooms) {
    const e = byCode.get(c.buildingCode) ?? { name: c.buildingName, n: 0, ids: new Set<string>() };
    e.n++;
    if (c.osmBuildingId) e.ids.add(c.osmBuildingId);
    byCode.set(c.buildingCode, e);
  }
  return {
    dormsWithoutFact: ctx.dorms.dorms.filter(d => !dormsWith.has(d.id)).map(d => ({ id: d.id, name: d.name, inZone: d.inZone })),
    classroomBuildingsWithoutFact: [...byCode]
      .filter(([, e]) => e.n >= CLASSROOM_GAP_MIN_ROOMS && ![...e.ids].some(id => buildingsWith.has(id)))
      .map(([code, e]) => ({ code, buildingName: e.name, classrooms: e.n, osmBuildingIds: [...e.ids].sort() }))
      .sort((a, b) => b.classrooms - a.classrooms || a.code.localeCompare(b.code)),
    landmarksWithoutFact: REQUIRED_LANDMARKS
      .filter(l => !file.facts.some(f => { const p = placeById.get(f.placeId); return !!p && l.test(f, p); }))
      .map(l => l.label),
    total: { published: file.facts.length, target: TARGET_TOTAL, short: Math.max(0, TARGET_TOTAL - file.facts.length) },
  };
}
