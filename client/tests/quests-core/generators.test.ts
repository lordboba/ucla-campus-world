import { describe, expect, it } from 'vitest';
import type { XZ, ZoneId } from '../../../shared/types.ts';
import {
  WALK_SPEED, distXZ, dormRoomFloor, generateBearTag, generateDormMoveIn, generateFinalsDelivery, generateFirstDay,
  generateGameDay, generateHideSeek, generateLandmarkTour, generatePhotoHunt, generateSwingTrial, generateTunnelSurvey,
  classRushPlan, hashSeed, isGood, mulberry32, questDataFromFiles, resolveLandmarks, simulateKick, solveKick,
} from '../../../shared/quests.ts';
import type { QuestData, QuestObjective, QuestPlace, QuestPlan, QuestTarget } from '../../../shared/quests.ts';
import { loadWorld } from './helpers.ts';

const W = loadWorld();
const data = W.data;
const SEEDS = Array.from({ length: 200 }, (_, i) => hashSeed(`seed-${i}`));

const buildings = new Map(W.ucla.buildings.map((b) => [b.id, b]));
const rooms = new Map(W.classrooms.classrooms.map((c) => [c.id, c]));
const pois = new Map((W.pois?.pois ?? []).map((p) => [p.id, p]));
const dorms = new Map((W.dorms?.dorms ?? []).map((d) => [d.id, d]));
const tunnelStamps = new Map((W.tunnels?.stamps ?? []).map((s) => [s.id, s]));
const sectionIds = new Set((data.seatSections ?? []).map((s) => s.id));

function checkPlace(p: QuestPlace): void {
  const zone = p.zone === 'ucla' ? W.ucla : W.rosebowl;
  expect(zone, `zone ${p.zone} loaded`).toBeTruthy();
  const b = zone!.bounds;
  expect(p.pos[0]).toBeGreaterThanOrEqual(b.minX);
  expect(p.pos[0]).toBeLessThanOrEqual(b.maxX);
  expect(p.pos[1]).toBeGreaterThanOrEqual(b.minZ);
  expect(p.pos[1]).toBeLessThanOrEqual(b.maxZ);
  expect(p.radius).toBeGreaterThan(0);
  expect(p.label.length).toBeGreaterThan(0);
  if (p.buildingId !== undefined && p.zone === 'ucla') expect(buildings.has(p.buildingId), `building ${p.buildingId}`).toBe(true);
}
function checkClassroom(classroomId: string, buildingId: string): void {
  const c = rooms.get(classroomId);
  expect(c, `classroom ${classroomId}`).toBeTruthy();
  expect(c!.offCampusId, 'never an off-campus room').toBeUndefined();
  expect(c!.osmBuildingId).toBe(buildingId);
  const b = buildings.get(buildingId);
  expect(b, `building ${buildingId}`).toBeTruthy();
  expect(b!.entrances.length, 'building is enterable').toBeGreaterThan(0);
}
function checkTarget(t: QuestTarget): void {
  checkPlace(t.place);
  if (t.kind === 'classroom') checkClassroom(t.classroomId, t.buildingId);
  if (t.kind === 'building') expect(buildings.has(t.buildingId)).toBe(true);
  if (t.kind === 'poi') { expect(pois.has(t.poiId)).toBe(true); if (t.buildingId !== undefined) expect(buildings.has(t.buildingId)).toBe(true); }
  if (t.kind === 'dorm-room') {
    const d = dorms.get(t.dormId);
    expect(d, `dorm ${t.dormId}`).toBeTruthy();
    expect(d!.inZone).toBe(true);
    for (const id of t.buildingIds) expect(buildings.has(id)).toBe(true);
    expect(t.floor).toBeGreaterThanOrEqual(1);
    expect(t.floor).toBeLessThanOrEqual(d!.floors);
    expect(dormRoomFloor(t.room)).toBe(t.floor);
  }
}
/** Every id an objective mentions exists in the real data and every place is inside its zone. */
function checkObjective(o: QuestObjective): void {
  expect(o.id.length).toBeGreaterThan(0);
  expect(o.label.length).toBeGreaterThan(0);
  switch (o.kind) {
    case 'go-to': checkPlace(o.place); break;
    case 'enter-zone': expect(['ucla', 'rosebowl']).toContain(o.zone); expect(data.zones[o.zone]).toBeTruthy(); break;
    case 'enter-building': expect(buildings.has(o.buildingId)).toBe(true); checkPlace(o.place); break;
    case 'enter-classroom': checkClassroom(o.classroomId, o.buildingId); checkPlace(o.place); break;
    case 'enter-dorm-room': checkTarget({ kind: 'dorm-room', dormId: o.dormId, buildingIds: o.buildingIds, room: o.room, floor: o.floor, place: o.place }); break;
    case 'reach-poi': expect(pois.has(o.poiId)).toBe(true); checkPlace(o.place); break;
    case 'collect-stamp': break;
    case 'carry': checkTarget(o.pickup); checkTarget(o.dropoff); expect(o.items).toBeGreaterThan(0); break;
    case 'photo-identify': {
      checkClassroom(o.classroomId, o.buildingId);
      checkPlace(o.place);
      expect(rooms.get(o.classroomId)!.photos).toContain(o.photo);
      expect(o.hints.map((h) => h.level)).toEqual(['area', 'building', 'floor']);
      break;
    }
    case 'read-plaque': checkPlace(o.place); expect(resolveLandmarks(data).has(o.landmarkId)).toBe(true); break;
    case 'tag-player': break;
    case 'hide-seek-role': expect(buildings.has(o.buildingId)).toBe(true); break;
    case 'reach-seat-section': expect(sectionIds.has(o.sectionId)).toBe(true); checkPlace(o.place); break;
    case 'kick-field-goal': for (const k of o.kicks) expect(solveKick(k), k.label).not.toBeNull(); break;
    case 'time-trial':
      for (const c of o.checkpoints) checkPlace({ zone: o.zone, pos: c.pos, radius: c.radius, label: 'ring' });
      break;
    case 'tunnel-stamps':
      for (const id of o.stampIds) expect(tunnelStamps.has(id)).toBe(true);
      for (const p of Object.values(o.places)) checkPlace(p);
      break;
  }
}

