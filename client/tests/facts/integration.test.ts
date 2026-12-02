// Integration-stage checks against the REAL published files: Almanac totals == shared/quests stamp book,
// reachability rules (places / POIs inside buildings), room-slug plaques, sourced landmark text, credits wording.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Building, FactFile, Zone } from '../../../shared/types.ts';
import { questDataFromFiles, resolveLandmarks } from '../../../shared/quests/data.ts';
import { buildStampBook } from '../../../shared/quests/stamps.ts';
import { hasUsableDoor, isEnterable } from '../../src/data/campus.ts';
import { installImportanceFromWorld } from '../../scripts/importance-node.ts';
import { Almanac } from '../../src/facts/almanac.ts';
import { buildLandmarkView } from '../../src/facts/almanacView.ts';
import { StampCatalog } from '../../src/facts/catalog.ts';
import { FactIndex } from '../../src/facts/factIndex.ts';
import { buildLandmarks, landmarksFromStampKeys } from '../../src/facts/landmarks.ts';
import { anchorPlaces, containingBuilding, depthInside, indoorStamps, outsideDoor, relocatePlaces, streetSideStamps, type ReachBuilding } from '../../src/facts/reach.ts';
import { ProximityStamper, PROXIMITY_CATEGORIES } from '../../src/facts/stamper.ts';
import { STAMP_CATEGORIES, type StampDef } from '../../src/facts/types.ts';
import { CREDITS, CREDIT_NOTES } from '../../src/menu/credits.ts';
import { royceAsymmetry } from '../../src/landmarks/royce.ts';
import { landmarkStatues } from '../../src/world/venues.ts';
import { worldFiles } from './_data.ts';

installImportanceFromWorld(); // THE ENTERABLE RULE from the published files, as in the game
const enterable = (b: ReachBuilding): boolean => isEnterable(b as Building);
// as in app/features/facts.ts: a plaque inside ANY solid building with a door stands at that door
const solidWithDoor = (b: ReachBuilding): boolean => hasUsableDoor(b);

async function real() {
  const w = await worldFiles();
  const jrs = w.jrs;
  if (!w.ucla || !w.classrooms || !w.facts) return null;
  const zones = [w.ucla, w.rosebowl, jrs].filter((z): z is Zone => !!z);
  const qd = questDataFromFiles({ ucla: w.ucla, rosebowl: w.rosebowl, jrs, classrooms: w.classrooms, dorms: w.dorms, facts: w.facts, pois: w.pois, tunnels: w.tunnels });
  const book = buildStampBook(qd);
  const landmarks = landmarksFromStampKeys(book.keys.landmark, resolveLandmarks(qd).values(), w.pois);
  const byId = new Map<string, Building>();
  for (const z of zones) for (const b of z.buildings) byId.set(`${z.id}|${b.id}`, b);
  const include = (def: StampDef): boolean => {
    if (def.zone && !zones.some((z) => z.id === def.zone)) return false;
    if (def.category !== 'building') return true;
    const b = byId.get(`${def.zone}|${def.id}`);
    return !b || isEnterable(b);
  };
  const reach = relocatePlaces(w.facts, zones, solidWithDoor);
  const catalog = new StampCatalog({ facts: reach.file, zones, classrooms: w.classrooms, dorms: w.dorms, pois: w.pois, tunnels: w.tunnels, landmarks, include,
    isEnterable: (b) => !!b.name && b.kind !== 'part' && isEnterable(b as Building) }); // named + THE rule: what the feature passes
  return { w, zones, book, landmarks, catalog, reach };
}

