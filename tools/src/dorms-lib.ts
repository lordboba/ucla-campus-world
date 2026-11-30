// Pure helpers for the dorms pipeline (no network, no fs): page parsers, room-type builders,
// geo helpers and the DormFile validator shared by dorms.ts and dorms.test.ts.
import * as cheerio from 'cheerio';
import type { Dorm, DormBath, DormFile, DormHousingType, DormRoomType } from '../../shared/types.ts';

export const USER_AGENT = 'campus-map-builder/0.1';
export const ALLOWED_HOSTS = [
  'api.openstreetmap.org', 'registrar.ucla.edu', 'sa.ucla.edu', 'dts.ucla.edu', 'housing.ucla.edu',
  'portal.housing.ucla.edu', 'reslife.ucla.edu', 'newsroom.ucla.edu', 'www.ucla.edu', 'en.wikipedia.org',
];
export const ZONE_ORIGIN = { lat: 34.071, lon: -118.444 };
export const ZONE_BBOX = { minLon: -118.456, maxLon: -118.437, minLat: 34.06, maxLat: 34.079 };

export const isAllowedUrl = (url: string): boolean => {
  try { const u = new URL(url); return u.protocol === 'https:' && ALLOWED_HOSTS.includes(u.hostname); } catch { return false; }
};
/** File name used for a cached raw response under data/raw/dorms/. */
export const cacheKeyForUrl = (url: string): string => url.replace(/^https:\/\//, '').replace(/[^A-Za-z0-9.-]/g, '_');
export const slug = (s: string): string => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const norm = (s: string): string => s.replace(/[ ​]/g, ' ').replace(/\s+/g, ' ').trim();

const K = Math.cos((ZONE_ORIGIN.lat * Math.PI) / 180) * 111320;
export const toXZ = (lat: number, lon: number): [number, number] => [(lon - ZONE_ORIGIN.lon) * K, -(lat - ZONE_ORIGIN.lat) * 110540];
export const toLatLon = (x: number, z: number): { lat: number; lon: number } => ({
  lat: +(ZONE_ORIGIN.lat - z / 110540).toFixed(6), lon: +(ZONE_ORIGIN.lon + x / K).toFixed(6),
});
export const inZoneBBox = (lat: number, lon: number): boolean =>
  lon >= ZONE_BBOX.minLon && lon <= ZONE_BBOX.maxLon && lat >= ZONE_BBOX.minLat && lat <= ZONE_BBOX.maxLat;

/** Visible text of the page body (main content when present), whitespace-normalised. */
export function pageText(html: string): string {
  const $ = cheerio.load(html);
  $('script,style,noscript').remove();
  const main = $('main').length ? $('main') : $('body');
  return norm(main.text());
}

// ---------------------------------------------------------------- building list tables
export interface ListedBuilding { building: string; address: string; category: string }
/** Parses the "Building | Address | Category" table of /OCH-Buildings and /university-owned-housing. */
export function parseBuildingTable(html: string): ListedBuilding[] {
  const $ = cheerio.load(html);
  const out: ListedBuilding[] = [];
  $('main table tr').each((_, tr) => {
    const cells = $(tr).find('td,th').map((_, c) => norm($(c).text())).get();
    if (cells.length < 3 || /^building$/i.test(cells[0]) || !cells[0]) return;
    out.push({ building: cells[0], address: cells[1], category: cells[2] });
  });
  return out;
}

// ---------------------------------------------------------------- undergraduate (Hill) rates
export type RateGroupKind = 'classic' | 'deluxe' | 'shared-bath' | 'private-bath' | 'single-pod';
export interface RateGroup {
  kind: RateGroupKind;
  heading: string;            // "Classic Residence Halls - Separate men's and women's community bathrooms per floor/wing"
  buildings: string;          // "(Dykstra, Hedrick, Rieber and Sproul)" without the parentheses
  rooms: { occupancy: number; label: string; url: string }[];
}
const groupKind = (heading: string): RateGroupKind | null =>
  /^classic residence halls/i.test(heading) ? 'classic'
    : /^deluxe residence halls/i.test(heading) ? 'deluxe'
      : /^suites & plazas/i.test(heading) ? 'shared-bath'
        : /^plaza single pods/i.test(heading) ? 'single-pod'
          : /^plazas/i.test(heading) ? 'private-bath' : null;
const occupancyOf = (label: string): number => (/single/i.test(label) ? 1 : /double/i.test(label) ? 2 : /triple/i.test(label) ? 3 : /quad/i.test(label) ? 4 : 0);

/** Parses the on-campus part of the "20xx-20xx Academic Year Rates" index page. */
export function parseRatesIndex(html: string): { groups: RateGroup[]; apartmentRateLinks: { label: string; url: string }[] } {
  const $ = cheerio.load(html);
  const groups: RateGroup[] = [];
  const apartmentRateLinks: { label: string; url: string }[] = [];
  let current: RateGroup | null = null;
  let inApartments = false;
  $('main').find('strong, b, a').each((_, el) => {
    const text = norm($(el).text());
    if (!text) return;
    if (el.tagName === 'a') {
      const href = $(el).attr('href') ?? '';
      if (!/rate/i.test(href)) return;
      const url = new URL(href, 'https://portal.housing.ucla.edu/').toString().replace('https://housing.ucla.edu/', 'https://portal.housing.ucla.edu/');
      if (inApartments) apartmentRateLinks.push({ label: text, url });
      else if (current && occupancyOf(text)) current.rooms.push({ occupancy: occupancyOf(text), label: text.replace(/Rooms$/, 'Room'), url });
      return;
    }
    if (/undergraduate university apartments/i.test(text)) { inApartments = true; current = null; return; }
    const kind = groupKind(text);
    if (kind) { current = { kind, heading: text, buildings: '', rooms: [] }; groups.push(current); return; }
    const m = text.match(/^\((.+)\)$/);
    if (m && current && !current.buildings) current.buildings = m[1];
  });
  return { groups, apartmentRateLinks };
}

/** The building list a single rate page opens with ("Dykstra, Sproul, Hedrick, and Rieber Hall" ...). */
export function rateBuildingsLine(text: string): string {
  const m = text.match(/Rates? (.+?)\s*Contract Rates are per person/i);
  if (!m) return '';
  return norm(m[1].replace(/^(?:[A-Z][a-z]+ \d{1,2}, \d{4})\s*/, ''));
}

// ---------------------------------------------------------------- undergraduate apartments
export interface ApartmentInfo { name: string; address?: string; stories?: number; text: string }
/** Parses /single-undergraduate-university-apartments: one paragraph per complex, introduced by a bold name. */
export function parseUndergradApartments(html: string): ApartmentInfo[] {
  const $ = cheerio.load(html);
  const names = $('main strong, main b').map((_, s) => norm($(s).text())).get().filter(Boolean);
  const text = pageText(html);
  const out: ApartmentInfo[] = [];
  const pos = names.map(n => text.indexOf(n));
  for (let i = 0; i < names.length; i++) {
    if (pos[i] < 0) continue;
    const end = pos.slice(i + 1).find(p => p > pos[i]) ?? text.length;
    const body = norm(text.slice(pos[i] + names[i].length, end));
    const addr = body.match(/located at (\d+ [A-Z][A-Za-z ]*?(?:Avenue|Place|Drive|Boulevard))/);
    const st = body.match(/(\d+)[ -]story/);
    out.push({ name: names[i], address: addr?.[1], stories: st ? +st[1] : undefined, text: body });
  }
  return out;
}

export const APT_CODES: Record<string, string> = {
  GC: 'gayley-court', GH: 'gayley-heights', GR: 'glenrock', GW: 'glenrock-west', LA: 'laurel-apartments', LF: 'landfair',
  LV: 'landfair-vista', LT: 'levering-terrace', PV: 'palo-verde', TN: 'tipuana', WEY: 'weyburn-terrace', WC: 'westwood-chateau', WP: 'westwood-palm',
};
export interface AptUnit { codes: string[]; bedrooms: number; persons: number; loft: boolean; townhouse: boolean; studio: boolean; label: string }
/** Parses the unit-type header cells of a "University Apartment N-bedroom" rate page. */
export function parseAptRateUnits(html: string): AptUnit[] {
  const $ = cheerio.load(html);
  const pageCodes = (pageText(html).match(/\(([A-Z]{2,3})\)/g) ?? []).map(s => s.slice(1, -1)).filter(c => APT_CODES[c]);
  const out: AptUnit[] = [];
  $('main table').first().find('tr').first().find('td,th').each((i, c) => {
    const raw = norm($(c).text());
    if (i === 0 || !raw) return;
    const m = raw.match(/(\d)\s*bd\s*\/\s*(\d)\s*person/i);
    const studio = /^studio/i.test(raw);
    const sm = raw.match(/studio\s*\/\s*(\d)\s*person/i);
    if (!m && !sm) return;
    const paren = raw.match(/\(([^)]*)\)\s*$/)?.[1] ?? '';
    let codes = (paren.match(/\b[A-Z]{2,3}\b/g) ?? []).filter(c => APT_CODES[c]);
    // "3/8 unit ... (GH)" style cells always carry codes; if a cell has none, fall back to a single-building page.
    if (!codes.length && new Set(pageCodes).size === 1) codes = [pageCodes[0]];
    out.push({
      codes, studio, bedrooms: studio ? 0 : +m![1], persons: studio ? +sm![1] : +m![2],
      loft: /loft/i.test(raw), townhouse: /townhouse/i.test(raw),
      label: raw.replace(/\s*-\s*/g, ' - ').replace(/(person)(?=[a-z(])/i, '$1 ').replace(/(loft)(?=[a-z(])/i, '$1 ').replace(/(bedroom|room)(?=\()/gi, '$1 '),
    });
  });
  return out;
}

// ---------------------------------------------------------------- graduate rates
export interface GradUnit { unit: string; tenants: number; inventory?: string }
export interface GradRateTable { title: string; units: GradUnit[] }
/** Parses the per-complex tables of the "Single Graduate Housing Contract Rates" page. */
export function parseGradRates(html: string): GradRateTable[] {
  const $ = cheerio.load(html);
  const out: GradRateTable[] = [];
  $('main table').each((_, t) => {
    const rows = $(t).find('tr').map((_, tr) => [$(tr).find('td,th').map((_, c) => norm($(c).text())).get()]).get() as string[][];
    if (rows.length < 2 || !rows[0][0]) return;
    const head = rows[0];
    const tenantCol = head.findIndex(h => /tenants/i.test(h));
    const invCol = head.findIndex(h => /inventory/i.test(h));
    const units: GradUnit[] = [];
    for (const r of rows.slice(1)) {
      if (!r[0]) continue;
      const tenants = parseInt(r[tenantCol >= 0 ? tenantCol : r.length - 1], 10);
      if (!Number.isFinite(tenants)) continue;
      units.push({ unit: r[0], tenants, inventory: invCol >= 0 ? r[invCol] : undefined });
    }
    if (units.length) out.push({ title: head[0], units });
  });
  return out;
}

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** "Two bedroom/Two bathroom" | "5 bedroom/4 bathroom (room with shared bath)" | "Studio + Den" -> structure. */
export function parseUnitName(unit: string): { bedrooms: number; bathrooms?: number; studio: boolean } {
  const n = (s?: string) => (s ? WORD_NUM[s.toLowerCase()] ?? parseFloat(s) : undefined);
  const studio = /^studio/i.test(unit);
  const bd = unit.match(/(\d+|one|two|three|four|five|six)[ -]bedroom/i);
  const ba = unit.match(/(\d+|one|two|three|four|five|six)(?: and a half)? ?bath/i);
  return { bedrooms: studio ? 0 : n(bd?.[1]) ?? 0, bathrooms: n(ba?.[1]), studio };
}

// ---------------------------------------------------------------- room type builders
const base = (id: string, label: string, occupancy: number, bath: DormBath, layout: DormRoomType['layout'], sourceUrl: string): DormRoomType =>
  ({ id, label, occupancy, bath, layout, floorPlans: [], photos: [], sourceUrl });
const OCC = ['', 'single', 'double', 'triple', 'quad'];

/** Room type for a Hill building from a rate group ("classic" + triple -> classic-triple, communal bath ...). */
export function hillRoomType(kind: RateGroupKind, occupancy: number, housingType: DormHousingType, heading: string, sourceUrl: string): DormRoomType {
  const occ = OCC[occupancy];
  const Occ = occ[0].toUpperCase() + occ.slice(1);
  const bathText = norm(heading.split(' - ')[1] ?? '');
  if (kind === 'classic' || kind === 'deluxe') {
    const rt = base(`${kind}-${occ}`, `${kind === 'classic' ? 'Classic' : 'Deluxe'} Residence Hall ${Occ} Occupancy Room`, occupancy, 'communal', 'room', sourceUrl);
    rt.occupancyScope = 'bedroom';
    rt.notes = bathText;
    return rt;
  }
  if (kind === 'single-pod') {
    const rt = base('plaza-single-pod', 'Plaza Single Pod / Shared Bath', 1, 'shared', 'room', sourceUrl);
    rt.occupancyScope = 'bedroom'; rt.bathSharedByRooms = 5; rt.notes = bathText;
    return rt;
  }
  if (kind === 'private-bath') {
    const rt = base(`plaza-${occ}-private-bath`, `Plaza ${Occ} Room, Private Bath`, occupancy, 'private', 'room', sourceUrl);
    rt.occupancyScope = 'bedroom'; rt.notes = bathText;
    return rt;
  }
  if (housingType === 'suite') {
    const rt = base(`suite-${occ}`, `Suite ${Occ} Room, Shared Bath`, occupancy, 'shared', 'suite', sourceUrl);
    rt.occupancyScope = 'bedroom'; rt.bedrooms = 2; rt.livingRoom = true; rt.bathSharedByRooms = 2;
    rt.notes = `${bathText}. Each suite has a common living room and two rooms that share a bathroom.`;
    return rt;
  }
  const rt = base(`plaza-${occ}-shared-bath`, `Plaza ${Occ} Room, Shared Bath`, occupancy, 'shared', 'room', sourceUrl);
  rt.occupancyScope = 'bedroom'; rt.bathSharedByRooms = 2; rt.notes = bathText;
  return rt;
}

/** Room type for an undergraduate university apartment unit. */
export function aptRoomType(u: AptUnit, sourceUrl: string): DormRoomType {
  const id = u.studio ? `studio-${u.persons}p` : `${u.townhouse ? 'townhouse' : 'apt'}-${u.bedrooms}bd-${u.persons}p${u.loft ? '-loft' : ''}`;
  const label = u.studio ? `Studio / ${u.persons} person unit`
    : `${u.bedrooms}-bedroom ${u.townhouse ? 'townhouse' : 'apartment'}${u.loft ? ' with loft' : ''} / ${u.persons} person`;
  const rt = base(id, label, u.persons, 'shared', 'apartment', sourceUrl);
  rt.occupancyScope = 'unit'; rt.kitchen = true; rt.livingRoom = !u.studio;
  if (!u.studio) rt.bedrooms = u.bedrooms;
  rt.notes = `Published as "${u.label}". Kitchen, living room and bathroom(s) are shared within the apartment.`;
  return rt;
}

/** Room type for a graduate/family apartment unit from the graduate rates table. */
export function gradRoomType(u: GradUnit, sourceUrl: string, prefix = ''): DormRoomType {
  const p = parseUnitName(u.unit);
  const privateBath = u.tenants === 1 || /private bath/i.test(u.unit) || (p.bathrooms != null && p.bedrooms > 0 && p.bathrooms >= p.bedrooms && !/shared bath/i.test(u.unit));
  const rt = base(slug(`${prefix} ${u.unit}`), norm(`${prefix} ${u.unit}`), u.tenants, privateBath ? 'private' : 'shared', 'apartment', sourceUrl);
  rt.occupancyScope = 'unit'; rt.kitchen = true; rt.livingRoom = !p.studio;
  if (!p.studio && p.bedrooms) rt.bedrooms = p.bedrooms;
  rt.notes = `${u.tenants} tenant${u.tenants > 1 ? 's' : ''} per apartment${u.inventory ? `; inventory: ${u.inventory}` : ''}.`;
  return rt;
}

// ---------------------------------------------------------------- OSM helpers
/** id ("way/1" | "relation/2") -> tags for every way/relation in a raw OSM XML document. */
export function indexOsmTags(xml: string, into: Map<string, Record<string, string>> = new Map()): Map<string, Record<string, string>> {
  const re = /<(way|relation) id="(\d+)"[^>]*>([\s\S]*?)<\/\1>/g;
  const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const id = `${m[1]}/${m[2]}`;
    if (into.has(id)) continue;
    const tags: Record<string, string> = {};
    for (const t of m[3].matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)) tags[unescape(t[1])] = unescape(t[2]);
    into.set(id, tags);
  }
  return into;
}

// ---------------------------------------------------------------- validation
const HOUSING_TYPES: DormHousingType[] = ['classic-hall', 'deluxe-hall', 'plaza', 'suite', 'apartment'];
const BATHS: DormBath[] = ['communal', 'shared', 'private'];
const FLOOR_SOURCES = ['ucla-housing', 'ucla', 'wikipedia', 'osm', 'estimate'];
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates a DormFile against the shared contract plus pipeline invariants. Returns human-readable problems. */
export function validateDormFile(file: DormFile, opts: { zoneBuildingIds?: Set<string> } = {}): string[] {
  const errs: string[] = [];
  const e = (s: string) => errs.push(s);
  if (!file || typeof file !== 'object') return ['not an object'];
  if (!isStr(file.generatedAt) || Number.isNaN(Date.parse(file.generatedAt))) e('generatedAt is not an ISO date');
  if (!Array.isArray(file.sources) || !file.sources.length || !file.sources.every(isAllowedUrl)) e('sources must be non-empty allow-listed https URLs');
  if (!Array.isArray(file.dorms) || !file.dorms.length) return [...errs, 'dorms missing'];
  const ids = new Set<string>();
  const claimed = new Map<string, string>();
  for (const d of file.dorms as Dorm[]) {
    const p = `dorm ${d?.id}:`;
    if (!isStr(d.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.id)) e(`${p} bad id`);
    if (ids.has(d.id)) e(`${p} duplicate id`);
    ids.add(d.id);
    if (!isStr(d.name)) e(`${p} name`);
    if (!HOUSING_TYPES.includes(d.housingType)) e(`${p} housingType ${d.housingType}`);
    if (!['undergraduate', 'graduate', 'family', 'mixed'].includes(d.population)) e(`${p} population`);
    if (typeof d.onHill !== 'boolean' || typeof d.inZone !== 'boolean') e(`${p} onHill/inZone must be boolean`);
    if (!Number.isInteger(d.floors) || d.floors < 1) e(`${p} floors`);
    if (!FLOOR_SOURCES.includes(d.floorsSource)) e(`${p} floorsSource`);
    for (const k of ['dining', 'amenities', 'photos', 'sourceUrls', 'osmBuildingIds'] as const)
      if (!Array.isArray(d[k]) || !(d[k] as unknown[]).every(isStr)) e(`${p} ${k} must be string[]`);
    if (!d.sourceUrls?.length) e(`${p} needs >= 1 sourceUrl`);
    for (const u of d.sourceUrls ?? []) if (!isAllowedUrl(u)) e(`${p} sourceUrl not on an allowed host: ${u}`);
    if (!d.location || !isNum(d.location.lat) || !isNum(d.location.lon)) e(`${p} location`);
    else if (d.inZone !== inZoneBBox(d.location.lat, d.location.lon)) e(`${p} inZone does not match location`);
    if (d.capacity != null && (!Number.isInteger(d.capacity) || d.capacity < 1)) e(`${p} capacity`);
    if (d.yearOpened != null && (!Number.isInteger(d.yearOpened) || d.yearOpened < 1900 || d.yearOpened > 2100)) e(`${p} yearOpened`);
    if (d.onHill && !d.inZone) e(`${p} onHill but not inZone`);
    if (d.inZone) {
      if (!d.osmBuildingIds?.length) e(`${p} inZone dorm needs >= 1 osm building id`);
      if (!isStr(d.primaryOsmBuildingId) || !d.osmBuildingIds?.includes(d.primaryOsmBuildingId)) e(`${p} primaryOsmBuildingId must be one of osmBuildingIds`);
    } else if (d.osmBuildingIds?.length) e(`${p} off-zone dorm must not list zone building ids`);
    for (const id of d.osmBuildingIds ?? []) {
      if (!/^(way|relation)\/\d+(#\d+)?$/.test(id)) e(`${p} bad osm id ${id}`);
      if (claimed.has(id)) e(`${p} osm building ${id} already claimed by ${claimed.get(id)}`);
      claimed.set(id, d.id);
      if (opts.zoneBuildingIds && !opts.zoneBuildingIds.has(id)) e(`${p} osm building ${id} not in zone`);
    }
    if (!Array.isArray(d.roomTypes) || !d.roomTypes.length) { e(`${p} needs >= 1 roomType`); continue; }
    const rtIds = new Set<string>();
    for (const r of d.roomTypes) {
      const q = `${p} roomType ${r?.id}:`;
      if (!isStr(r.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.id)) e(`${q} bad id`);
      if (rtIds.has(r.id)) e(`${q} duplicate`);
      rtIds.add(r.id);
      if (!isStr(r.label)) e(`${q} label`);
      if (!Number.isInteger(r.occupancy) || r.occupancy < 1 || r.occupancy > 12) e(`${q} occupancy`);
      if (!BATHS.includes(r.bath)) e(`${q} bath`);
      if (!['room', 'suite', 'apartment'].includes(r.layout)) e(`${q} layout`);
      if (!Array.isArray(r.floorPlans) || !Array.isArray(r.photos)) e(`${q} floorPlans/photos must be arrays`);
      if (!isStr(r.sourceUrl) || !isAllowedUrl(r.sourceUrl)) e(`${q} sourceUrl`);
      if (r.dimensionsFt && !(r.dimensionsFt.width > 0 && r.dimensionsFt.length > 0)) e(`${q} dimensionsFt`);
      if (r.areaSqFt != null && !(r.areaSqFt > 0)) e(`${q} areaSqFt`);
      if (r.areaSqFtRange && !(r.areaSqFtRange[0] > 0 && r.areaSqFtRange[1] >= r.areaSqFtRange[0])) e(`${q} areaSqFtRange`);
      if ((r.photos?.length ?? 0) > 4) e(`${q} more than 4 photos`);
      // housing type <-> room type consistency
      if ((d.housingType === 'classic-hall' || d.housingType === 'deluxe-hall') && (r.bath !== 'communal' || r.layout !== 'room')) e(`${q} halls have communal baths and plain rooms`);
      if (d.housingType === 'plaza' && (r.bath === 'communal' || r.layout !== 'room')) e(`${q} plaza rooms have private or shared baths`);
      if (d.housingType === 'suite' && (r.layout !== 'suite' || r.bath !== 'shared' || r.livingRoom !== true)) e(`${q} suites share a bath and have a living room`);
      if (d.housingType === 'apartment' && (r.layout !== 'apartment' || r.kitchen !== true || r.bath === 'communal')) e(`${q} apartments have kitchens`);
    }
    if ((d.photos?.length ?? 0) > 3) e(`${p} more than 3 building photos`);
  }
  return errs;
}