type Gen = (d: QuestData, seed: number) => { quest: QuestPlan | null; reason?: string };
/** Runs a generator over 200 seeds: valid ids, deterministic per seed, and at least `minDistinct` different plans. */
function sweep(gen: Gen, minDistinct: number, each?: (p: QuestPlan) => void): QuestPlan[] {
  const plans: QuestPlan[] = [];
  const distinct = new Set<string>();
  for (const seed of SEEDS) {
    const a = gen(data, seed);
    expect(a.quest, a.reason).not.toBeNull();
    const p = a.quest!;
    expect(gen(data, seed).quest).toEqual(p);            // deterministic
    expect(p.seed).toBe(seed);
    expect(p.objectives.length).toBeGreaterThan(0);
    for (const o of p.objectives) checkObjective(o);
    each?.(p);
    distinct.add(JSON.stringify(p.objectives));
    plans.push(p);
  }
  expect(distinct.size, 'variety across seeds').toBeGreaterThanOrEqual(minDistinct);
  return plans;
}

describe('real data is present', () => {
  it('loads the published world files', () => {
    expect(W.classrooms.classrooms.length).toBeGreaterThan(500);
    expect(W.ucla.buildings.length).toBeGreaterThan(500);
    expect(W.pois, 'pois.json').toBeTruthy();
  });
});

describe('First Day Schedule', () => {
  it('200 seeds: 4 real rooms in 4 different buildings with walkable passing periods', () => {
    const usedBuildings = new Set<string>();
    sweep((d, s) => generateFirstDay(d, s), 190, (p) => {
      expect(p.objectives).toHaveLength(4);
      const bs = new Set<string>();
      let prev: XZ | null = null;
      for (const o of p.objectives) {
        if (o.kind !== 'enter-classroom') throw new Error('expected enter-classroom');
        bs.add(o.buildingId);
        usedBuildings.add(o.buildingId);
        expect(o.onTimeout).toBe('late');
        // generous: at least 2x the straight-line walking time at 1.4 m/s
        if (prev) expect(o.timeLimitMs!).toBeGreaterThanOrEqual((distXZ(prev, o.place.pos) / WALK_SPEED) * 2 * 1000);
        expect(o.label).not.toMatch(/\b[A-Z]{2,}\s?\d{1,3}[A-Z]?\b:/); // nothing that looks like a course number
        expect(o.label).toMatch(/^Period \d: (.+ )?(Lecture|Seminar|Discussion|Section)( \d)? in /);
        prev = o.place.pos;
      }
      expect(bs.size).toBe(4);
    });
    expect(usedBuildings.size).toBeGreaterThan(40);
  });
});

