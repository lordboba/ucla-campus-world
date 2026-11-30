// Pure helpers for the classroom pipeline (no I/O) - unit tested in classrooms.test.ts.

// ---------------------------------------------------------------- HTML entities / embedded JSON

const NAMED_ENTITIES: Record<string, string> = {
  quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ',
};

/** Decode the HTML entities that can occur inside an attribute value. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

export interface OptionEntry { text: string; value: string; }

/**
 * Extract the entity-encoded JSON array held in the `options="..."` attribute of the element
 * with the given id, e.g.
 *   <iwe-autocomplete id="classroom_autocomplete" ... options="[{&quot;text&quot;:&quot;HAINES   39&quot;,...}]">
 */
export function extractOptionsJson(html: string, elementId: string): OptionEntry[] {
  const idAt = html.indexOf(`id="${elementId}"`);
  if (idAt < 0) throw new Error(`element #${elementId} not found`);
  const tagEnd = html.indexOf('>', idAt);
  const optAt = html.indexOf('options="', idAt);
  if (optAt < 0 || (tagEnd >= 0 && optAt > tagEnd)) throw new Error(`#${elementId} has no options attribute`);
  const start = optAt + 'options="'.length;
  const end = html.indexOf('"', start); // raw quotes are entity-encoded inside the attribute
  if (end < 0) throw new Error('unterminated options attribute');
  const parsed: unknown = JSON.parse(decodeEntities(html.slice(start, end)));
  if (!Array.isArray(parsed)) throw new Error('options is not an array');
  return parsed.filter((e): e is OptionEntry => !!e && typeof e.text === 'string' && typeof e.value === 'string');
}

export interface GridRoom { buildingCode: string; room: string; }

/**
 * Parse one Schedule-of-Classes classroom entry.
 * value is fixed width: 8-char building code, '|', 2-char letter prefix, 5-digit zero padded
 * number, 2-char suffix:  "HAINES  |  00039  " -> HAINES / 39 ; "BUNCHE  | A00152  " -> A152 ;
 * "WGYOUNG |CS00076  " -> CS76 ; "BUNCHE  |  01209B " -> 1209B ; "FAC CTR |  00000SE" -> 0SE.
 */
export function parseGridEntry(e: OptionEntry): GridRoom | null {
  const bar = e.value.indexOf('|');
  if (bar < 0) return null;
  const buildingCode = e.value.slice(0, bar).trim().replace(/\s+/g, ' ').toUpperCase();
  const rest = e.value.slice(bar + 1);
  const m = /^\s*([A-Za-z]*)\s*(\d+)\s*([A-Za-z]*)\s*$/.exec(rest);
  if (!buildingCode) return null;
  let room: string;
  if (m) {
    room = `${m[1]}${String(parseInt(m[2], 10))}${m[3]}`.toUpperCase();
  } else {
    room = rest.trim().toUpperCase();
    if (!room) return null;
  }
  return { buildingCode, room };
}

// ---------------------------------------------------------------- ids

/** Room as displayed: upper case, no spaces or dashes ("cs 24" -> "CS24", "1209b" -> "1209B"). */
export function normalizeRoom(room: string): string {
  return room.toUpperCase().replace(/[\s\-_.]+/g, '');
}

/** Classroom id: `${buildingCode}-${room}` upper-cased with spaces removed, e.g. "PUBAFF-1222". */
export function makeClassroomId(buildingCode: string, room: string): string {
  return `${buildingCode.toUpperCase().replace(/\s+/g, '')}-${normalizeRoom(room)}`;
}

// ---------------------------------------------------------------- floor derivation

/** Buildings whose leading room letter names a wing/building (Anderson complex etc.), not a basement level. */
export const WING_LETTER_BUILDINGS = new Set([
  'ANDERSON', 'CORNELL', 'ENTRPNR', 'GOLD', 'COLLINS', 'KORN', 'ROSNFLD', 'DE NEVE', 'CNYN PT',
]);

/**
 * Health-sciences style numbering "<floor><corridor>-<room>" (e.g. CHS 13-105 = floor 1, corridor 3):
 * for these buildings the floor is the FIRST digit of a 5-digit number.
 */
export const CORRIDOR_BUILDINGS = new Set([
  'HLTHSCI', 'PUB HLT', 'DENT', 'SEMEL', 'FACTOR', 'NEUROSC', 'REED', 'MACDNLD', 'GONDA', 'BRI', 'MDCC',
  'ENGR IV', 'ENGR V', 'ENGR VI', 'YRL', // 14-118 / 11360 style: first digit is the floor
]);