describe('real files: the Almanac and the quest stamp book agree, and 100 % is reachable', () => {
  it('same keys per category as buildStampBook, with the reachability filter excluding nothing', async () => {
    const r = await real();
    if (!r) return;
    expect(r.catalog.excluded.map((d) => d.key)).toEqual([]);
    for (const c of STAMP_CATEGORIES) {
      expect(r.catalog.list(c).map((d) => d.key).sort(), c).toEqual([...r.book.keys[c]].sort());
    }
    expect(r.catalog.totalAll).toBe(r.book.total);
    expect(r.catalog.total('fact')).toBe(r.w.facts!.facts.length);
  });

  it('every building / dorm stamp has a usable door', async () => {
    const r = await real();
    if (!r) return;
    // only enterable buildings (THE rule) have a building stamp; every one of them has a door in the data
    const stamped = new Set(r.catalog.list('building').map((d) => d.id));
    expect(stamped.size).toBeGreaterThan(100);
    for (const z of r.zones) for (const b of z.buildings) {
      if (stamped.has(b.id)) expect(isEnterable(b) && hasUsableDoor(b), `${z.id} ${b.id} ${b.name}`).toBe(true);
      else if (b.name && b.kind !== 'part') expect(isEnterable(b), `${z.id} ${b.id} ${b.name} has no stamp`).toBe(false);
    }
    const ucla = new Map(r.zones[0].buildings.map((b) => [b.id, b]));
    for (const d of r.w.dorms?.dorms ?? []) {
      if (!r.catalog.has(`dorm:${d.id}`)) continue;
      expect(d.osmBuildingIds.some((id) => { const b = ucla.get(id); return !!b && isEnterable(b); }), d.id).toBe(true);
    }
  });

  it('no fact marker stands inside a building solid after relocatePlaces (and the moved ones gain a building id)', async () => {
    const r = await real();
    if (!r) return;
    for (const p of r.reach.file.places) {
      const hit = containingBuilding(r.zones.find((z) => z.id === p.zone), p.pos[0], p.pos[1], solidWithDoor);
      expect(hit ? hit.depth : 0, `${p.id} ${p.name}`).toBeLessThan(1.5);
    }
    for (const m of r.reach.moved) if (m.buildingId) expect(r.reach.file.places.find((p) => p.id === m.placeId)?.buildingId).toBe(m.buildingId);
    // no plaque stands on a spawn point (it would be inside every arriving player), but one stays within reach of it
    for (const z of r.zones) {
      const sp = (z as { spawn?: [number, number] }).spawn;
      if (!sp) continue;
      for (const p of r.reach.file.places) if (p.zone === z.id) expect(Math.hypot(p.pos[0] - sp[0], p.pos[1] - sp[1]), `${p.id} on the ${z.id} spawn`).toBeGreaterThan(1.6);
    }
    expect(r.w.facts!.places.every((p, i) => r.reach.moved.some((m) => m.placeId === p.id) || r.reach.file.places[i] === p)).toBe(true); // input untouched
  });

  it('every proximity stamp can be earned: on foot outside, or by entering the building that contains it', async () => {
    const r = await real();
    if (!r) return;
    const prox: StampDef[] = [];
    for (const c of PROXIMITY_CATEGORIES) prox.push(...r.catalog.list(c));
    const poiBuilding = new Map((r.w.pois?.pois ?? []).filter((p) => p.buildingId).map((p) => [p.id, p.buildingId!]));
    const indoor = indoorStamps(prox, r.zones, enterable, (d) => poiBuilding.get(d.id));
    const street = streetSideStamps(prox, r.zones, enterable);
    const viaBuilding = new Set<StampDef>();
    for (const l of indoor.values()) for (const d of l) viaBuilding.add(d);
    expect(prox.length).toBeGreaterThan(150);
    for (const d of prox) {
      expect(d.pos, d.key).toBeTruthy();
      const zone = r.zones.find((z) => z.id === d.zone)!;
      const b = zone.bounds;
      expect(d.pos![0] >= b.minX && d.pos![0] <= b.maxX && d.pos![1] >= b.minZ && d.pos![1] <= b.maxZ, `${d.key} in bounds`).toBe(true);
      const hit = containingBuilding(zone, d.pos![0], d.pos![1], enterable);
      if (hit) expect(viaBuilding.has(d), `${d.key} is ${hit.depth.toFixed(1)} m inside ${hit.building.id}`).toBe(true);
      // inside an EXTERIOR-ONLY building (THE ENTERABLE RULE): awarded from the street at its door, or it is so
      // close to the wall that the ordinary proximity radius reaches it from outside
      const solid = hit ? null : containingBuilding(zone, d.pos![0], d.pos![1]);
      if (solid) {
        const st = street.find((x) => x.def === d);
        if (solid.depth >= 2) {
          expect(st, `${d.key} is ${solid.depth.toFixed(1)} m inside exterior-only ${solid.building.id}`).toBeTruthy();
          expect(containingBuilding(zone, st!.pos[0], st!.pos[1]), `${d.key}: street point is outdoors`).toBeNull();
        }
      }
    }
    expect(street.length).toBeGreaterThan(20);
    // the stamper really awards an outdoor one at its position
    const outdoor = prox.find((d) => !viaBuilding.has(d) && d.zone === 'ucla')!;
    const almanac = new Almanac({ storage: null });
    expect(new ProximityStamper(r.catalog, 'ucla', almanac).update(outdoor.pos![0] + 2, outdoor.pos![1]).map((d) => d.key)).toContain(outdoor.key);
  });

  it('a room id finds its "place/<slug>" plaque (BOELTER-3420 has no classroomId in the real file)', async () => {
    const r = await real();
    if (!r) return;
    const index = new FactIndex(r.w.facts);
    expect(index.placesFor('BOELTER-3420').map((p) => p.id)).toEqual(['place/boelter-3420']);
    expect(index.placesFor('boelter-3420').map((p) => p.id)).toEqual(['place/boelter-3420']);
    expect(index.placesFor('relation/6287582').map((p) => p.id).sort()).toEqual(['place/boelter-3420', 'relation/6287582']);
    expect(index.warnings).toEqual([]);
    expect(r.w.facts!.facts.filter((f) => f.legend || f.category === 'legend')).toHaveLength(2);
  });
});