describe('Photo Hunt', () => {
  it('200 seeds: always a room that really has that photo', () => {
    const roomsUsed = new Set<string>();
    sweep((d, s) => generatePhotoHunt(d, s), 60, (p) => {
      const o = p.objectives[0]!;
      if (o.kind !== 'photo-identify') throw new Error('expected photo-identify');
      roomsUsed.add(o.classroomId);
      expect(o.hints[1]!.text).toContain(rooms.get(o.classroomId)!.buildingName);
      expect(o.label).not.toContain(rooms.get(o.classroomId)!.buildingName); // the label must not give it away
      expect(p.summary).not.toContain(rooms.get(o.classroomId)!.room);
    });
    expect(roomsUsed.size).toBeGreaterThan(60);
  });
});

describe('Finals Week Delivery', () => {
  it('200 seeds: cafe/library POI -> classroom in another building, with enough time', () => {
    const sources = new Set<string>();
    sweep((d, s) => generateFinalsDelivery(d, s), 190, (p) => {
      expect(p.objectives).toHaveLength(3);
      let walk = 0;
      const drops = new Set<string>();
      for (const o of p.objectives) {
        if (o.kind !== 'carry' || o.pickup.kind !== 'poi' || o.dropoff.kind !== 'classroom') throw new Error('expected poi -> classroom carry');
        const src = pois.get(o.pickup.poiId)!;
        expect(['cafe', 'library']).toContain(src.kind);
        expect(src.zone).toBe('ucla');
        if (src.buildingId !== undefined) expect(o.dropoff.buildingId).not.toBe(src.buildingId);
        sources.add(src.id);
        drops.add(o.dropoff.classroomId);
        walk += distXZ(o.pickup.place.pos, o.dropoff.place.pos);
      }
      expect(drops.size).toBe(3);
      expect(p.timeLimitMs!).toBeGreaterThanOrEqual((walk / WALK_SPEED) * 2 * 1000);
    });
    expect(sources.size).toBeGreaterThan(15);
  });
});

describe('Game Day at the Rose Bowl', () => {
  it.skipIf(!W.rosebowl)('200 seeds: bus, a supplied seat section, makeable kicks', () => {
    const sections = new Set<string>();
    sweep((d, s) => generateGameDay(d, s), 190, (p) => {
      expect(p.objectives.map((o) => o.kind)).toEqual(['enter-zone', 'reach-seat-section', 'kick-field-goal']);
      const [bus, seat, kick] = p.objectives;
      if (bus!.kind !== 'enter-zone' || seat!.kind !== 'reach-seat-section' || kick!.kind !== 'kick-field-goal') throw new Error('shape');
      expect(bus.zone).toBe('rosebowl');
      expect(seat.place.zone).toBe('rosebowl');
      sections.add(seat.sectionId);
      expect(kick.kicks).toHaveLength(4);
      for (const k of kick.kicks) {
        const sol = solveKick(k)!;
        expect(isGood(simulateKick(sol.power, sol.angle, sol.aimX, k.wind), k.goal)).toBe(true);
        expect(k.goal.distance).toBeGreaterThanOrEqual(18);
        expect(k.goal.distance).toBeLessThanOrEqual(50);
      }
    });
    expect(sections.size).toBeGreaterThan(20);
  });
  it('returns a reason when no sections are supplied', () => {
    const r = generateGameDay({ ...data, seatSections: [] }, 1);
    expect(r.quest).toBeNull();
    expect(r.reason).toMatch(/seat sections/);
  });
});