function floorFromDigits(digits: string, corridor: boolean): number {
  const d = digits.replace(/^0+/, '');
  if (d.length <= 2) return 0;                 // "39", "78", "0" -> ground / basement level (0)
  if (d.length === 3) return parseInt(d[0], 10); // 1xx -> 1, 362 -> 3
  if (corridor && d.length >= 5) return parseInt(d[0], 10);
  const f = parseInt(d.slice(0, d.length - 3), 10); // 3400 -> 3, 10383 -> 10
  return f > 20 ? parseInt(d[0], 10) : f;
}

/**
 * Best-effort floor from a room number.
 *  - plain digits: 1-2 digits => 0; 3 digits => first digit; 4+ digits => digits before the last three
 *    (3400 -> 3, 10383 -> 10); health-sciences corridor buildings use the first digit of 5 digits.
 *  - single leading A/B/C (A51, B425, A2125): UCLA basement levels: A => 0, B => -1, C => -2
 *    (floor 1 is the first numbered floor) - except in WING_LETTER_BUILDINGS where the letter is a
 *    wing and the floor comes from the digits (GOLD B313 -> 3).
 *  - any other letter prefix (CS76, P115, OH470, G304, ...): floor from the digits when there are
 *    3+ of them, else 1 (the Court of Sciences halls are entered at court level).
 *  - named spaces without a real number ("0SE", "0AU", ...) => 1.
 * Trailing letters (1209B) are ignored.
 */
export function deriveFloor(room: string, buildingCode = ''): number {
  const r = normalizeRoom(room);
  const code = buildingCode.toUpperCase().replace(/\s+/g, ' ').trim();
  const m = /^([A-Z]*)(\d+)([A-Z]*)$/.exec(r);
  if (!m) return 1;
  const [, prefix, digits, suffix] = m;
  const corridor = CORRIDOR_BUILDINGS.has(code);
  if (!prefix) {
    if (/^0+$/.test(digits)) return suffix ? 1 : 0;
    return floorFromDigits(digits, corridor);
  }
  if (/^0+$/.test(digits)) return 1;
  if (prefix.length === 1 && 'ABC'.includes(prefix) && !WING_LETTER_BUILDINGS.has(code)) {
    return prefix === 'A' ? 0 : 65 - prefix.charCodeAt(0);
  }
  return digits.replace(/^0+/, '').length >= 3 ? floorFromDigits(digits, false) : 1;
}

// ---------------------------------------------------------------- building codes

/**
 * Registrar codes that are a second listing of rooms of the same physical building -> the code that is kept
 * (rooms with the same number become one classroom).
 */
export const CODE_MERGE: Record<string, string> = {
  HUMANTS: 'KAPLAN', // Humanities Building was renamed Kaplan Hall; same rooms listed twice
  // Orthopaedic Hospital Research Center is the Biomedical Sciences Research Building (OSM has one outline,
  // way/422876610, named after the former); every OHRC room number (301, 383, 401, 501) is also listed under BIO SCI
  OHRC: 'BIO SCI',
  // Korn Convocation Hall is a room-sized building:part of Entrepreneurs Hall (OSM way/1152240365 inside
  // way/185081403); its only room (C314) is listed under both codes
  KORN: 'ENTRPNR',
};

/**
 * Single rooms listed under two codes (classroom id of the duplicate -> the listing that is kept). Unlike
 * CODE_MERGE the rest of the duplicate's code stays: FRANZ keeps its own rooms.
 */
export const ROOM_MERGE: Record<string, { code: string; room: string }> = {
  // The registrar still files the psychology tower's rooms on floors 6-8 under FRANZ; the tower is Pritzker Hall
  // (data/classroom-overrides.json rooms[] rule) and room 8581 is listed under BOTH codes: one room, one door.
  'FRANZ-8581': { code: 'PRITZKER', room: '8581' },
};

/** The listing a (code, room) pair of any source is stored under, after CODE_MERGE and ROOM_MERGE. */
export function canonicalRoom(codeIn: string, room: string): { code: string; room: string; id: string } {
  const code = CODE_MERGE[codeIn] ?? codeIn;
  const id = makeClassroomId(code, room);
  const m = ROOM_MERGE[id];
  return m ? { code: m.code, room: m.room, id: makeClassroomId(m.code, m.room) } : { code, room, id };
}