describe('reach helpers', () => {
  const sq = (x: number, z: number, s: number): [number, number][] => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];
  const hall: ReachBuilding = { id: 'way/1', name: 'Hall', kind: 'university', footprint: sq(0, 0, 40), holes: [sq(15, 15, 10)], centroid: [20, 20], entrances: [[20, 40], [0, 20]] };
  const shed: ReachBuilding = { id: 'way/2', footprint: sq(100, 0, 10), centroid: [105, 5], entrances: [] };
  const zones = [{ id: 'ucla' as const, buildings: [hall, shed] }];
  const all = (): boolean => true;

  it('depthInside: solid, courtyard hole, outside, raised building part', () => {
    expect(depthInside(hall, 5, 20)).toBeCloseTo(5, 6);
    expect(depthInside(hall, 20, 20)).toBe(0); // courtyard
    expect(depthInside(hall, -1, 20)).toBe(0);
    expect(depthInside({ ...hall, minHeight: 6 }, 5, 20)).toBe(0); // a bridge overhead is not a solid at ground level
    expect(outsideDoor(hall, [20, 40])).toEqual([20, 42]);
  });

  it('relocatePlaces moves a place inside a solid to the nearest door and leaves the rest alone', () => {
    const file: FactFile = {
      generatedAt: '', sources: [],
      places: [
        { id: 'place/cafe', name: 'Cafe', zone: 'ucla', pos: [5, 22] },
        { id: 'place/yard', name: 'Courtyard', zone: 'ucla', pos: [20, 20] },
        { id: 'place/lawn', name: 'Lawn', zone: 'ucla', pos: [60, 60] },
        { id: 'place/shed', name: 'In a doorless shed', zone: 'ucla', pos: [105, 5] },
      ],
      facts: [],
    };
    const r = relocatePlaces(file, zones, all);
    expect(r.moved.map((m) => m.placeId)).toEqual(['place/cafe']);
    expect(r.file.places[0]).toMatchObject({ pos: [-2, 20], buildingId: 'way/1' });
    expect(r.file.places.slice(1)).toEqual(file.places.slice(1));
    expect(file.places[0].pos).toEqual([5, 22]);
    const same = { ...file, places: file.places.slice(1, 3) };
    expect(relocatePlaces(same, zones, all).file).toBe(same);
  });

  it('relocatePlaces steps a plaque off the spawn point, to a free spot within the discovery radius', () => {
    const file: FactFile = { generatedAt: '', sources: [], places: [{ id: 'place/start', name: 'Start', zone: 'ucla', pos: [60.3, 60] }, { id: 'place/lawn', name: 'Lawn', zone: 'ucla', pos: [70, 60] }], facts: [] };
    const withSpawn = zones.map((z) => ({ ...z, spawn: [60, 60] as [number, number] }));
    const r = relocatePlaces(file, withSpawn, all);
    expect(r.moved.map((m) => [m.placeId, m.buildingId])).toEqual([['place/start', '']]);
    const d = Math.hypot(r.file.places[0].pos[0] - 60, r.file.places[0].pos[1] - 60);
    expect(d).toBeGreaterThan(1.6);
    expect(d).toBeLessThan(3);
    expect(r.file.places[0].buildingId).toBeUndefined();
    expect(r.file.places[1]).toBe(file.places[1]);
    expect(file.places[0].pos).toEqual([60.3, 60]);
  });

  it('indoorStamps maps contained and linked stamps to their building', () => {
    const defs: StampDef[] = [
      { key: 'dining:a', category: 'dining', id: 'a', name: 'A', zone: 'ucla', pos: [5, 5] },
      { key: 'dining:b', category: 'dining', id: 'b', name: 'B', zone: 'ucla', pos: [60, 60] },
      { key: 'landmark:c', category: 'landmark', id: 'c', name: 'C', zone: 'ucla', pos: [20, 42] },
    ];
    const m = indoorStamps(defs, zones, all, (d) => (d.id === 'c' ? 'way/1' : undefined));
    expect([...m.keys()]).toEqual(['way/1']);
    expect(m.get('way/1')!.map((d) => d.id).sort()).toEqual(['a', 'c']);
  });

  it('the catalog include filter removes stamps from the totals and lists them', () => {
    const c = new StampCatalog({ landmarks: [{ id: 'a', name: 'A', zone: 'ucla', pos: [0, 0] }, { id: 'b', name: 'B', zone: 'ucla', pos: [5, 5] }], include: (d) => d.id !== 'b' });
    expect(c.total('landmark')).toBe(1);
    expect(c.has('landmark:b')).toBe(false);
    expect(c.excluded.map((d) => d.key)).toEqual(['landmark:b']);
  });

  it('anchorPlaces: a place published on a statue reads from in front of the plinth; other places and the input stay', () => {
    const file = { generatedAt: '', sources: [], facts: [], places: [
      { id: 'place/statue', name: 'Statue', zone: 'ucla' as const, pos: [10, 10] as [number, number] },
      { id: 'place/near', name: 'Near', zone: 'ucla' as const, pos: [10, 13] as [number, number] },
      { id: 'place/other-zone', name: 'Elsewhere', zone: 'rosebowl' as const, pos: [10, 10] as [number, number] },
    ] } as unknown as FactFile;
    const r = anchorPlaces(file, [{ zone: 'ucla', at: [10.2, 10.1], to: [10.24, 8.06] }]);
    expect(r.moved).toEqual([{ placeId: 'place/statue', buildingId: '', from: [10, 10], to: [10.2, 8.1] }]);
    expect(r.file.places.map((p) => p.pos)).toEqual([[10.2, 8.1], [10, 13], [10, 10]]);
    expect(file.places[0].pos).toEqual([10, 10]);
    expect(anchorPlaces(file, []).file).toBe(file);
    expect(anchorPlaces(file, [{ zone: 'ucla', at: [50, 50], to: [50, 48] }]).file).toBe(file);
  });
});