describe('Dorm Move-In', () => {
  it.skipIf(!W.dorms)('200 seeds: real in-zone dorm, valid room number, reachable pickup', () => {
    const used = new Set<string>();
    sweep((d, s) => generateDormMoveIn(d, s), 150, (p) => {
      const o = p.objectives[0]!;
      if (o.kind !== 'carry' || o.dropoff.kind !== 'dorm-room' || o.pickup.kind !== 'point') throw new Error('shape');
      used.add(o.dropoff.dormId);
      expect(o.cartAvailable).toBe(true);
      expect(o.items).toBe(4);
      expect(o.dropoff.room).toMatch(/^\d{3,4}$/);
      expect(distXZ(o.pickup.place.pos, o.dropoff.place.pos)).toBeLessThanOrEqual(450);
    });
    expect(used.size).toBeGreaterThan(25);
  });
  it.skipIf(!W.dorms)('uses a supplied room list when the dorm module has one', () => {
    const r = generateDormMoveIn(data, 7, { roomNumbers: () => [{ room: 'B12', floor: 2 }] });
    const o = r.quest!.objectives[0]!;
    expect(o.kind === 'carry' && o.dropoff.kind === 'dorm-room' && o.dropoff.room).toBe('B12');
  });
});

describe('Swing Time Trials', () => {
  it('200 seeds: ordered rings in-zone at roof height with sane medal times', () => {
    const routes = new Set<string>();
    sweep((d, s) => generateSwingTrial(d, s), 100, (p) => {
      const o = p.objectives[0]!;
      if (o.kind !== 'time-trial') throw new Error('shape');
      routes.add(o.label.replace(/ \(\d+ rings\)$/, '').replace(/the Hill \(.*?\)/, 'the Hill (dorm)'));
      expect(o.checkpoints.length).toBeGreaterThanOrEqual(3);
      expect(o.checkpoints.length).toBeLessThanOrEqual(13);
      for (let i = 0; i < o.checkpoints.length; i++) {
        const c = o.checkpoints[i]!;
        expect(c.y).toBeGreaterThanOrEqual(8);
        expect(c.y).toBeLessThanOrEqual(66);
        if (i > 0) expect(distXZ(c.pos, o.checkpoints[i - 1]!.pos)).toBeGreaterThan(c.radius); // rings do not overlap
      }
      expect(o.medals.goldMs).toBeLessThan(o.medals.silverMs);
      expect(o.medals.silverMs).toBeLessThan(o.medals.bronzeMs);
      expect(o.distance / (o.medals.goldMs / 1000)).toBeLessThan(15.01);   // gold never needs more than 15 m/s
      expect(o.distance / (o.medals.bronzeMs / 1000)).toBeLessThan(6.01);
    });
    expect(routes.size).toBeGreaterThanOrEqual(6);
    expect([...routes].some((r) => /Royce Hall to Pauley Pavilion/.test(r))).toBe(true);
    expect([...routes].some((r) => /Janss Steps to Inverted Fountain/.test(r))).toBe(true);
    if (W.dorms) expect([...routes].some((r) => /the Hill \(dorm\) to Powell Library/.test(r))).toBe(true);
  });
});

describe('Landmark Tour', () => {
  it('resolves the well-known spots from real data', () => {
    const m = resolveLandmarks(data);
    for (const id of ['royce-hall', 'powell-library', 'janss-steps', 'bruin-bear', 'inverted-fountain', 'pauley-pavilion', 'boelter-3420', 'fox-theater']) {
      expect(m.has(id), id).toBe(true);
      expect(m.get(id)!.zone).toBe('ucla');
    }
    expect(m.get('bruin-bear')!.poiId).toBe('node/566579946');
    if (W.rosebowl) expect(m.get('rose-bowl')?.zone).toBe('rosebowl');
  });
  it('200 seeds: all 8 campus stops once each, optional bus legs last', () => {
    sweep((d, s) => generateLandmarkTour(d, s), 8, (p) => {
      const required = p.objectives.filter((o) => o.optional !== true);
      const optional = p.objectives.filter((o) => o.optional === true);
      expect(required).toHaveLength(8);
      expect(new Set(required.map((o) => (o.kind === 'read-plaque' ? o.landmarkId : ''))).size).toBe(8);
      expect(p.objectives.slice(required.length)).toEqual(optional);
      for (const o of optional) {
        if (o.kind !== 'read-plaque') throw new Error('shape');
        expect(o.place.zone).toBe<ZoneId>('rosebowl');
      }
      if (W.rosebowl) expect(optional.length).toBeGreaterThanOrEqual(1);
      expect(p.objectives.some((o) => o.kind === 'read-plaque' && /birthplace of the Internet/i.test(o.plaqueTitle))).toBe(true);
    });
  });
  it('uses an integrator-supplied Jackie Robinson Stadium and fact text when available', () => {
    const royce = resolveLandmarks(data).get('royce-hall')!;
    const extra: QuestData = {
      ...data,
      landmarks: [{ id: 'jackie-robinson-stadium', name: 'Jackie Robinson Stadium', zone: 'ucla', pos: [-600, 900] }],
      factPlaces: [{ id: royce.buildingId!, name: 'Royce Hall', zone: 'ucla', pos: royce.pos, buildingId: royce.buildingId! }],
      facts: [{ id: 'royce-test', placeId: royce.buildingId!, title: 'T', text: 'Fixture fact text.', sourceUrl: 'https://example.org', category: 'history', verifiedAt: '2026-01-01' }],
    };
    const p = generateLandmarkTour(extra, 3).quest!;
    const ids = p.objectives.map((o) => (o.kind === 'read-plaque' ? o.landmarkId : ''));
    expect(ids).toContain('jackie-robinson-stadium');
    expect(ids).not.toContain('jackie-robinson-field');
    const stop = p.objectives.find((o) => o.kind === 'read-plaque' && o.landmarkId === 'royce-hall');
    expect(stop && stop.kind === 'read-plaque' && stop.plaqueText).toBe('Fixture fact text.');
    expect(generateLandmarkTour(extra, 3, { busLegs: false }).quest!.objectives.every((o) => o.optional !== true)).toBe(true);
  });
});