/** Names for codes that appear in the SOC room list but not in the registrar building list. */
export const EXTRA_BUILDING_NAMES: Record<string, string> = {
  'E MLNTZ': 'East Melnitz Hall',
  'FAC CTR': 'Faculty Center',
  HITCH: 'Hitch Residential Suites',
  JSEI: 'Jules Stein Eye Institute',
  'MP 200': 'Medical Plaza 200',
  'MP 300': 'Medical Plaza 300',
  STRTHMR: 'Strathmore Building',
  HUMANTS: 'Kaplan Hall',
};

/** Not physical rooms. */
export const SKIP_CODES = new Set(['ONLINE', 'NO FAC', 'OFF CAM']);

/** dts.ucla.edu /classroom/<slug>-<room> building slugs -> registrar code. */
export const DTS_SLUG_TO_CODE: Record<string, string> = {
  boelter: 'BOELTER', broad: 'BROAD', bunche: 'BUNCHE', dodd: 'DODD', fowler: 'FOWLER', franz: 'FRANZ',
  geology: 'GEOLOGY', haines: 'HAINES', kaplan: 'KAPLAN', kaufman: 'KAUFMAN', 'kinsey-pavilion': 'KNSY PV',
  'la-kretz': 'LAKRETZ', 'mathematical-sciences': 'MS', moore: 'MOORE', perloff: 'PERLOFF',
  'physics-astronomy': 'PAB', 'public-affairs': 'PUB AFF', rolfe: 'ROLFE', royce: 'ROYCE',
  slichter: 'SLICHTR', 'wg-young': 'WGYOUNG', young: 'WGYOUNG', humanities: 'KAPLAN',
};

/** Split "/classroom/wg-young-cs-24" style slugs: longest known building prefix wins. */
export function parseDtsSlug(slug: string): GridRoom | null {
  const s = slug.toLowerCase().replace(/^.*\/classroom\//, '').replace(/[/?#].*$/, '');
  const keys = Object.keys(DTS_SLUG_TO_CODE).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (s.startsWith(k + '-') && s.length > k.length + 1) {
      return { buildingCode: DTS_SLUG_TO_CODE[k], room: normalizeRoom(s.slice(k.length + 1)) };
    }
  }
  return null;
}

/** Lower-case, strip accents/punctuation, collapse whitespace. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Display names used by the general-assignment inventory that differ from the building list. */
export const GA_NAME_TO_CODE: Record<string, string> = {
  'kinsey pavilion': 'KNSY PV',
  'fowler museum': 'FOWLER',
  slichter: 'SLICHTR',
  'kaplan hall': 'KAPLAN',
  'young hall': 'WGYOUNG',
};

/**
 * Split a general-assignment "Room Name" cell ("Boelter Hall 2444", "Young Hall CS24",
 * "Mathematical Sciences 3915A") into building code + room, using the registrar building list.
 */