describe('the John Wooden statue (Pauley Pavilion north plaza)', () => {
  it('has its own fact plaque in front of the plinth and a landmark stamp, in both stamp books', async () => {
    const r = await real();
    if (!r) return;
    const [statue] = landmarkStatues(r.w.ucla!, () => 0);
    expect(statue.name).toBe('John Wooden statue');
    const place = r.w.facts!.places.find((p) => p.id === 'place/john-wooden-statue')!;
    expect([place.name, place.zone, place.buildingId]).toEqual(['John Wooden statue', 'ucla', undefined]);
    expect(Math.hypot(place.pos[0] - statue.x, place.pos[1] - statue.z)).toBeLessThan(0.5);   // published on the map's statue node = the model's plinth
    const here = r.w.facts!.facts.filter((f) => f.placeId === place.id);
    expect(here.map((f) => f.id).sort()).toEqual(['wooden-statue-dedicated-2012', 'wooden-statue-wizard-of-westwood']);
    for (const f of here) expect(f.sourceUrl).toMatch(/^https:\/\/en\.wikipedia\.org\/wiki\/(Pauley_Pavilion|John_Wooden)$/);
    // the court fact stays with the arena (it is about the floor inside), it is not told twice
    expect(r.w.facts!.facts.find((f) => f.id === 'pauley-nell-and-john-wooden-court')!.placeId).toBe('way/422876622');
    // in the game the plaque stands 2 m in front of the figure, outside the plinth and outside every building
    const anchored = anchorPlaces(r.reach.file, [{ zone: 'ucla', at: [statue.x, statue.z], to: statue.front(2) }]);
    expect(anchored.moved.map((m) => [m.placeId, m.to])).toEqual([['place/john-wooden-statue', [-223.5, 8.3]]]);
    expect(containingBuilding(r.zones.find((z) => z.id === 'ucla'), -223.5, 8.3)).toBeNull();
    // one Landmarks stamp, with the same key in the Almanac catalog and in the quest stamp book; the sculpture stamp of the map node stays
    const lm = r.landmarks.find((l) => l.id === 'wooden-statue')!;
    expect([lm.name, lm.poiId, lm.pos]).toEqual(['John Wooden statue', 'node/8039231557', [-223.5, 10.3]]);
    expect(r.book.keys.landmark.filter((k) => /wooden|8039231557/.test(k))).toEqual(['landmark:wooden-statue']);
    expect(r.catalog.has('landmark:wooden-statue')).toBe(true);
    expect(r.catalog.has('sculpture:node/8039231557')).toBe(true);
    expect(r.book.byPoi.get('node/8039231557')!.slice().sort()).toEqual(['landmark:wooden-statue', 'sculpture:node/8039231557']);
    // the Landmarks tab finds the statue's two facts
    const row = buildLandmarkView([lm], new Almanac(), new FactIndex(anchored.file)).find((x) => x.def.id === 'wooden-statue')!;
    expect(row.factsTotal).toBe(2);
  });
});

