// Pure quest generators: (loaded data, seed) -> QuestPlan. Same data + same seed => same plan.
// Every generator only references ids present in the data it was given, only targets places that
// can be reached (on-campus rooms with a door, in-zone points) and returns { quest: null, reason }
// instead of throwing when the data is too sparse.
import type { Classroom, Dorm, Poi, XZ } from '../types.ts';
import { getQuestDef } from './catalog.ts';
import {
  buildingPlace, campusArea, clampToBounds, classroomPlace, distXZ, entranceOf, findBruinBear, floorName, inBounds,
  indexQuestData, resolveLandmarks, round1, roundXZ, walkMs,
} from './data.ts';
import type { BuildingSummary, LandmarkRef, QuestData, QuestIndex, SeatSection } from './data.ts';
import { isGood, KICK, simulateKick } from './kick.ts';
import { mulberry32, pick, randInt, shuffled } from './rng.ts';
import type { Rng } from './rng.ts';
import type {
  CarryItem, GenResult, GoalGeometry, KickSetup, MedalTimes, PhotoHint, QuestObjective, QuestPlace, QuestPlan,
  QuestTarget, TrialCheckpoint, Wind,
} from './types.ts';

const fail = (reason: string): { quest: null; reason: string } => ({ quest: null, reason });
const plan = (questId: QuestPlan['questId'], seed: number, summary: string, objectives: QuestObjective[], timeLimitMs?: number): QuestPlan => {
  const p: QuestPlan = { questId, seed, title: getQuestDef(questId).title, summary, objectives };
  if (timeLimitMs !== undefined) p.timeLimitMs = timeLimitMs;
  return p;
};
/** Runs a generator body, converting any unexpected exception (malformed data) into a reason. */
function guarded<T>(name: string, body: () => T | { quest: null; reason: string }): T | { quest: null; reason: string } {
  try { return body(); } catch (e) { return fail(`${name}: data could not be used (${e instanceof Error ? e.message : 'unknown error'})`); }
}
const SEC = 1000;
/** Integer option clamped to [lo, hi]; anything non-finite falls back to the default. */
const intOpt = (v: number | undefined, def: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, Math.floor(typeof v === 'number' && Number.isFinite(v) ? v : def)));
/** Time-generosity factor: finite and at least 1 (never tighter than a real walk), else the default. */
const factorOpt = (v: number | undefined, def = 2.2): number => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(v, 10) : def);
const xzOpt = (v: XZ | undefined): XZ | undefined => (Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]) ? v : undefined);

// ---------------- First Day Schedule ----------------
/** Department flavour by registrar building code. Flavour only: no real course numbers are ever produced. */
const FLAVOUR: Record<string, string> = {
  BOELTER: 'Engineering', 'ENGR IV': 'Engineering', 'ENGR V': 'Engineering', 'ENGR VI': 'Computing', MS: 'Mathematics',
  PAB: 'Physics', KNUDSEN: 'Physics', WGYOUNG: 'Chemistry', 'MOL SCI': 'Chemistry', GEOLOGY: 'Earth Science',
  SLICHTR: 'Planetary Science', FRANZ: 'Psychology', PRITZKER: 'Psychology', LS: 'Life Science', BOTANY: 'Botany',
  BOYER: 'Molecular Biology', TERASAKI: 'Life Science', HERSHEY: 'Biology', 'BIO SCI': 'Biomedical Science',
  BUNCHE: 'History', HAINES: 'Social Science', ROYCE: 'Languages', KAPLAN: 'Literature', ROLFE: 'Humanities',
  DODD: 'Philosophy', CAMPBEL: 'Linguistics', 'PUB AFF': 'Public Affairs', MOORE: 'Education', GSEIS: 'Information Studies',
  LAW: 'Law', ANDERSON: 'Management', CORNELL: 'Management', ENTRPNR: 'Management', GOLD: 'Management',
  COLLINS: 'Management', BROAD: 'Studio Art', PERLOFF: 'Architecture', MACGOWN: 'Theater', 'MCGWN E': 'Theater',
  MELNITZ: 'Film', 'E MLNTZ': 'Film', SMB: 'Music', OSTIN: 'Music', KAUFMAN: 'Dance', FOWLER: 'World Arts',
  HLTHSCI: 'Health Sciences', FACTOR: 'Nursing', GEFFENHL: 'Medicine', 'PUB HLT': 'Public Health', DENT: 'Dentistry',
  SEMEL: 'Neuroscience', NEUROSC: 'Neuroscience', GONDA: 'Genetics', CNSI: 'Nanoscience', LAKRETZ: 'Environment',
  POWELL: 'Writing', YRL: 'Research Methods', WOODEN: 'Kinesiology',
};
const CLASS_NOUNS = ['Lecture', 'Discussion', 'Section'] as const;

export function classLabel(c: Pick<Classroom, 'buildingCode' | 'type'>, period: number, rng: Rng): string {
  const flavour = FLAVOUR[c.buildingCode];
  if (flavour === undefined) return `Lecture ${period}`;
  const noun = c.type === 'Auditorium' ? 'Lecture' : c.type === 'Seminar Room' ? 'Seminar' : pick(rng, CLASS_NOUNS);
  return `${flavour} ${noun}`;
}

export interface FirstDayOptions { stops?: number; startPos?: XZ; generosity?: number }

