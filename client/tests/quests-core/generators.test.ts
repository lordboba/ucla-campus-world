import { importanceContext } from '../../../shared/importance.ts';
import { indexQuestData } from '../../../shared/quests/data.ts';
import { describe, expect, it } from 'vitest';
import type { XZ, ZoneId } from '../../../shared/types.ts';
import {
  WALK_SPEED, distXZ, dormRoomFloor, generateBearTag, generateDormMoveIn, generateFinalsDelivery, generateFirstDay,
  generateGameDay, generateHideSeek, generateLandmarkTour, generatePhotoHunt, generateSwingTrial, generateTunnelSurvey,
  classRushPlan, hashSeed, isGood, mulberry32, questDataFromFiles, resolveLandmarks, simulateKick, solveKick, roofHeightAt } from '../../../shared/quests.ts';
import type { QuestData, QuestObjective, QuestPlace, QuestPlan, QuestTarget } from '../../../shared/quests.ts';
import { deepFreeze, loadWorld } from './helpers.ts';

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
    // every building with a reachable classroom (THE ENTERABLE RULE: signature interiors and dorm classroom wings)
    expect(usedBuildings.size).toBe(indexQuestData(data).roomsByBuilding.size);
  });
});

describe('Photo Hunt', () => {
  it('200 seeds: always a room that really has that photo', () => {
    const roomsUsed = new Set<string>();
    const photoRooms = indexQuestData(data).rooms.filter((c) => c.photos.length > 0).length;
    expect(photoRooms).toBeGreaterThan(5);
    sweep((d, s) => generatePhotoHunt(d, s), Math.min(60, photoRooms), (p) => {
      const o = p.objectives[0]!;
      if (o.kind !== 'photo-identify') throw new Error('expected photo-identify');
      roomsUsed.add(o.classroomId);
      expect(o.hints[1]!.text).toContain(rooms.get(o.classroomId)!.buildingName);
      expect(o.label).not.toContain(rooms.get(o.classroomId)!.buildingName); // the label must not give it away
      expect(p.summary).not.toContain(rooms.get(o.classroomId)!.room);
    });
    expect(roomsUsed.size).toBe(photoRooms);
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
      expect(o.items).toBe(3);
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
  it('200 seeds: all 8 campus landmarks once each, one classroom stop in an enterable building, optional bus legs last', () => {
    const idx = indexQuestData(data);
    sweep((d, s) => generateLandmarkTour(d, s), 8, (p) => {
      const required = p.objectives.filter((o) => o.optional !== true);
      const optional = p.objectives.filter((o) => o.optional === true);
      expect(required).toHaveLength(9);
      const plaques = required.filter((o) => o.kind === 'read-plaque');
      expect(new Set(plaques.map((o) => (o.kind === 'read-plaque' ? o.landmarkId : ''))).size).toBe(8);
      // the indoor stop (THE ENTERABLE RULE: only fleshed-out interiors open): a room the quest index offers, in Royce
      // Hall when it has one (the signature interior on the quad), never Boelter 3420
      const rooms = required.filter((o) => o.kind === 'enter-classroom');
      expect(rooms).toHaveLength(1);
      const room = rooms[0]!;
      if (room.kind !== 'enter-classroom') throw new Error('shape');
      expect(idx.roomById.has(room.classroomId)).toBe(true);
      if (idx.roomsByBuilding.get('way/422876632')?.length) expect(room.buildingId).toBe('way/422876632');
      expect(required.some((o) => o.kind === 'read-plaque' && o.landmarkId === 'boelter-3420')).toBe(false);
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
      expect(o.needed).toBe(4);
      expect(o.stampIds).toHaveLength(6);
      expect(new Set(o.stampIds).size).toBe(6);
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
    expect(used.size).toBeGreaterThanOrEqual(3);
    const boelter = [...buildings.values()].find((b) => b.code === 'ROYCE')!; // a building with a reachable classroom
    expect(generateHideSeek(data, 1, { buildingId: boelter.id }).quest).not.toBeNull();
    // regression (fun review r1): during the round the guide still points at the building (the hider had no waypoint)
    const play = generateHideSeek(data, 1, { buildingId: boelter.id }).quest!.objectives.find((o) => o.kind === 'hide-seek-role')!;
    expect(play.kind === 'hide-seek-role' && play.place?.zone).toBe('ucla');
    expect(generateHideSeek(data, 1, { buildingId: 'way/0' }).quest).toBeNull();
  });
  it('Class Rush plan mirrors the server target and rejects off-campus rooms', () => {
    const on = indexQuestData(data).rooms[0]!;
    const r = classRushPlan(data, on.id, 10_000, 4_000);
    expect(r.quest!.timeLimitMs).toBe(6_000);
    checkObjective(r.quest!.objectives[0]!);
    const off = W.classrooms.classrooms.find((c) => c.offCampusId);
    if (off) expect(classRushPlan(data, off.id, 10_000, 0).quest).toBeNull();
    expect(classRushPlan(data, 'NOPE-1', 10_000, 0).quest).toBeNull();
    expect(classRushPlan(data, on.id, 10, 20).quest).toBeNull();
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
  it('every generator answers empty, bare and junk worlds with null + a reason', () => {
    for (const [name, gen] of gens) for (const d of [empty, bare, junk]) {
      const r = gen(d, 42);
      expect(r.quest, name).toBeNull();
      expect(typeof r.reason === 'string' && r.reason.length > 10, name).toBe(true);
    }
  });
  it('a tiny valid world still generates what it can', () => {
    const tiny = questDataFromFiles({
      ucla: { ...W.ucla, buildings: W.ucla.buildings.filter((b) => ['ROYCE', 'POWELL', 'BOELTER', 'MS'].includes(b.code ?? '')), busStops: [] },
      classrooms: { ...W.classrooms, classrooms: W.classrooms.classrooms.filter((c) => ['ROYCE', 'POWELL', 'BOELTER', 'MS'].includes(c.buildingCode)) },
    });
    // the four halls stand in for buildings with fleshed-out interiors (THE ENTERABLE RULE): their rooms are reachable
    tiny.importance = importanceContext({ signature: tiny.zones.ucla!.buildings.map((b) => b.id) });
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

// ================================================================ edge cases, fuzzing and regressions
// ---------------------------------------------------------------- generators
describe('generators: hostile options and solvability', () => {

  it('generators never mutate the data they are given (deep-frozen world, 5 seeds)', () => {
    const frozen = deepFreeze(questDataFromFiles({
      ucla: JSON.parse(JSON.stringify(W.ucla)), rosebowl: W.rosebowl ? JSON.parse(JSON.stringify(W.rosebowl)) : null,
      classrooms: JSON.parse(JSON.stringify(W.classrooms)), dorms: W.dorms ? JSON.parse(JSON.stringify(W.dorms)) : null,
      // the same inputs as helpers.loadWorld() gives `data` (facts supply the landmark plaque texts)
      facts: W.facts ? JSON.parse(JSON.stringify(W.facts)) : null, dining: W.dining ? JSON.parse(JSON.stringify(W.dining)) : null,
      pois: W.pois ? JSON.parse(JSON.stringify(W.pois)) : null, tunnels: W.tunnels ? JSON.parse(JSON.stringify(W.tunnels)) : null,
      ...(data.seatSections ? { seatSections: JSON.parse(JSON.stringify(data.seatSections)) } : {}),
    }));
    for (let seed = 0; seed < 5; seed++) {
      for (const g of [generateFirstDay, generatePhotoHunt, generateFinalsDelivery, generateGameDay, generateDormMoveIn, generateSwingTrial, generateLandmarkTour, generateTunnelSurvey, generateBearTag, generateHideSeek]) {
        const a = g(frozen, seed);
        const b = g(data, seed);
        // a TypeError from writing to frozen data would surface as { quest: null, reason }
        expect(a.quest === null ? a.reason : null, g.name).toBe(b.quest === null ? b.reason : null);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      }
    }
  });

  it('time-trial rings are never inside a solid building: every ring clears every roof it touches', () => {
    const ucla = data.zones.ucla!;
    let lifted = 0;
    for (let seed = 0; seed < 200; seed++) {
      const o = generateSwingTrial(data, seed).quest!.objectives[0]!;
      if (o.kind !== 'time-trial') throw new Error('expected a time trial');
      for (const c of o.checkpoints) {
        const roof = roofHeightAt(ucla, c.pos, c.radius);
        expect(c.y, `seed ${seed} ring at ${c.pos.join(',')}`).toBeGreaterThanOrEqual(Math.round(roof + 6) - 1);
        if (roof > 0) lifted++;
      }
    }
    expect(lifted).toBeGreaterThan(100); // the check is not vacuous: plenty of rings do sit over buildings
    // independent check of roofHeightAt itself: a building centroid inside its own outline reports >= its height
    let checked = 0;
    for (const b of W.ucla.buildings.slice(0, 300)) {
      if (b.height > 0 && roofHeightAt(ucla, b.footprint[0]!, 0.5) >= b.height) checked++;
    }
    expect(checked).toBeGreaterThan(290);
    expect(roofHeightAt(ucla, [ucla.bounds.minX - 500, ucla.bounds.minZ - 500], 10)).toBe(0);
    // footprint-less summaries still work (centroid fallback)
    expect(roofHeightAt({ buildings: [{ id: 'b', centroid: [0, 0], entrances: [], height: 20 }] }, [10, 10], 5)).toBe(20);
    expect(roofHeightAt({ buildings: [{ id: 'b', centroid: [0, 0], entrances: [], height: 20 }] }, [100, 10], 5)).toBe(0);
  });

  it('dorm move-in: the default room number is one every generated floor has (x01..x04), on a real floor', () => {
    if (!W.dorms) return;
    const byId = new Map(W.dorms.dorms.map((d) => [d.id, d]));
    for (let seed = 0; seed < 200; seed++) {
      const q = generateDormMoveIn(data, seed).quest!;
      const o = q.objectives[0]!;
      if (o.kind !== 'carry' || o.dropoff.kind !== 'dorm-room') throw new Error('expected a dorm carry');
      const dorm = byId.get(o.dropoff.dormId)!;
      const n = parseInt(o.dropoff.room, 10);
      expect(o.dropoff.floor).toBeGreaterThanOrEqual(1);
      expect(o.dropoff.floor).toBeLessThanOrEqual(dorm.floors);
      expect(Math.floor(n / 100)).toBe(o.dropoff.floor);
      expect(n % 100).toBeGreaterThanOrEqual(1);
      expect(n % 100).toBeLessThanOrEqual(4);
    }
    // an integrator-supplied room list wins, and junk entries in it are ignored
    const q = generateDormMoveIn(data, 1, { roomNumbers: () => [null as never, { room: '', floor: 1 }, { room: 'B12', floor: 2 }] }).quest!;
    const o = q.objectives[0]!;
    expect(o.kind === 'carry' && o.dropoff.kind === 'dorm-room' && o.dropoff.room).toBe('B12');
  });

});

// ---------------------------------------------------------------- rules that real data alone cannot prove
describe('rules checked on synthetic worlds (the real files never exercise them)', () => {
  const bounds = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
  const bld = (id: string, x: number, name?: string, kind?: string) => ({ id, ...(name ? { name } : {}), ...(kind ? { kind } : {}), centroid: [x, 0] as [number, number], entrances: [[x, 10] as [number, number]], height: 12 });
  // synthetic halls stand in for buildings with fleshed-out interiors (THE ENTERABLE RULE), so their rooms are reachable
  const open = (ids: string[]) => importanceContext({ signature: ids });
  const room = (id: string, buildingId: string, extra: Record<string, unknown> = {}) => ({
    id, buildingCode: 'XX', buildingName: `Hall ${buildingId}`, room: id.split('-')[1]!, floor: 1, features: [], photos: [`photos/${id}.webp`],
    generalAssignment: true, osmBuildingId: buildingId, ...extra,
  });

  it('a classroom flagged off-campus is never used, even when it also names an on-campus building', () => {
    const d = {
      zones: { ucla: { id: 'ucla' as const, bounds, buildings: [bld('a', 0, 'A'), bld('b', 40, 'B'), bld('c', 80, 'C'), bld('d', 120, 'D'), bld('e', 160, 'E')], busStops: [] } },
      classrooms: [room('A-1', 'a'), room('B-1', 'b'), room('C-1', 'c'), room('D-1', 'd'), room('E-1', 'e', { offCampusId: 'clark' }), room('E-2', 'e', { offCampusId: 'clark' })],
      importance: open(['a', 'b', 'c', 'd', 'e']),
    };
    for (let seed = 0; seed < 60; seed++) {
      const fd = generateFirstDay(d, seed).quest!;
      for (const o of fd.objectives) expect(o.kind === 'enter-classroom' && o.buildingId).not.toBe('e');
      const ph = generatePhotoHunt(d, seed).quest!.objectives[0]!;
      expect(ph.kind === 'photo-identify' && ph.buildingId).not.toBe('e');
    }
    expect(generateFirstDay(d, 1, { stops: 5 }).quest).toBeNull(); // only 4 usable buildings
    expect(generateHideSeek(d, 1, { buildingId: 'e', minRooms: 2 }).quest).toBeNull();
  });

  it('a delivery never ends in the building it was picked up in, however close the buildings are', () => {
    const d = {
      zones: { ucla: { id: 'ucla' as const, bounds, buildings: [bld('a', 0, 'A'), bld('b', 30, 'B')], busStops: [] } },
      classrooms: [room('A-1', 'a'), room('A-2', 'a'), room('A-3', 'a'), room('A-4', 'a'), room('B-1', 'b')],
      pois: [{ id: 'node/1', kind: 'cafe' as const, name: 'Counter', zone: 'ucla' as const, pos: [0, 5] as [number, number], buildingId: 'a' }],
      importance: open(['a', 'b']),
    };
    for (let seed = 0; seed < 60; seed++) {
      const q = generateFinalsDelivery(d, seed).quest!;
      expect(q.objectives).toHaveLength(1);
      const o = q.objectives[0]!;
      expect(o.kind === 'carry' && o.dropoff.kind === 'classroom' && o.dropoff.classroomId).toBe('B-1');
    }
    // with every classroom inside the pickup building there is nowhere to deliver: null + reason, no throw
    const same = { ...d, classrooms: d.classrooms.filter((c) => c.osmBuildingId === 'a'), zones: { ucla: { ...d.zones.ucla, buildings: [bld('a', 0, 'A'), bld('b', 30, 'B')] } } };
    const r = generateFinalsDelivery(same, 1);
    expect(r.quest).toBeNull();
    expect(r.reason).toMatch(/finals-delivery/);
  });

  it('only named, whole, ENTERABLE buildings get a building stamp (no anonymous sheds, no building parts, no exterior-only buildings)', async () => {
    const { buildStampBook, stampKey } = await import('../../../shared/quests.ts');
    const { buildingImportance } = await import('../../../shared/importance.ts');
    const { importanceOfQuestData } = await import('../../../shared/quests/data.ts');
    // 'a' hosts a classroom in a signature interior; 'c' hosts one with only a generic interior (no door); 'x' is named
    // but nothing makes it important
    const room = { id: 'A-1', buildingCode: 'A', buildingName: 'A', room: '1', floor: 1, features: [], photos: [], generalAssignment: true, osmBuildingId: 'a' };
    const generic = { ...room, id: 'C-1', buildingCode: 'C', buildingName: 'C', osmBuildingId: 'c' };
    const book = buildStampBook({ zones: { ucla: { id: 'ucla', bounds, buildings: [bld('a', 0, 'A'), bld('c', 160, 'C'), bld('x', 120, 'X'), bld('anon', 40), bld('part', 80, 'Tower', 'part')], busStops: [] } }, classrooms: [room, generic], importance: importanceContext({ classrooms: [room, generic], signature: ['a'] }) });
    expect(book.keys.building).toEqual([stampKey('building', 'a')]);
    expect(book.keys.classroom).toEqual([stampKey('classroom', 'A-1')]);
    const real = buildStampBook(data);
    const ctx = importanceOfQuestData(data);
    const named = new Set([...W.ucla.buildings, ...(W.rosebowl?.buildings ?? [])].filter((b) => b.name && (b.kind as string) !== 'part' && buildingImportance(b, ctx).enterable).map((b) => stampKey('building', b.id)));
    expect(new Set(real.keys.building)).toEqual(named);
    expect(named.size).toBeGreaterThan(20);
  });
});