describe('Steam Tunnel Survey', () => {
  it.skipIf(!W.tunnels)('200 seeds: K of K+2 real stamps, each with a node position', () => {
    sweep((d, s) => generateTunnelSurvey(d, s), 150, (p) => {
      const o = p.objectives[0]!;
      if (o.kind !== 'tunnel-stamps') throw new Error('shape');
      expect(o.needed).toBe(5);
      expect(o.stampIds).toHaveLength(7);
      expect(new Set(o.stampIds).size).toBe(7);
      expect(Object.keys(o.places).sort()).toEqual(o.stampIds.slice().sort());
      expect(o.stampIds).toContain(o.starredStampId);
    });
  });
});

describe('multiplayer activity generators', () => {
  it('Bruin Bear Tag starts at the real statue POI', () => {
    for (const seed of SEEDS) {
      const r = generateBearTag(data, seed);
      if (!r.quest) throw new Error(r.reason);
      expect(r.config.bearPoiId).toBe('node/566579946');
      expect(r.config.bearPos).toEqual(pois.get('node/566579946')!.pos);
      expect(r.config.safeMs).toBe(5000);
      for (const o of r.quest.objectives) checkObjective(o);
      expect(generateBearTag(data, seed)).toEqual(r);
    }
  });
  it('Hide and Seek: 200 seeds, real building with enough real classrooms', () => {
    const used = new Set<string>();
    for (const seed of SEEDS) {
      const r = generateHideSeek(data, seed);
      if (!r.quest) throw new Error(r.reason);
      used.add(r.config.buildingId);
      expect(r.config.classroomIds.length).toBeGreaterThanOrEqual(4);
      for (const id of r.config.classroomIds) checkClassroom(id, r.config.buildingId);
      expect(r.config.hideMs).toBeGreaterThanOrEqual(40_000);
      for (const o of r.quest.objectives) checkObjective(o);
      expect(generateHideSeek(data, seed)).toEqual(r);
    }
    expect(used.size).toBeGreaterThan(25);
    const boelter = [...buildings.values()].find((b) => b.code === 'BOELTER')!;
    expect(generateHideSeek(data, 1, { buildingId: boelter.id }).quest).not.toBeNull();
    expect(generateHideSeek(data, 1, { buildingId: 'way/0' }).quest).toBeNull();
  });
  it('Class Rush plan mirrors the server target and rejects off-campus rooms', () => {
    const on = W.classrooms.classrooms.find((c) => c.osmBuildingId)!;
    const r = classRushPlan(data, on.id, 10_000, 4_000);
    expect(r.quest!.timeLimitMs).toBe(6_000);
    checkObjective(r.quest!.objectives[0]!);
    const off = W.classrooms.classrooms.find((c) => c.offCampusId);
    if (off) expect(classRushPlan(data, off.id, 10_000, 0).quest).toBeNull();
    expect(classRushPlan(data, 'NOPE-1', 10_000, 0).quest).toBeNull();
    expect(classRushPlan(data, on.id, 10, 20).quest).toBeNull();
  });
});