/** 4 real classrooms in 4 different buildings; each passing period is timed from the real walking distance. */
export function generateFirstDay(data: QuestData, seed: number, opts: FirstDayOptions = {}): GenResult {
  return guarded('first-day', () => {
    const idx = indexQuestData(data);
    const stops = intOpt(opts.stops, 4, 2, 8);
    const buildingIds = [...idx.roomsByBuilding.keys()];
    if (!idx.ucla || buildingIds.length < stops) return fail(`first-day: need classrooms in at least ${stops} on-campus buildings, found ${buildingIds.length}`);
    const rng = mulberry32(seed);
    const factor = factorOpt(opts.generosity);
    const chosen: Classroom[] = [];
    const used = new Set<string>();
    let prev: XZ = xzOpt(opts.startPos) ?? xzOpt(idx.ucla.spawn) ?? entranceOf(idx.buildings.get(buildingIds[0]!)!);
    const objectives: QuestObjective[] = [];
    for (let i = 0; i < stops; i++) {
      const free = buildingIds.filter((id) => !used.has(id));
      const from = prev;
      const comfy = i === 0 ? free : free.filter((id) => {
        const d = distXZ(from, entranceOf(idx.buildings.get(id)!));
        return d >= 120 && d <= 600;
      });
      const bid = pick(rng, comfy.length > 0 ? comfy : free);
      used.add(bid);
      const room = pick(rng, idx.roomsByBuilding.get(bid)!);
      chosen.push(room);
      const place = classroomPlace(idx, room);
      const limit = Math.max(150 * SEC, walkMs(prev, place.pos, factor) + 60 * SEC + 25 * SEC * Math.abs(room.floor - 1));
      const label = classLabel(room, i + 1, rng);
      objectives.push({
        kind: 'enter-classroom', id: `period-${i + 1}`,
        label: `Period ${i + 1}: ${label} in ${room.buildingName} ${room.room} (${floorName(room.floor)})`,
        classroomId: room.id, buildingId: bid, place, timeLimitMs: limit, onTimeout: 'late',
      });
      prev = place.pos;
    }
    return { quest: plan('first-day', seed, `${stops} classes: ${chosen.map((c) => c.buildingName).join(' -> ')}.`, objectives) };
  });
}

// ---------------- Photo Hunt ----------------
export interface PhotoHuntOptions { hintDelaysMs?: [number, number, number] }

/** Show one unlabeled photo of a real classroom; the player finds and enters that room. */
export function generatePhotoHunt(data: QuestData, seed: number, opts: PhotoHuntOptions = {}): GenResult {
  return guarded('photo-hunt', () => {
    const idx = indexQuestData(data);
    const withPhotos = idx.rooms.filter((c) => Array.isArray(c.photos) && c.photos.length > 0);
    if (withPhotos.length === 0) return fail('photo-hunt: no on-campus classroom has a photo');
    const rng = mulberry32(seed);
    const room = pick(rng, withPhotos);
    const photo = pick(rng, room.photos);
    const b = idx.buildings.get(room.osmBuildingId!)!;
    const dflt: [number, number, number] = [45 * SEC, 120 * SEC, 210 * SEC];
    const given = opts.hintDelaysMs;
    // hints must unlock in order (area -> building -> floor): the reducer walks them front to back
    const d = Array.isArray(given) && given.length === 3 && given.every((v, i) => Number.isFinite(v) && v >= 0 && (i === 0 || v >= given[i - 1]!)) ? given : dflt;
    const hints: PhotoHint[] = [
      { afterMs: d[0], level: 'area', text: `It is somewhere in ${campusArea(b.centroid)}.` },
      { afterMs: d[1], level: 'building', text: `The room is in ${room.buildingName}.` },
      { afterMs: d[2], level: 'floor', text: `Look on ${floorName(room.floor)} of ${room.buildingName}.` },
    ];
    const obj: QuestObjective = {
      kind: 'photo-identify', id: 'find-room', label: 'Find the classroom in the photo and walk in',
      photo, classroomId: room.id, buildingId: b.id, place: classroomPlace(idx, room), hints,
    };
    return { quest: plan('photo-hunt', seed, 'Where on campus was this photo taken?', [obj]) };
  });
}

// ---------------- Finals Week Delivery ----------------
const CAFE_ITEMS: CarryItem[] = [
  { id: 'coffee', label: 'a tray of coffee', plural: 'trays of coffee' },
  { id: 'tea', label: 'a thermos of tea', plural: 'thermoses of tea' },
  { id: 'bagels', label: 'a bag of bagels', plural: 'bags of bagels' },
];
const LIBRARY_ITEMS: CarryItem[] = [
  { id: 'blue-books', label: 'a stack of blue books', plural: 'stacks of blue books' },
  { id: 'pencils', label: 'a box of spare pencils', plural: 'boxes of spare pencils' },
  { id: 'reserve-readings', label: 'a pile of reserve readings', plural: 'piles of reserve readings' },
];

function poiTarget(p: Poi, idx: QuestIndex, radius = 14): QuestTarget {
  const place: QuestPlace = { zone: p.zone, pos: roundXZ(p.pos), radius, label: p.name ?? p.kind };
  const b = p.buildingId !== undefined ? idx.buildings.get(p.buildingId) : undefined;
  if (b) {
    place.buildingId = b.id;
    if (b.entrances.length > 0) place.pos = roundXZ(entranceOf(b));
    return { kind: 'poi', poiId: p.id, buildingId: b.id, place };
  }
  return { kind: 'poi', poiId: p.id, place };
}

export interface DeliveryOptions { deliveries?: number; generosity?: number }