describe('nothing unsourced is presented as fact', () => {
  it('landmark entries carry no free-text blurb; the Landmarks tab line is a discovered fact title or the area', async () => {
    const w = await worldFiles();
    const built = buildLandmarks({ zones: [w.ucla, w.rosebowl, w.jrs].filter((z): z is Zone => !!z), pois: w.pois, facts: w.facts, classrooms: w.classrooms });
    for (const l of built.landmarks) expect(l.blurb, l.id).toBeUndefined();
    if (!w.facts) return;
    const index = new FactIndex(w.facts);
    const almanac = new Almanac({ storage: null });
    const royce = { id: 'royce-hall', name: 'Royce Hall', zone: 'ucla' as const, pos: [187, -237.8] as [number, number], buildingId: 'way/422876632', blurb: 'Twin towers that differ on purpose' };
    let row = buildLandmarkView([royce], almanac, index)[0];
    expect(row.line).toBe(row.area);
    almanac.discoverFact('royce-model-santambrogio-unequal-towers');
    row = buildLandmarkView([royce], almanac, index)[0];
    expect(row.line).toBe(index.fact('royce-model-santambrogio-unequal-towers')!.title);
    expect(JSON.stringify(row.line)).not.toContain('differ on purpose');
  });

  it('the Royce plaque wording stays within the verified fact', async () => {
    const w = await worldFiles();
    const fact = w.facts?.facts.find((f) => f.id === royceAsymmetry.sourceFactId);
    if (w.facts) expect(fact, 'royce source fact exists in facts.json').toBeTruthy();
    for (const text of [royceAsymmetry.description, royceAsymmetry.sourceQuote]) {
      expect(text).toMatch(/Sant'Ambrogio/);
      expect(text).not.toMatch(/imperfect|on purpose|deliberate|nearly symmetrical|Royce(?: Hall)?'s (?:twin |two )?towers (?:are|differ)/i);
    }
    if (fact) expect(royceAsymmetry.sourceQuote).toBe(fact.text);
  });

  it('credits name every source without asserting a licence for the UCLA material', () => {
    const text = JSON.stringify([CREDITS, CREDIT_NOTES]);
    for (const needle of ['OpenStreetMap contributors', 'ODbL', '3DEP', 'Public domain', 'National Weather Service', 'Regents of the University of California',
      'project owner must confirm', 'procedural approximations, not real floor plans', 'imaginative approximation', 'independently verified', 'legends']) expect(text, needle).toContain(needle);
    for (const c of CREDITS.filter((x) => /UCLA/.test(x.source) && /Regents/.test(x.terms))) {
      expect(c.terms).toMatch(/no permission to redistribute is documented/);
      expect(c.terms).not.toMatch(/licensed under|used with permission|fair use/i);
    }
    // the page players see (public/credits.html, linked from the start screen and the Esc menu) says the same
    const page = readFileSync(fileURLToPath(new URL('../../public/credits.html', import.meta.url)), 'utf8').replace(/\s+/g, ' ');
    for (const needle of ['OpenStreetMap contributors', 'ODbL', '3DEP', 'Public domain', 'National Weather Service', 'Regents of the University of California',
      'project owner must confirm', 'procedural approximations, not real floor plans', 'imaginative approximation', 'independently verified', 'legends']) expect(page, needle).toContain(needle);
    expect(page).not.toMatch(/licensed under|used with permission|fair use/i);
  });
});