export function parseGaRoomName(cell: string, nameToCode: Map<string, string>): GridRoom | null {
  const m = /^(.*\S)\s+(\S+)$/.exec(cell.replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const key = normalizeName(m[1]);
  const code = GA_NAME_TO_CODE[key] ?? nameToCode.get(key);
  if (!code) return null;
  return { buildingCode: code, room: normalizeRoom(m[2]) };
}

/** Registrar name without "(formerly ...)" notes. */
export function cleanBuildingName(name: string): string {
  return name.replace(/\s*\((formerly|Administration)[^)]*\)/gi, '').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- OSM matching

/** One entry of data/buildings-index.json (see IndexEntry in osm-build.ts). */
export interface IndexBuilding {
  id: string; name: string; altNames?: string[]; centroid?: unknown; levels?: number;
  poiNames?: string[];        // research/department POI nodes inside the footprint
  addr?: string | string[];   // "<housenumber> <street>": exact match only, never beats a name
  part?: boolean;             // named building:part
  partOf?: string;            // id of the outline that contains the part: rooms are placed THERE (a part has no door)
}

/**
 * Extra OSM-side names to try per registrar code (besides the registrar name itself).
 * First hit wins, so list the most specific name first.
 */
export const OSM_ALIASES: Record<string, string[]> = {
  '700 WWP': ['700 Westwood Plaza'],
  // the registrar's ANDERSON is the 2020 building "Marion Anderson Hall" (all its rooms are G-prefixed; A-E are
  // Collins, Gold, Entrepreneurs, Cornell, Rosenfeld with their own codes) - OSM maps it as a named building:part.
  // No fallback to another Anderson building: an approximate match is worse than a visible miss.
  ANDERSON: ['Marion Anderson Hall'],
  AU: ['Ackerman Union', 'Ackerman Student Union'],
  'BIO SCI': ['Biomedical Sciences Research Building', 'BSRB', 'Orthopaedic Hospital Research Center', 'Orthopedic Hospital Research Center'],
  BOTANY: ['Botany Building', 'Botany'],
  BRADLEY: ['Bradley Hall', 'Tom Bradley International Hall', 'Bradley International Hall'],
  BRI: ['Brain Research Institute', 'Gonda (Goldschmied) Neuroscience and Genetics Research Center'],
  BROAD: ['Broad Art Center', 'Eli and Edythe Broad Art Center', 'Edythe L. and Eli Broad Art Center'],
  CAMPBEL: ['Campbell Hall'],
  CARNESL: ['Carnesale Commons'],
  CLARK: ['William Andrews Clark Memorial Library', 'Clark Library'],
  CNSI: ['California NanoSystems Institute', 'CNSI'],
  COLLINS: ['Collins Center for Executive Education', 'Collins Center', 'James A. Collins Center for Executive Education'],
  CORNELL: ['Cornell Hall', 'Clark and B.J. Cornell Hall'],
  'CNYN PT': ['Canyon Point'],
  'DE NEVE': ['De Neve Plaza Commons Building', 'De Neve Commons Building', 'De Neve Commons', 'De Neve Plaza', 'De Neve Plaza Commons'],
  DENT: ['School of Dentistry', 'UCLA School of Dentistry', 'Dentistry', 'Dental Clinics'],
  'E MLNTZ': ['East Melnitz Hall', 'Melnitz East', 'East Melnitz', 'Melnitz Hall East', 'Melnitz Hall'],
  'ENGR IV': ['Engineering IV', 'Engineering 4', 'Engineering IV Building'],
  'ENGR V': ['Engineering V', 'Engineering 5', 'Engineering V Building'],
  'ENGR VI': ['Engineering VI', 'Engineering 6', 'Engineering VI Building'],
  ENTRPNR: ['Entrepreneurs Hall'],
  FACTOR: ['Factor Health Sciences Building', 'Louis Factor Health Sciences Building', 'Factor Building', 'School of Nursing'],
  'FAC CTR': ['Faculty Center', 'UCLA Faculty Center'],
  FERNALD: ['Fernald Center', 'Fernald Child Study Center'],
  FOWLER: ['Fowler Museum at UCLA', 'Fowler Museum', 'Fowler Museum of Cultural History', 'Fowler Building'],
  GEFFENHL: ['Geffen Hall'],
  GEOLOGY: ['Geology Building', 'Geology'],
  GOLD: ['Gold Hall'],
  GOLDBERG: ['Wendy and Leonard Goldberg Medical Building', 'Goldberg Medical Building', '300 Medical Plaza', 'Medical Plaza 300'],
  GONDA: ['Gonda (Goldschmied) Neuroscience and Genetics Research Center', 'Gonda Center', 'Gonda Neuroscience and Genetics Research Center', 'Gonda Research Center', 'Gonda Building'],
  GSEIS: ['Graduate School of Education and Information Studies Building', 'GSE&IS Building', 'GSEIS Building', 'GSEIS', 'Education and Information Studies Building'],
  HITCH: ['Hitch Residential Suites', 'Hitch Suites', 'Hitch Commons'],
  HLTHSCI: ['Center for the Health Sciences', 'Center for Health Sciences', 'CHS', 'David Geffen School of Medicine', 'UCLA Center for Health Sciences'],
  JSEI: ['Jules Stein Eye Institute', 'Stein Eye Institute', 'UCLA Stein Eye Institute', 'Jules Stein Building'],
  JWEST: ['James West Alumni Center', 'West Alumni Center', 'James E. West Alumni Center'],
  KAPLAN: ['Kaplan Hall', 'Renee and David Kaplan Hall', 'Humanities Building'],
  KAUFMAN: ['Kaufman Hall', 'Glorya Kaufman Hall'],
  KH: ['Kerckhoff Hall'],
  'KNSY PV': ['Kinsey Science Teaching Pavilion', 'Kinsey Pavilion', 'Kinsey Teaching Pavilion'],
  KORN: ['Korn Convocation Hall', 'Korn Hall'],
  LAKRETZ: ['La Kretz Hall'],
  LAW: ['Law Building', 'School of Law', 'UCLA School of Law', 'Law School', 'Hugh and Hazel Darling Law Library'],
  LKGP: ['La Kretz Garden Pavilion', 'La Kretz Garden Pavillion', 'Mildred E. Mathias Botanical Garden'],
  LS: ['Life Sciences', 'Life Sciences Building', 'Life Science Building'],
  LUVALLE: ['Lu Valle Commons', 'LuValle Commons'],
  MACDNLD: ['MacDonald Medical Research Laboratories', 'MacDonald Research Laboratories', 'MRL', 'Macdonald Medical Research Laboratory'],
  MACGOWN: ['Macgowan Hall'],
  'MCGWN E': ['Macgowan Hall East', 'Macgowan East', 'East Macgowan', 'Macgowan Hall'],
  MDCC: ["Marion Davies Children's Center", "Marion Davies Children's Clinic"],
  MELNITZ: ['Melnitz Hall'],
  MNOUKIAN: ['Vatche and Tamar Manoukian Medical Building', 'Manoukian Medical Building', '100 Medical Plaza', 'Medical Plaza 100', '100 UCLA Medical Plaza'],
  'MOL SCI': ['Molecular Sciences Building', 'Molecular Sciences'],
  'MP 200': ['200 Medical Plaza', 'Medical Plaza 200', '200 UCLA Medical Plaza', 'Peter Morton Medical Building', 'Morton Medical Building'],
  'MP 300': ['300 Medical Plaza', 'Medical Plaza 300', '300 UCLA Medical Plaza', 'Wendy and Leonard Goldberg Medical Building', 'Goldberg Medical Building'],
  MORTON: ['Morton Medical Building', 'Peter Morton Medical Building', '200 Medical Plaza'],
  MS: ['Mathematical Sciences', 'Mathematical Sciences Building', 'Math Sciences Building', 'Math Sciences'],
  MURPHY: ['Murphy Hall'],
  NEUROSC: ['Neuroscience Research Building', 'NRB'],
  NWAUD: ['Northwest Campus Auditorium', 'Northwest Auditorium'],
  OHRC: ['Orthopaedic Hospital Research Center', 'Orthopedic Hospital Research Center'],
  OSTIN: ['Ostin Music Center', 'Evelyn and Mo Ostin Music Center'],
  PAB: ['Physics and Astronomy Building', 'Physics & Astronomy Building', 'PAB'],
  PORTOLA: ['Portola Plaza Building'],
  POWELL: ['Powell Library Building', 'Powell Library'],
  PRITZKER: ['Pritzker Hall', 'Psychology Tower', 'Franz Hall Tower'],
  'PUB AFF': ['Public Affairs Building', 'Luskin School of Public Affairs', 'Meyer and Renee Luskin School of Public Affairs', 'School of Public Affairs Building'],
  'PUB HLT': ['School of Public Health', 'Fielding School of Public Health', 'Public Health', 'UCLA Fielding School of Public Health', 'Jonathan and Karin Fielding School of Public Health'],
  PVUB: ['Ueberroth Building', 'Peter V. Ueberroth Building'],
  REED: ['Reed Neurological Research Center', 'Reed Neurological Research Institute'],
  ROSNFLD: ['Eugene and Maxine Rosenfeld Library', 'Rosenfeld Library', 'Rosenfeld Management Library'],
  SAC: ['Student Activities Center'],
  SCULPT: ['Franklin D. Murphy Sculpture Garden', 'Sculpture Garden'],
  SEMEL: ['Semel Institute for Neuroscience and Human Behavior', 'Semel Institute', 'Jane and Terry Semel Institute for Neuroscience and Human Behavior', 'Neuropsychiatric Institute'],
  SLICHTR: ['Slichter Hall'],
  SMB: ['Schoenberg Music Building', 'Schoenberg Hall', 'Schoenberg'],
  STRTHMR: ['Strathmore Building'],
  TERASKI: ['Terasaki Life Sciences Building', 'Terasaki Building'],
  UES: ['UCLA Lab School', 'University Elementary School', 'Lab School'],
  WASSRMN: ['Wasserman Building', 'Edie and Lew Wasserman Building', 'Edie & Lew Wasserman Building'],
  WGYOUNG: ['Young Hall', 'William G. Young Hall'],
  WOODEN: ['Wooden Recreation and Sports Center', 'John Wooden Center', 'Wooden Center', 'John R. Wooden Recreation and Sports Center'],
  YRL: ['Young Research Library', 'Charles E. Young Research Library'],
};

/** Per-room overrides: rooms scheduled under one code that physically sit in another OSM building. */
export const ROOM_OSM_ALIASES: Record<string, string[]> = {
  'WGYOUNG-CS24': ['Court of Sciences Student Center', 'Court of Sciences', 'Young Hall'],
  'WGYOUNG-CS50': ['Court of Sciences Student Center', 'Court of Sciences', 'Young Hall'],
  'WGYOUNG-CS76': ['Court of Sciences Student Center', 'Court of Sciences', 'Young Hall'],
};

const GENERIC_WORDS = new Set(['hall', 'building', 'center', 'centre', 'the', 'of', 'at', 'ucla', 'and', 'for', 'school', 'library']);

function significantTokens(norm: string): string[] {
  return norm.split(' ').filter((t) => t && !GENERIC_WORDS.has(t));
}

/** Street-address normalisation: "700 Westwood Plz." == "700 westwood plaza". */
export function normalizeAddress(addr: string): string {
  const ABBR: Record<string, string> = { plz: 'plaza', ave: 'avenue', av: 'avenue', dr: 'drive', blvd: 'boulevard', st: 'street', rd: 'road', e: 'east', w: 'west', n: 'north', s: 'south' };
  return normalizeName(addr).split(' ').map((t) => ABBR[t] ?? t).join(' ');
}

/** How a code was matched: which kind of OSM evidence and the string that matched. */
export type MatchVia = 'name' | 'alt-name' | 'part-name' | 'poi-node' | 'address' | 'core-name' | 'tokens';
/** `id` is the building the rooms go to; for a named building:part that is its outline (`part` = the part's id). */
export interface MatchExplanation { id: string; via: MatchVia; matched: string; part?: string }
export interface BuildingMatcher {
  match(code: string, registrarName: string, classroomId?: string): string | undefined;
  explain(code: string, registrarName: string, classroomId?: string): MatchExplanation | undefined;
}

/**
 * Matching strategy, in order, for each candidate name (room override, alias table, registrar name):
 *  1. exact normalised equality with an index building's
 *       a. name, b. alt names (alt_name / short_name / old_name / ref / official_name ...),
 *       c. the name of a named building:part ("Marion Anderson Hall") - the result is the OUTLINE that contains
 *          the part (index `partOf`, e.g. "Parking 5"), because only outlines have doors and can be entered,
 *       d. the name of a research/department POI node inside the footprint ("Geology", "Slichter Hall"),
 *       e. the "<housenumber> <street>" address ("700 Westwood Plaza");
 *     evidence kinds are tried in that order over ALL candidates, so a real building name always beats
 *     another building's alias, POI or address;
 *  2. equality after dropping generic words ("hall", "building", "ucla", ...), names and alt names only;
 * then, only for the registrar name / first alias:
 *  3. the candidate's significant tokens are a subset of exactly one index building's tokens (or the
 *     shortest such building name), requiring at least one token of 4+ letters.
 * Multipolygons with several outer rings appear as "relation/1", "relation/1#1", ...: the plain id (largest
 * ring) is registered first and therefore wins - deterministic, not arbitrary.
 */
export function createBuildingMatcher(indexIn: IndexBuilding[]): BuildingMatcher {
  const index = indexIn.filter((b) => !b.id.includes('#')).concat(indexIn.filter((b) => b.id.includes('#')));
  const whole = index.filter((b) => !b.part);
  const parts = index.filter((b) => b.part);
  const exact: [MatchVia, Map<string, string>][] = [
    ['name', new Map()], ['alt-name', new Map()], ['part-name', new Map()], ['poi-node', new Map()], ['address', new Map()],
  ];
  const put = (via: MatchVia, key: string, id: string) => {
    const m = exact.find((e) => e[0] === via)![1];
    if (key && !m.has(key)) m.set(key, id);
  };
  const core = new Map<string, string>();
  const tokenSets: { id: string; tokens: Set<string>; size: number }[] = [];
  const registerCore = (id: string, n: string) => {
    const toks = significantTokens(normalizeName(n));
    const c = toks.join(' ');
    if (c && !core.has(c)) core.set(c, id);
    if (toks.length) tokenSets.push({ id, tokens: new Set(toks), size: toks.length });
  };
  // primary names are registered before any altName so that a real name always beats another building's alias
  for (const b of whole) if (b.name) { put('name', normalizeName(b.name), b.id); }
  for (const b of whole) for (const n of b.altNames ?? []) put('alt-name', normalizeName(n), b.id);
  for (const b of parts) for (const n of [b.name, ...(b.altNames ?? [])]) if (n) put('part-name', normalizeName(n), b.id);
  for (const b of whole) for (const n of b.poiNames ?? []) put('poi-node', normalizeName(n), b.id);
  for (const b of whole) for (const a of ([] as string[]).concat(b.addr ?? [])) put('address', normalizeAddress(a), b.id);
  for (const b of whole) if (b.name) registerCore(b.id, b.name);
  for (const b of whole) for (const n of b.altNames ?? []) registerCore(b.id, n);
  const hostOfPart = new Map(parts.filter((b) => b.partOf).map((b) => [b.id, b.partOf!]));

  const cache = new Map<string, MatchExplanation | undefined>();
  const lookup = (code: string, registrarName: string, classroomId?: string): MatchExplanation | undefined => {
    const override = classroomId ? ROOM_OSM_ALIASES[classroomId] : undefined;
    const base = [...(OSM_ALIASES[code] ?? []), cleanBuildingName(registrarName)].filter(Boolean);
    const candidates = [...(override ?? []), ...base];
    for (const [via, map] of exact) {
      for (const c of candidates) {
        const hit = map.get(via === 'address' ? normalizeAddress(c) : normalizeName(c));
        if (!hit) continue;
        const host = via === 'part-name' ? hostOfPart.get(hit) : undefined;
        return host ? { id: host, via, matched: c, part: hit } : { id: hit, via, matched: c };
      }
    }
    for (const c of candidates) {
      const k = significantTokens(normalizeName(c)).join(' ');
      const hit = k ? core.get(k) : undefined;
      if (hit) return { id: hit, via: 'core-name', matched: c };
    }
    for (const c of base.slice(0, 1).concat(cleanBuildingName(registrarName))) {
      const toks = significantTokens(normalizeName(c));
      if (!toks.length || !toks.some((t) => t.length >= 4)) continue;
      const hits = tokenSets.filter((s) => toks.every((t) => s.tokens.has(t)));
      if (hits.length) {
        hits.sort((a, b) => a.size - b.size);
        return { id: hits[0].id, via: 'tokens', matched: c };
      }
    }
    return undefined;
  };
  const explain = (code: string, registrarName: string, classroomId?: string) => {
    const key = classroomId && ROOM_OSM_ALIASES[classroomId] ? `room:${classroomId}` : `code:${code}`;
    if (!cache.has(key)) cache.set(key, lookup(code, registrarName, classroomId));
    return cache.get(key);
  };
  return { explain, match: (code, registrarName, classroomId) => explain(code, registrarName, classroomId)?.id };
}

// ---------------------------------------------------------------- placement (overrides + matcher)

/** The parts of data/classroom-overrides.json the placement needs (see overrides.ts). */
export interface PlacementOverrides {
  codes: Record<string, { osmId?: string; offCampus?: unknown; method: string }>;
  rooms: { code: string; minFloor?: number; maxFloor?: number; osmId: string; method: string }[];
}
export interface Placement { osmBuildingId?: string; offCampusId?: string; method: string; matched?: string; /** id of the named building:part the name matched (the room is placed in its outline) */ part?: string }

/** Id of the OffCampusSite for a registrar code. */
export function offCampusId(code: string): string {
  return `offcampus/${code.toUpperCase().replace(/\s+/g, '')}`;
}

/**
 * Where a classroom is, most specific rule first:
 *  1. rooms[] rule of the override table (code + derived floor range)   -> "override:room (<method>)"
 *  2. per-room alias (ROOM_OSM_ALIASES, resolved by the matcher)
 *  3. codes.<CODE> row of the override table (OSM id or off-campus site) -> "override:code (<method>)"
 *  4. the generic matcher                                               -> "osm:<via>"
 * Returns undefined when nothing places the room (the coverage test then fails).
 */
export function resolvePlacement(
  c: { id: string; buildingCode: string; buildingName: string; floor: number },
  matcher: BuildingMatcher, overrides: PlacementOverrides,
): Placement | undefined {
  for (const r of overrides.rooms) {
    if (r.code !== c.buildingCode) continue;
    if ((r.minFloor == null || c.floor >= r.minFloor) && (r.maxFloor == null || c.floor <= r.maxFloor)) {
      return { osmBuildingId: r.osmId, method: `override:room (${r.method})` };
    }
  }
  if (ROOM_OSM_ALIASES[c.id]) {
    const hit = matcher.explain(c.buildingCode, c.buildingName, c.id);
    if (hit) return { osmBuildingId: hit.id, method: `osm:${hit.via} (room alias)`, matched: hit.matched, ...(hit.part ? { part: hit.part } : {}) };
  }
  const o = overrides.codes[c.buildingCode];
  if (o?.osmId) return { osmBuildingId: o.osmId, method: `override:code (${o.method})` };
  if (o?.offCampus) return { offCampusId: offCampusId(c.buildingCode), method: `override:code (${o.method})` };
  const hit = matcher.explain(c.buildingCode, c.buildingName);
  return hit ? { osmBuildingId: hit.id, method: `osm:${hit.via}`, matched: hit.matched, ...(hit.part ? { part: hit.part } : {}) } : undefined;
}

// ---------------------------------------------------------------- Schedule of Classes ClassroomDetail

export const SOC_DETAIL_BASE = 'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail';

/**
 * URL of the public per-room, per-term grid page. `value` is the ClassroomGridSearch option value with its
 * fixed-width padding kept ("LAW     |  01347  " -> classroom=LAW+++++%7C++01347++), exactly as the form submits it.
 */
export function socDetailUrl(term: string, value: string): string {
  return `${SOC_DETAIL_BASE}?term=${encodeURIComponent(term)}&classroom=${encodeURIComponent(value).replace(/%20/g, '+')}`;
}

/** File-system safe cache name for an option value ("ENGR IV |  38138  " -> "ENGR_IV__38138"). */
export function socCacheName(value: string): string {
  return value.replace(/\|/g, '_').replace(/\s+/g, ' ').trim().replace(/ ?_ ?/g, '__').replace(/[^A-Za-z0-9_]+/g, '_');
}

export interface SocDetail {
  /** 'in-use': the page has the room header; 'not-in-use': the published "not in use this quarter" notice; 'unknown': neither */
  status: 'in-use' | 'not-in-use' | 'unknown';
  capacity?: number;       // as published, may be 0 (the page says 0-capacity "Department Room"s can be instructor offices)
  roomUsePercent?: number;
  label?: string;          // "General Assignment Classroom" or the owner label of a departmental room ("Law Room")
  features: string[];      // "Room Characteristics" list, usually empty for departmental rooms
  scheduleCapacities: number[]; // distinct fac_capacity values of the inline schedule JSON (cross-check)
}

/** Parse one ClassroomDetail page. Header: `Room Use (8:00A-8:00P): 59% | Capacity: 170 | Law Room`. */
export function parseSocDetail(html: string): SocDetail {
  const out: SocDetail = { status: 'unknown', features: [], scheduleCapacities: [] };
  const text = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  const h = /<h2[^>]*\bid="classroomHeader"[^>]*>([\s\S]*?)<\/h2>/.exec(html);
  if (h) {
    // the separators are <span class='pipe'>|</span>; labels never contain a pipe
    const parts = h[1].split(/<span[^>]*>\s*\|\s*<\/span>|\|/).map(text).filter(Boolean);
    for (const p of parts) {
      let m: RegExpExecArray | null;
      if ((m = /^Room Use\b.*?:\s*(\d+)\s*%$/i.exec(p))) out.roomUsePercent = parseInt(m[1], 10);
      else if ((m = /^Capacity:\s*([\d,]+)$/i.exec(p))) out.capacity = parseInt(m[1].replace(/,/g, ''), 10);
      else if (!/^(Room Use|Capacity)\b/i.test(p) && out.label === undefined) out.label = p;
    }
    if (out.capacity !== undefined || out.roomUsePercent !== undefined) out.status = 'in-use';
  }
  if (out.status === 'unknown' && /Classroom not in use this quarter/i.test(html)) out.status = 'not-in-use';
  const ul = /<ul[^>]*\bid="characteristics-list"[^>]*>([\s\S]*?)<\/ul>/.exec(html);
  if (ul) {
    for (const li of ul[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)) {
      const f = text(li[1]);
      if (f && !out.features.includes(f)) out.features.push(f);
    }
  }
  const caps = new Set<number>();
  for (const m of html.matchAll(/\\?"fac_capacity\\?"\s*:\s*\\?"(\d+)\\?"/g)) caps.add(parseInt(m[1], 10));
  out.scheduleCapacities = [...caps].sort((a, b) => a - b);
  return out;
}

/**
 * Order in which terms are tried for a room: regular quarters (F/W/S) in the published newest-first order,
 * then summer terms (numeric suffix) - a room's most recent regular-quarter figure wins.
 */
export function socTermOrder(terms: string[]): string[] {
  const regular = terms.filter((t) => /^\d{2}[FWS]$/.test(t));
  return [...regular, ...terms.filter((t) => !regular.includes(t))];
}