describe('off-campus rooms are never targeted', () => {
  it('excludes every offCampusId classroom from all classroom-picking generators', () => {
    const off = new Set(W.classrooms.classrooms.filter((c) => c.offCampusId !== undefined).map((c) => c.id));
    if (off.size === 0) return;
    const seen = new Set<string>();
    for (const seed of SEEDS) {
      for (const g of [generateFirstDay(data, seed), generatePhotoHunt(data, seed), generateFinalsDelivery(data, seed)]) {
        for (const o of g.quest?.objectives ?? []) {
          if (o.kind === 'enter-classroom' || o.kind === 'photo-identify') seen.add(o.classroomId);
          if (o.kind === 'carry' && o.dropoff.kind === 'classroom') seen.add(o.dropoff.classroomId);
        }
      }
      for (const id of generateHideSeek(data, seed).quest ? (generateHideSeek(data, seed) as { config: { classroomIds: string[] } }).config.classroomIds : []) seen.add(id);
    }
    for (const id of off) expect(seen.has(id)).toBe(false);
  });
});

describe('sparse or broken data never throws', () => {
  const gens: [string, Gen][] = [
    ['first-day', generateFirstDay], ['photo-hunt', generatePhotoHunt], ['finals-delivery', generateFinalsDelivery],
    ['game-day', generateGameDay], ['dorm-move-in', generateDormMoveIn], ['swing-trials', generateSwingTrial],
    ['landmark-tour', generateLandmarkTour], ['tunnel-survey', generateTunnelSurvey], ['bear-tag', generateBearTag], ['hide-seek', generateHideSeek],
  ];
  const empty: QuestData = { zones: {}, classrooms: [] };
  const bare: QuestData = { zones: { ucla: { id: 'ucla', bounds: W.ucla.bounds, buildings: [], busStops: [] } }, classrooms: W.classrooms.classrooms.slice(0, 50) };
  const junk = { zones: { ucla: { id: 'ucla', bounds: W.ucla.bounds, buildings: [{ id: 'x' }], busStops: [{}] } }, classrooms: [null, {}, { id: 'A', osmBuildingId: 'x' }], dorms: [null, {}], pois: [null, { zone: 'ucla', kind: 'cafe', name: 'c' }], tunnelStamps: [null, {}], seatSections: [null] } as unknown as QuestData;
  for (const [name, gen] of gens) {
    it(`${name}: null + reason`, () => {
      for (const d of [empty, bare, junk]) {
        const r = gen(d, 42);
        expect(r.quest).toBeNull();
        expect(typeof r.reason).toBe('string');
        expect(r.reason!.length).toBeGreaterThan(10);
      }
    });
  }
  it('a tiny valid world still generates what it can', () => {
    const tiny = questDataFromFiles({
      ucla: { ...W.ucla, buildings: W.ucla.buildings.filter((b) => ['ROYCE', 'POWELL', 'BOELTER', 'MS'].includes(b.code ?? '')), busStops: [] },
      classrooms: { ...W.classrooms, classrooms: W.classrooms.classrooms.filter((c) => ['ROYCE', 'POWELL', 'BOELTER', 'MS'].includes(c.buildingCode)) },
    });
    expect(generateFirstDay(tiny, 5).quest).not.toBeNull();
    expect(generateFirstDay(tiny, 5, { stops: 5 }).quest).toBeNull();
    expect(generateFinalsDelivery(tiny, 5).quest).toBeNull();     // no POIs
    expect(generateLandmarkTour(tiny, 5).quest).not.toBeNull();   // Royce, Powell, Boelter are enough for a short tour
  });
});

describe('mulberry32', () => {
  it('is deterministic, in [0,1) and well spread', () => {
    const a = mulberry32(123), b = mulberry32(123), c = mulberry32(124);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(xs.slice(0, 5)).not.toEqual(Array.from({ length: 5 }, () => c()));
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
    // reference values pin the algorithm so client and server can never drift apart
    const r = mulberry32(1);
    expect([r(), r()].map((x) => Math.floor(x * 1e6))).toEqual([627073, 2735]);
  });
});