/** Carry exam supplies from cafes / libraries to classrooms in other buildings under one shared clock. */
export function generateFinalsDelivery(data: QuestData, seed: number, opts: DeliveryOptions = {}): GenResult {
  return guarded('finals-delivery', () => {
    const idx = indexQuestData(data);
    const ucla = idx.ucla;
    if (!ucla) return fail('finals-delivery: zone ucla is not loaded');
    const seen = new Set<string>();
    const sources = (data.pois ?? []).filter((p) => {
      if (p.zone !== 'ucla' || (p.kind !== 'cafe' && p.kind !== 'library') || !p.name || !inBounds(ucla, p.pos)) return false;
      const key = `${p.name}|${p.buildingId ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (sources.length === 0) return fail('finals-delivery: no cafe or library POI in zone ucla');
    // prefer counters with a classroom building of another building within a short walk (keeps village cafes from causing marathons)
    const doors = [...idx.roomsByBuilding.keys()].map((id) => ({ id, pos: entranceOf(idx.buildings.get(id)!) }));
    const central = sources.filter((p) => doors.some((d) => d.id !== p.buildingId && distXZ(d.pos, p.pos) >= 100 && distXZ(d.pos, p.pos) <= 450));
    if (central.length >= 3) sources.splice(0, sources.length, ...central);
    if (idx.roomsByBuilding.size < 2) return fail('finals-delivery: need classrooms in at least 2 buildings');
    const rng = mulberry32(seed);
    const count = Math.min(intOpt(opts.deliveries, 3, 1, 6), sources.length);
    const factor = factorOpt(opts.generosity);
    const pool = sources.slice();
    const usedRooms = new Set<string>();
    const objectives: QuestObjective[] = [];
    let total = 150 * SEC; // getting to the first counter from wherever the player is (typically a few hundred metres)
    let prev: XZ | null = null;
    for (let i = 0; i < count; i++) {
      // route variety without marathon legs: the next counter is one of the 8 nearest to the last drop-off
      const from = prev;
      const near = from === null ? pool : pool.slice().sort((a, b) => distXZ(a.pos, from) - distXZ(b.pos, from) || (a.id < b.id ? -1 : 1)).slice(0, 8);
      const src = pick(rng, near);
      pool.splice(pool.indexOf(src), 1);
      const pickup = poiTarget(src, idx);
      const candidates = idx.rooms.filter((c) => c.osmBuildingId !== src.buildingId && !usedRooms.has(c.id));
      if (candidates.length === 0) return fail('finals-delivery: no classroom outside the pickup building');
      const comfy = candidates.filter((c) => {
        const d = distXZ(pickup.place.pos, entranceOf(idx.buildings.get(c.osmBuildingId!)!));
        return d >= 100 && d <= 380;
      });
      const room = pick(rng, comfy.length > 0 ? comfy : candidates);
      usedRooms.add(room.id);
      const dropPlace = classroomPlace(idx, room);
      const item = pick(rng, src.kind === 'library' ? LIBRARY_ITEMS : CAFE_ITEMS);
      objectives.push({
        kind: 'carry', id: `delivery-${i + 1}`,
        label: `Delivery ${i + 1}: ${item.label} from ${src.name!} to ${room.buildingName} ${room.room}`,
        item, items: 1, pickup,
        dropoff: { kind: 'classroom', classroomId: room.id, buildingId: room.osmBuildingId!, place: dropPlace },
      });
      if (prev) total += walkMs(prev, pickup.place.pos, factor);
      total += walkMs(pickup.place.pos, dropPlace.pos, factor) + 45 * SEC + 20 * SEC * Math.abs(room.floor - 1);
      prev = dropPlace.pos;
    }
    return { quest: plan('finals-delivery', seed, `${count} deliveries before time is called.`, objectives, total) };
  });
}

// ---------------- Game Day at the Rose Bowl ----------------
/** Brute-force search for inputs that make the kick; used to guarantee every generated kick is makeable. */
export function solveKick(setup: KickSetup): { power: number; angle: number; aimX: number } | null {
  for (let a = 30; a <= 50; a += 5) {
    for (let p = 0.3; p <= 1.0001; p += 0.05) {
      for (let x = -1; x <= 1.0001; x += 0.05) {
        if (isGood(simulateKick(p, a, x, setup.wind), setup.goal)) return { power: Math.min(1, p), angle: a, aimX: Math.max(-1, Math.min(1, x)) };
      }
    }
  }
  return null;
}

export interface GameDayOptions { kicks?: number; busStopPlace?: QuestPlace; kickSpot?: QuestPlace }

/** Bus to zone 'rosebowl' -> find your seat section -> N field-goal attempts in seeded wind. */
export function generateGameDay(data: QuestData, seed: number, opts: GameDayOptions = {}): GenResult {
  return guarded('game-day', () => {
    const rb = data.zones.rosebowl;
    if (!rb) return fail('game-day: zone rosebowl is not loaded');
    const sections: SeatSection[] = (data.seatSections ?? []).filter((s) => s && typeof s.id === 'string' && inBounds(rb, s.pos));
    if (sections.length === 0) return fail('game-day: no seat sections were supplied (pass QuestData.seatSections from the Rose Bowl model)');
    const rng = mulberry32(seed);
    const section = pick(rng, sections);
    const n = intOpt(opts.kicks, 4, 1, 8);
    const posts: NonNullable<QuestData['goalPosts']> = data.goalPosts ?? KICK.defaultGoal;
    const kicks: KickSetup[] = [];
    for (let i = 0; i < n; i++) {
      const distance = Math.round(18 + (i * 26) / Math.max(1, n - 1) + rng() * 4);
      const centerX = round1((rng() * 2 - 1) * 5);       // left / right hash
      let wind: Wind = { x: round1((rng() * 2 - 1) * 6), z: round1((rng() * 2 - 1) * 4) };
      const goal: GoalGeometry = { distance, centerX, width: posts.width, crossbarHeight: posts.crossbarHeight };
      if (posts.uprightHeight !== undefined) goal.uprightHeight = posts.uprightHeight;
      let setup: KickSetup = { goal, wind, label: '' };
      if (!solveKick(setup)) { wind = { x: 0, z: 0 }; setup = { goal, wind, label: '' }; }
      if (!solveKick(setup)) return fail('game-day: goal-post geometry leaves no makeable kick');
      const yards = Math.round(distance / 0.9144);
      const windText = Math.hypot(wind.x, wind.z) < 0.5 ? 'calm' : `${Math.abs(wind.x).toFixed(1)} m/s ${wind.x >= 0 ? 'left-to-right' : 'right-to-left'}`;
      setup.label = `Kick ${i + 1} (${yards} yd, ${windText})`;
      kicks.push(setup);
    }
    const bus: QuestObjective = { kind: 'enter-zone', id: 'bus', label: 'Take the bus to the Rose Bowl (any bus stop)', zone: 'rosebowl' };
    if (opts.busStopPlace) bus.place = opts.busStopPlace;
    const seat: QuestObjective = {
      kind: 'reach-seat-section', id: 'seat', label: `Find your seats: ${section.label ?? `Section ${section.id}`}`, sectionId: section.id,
      place: { zone: 'rosebowl', pos: roundXZ(section.pos), radius: section.radius ?? 10, label: section.label ?? `Section ${section.id}`, ...(section.y !== undefined ? { y: section.y } : {}) },
    };
    const kick: QuestObjective = { kind: 'kick-field-goal', id: 'kicks', label: `Halftime contest: ${n} field-goal attempts`, kicks, needed: Math.ceil(n / 2) };
    if (opts.kickSpot) kick.place = opts.kickSpot;
    return { quest: plan('game-day', seed, `Section ${section.id}, then ${n} kicks.`, [bus, seat, kick]) };
  });
}

// ---------------- Dorm Move-In ----------------
/** Room numbers are `${floor}${two-digit index}`: 304 = floor 3, 1012 = floor 10. */
export function dormRoomNumber(floor: number, index: number): string { return `${floor}${String(index).padStart(2, '0')}`; }
export function dormRoomFloor(room: string): number { const n = parseInt(room, 10); return Number.isFinite(n) ? Math.floor(n / 100) : 1; }

export interface MoveInOptions {
  boxes?: number;
  /** Highest two-digit room index used when `roomNumbers` is not given (default 4: client/src/dorms generates
   *  at least 4 units numbered floor*100 + 1.. on every floor, so x01..x04 always exist there). */
  maxRoomIndex?: number;
  /** Real room list per dorm from the dorm-interior module; default is a number valid for the dorm's floor count. */
  roomNumbers?: (dorm: Dorm) => { room: string; floor: number }[];
}

function dormBuilding(d: Dorm, idx: QuestIndex): BuildingSummary | null {
  if (!d || !d.inZone || !Array.isArray(d.osmBuildingIds) || d.osmBuildingIds.length === 0) return null;
  if (!d.osmBuildingIds.every((id) => idx.buildings.has(id))) return null;
  const main = idx.buildings.get(d.primaryOsmBuildingId ?? d.osmBuildingIds[0]!) ?? idx.buildings.get(d.osmBuildingIds[0]!)!;
  return main.entrances.length > 0 && idx.ucla !== undefined && inBounds(idx.ucla, entranceOf(main)) ? main : null;
}

/** Carry boxes from a nearby bus stop / the curb to a specific room in a real residence. */
export function generateDormMoveIn(data: QuestData, seed: number, opts: MoveInOptions = {}): GenResult {
  return guarded('dorm-move-in', () => {
    const idx = indexQuestData(data);
    const ucla = idx.ucla;
    if (!ucla) return fail('dorm-move-in: zone ucla is not loaded');
    const dorms = (data.dorms ?? []).filter((d) => dormBuilding(d, idx) !== null && d.floors >= 1);
    if (dorms.length === 0) return fail('dorm-move-in: no in-zone dorm with a mapped building');
    const rng = mulberry32(seed);
    const dorm = pick(rng, dorms);
    const b = dormBuilding(dorm, idx)!;
    const door = entranceOf(b);
    const listed = (opts.roomNumbers?.(dorm) ?? []).filter((r) => r && typeof r.room === 'string' && r.room.length > 0 && Number.isFinite(r.floor));
    const floorPick = randInt(rng, 1, Math.max(1, Math.floor(dorm.floors)));
    const numPick = randInt(rng, 1, intOpt(opts.maxRoomIndex, 4, 1, 99));
    const target = listed.length > 0 ? pick(rng, listed) : { room: dormRoomNumber(floorPick, numPick), floor: floorPick };
    const stops = ucla.busStops.filter((s) => inBounds(ucla, s.pos)).map((s) => ({ s, d: distXZ(s.pos, door) }))
      .filter((x) => x.d >= 30 && x.d <= 260).sort((a, c) => a.d - c.d || (a.s.id < c.s.id ? -1 : 1)).slice(0, 3);
    let pickup: QuestTarget;
    if (stops.length > 0) {
      const st = pick(rng, stops).s;
      pickup = { kind: 'point', id: `bus-stop:${st.id}`, place: { zone: 'ucla', pos: roundXZ(st.pos), radius: 10, label: `the ${st.name} stop` } };
    } else {
      const dx = door[0] - b.centroid[0], dz = door[1] - b.centroid[1];
      const len = Math.hypot(dx, dz) || 1;
      const curb = clampToBounds(ucla, [door[0] + (dx / len) * 25, door[1] + (dz / len) * 25]);
      pickup = { kind: 'point', id: `loading-zone:${dorm.id}`, place: { zone: 'ucla', pos: roundXZ(curb), radius: 10, label: `the loading zone outside ${dorm.shortName ?? dorm.name}` } };
    }
    const name = dorm.shortName ?? dorm.name;
    const boxes = intOpt(opts.boxes, 3, 1, 8); // 3 round trips on foot, 2 with the cart: 5-8 minutes at a walk
    const obj: QuestObjective = {
      kind: 'carry', id: 'boxes', label: `Move ${boxes} boxes into ${name} room ${target.room} (${floorName(target.floor)})`,
      item: { id: 'moving-box', label: 'a moving box', plural: 'moving boxes' }, items: boxes, cartAvailable: true, cartCapacity: 2,
      pickup,
      dropoff: {
        kind: 'dorm-room', dormId: dorm.id, buildingIds: dorm.osmBuildingIds.slice(), room: target.room, floor: target.floor,
        place: { ...buildingPlace(b, `${name} room ${target.room}`), floor: target.floor },
      },
    };
    return { quest: plan('dorm-move-in', seed, `${boxes} boxes to ${name}, room ${target.room}. Grab the cart if you spot it.`, [obj]) };
  });
}

// ---------------- Swing Time Trials ----------------
const TRIAL_PAIRS: [string, string][] = [
  ['royce-hall', 'pauley-pavilion'],
  ['janss-steps', 'inverted-fountain'],
  ['hill', 'powell-library'],
  ['bruin-bear', 'boelter-hall'],
  ['powell-library', 'royce-hall'],
  ['founders-rock', 'bruin-bear'],
  ['pauley-pavilion', 'inverted-fountain'],
  ['kerckhoff-hall', 'sculpture-garden'],
];

function hillAnchor(data: QuestData, idx: QuestIndex, rng: Rng): LandmarkRef | null {
  const onHill = (data.dorms ?? []).filter((d) => d.onHill && dormBuilding(d, idx) !== null);
  if (onHill.length === 0) return null;
  const d = pick(rng, onHill);
  const b = dormBuilding(d, idx)!;
  return { id: `hill:${d.id}`, name: `the Hill (${d.shortName ?? d.name})`, zone: 'ucla', pos: entranceOf(b), height: b.height, buildingId: b.id };
}

interface Roof { minX: number; maxX: number; minZ: number; maxZ: number; height: number; ring: XZ[] | null; centroid: XZ }
const ROOFS = new WeakMap<object, Roof[]>();
function roofsOf(zone: { buildings: BuildingSummary[] }): Roof[] {
  const hit = ROOFS.get(zone);
  if (hit) return hit;
  const out: Roof[] = [];
  for (const b of zone.buildings) {
    if (!b || !(b.height > 0) || !Array.isArray(b.centroid)) continue;
    const ring = Array.isArray(b.footprint) && b.footprint.length >= 3 ? b.footprint : null;
    let minX = b.centroid[0], maxX = minX, minZ = b.centroid[1], maxZ = minZ;
    if (ring) {
      minX = minZ = Infinity; maxX = maxZ = -Infinity;
      for (const v of ring) { if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0]; if (v[1] < minZ) minZ = v[1]; if (v[1] > maxZ) maxZ = v[1]; }
    }
    out.push({ minX, maxX, minZ, maxZ, height: b.height, ring, centroid: b.centroid });
  }
  ROOFS.set(zone, out);
  return out;
}
function nearRing(p: XZ, ring: XZ[], margin: number): boolean {
  let inside = false;
  const m2 = margin * margin;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const len2 = ex * ex + ez * ez;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / len2)) : 0;
    const dx = p[0] - (a[0] + ex * t), dz = p[1] - (a[1] + ez * t);
    if (dx * dx + dz * dz <= m2) return true;
  }
  return inside;
}
/**
 * Tallest roof (metres above ground) of any building whose outline contains `p` or comes within `margin`
 * of it; 0 over open ground. Buildings without a footprint fall back to "centroid within 35 m".
 * Courtyards count as roof (conservative: a ring is lifted, never buried).
 */
export function roofHeightAt(zone: { buildings: BuildingSummary[] }, p: XZ, margin = 0): number {
  let h = 0;
  for (const r of roofsOf(zone)) {
    if (r.height <= h) continue;
    if (r.ring) {
      if (p[0] < r.minX - margin || p[0] > r.maxX + margin || p[1] < r.minZ - margin || p[1] > r.maxZ + margin) continue;
      if (nearRing(p, r.ring, margin)) h = r.height;
    } else if (distXZ(r.centroid, p) <= 35) h = r.height;
  }
  return h;
}

/** Roof-height rings between two landmarks. Checkpoint `y` is metres above local ground. */
export function generateSwingTrial(data: QuestData, seed: number): GenResult {
  return guarded('swing-trials', () => {
    const idx = indexQuestData(data);
    const ucla = idx.ucla;
    if (!ucla) return fail('swing-trials: zone ucla is not loaded');
    const rng = mulberry32(seed);
    const marks = resolveLandmarks(data);
    const hill = hillAnchor(data, idx, rng);
    const get = (id: string): LandmarkRef | null => (id === 'hill' ? hill : marks.get(id) ?? null);
    const usable = TRIAL_PAIRS.map(([a, b]) => [get(a), get(b)] as const)
      .filter((p): p is readonly [LandmarkRef, LandmarkRef] => p[0] !== null && p[1] !== null && p[0].zone === 'ucla' && p[1].zone === 'ucla' && distXZ(p[0].pos, p[1].pos) >= 60);
    if (usable.length === 0) return fail('swing-trials: no landmark pair could be resolved from the data');
    let [a, b] = pick(rng, usable);
    if (rng() < 0.35) [a, b] = [b, a];
    const roofPos = (m: LandmarkRef): XZ => (m.buildingId !== undefined ? idx.buildings.get(m.buildingId)?.centroid ?? m.pos : m.pos);
    const A = roofPos(a), B = roofPos(b);
    const flat = distXZ(A, B);
    if (flat < 30) return fail('swing-trials: the two landmarks are too close together');
    const segs = Math.max(2, Math.min(12, Math.round(flat / 85)));
    const nx = -(B[1] - A[1]) / flat, nz = (B[0] - A[0]) / flat;
    const wobble = Math.min(18, flat * 0.08);
    const roofNear = (p: XZ): number => roofHeightAt(ucla, p, 11);
    const cps: TrialCheckpoint[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const end = i === 0 || i === segs;
      const off = end ? 0 : (rng() * 2 - 1) * wobble;
      const pos = roundXZ(clampToBounds(ucla, [A[0] + (B[0] - A[0]) * t + nx * off, A[1] + (B[1] - A[1]) * t + nz * off], 5));
      const anchorH = i === 0 ? a.height : i === segs ? b.height : undefined;
      // never inside a solid building: every ring clears the tallest roof under / touching it by 6 m
      const clear = roofNear(pos) + 6;
      const y = Math.round(end ? Math.max(anchorH !== undefined ? anchorH + 6 : 8, clear) : Math.max(12, clear));
      const cp: TrialCheckpoint = { pos, y, radius: end ? 10 : 9 };
      if (i === 0) cp.label = `Start gate above ${a.name}`;
      else if (i === segs) cp.label = `Finish above ${b.name}`;
      cps.push(cp);
    }
    let length = 0;
    for (let i = 1; i < cps.length; i++) length += Math.hypot(distXZ(cps[i - 1]!.pos, cps[i]!.pos), cps[i]!.y - cps[i - 1]!.y);
    const medals: MedalTimes = {
      goldMs: Math.round((length / 15 + 2) * SEC), silverMs: Math.round((length / 10 + 3) * SEC), bronzeMs: Math.round((length / 6 + 5) * SEC),
    };
    const obj: QuestObjective = {
      kind: 'time-trial', id: 'trial', label: `Time trial: ${a.name} to ${b.name} (${cps.length} rings)`,
      zone: 'ucla', checkpoints: cps, medals, distance: Math.round(length),
    };
    return { quest: plan('swing-trials', seed, `${a.name} to ${b.name}, ${Math.round(length)} m. The clock starts at the first ring.`, [obj]) };
  });
}

// ---------------- Landmark Tour ----------------
// (Boelter Hall is an outdoor stop: its 3420 lab is in a building the player cannot enter - THE ENTERABLE RULE,
// shared/importance.ts: only fleshed-out interiors open - so the tour reads Boelter's plaque at its door instead)
const TOUR_STOPS = ['royce-hall', 'powell-library', 'janss-steps', 'bruin-bear', 'inverted-fountain', 'pauley-pavilion', 'boelter-hall', 'fox-theater'];
/**
 * The tour's one indoor stop: a classroom in the first of these buildings that has an enterable room (indexQuestData
 * keeps only rooms of enterable buildings), else in the enterable building with the most rooms. Royce Hall is the
 * signature interior on the quad the tour starts from; Powell Library is next to it.
 */
const TOUR_ROOM_BUILDINGS = ['way/422876632' /* Royce Hall */, 'way/422876626' /* Powell Library */];

/** The tour's classroom stop by the rule (see TOUR_ROOM_BUILDINGS); null when no enterable building has a room. */
export function tourClassroom(idx: QuestIndex, rng: Rng): Classroom | null {
  let rooms = TOUR_ROOM_BUILDINGS.map((id) => idx.roomsByBuilding.get(id) ?? []).find((r) => r.length > 0);
  if (!rooms) for (const r of idx.roomsByBuilding.values()) if (!rooms || r.length > rooms.length) rooms = r;
  return rooms && rooms.length ? rooms[Math.min(rooms.length - 1, Math.floor(rng() * rooms.length))]! : null;
}
/** Optional bus legs. The real Jackie Robinson Stadium is used when the integrator supplies it as a landmark. */
const TOUR_BUS_STOPS = ['rose-bowl', 'jackie-robinson-stadium', 'jackie-robinson-field'];

function plaqueFor(data: QuestData, m: LandmarkRef): { text: string; factId: string } | null {
  const places = data.factPlaces ?? [];
  const facts = data.facts ?? [];
  if (places.length === 0 || facts.length === 0) return null;
  const want = m.name.toLowerCase();
  const place = places.find((p) => m.classroomId !== undefined && p.classroomId === m.classroomId)
    ?? places.find((p) => p.zone === m.zone && ((m.poiId !== undefined && p.id === m.poiId) || (m.buildingId !== undefined && (p.id === m.buildingId || p.buildingId === m.buildingId)) || p.name.toLowerCase() === want));
  if (!place) return null;
  const fact = facts.find((f) => f.placeId === place.id);
  return fact ? { text: fact.text, factId: fact.id } : null;
}

export interface TourOptions { busLegs?: boolean }
/** A stop on the tour's walk: a landmark, or the classroom stop (at its building's door). */
interface TourStop { m?: LandmarkRef; room?: Classroom; pos: XZ }

/** Visit the well-known spots in a sensible walking order; reading each plaque completes its stop. */
export function generateLandmarkTour(data: QuestData, seed: number, opts: TourOptions = {}): GenResult {
  return guarded('landmark-tour', () => {
    const marks = resolveLandmarks(data);
    const campus = TOUR_STOPS.map((id) => marks.get(id)).filter((m): m is LandmarkRef => m !== undefined);
    if (campus.length < 3) return fail(`landmark-tour: only ${campus.length} of the campus landmarks could be found in the data`);
    const rng = mulberry32(seed);
    // the indoor stop: a classroom of an enterable building, walked to like the landmarks (by its door)
    const idx = indexQuestData(data);
    const room = tourClassroom(idx, rng);
    const roomStop: TourStop | null = room ? { room, pos: classroomPlace(idx, room).pos } : null;
    // nearest-neighbour walk from a seeded first landmark
    const rest: TourStop[] = campus.map((m) => ({ m, pos: m.pos }));
    if (roomStop) rest.push(roomStop);
    const order: TourStop[] = [rest.splice(Math.min(campus.length - 1, Math.floor(rng() * campus.length)), 1)[0]!];
    while (rest.length > 0) {
      const last = order[order.length - 1]!;
      let best = 0;
      for (let i = 1; i < rest.length; i++) if (distXZ(rest[i]!.pos, last.pos) < distXZ(rest[best]!.pos, last.pos)) best = i;
      order.push(rest.splice(best, 1)[0]!);
    }
    const stop = (m: LandmarkRef, optional: boolean): QuestObjective => {
      const title = m.blurb !== undefined ? `${m.name} - ${m.blurb}` : m.name;
      const place: QuestPlace = { zone: m.zone, pos: roundXZ(m.pos), radius: 15, label: m.name };
      if (m.buildingId !== undefined) place.buildingId = m.buildingId;
      const o: QuestObjective = {
        kind: 'read-plaque', id: `stop-${m.id}`, label: `${optional ? 'Optional bus leg' : 'Tour stop'}: read the plaque at ${title}`,
        landmarkId: m.id, place, plaqueTitle: title,
      };
      const fact = plaqueFor(data, m);
      if (fact) { o.plaqueText = fact.text; o.factId = fact.factId; }
      if (optional) o.optional = true;
      return o;
    };
    const classroomStop = (c: Classroom): QuestObjective => ({
      kind: 'enter-classroom', id: `stop-room-${c.id}`, label: `Tour stop: step into ${c.buildingName} ${c.room} (${floorName(c.floor)})`,
      classroomId: c.id, buildingId: c.osmBuildingId!, place: classroomPlace(idx, c),
    });
    const objectives = order.map((t) => (t.m ? stop(t.m, false) : classroomStop(t.room!)));
    if (opts.busLegs !== false) {
      const haveStadium = marks.has('jackie-robinson-stadium');
      const legs = TOUR_BUS_STOPS.filter((id) => !(id === 'jackie-robinson-field' && haveStadium)).map((id) => marks.get(id)).filter((m): m is LandmarkRef => m !== undefined);
      for (const m of rng() < 0.5 ? legs : legs.slice().reverse()) objectives.push(stop(m, true));
    }
    return { quest: plan('landmark-tour', seed, `${order.length} campus stops starting at ${order[0]!.m!.name}, plus optional bus legs.`, objectives) };
  });
}

// ---------------- Steam Tunnel Survey ----------------
export interface TunnelSurveyOptions { needed?: number; extra?: number }

/** A survey sheet of K + extra tunnel markers; any K of them finish it. The first one is "starred". */
export function generateTunnelSurvey(data: QuestData, seed: number, opts: TunnelSurveyOptions = {}): GenResult {
  return guarded('tunnel-survey', () => {
    const ucla = data.zones.ucla;
    const nodes = data.tunnelNodes ? new Map(data.tunnelNodes.map((n) => [n.id, n])) : null;
    const seen = new Set<string>();
    const stamps = (data.tunnelStamps ?? []).filter((s) => {
      if (!s || typeof s.id !== 'string' || seen.has(s.id)) return false;
      if (nodes && !nodes.has(s.nodeId)) return false;
      seen.add(s.id);
      return true;
    });
    if (stamps.length < 2) return fail(`tunnel-survey: need at least 2 tunnel stamps, found ${stamps.length}`);
    const rng = mulberry32(seed);
    const needed = intOpt(opts.needed, 4, 1, stamps.length); // 4 of 6 markers: about ten minutes underground
    const sheet = shuffled(rng, stamps).slice(0, Math.min(stamps.length, needed + intOpt(opts.extra, 2, 0, 64)));
    const places: Record<string, QuestPlace> = {};
    for (const s of sheet) {
      const n = nodes?.get(s.nodeId);
      if (n && (!ucla || inBounds(ucla, n.pos))) places[s.id] = { zone: 'ucla', pos: roundXZ(n.pos), y: n.y, radius: 6, label: s.name };
    }
    const obj: QuestObjective = {
      kind: 'tunnel-stamps', id: 'survey', label: `Stamp ${needed} of the ${sheet.length} markers on your survey sheet`,
      stampIds: sheet.map((s) => s.id), needed, places, starredStampId: sheet[0]!.id,
    };
    return { quest: plan('tunnel-survey', seed, `Survey sheet: ${sheet.map((s) => s.name).join(', ')}. The starred marker is ${sheet[0]!.name}.`, [obj]) };
  });
}

// ---------------- multiplayer activities (configs for the pure state machines) ----------------
export interface TagConfig {
  zone: 'ucla';
  bearPoiId: string | null;
  bearPos: XZ;
  plinthRadius: number;     // standing this close to the Bear makes a runner safe...
  safeMs: number;           // ...for this long (5 s)...
  safeCooldownMs: number;   // ...and then not again until this has passed
  tagRadius: number;
  durationMs: number;
  countdownMs: number;
  itFreezeMs: number;       // a freshly tagged "it" cannot tag for this long
  minPlayers: number;
  maxPlayers: number;
  seed: number;
}
export type GenActivity<C> = { quest: QuestPlan; config: C; reason?: undefined } | { quest: null; reason: string };

/** Tag that starts at the Bruin Bear statue (POI node/566579946). */
export function generateBearTag(data: QuestData, seed: number): GenActivity<TagConfig> {
  return guarded('bear-tag', () => {
    const bear = findBruinBear(data);
    if (!bear) return fail('bear-tag: the Bruin Bear statue POI is not in the data');
    const def = getQuestDef('bear-tag');
    const config: TagConfig = {
      zone: 'ucla', bearPoiId: bear.poiId ?? null, bearPos: roundXZ(bear.pos), plinthRadius: 3.5, safeMs: 5 * SEC, safeCooldownMs: 20 * SEC,
      // reach: avatars run at 10.5 m/s and positions arrive at 12 Hz, so 2.5 m missed honest tags; rounds of 2.5 minutes
      tagRadius: 3.2, durationMs: 150 * SEC, countdownMs: 5 * SEC, itFreezeMs: 3 * SEC, minPlayers: def.minPlayers, maxPlayers: def.maxPlayers, seed,
    };
    const place: QuestPlace = { zone: 'ucla', pos: config.bearPos, radius: 20, label: 'the Bruin Bear' };
    const gather: QuestObjective = bear.poiId !== undefined
      ? { kind: 'reach-poi', id: 'gather', label: 'Gather at the Bruin Bear', poiId: bear.poiId, place, optional: true }
      : { kind: 'go-to', id: 'gather', label: 'Gather at the Bruin Bear', pointId: 'bruin-bear', place, optional: true };
    const play: QuestObjective = { kind: 'tag-player', id: 'play', label: 'Play Bruin Bear Tag: spend as little time as "it" as you can', activity: 'bear-tag' };
    return { quest: plan('bear-tag', seed, 'The plinth is safe for 5 seconds. Least time as "it" wins.', [gather, play]), config };
  });
}

export interface HideSeekConfig {
  buildingId: string;
  buildingName: string;
  classroomIds: string[];
  hideMs: number;
  seekMs: number;
  minPlayers: number;
  maxPlayers: number;
  seed: number;
}

/** Picks a building with enough real classrooms; hiding and seeking time scale with its size. */
export function generateHideSeek(data: QuestData, seed: number, opts: { minRooms?: number; buildingId?: string } = {}): GenActivity<HideSeekConfig> {
  return guarded('hide-seek', () => {
    const idx = indexQuestData(data);
    const minRooms = intOpt(opts.minRooms, 4, 2, 1000);
    const eligible = [...idx.roomsByBuilding.entries()].filter(([id, rooms]) => rooms.length >= minRooms && (opts.buildingId === undefined || opts.buildingId === id));
    if (eligible.length === 0) return fail(`hide-seek: no building with at least ${minRooms} classrooms`);
    const rng = mulberry32(seed);
    const [bid, rooms] = pick(rng, eligible);
    const b = idx.buildings.get(bid)!;
    const floors = new Set(rooms.map((r) => r.floor)).size;
    const def = getQuestDef('hide-seek');
    const config: HideSeekConfig = {
      buildingId: bid, buildingName: rooms[0]!.buildingName, classroomIds: rooms.map((r) => r.id),
      // hiding: a run to the far end plus an elevator ride per floor; seeking: ~8 s per room to check, 1.5-4 minutes
      hideMs: Math.min(75, 35 + 8 * floors) * SEC, seekMs: Math.min(240, 90 + 8 * rooms.length) * SEC,
      minPlayers: def.minPlayers, maxPlayers: def.maxPlayers, seed,
    };
    const meet: QuestObjective = { kind: 'enter-building', id: 'meet', label: `Head into ${config.buildingName}`, buildingId: bid, place: buildingPlace(b, config.buildingName), optional: true };
    const play: QuestObjective = { kind: 'hide-seek-role', id: 'play', label: `Hide and Seek in ${config.buildingName} (${rooms.length} classrooms)`, activity: 'hide-seek', buildingId: bid, place: buildingPlace(b, config.buildingName) };
    return { quest: plan('hide-seek', seed, `${config.hideMs / SEC} s to hide in any classroom of ${config.buildingName}.`, [meet, play]), config };
  });
}

/** Client-side view of the server's Class Rush round, for players who opted in. */
export function classRushPlan(data: QuestData, targetClassroomId: string, endsAt: number, now: number): GenResult {
  return guarded('class-rush', () => {
    const idx = indexQuestData(data);
    const room = idx.roomById.get(targetClassroomId);
    if (!room) return fail(`class-rush: classroom ${targetClassroomId} is not an on-campus room in the data`);
    if (!(endsAt > now)) return fail('class-rush: the round is already over');
    const obj: QuestObjective = {
      kind: 'enter-classroom', id: 'rush', label: `Class Rush: get to ${room.buildingName} ${room.room} (${floorName(room.floor)})`,
      classroomId: room.id, buildingId: room.osmBuildingId!, place: classroomPlace(idx, room),
    };
    return { quest: plan('class-rush', 0, `Race to ${room.buildingName} ${room.room}.`, [obj], endsAt - now) };
  });
}
