// Tests of the fun-facts layer over the PUBLISHED file (client/public/world/facts.json) plus unit tests of the pure
// helpers in facts-lib.ts. The "published file is what the pipeline produces" check rebuilds from
// data/facts/verified/*.json (committed) and the same inputs `npm run facts` uses.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Building, FactFile, FactPlace, ZoneId } from '../../shared/types.ts';
import { nearestOnRing, pointInRing } from './osm-geo.ts';
import {
  CATEGORIES, CLASSROOM_GAP_MIN_ROOMS, FACT_SOURCE_HOSTS, LIMITS, LORE_WORDING, PLACE_OVERRIDES, REQUIRED_LANDMARKS, TARGET_TOTAL,
  VERIFIED_AT, buildFacts, candidateProblems, computeGaps, entranceOutside, inBounds, isAllowedSource, nameKey, offCampusAnchor,
  resolvePlace, sameClaim, sentenceCount, slugify, validateFactFile, type Candidate,
} from './facts-lib.ts';
import { FACTS_FILE, REPORT_FILE, loadContext, loadVerified } from './facts.ts';

assert.ok(existsSync(FACTS_FILE), `${FACTS_FILE} missing - run "npm run facts"`);
const file: FactFile = JSON.parse(readFileSync(FACTS_FILE, 'utf8'));
const { ctx, featureSource } = loadContext();
const placeById = new Map(file.places.map(p => [p.id, p]));
const factsAt = (pred: (p: FactPlace) => boolean) => file.facts.filter(f => { const p = placeById.get(f.placeId); return !!p && pred(p); });

/** The hosts the task allows facts to cite (kept literal here so that a change of the pipeline's list is noticed). */
const ALLOW_LIST = ['registrar.ucla.edu', 'sa.ucla.edu', 'dts.ucla.edu', 'housing.ucla.edu', 'portal.housing.ucla.edu', 'reslife.ucla.edu', 'newsroom.ucla.edu', 'www.ucla.edu', 'en.wikipedia.org'];

// ---------------------------------------------------------------- pure helpers

test('sentenceCount: initials, month abbreviations and decimals do not end a sentence', () => {
  assert.equal(sentenceCount('One. Two! Three?'), 3);
  assert.equal(sentenceCount('Designed by C.C. "Didi" Pei with his father, I.M. Pei. It withstands a magnitude 8.0 earthquake.'), 2);
  assert.equal(sentenceCount('On Feb. 19, 1926, a boulder was placed. It was dedicated on Oct. 25, 1926, "and nothing else", and rests there.'), 2);
  assert.equal(sentenceCount('No male visitors except Sundays from 1 p.m. to 5 p.m.'), 1);
  assert.equal(sentenceCount('He said "Go." Then he left.'), 2);
});

test('isAllowedSource: https + allow-listed host only', () => {
  assert.deepEqual([...FACT_SOURCE_HOSTS].sort(), [...ALLOW_LIST].sort());
  assert.ok(isAllowedSource('https://newsroom.ucla.edu/magazine/x'));
  assert.ok(!isAllowedSource('http://newsroom.ucla.edu/magazine/x'));
  assert.ok(!isAllowedSource('https://newsroom.ucla.edu.evil.example/x'));
  assert.ok(!isAllowedSource('https://dailybruin.com/x'));
  assert.ok(!isAllowedSource('not a url'));
});

test('nameKey / slugify', () => {
  assert.equal(nameKey("Founders' Rock"), nameKey('Founders Rock'));
  assert.equal(nameKey('The Bruin Bear'), 'bruin bear');
  assert.equal(nameKey('UCLA Lab School'), 'lab school');
  assert.equal(slugify('Mildred E. Mathias Botanical Garden'), 'mildred-e-mathias-botanical-garden');
  assert.equal(slugify('BOELTER-3420'), 'boelter-3420');
});

const goodCandidate = (over: Partial<Candidate> = {}): Candidate => ({
  id: 'test-fact', placeName: 'Royce Hall', placeKind: 'building',
  placeHint: { lat: 34.072853, lon: -118.44221, osmName: 'Royce Hall', registrarCode: 'ROYCE', zone: 'ucla' },
  title: 'A test title', text: 'Royce Hall stands seven stories high in the Italian Romanesque style, the test says.',
  sourceUrl: 'https://en.wikipedia.org/wiki/Royce_Hall', category: 'architecture', legend: false,
  verification: { evidenceQuote: 'seven stories', checkedUrl: 'https://en.wikipedia.org/wiki/Royce_Hall' },
  ...over,
});

test('candidateProblems: unverified, off-list, over-long and unflagged-lore candidates are rejected', () => {
  assert.deepEqual(candidateProblems(goodCandidate()), []);
  assert.ok(candidateProblems(goodCandidate({ verification: undefined })).some(p => /no verification record/.test(p)));
  assert.ok(candidateProblems(goodCandidate({ sourceUrl: 'https://dailybruin.com/a' })).some(p => /allow-listed/.test(p)));
  assert.ok(candidateProblems(goodCandidate({ text: 'x'.repeat(LIMITS.textMax + 1) })).some(p => /text length/.test(p)));
  assert.ok(candidateProblems(goodCandidate({ text: 'One sentence here. Two sentences here. Three sentences here. Four sentences here.' })).some(p => /sentences/.test(p)));
  assert.ok(candidateProblems(goodCandidate({ category: 'gossip' })).some(p => /category/.test(p)));
  assert.ok(candidateProblems(goodCandidate({ legend: true })).some(p => /lore wording/.test(p)));
  assert.deepEqual(candidateProblems(goodCandidate({ legend: true, category: 'legend', text: 'Campus legend says the towers were swapped overnight by rival students, a tale nobody documents.' })), []);
});

test('sameClaim: reworded repeats are duplicates, different claims about one place are not', () => {
  assert.ok(sameClaim(
    'Royce Hall stands seven stories high in the Italian Romanesque style, inspired by the Basilica of Sant\'Ambrogio in Milan.',
    'Inspired by Milan\'s Basilica of Sant\'Ambrogio, Royce Hall is seven stories high and Italian Romanesque in style.'));
  assert.ok(!sameClaim(
    'Albert Einstein addressed students at Royce Hall in 1932.',
    'In 1930 a Skinner pipe organ, shipped from Boston through the Panama Canal, was installed in Royce Hall.'));
});

test('entranceOutside: ~2 m outside the footprint, also for buildings without entrances', () => {
  const square: Building = {
    id: 'way/1', kind: 'yes', footprint: [[0, 0], [10, 0], [10, 10], [0, 10]], height: 10, levels: 2, centroid: [5, 5], entrances: [[5, 0]],
  };
  const p = entranceOutside(square);
  assert.ok(!pointInRing(p, square.footprint));
  assert.ok(Math.abs(nearestOnRing(square.footprint, p).dist - 2) < 0.11, `distance ${nearestOnRing(square.footprint, p).dist}`);
  assert.deepEqual(p, [5, -2]);
  const q = entranceOutside({ ...square, entrances: [] });
  assert.ok(!pointInRing(q, square.footprint) && Math.abs(nearestOnRing(square.footprint, q).dist - 2) < 0.11);
  // the entrance opens into a neighbour: the marker moves to open ground
  const neighbour: Building = { ...square, id: 'way/2', footprint: [[0, -8], [10, -8], [10, 0], [0, 0]], centroid: [5, -4], entrances: [] };
  const r = entranceOutside(square, undefined, 2, 0, [square, neighbour]);
  assert.ok(!pointInRing(r, square.footprint) && !pointInRing(r, neighbour.footprint), `marker ${r}`);
});

test('resolvePlace: registrar code, dorm, off-campus dorm, OSM spot, unknown place', () => {
  const royce = resolvePlace(goodCandidate(), ctx);
  assert.ok(royce.ok && royce.res.place.name === 'Royce Hall' && royce.res.place.buildingId === royce.res.place.id);

  const dorm = resolvePlace(goodCandidate({ placeName: 'Dykstra Hall', placeKind: 'dorm', placeHint: { dormId: 'dykstra-hall', zone: 'ucla' } }), ctx);
  const dykstra = ctx.dorms.dorms.find(d => d.id === 'dykstra-hall')!;
  assert.ok(dorm.ok && dorm.res.place.id === dykstra.primaryOsmBuildingId && dorm.res.place.dormId === 'dykstra-hall');

  const off = ctx.dorms.dorms.find(d => !d.inZone)!;
  const offRes = resolvePlace(goodCandidate({ placeName: off.name, placeKind: 'dorm', placeHint: { dormId: off.id, lat: off.location.lat, lon: off.location.lon, zone: 'ucla' } }), ctx);
  assert.ok(offRes.ok);
  if (offRes.ok) {
    const p = offRes.res.place;
    assert.equal(p.id, `place/off-campus-${off.id}`);
    assert.match(p.name, /\(off campus\)$/);
    assert.equal(p.buildingId, undefined);
    const anchor = offCampusAnchor(ctx.zones.ucla).pos;
    assert.ok(Math.hypot(p.pos[0] - anchor[0], p.pos[1] - anchor[1]) <= 17, 'off-campus marker stands at the bus stop');
  }

  const bear = resolvePlace(goodCandidate({ placeName: 'Bruin Bear', placeKind: 'spot', placeHint: { lat: 34.070942, lon: -118.445013, osmName: 'Bruin Bear', zone: 'ucla' } }), ctx);
  assert.ok(bear.ok && bear.res.place.id === 'place/bruin-bear' && bear.res.place.buildingId === undefined);

  const nowhere = resolvePlace(goodCandidate({ placeName: 'Atlantis Hall', placeKind: 'spot', placeHint: { osmName: 'Atlantis Hall', zone: 'ucla' } }), ctx);
  assert.ok(!nowhere.ok);
  const offMap = resolvePlace(goodCandidate({ placeName: 'William Andrews Clark Memorial Library', placeHint: { lat: 34.0334, lon: -118.3146, zone: 'ucla' } }), ctx);
  assert.ok(!offMap.ok && /outside zone/.test(offMap.reason));
  const badDorm = resolvePlace(goodCandidate({ placeHint: { dormId: 'no-such-dorm', zone: 'ucla' } }), ctx);
  assert.ok(!badDorm.ok);
});

test('buildFacts: drops invalid, unplaced and duplicate candidates with a reason; output is sorted and stable', () => {
  const a = goodCandidate({ id: 'b-fact' });
  const dupSamePlace = goodCandidate({ id: 'c-fact', text: 'In the Italian Romanesque style, Royce Hall stands seven stories high, the test says.' });
  const other = goodCandidate({ id: 'a-fact', text: 'Albert Einstein addressed students at Royce Hall in 1932, according to this test.' });
  const bad = goodCandidate({ id: 'd-fact', sourceUrl: 'https://example.com/x' });
  const lost = goodCandidate({ id: 'e-fact', placeName: 'Atlantis Hall', placeKind: 'spot', placeHint: { zone: 'ucla' } });
  const r = buildFacts([a, dupSamePlace, other, bad, lost, { ...a }], ctx);
  assert.deepEqual(r.file.facts.map(f => f.id), ['a-fact', 'b-fact']);
  assert.equal(r.file.places.length, 1);
  assert.deepEqual(r.dropped.map(d => `${d.id}:${d.reason.split(/[ :]/)[0]}`), ['c-fact:duplicate', 'd-fact:invalid', 'e-fact:unplaced', 'b-fact:duplicate']);
  assert.ok(r.file.facts.every(f => f.verifiedAt === VERIFIED_AT));
  assert.deepEqual(buildFacts([other, a], ctx).file, buildFacts([a, other], ctx).file);
});

test('place override table: every row is documented and names a slug or an OSM anchor', () => {
  for (const o of PLACE_OVERRIDES) {
    assert.ok(o.why.length > 30, String(o.match));
    assert.ok(o.slug || o.osmName, String(o.match));
    assert.equal([o.osmName, o.latLon, o.anchor].filter(Boolean).length, 1, `${o.match}: exactly one position source`);
    if (o.latLon) assert.ok(inBounds([(o.latLon.lon + 118.444) * Math.cos(34.071 * Math.PI / 180) * 111320, -(o.latLon.lat - 34.071) * 110540], ctx.zones.ucla.bounds));
  }
});

// ---------------------------------------------------------------- published file

test('published facts.json: schema', () => {
  assert.match(file.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(Array.isArray(file.sources) && file.sources.length > 0 && file.sources.every(s => typeof s === 'string' && s.length > 0));
  assert.ok(Array.isArray(file.places) && Array.isArray(file.facts));
  const placeKeys = new Set(['id', 'name', 'zone', 'pos', 'buildingId', 'dormId', 'classroomId']);
  for (const p of file.places) {
    assert.deepEqual(Object.keys(p).filter(k => !placeKeys.has(k)), [], `place ${p.id}: unknown keys`);
    assert.ok(typeof p.id === 'string' && typeof p.name === 'string' && p.name.trim().length > 0, `place ${p.id}`);
    assert.ok(p.zone === 'ucla' || p.zone === 'rosebowl' || p.zone === 'jrs', `place ${p.id}: zone`);
    assert.ok(Array.isArray(p.pos) && p.pos.length === 2 && p.pos.every(v => typeof v === 'number' && Number.isFinite(v)), `place ${p.id}: pos`);
    assert.match(p.id, /^((way|relation)\/\d+|place\/[a-z0-9]+(-[a-z0-9]+)*)$/, `place ${p.id}: id`);
  }
  const factKeys = new Set(['id', 'placeId', 'title', 'text', 'sourceUrl', 'category', 'legend', 'verifiedAt']);
  for (const f of file.facts) {
    assert.deepEqual(Object.keys(f).filter(k => !factKeys.has(k)), [], `fact ${f.id}: unknown keys`);
    for (const k of ['id', 'placeId', 'title', 'text', 'sourceUrl', 'category', 'verifiedAt'] as const) assert.ok(typeof f[k] === 'string' && f[k].length > 0, `fact ${f.id}: ${k}`);
    assert.match(f.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `fact ${f.id}: id is a slug`);
    assert.ok(CATEGORIES.includes(f.category), `fact ${f.id}: category ${f.category}`);
    assert.ok(f.legend === undefined || f.legend === true, `fact ${f.id}: legend is true or absent`);
    assert.equal(f.verifiedAt, '2026-11-30', `fact ${f.id}: verifiedAt`);
  }
  assert.deepEqual(validateFactFile(file, ctx), []);
});

test('published facts.json: unique ids, sorted, every source cited by a fact is listed', () => {
  assert.equal(new Set(file.facts.map(f => f.id)).size, file.facts.length, 'fact ids are unique');
  assert.equal(new Set(file.places.map(p => p.id)).size, file.places.length, 'place ids are unique');
  assert.deepEqual(file.facts.map(f => f.id), file.facts.map(f => f.id).sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(file.places.map(p => p.id), file.places.map(p => p.id).sort((a, b) => a.localeCompare(b)));
  for (const f of file.facts) assert.ok(file.sources.includes(f.sourceUrl), `fact ${f.id}: sourceUrl missing from sources`);
});

test('published facts.json: every sourceUrl is https on an allow-listed host', () => {
  for (const f of file.facts) {
    const u = new URL(f.sourceUrl);
    assert.equal(u.protocol, 'https:', `fact ${f.id}`);
    assert.ok(ALLOW_LIST.includes(u.hostname), `fact ${f.id}: host ${u.hostname} is not allow-listed`);
  }
});

test('published facts.json: every placeId resolves, every place is used and lies inside its zone bounds', () => {
  for (const f of file.facts) assert.ok(placeById.has(f.placeId), `fact ${f.id}: placeId ${f.placeId}`);
  const used = new Set(file.facts.map(f => f.placeId));
  for (const p of file.places) {
    assert.ok(used.has(p.id), `place ${p.id} has no fact`);
    const b = ctx.zones[p.zone].bounds;
    assert.ok(p.pos[0] >= b.minX && p.pos[0] <= b.maxX && p.pos[1] >= b.minZ && p.pos[1] <= b.maxZ, `place ${p.id}: pos ${p.pos} outside ${p.zone} bounds`);
  }
});

test('published facts.json: building / dorm / classroom references exist', () => {
  const buildings = Object.fromEntries(Object.values(ctx.zones).map(z => [z.id, new Map(z.buildings.map(b => [b.id, b]))])) as Record<ZoneId, Map<string, Building>>;
  const dorms = new Map(ctx.dorms.dorms.map(d => [d.id, d]));
  const rooms = new Map(ctx.classrooms.classrooms.map(c => [c.id, c]));
  for (const p of file.places) {
    if (!p.id.startsWith('place/')) {
      assert.ok(buildings[p.zone].has(p.id), `place ${p.id} is not a building of ${p.zone}.json`);
      assert.equal(p.buildingId, p.id, `place ${p.id}: buildingId`);
    }
    if (p.buildingId) assert.ok(buildings[p.zone].has(p.buildingId), `place ${p.id}: buildingId ${p.buildingId} not in ${p.zone}.json`);
    if (p.dormId) {
      const d = dorms.get(p.dormId);
      assert.ok(d, `place ${p.id}: dormId ${p.dormId} not in dorms.json`);
      if (d!.inZone) assert.equal(p.id, d!.primaryOsmBuildingId, `place ${p.id}: an in-zone dorm sits at its primary building`);
      else {
        assert.equal(p.id, `place/off-campus-${d!.id}`);
        assert.match(p.name, /off campus/i, `place ${p.id}: an off-zone dorm must say "off campus"`);
      }
    }
    if (p.classroomId) {
      const c = rooms.get(p.classroomId);
      assert.ok(c, `place ${p.id}: classroomId ${p.classroomId} not in classrooms.json`);
      assert.equal(c!.osmBuildingId, p.buildingId, `place ${p.id}: classroom building`);
    }
  }
});

test('published facts.json: building markers stand ~2 m outside their footprint and not inside another building', () => {
  for (const p of file.places) {
    if (p.id.startsWith('place/')) continue;
    const zone = ctx.zones[p.zone];
    const b = zone.buildings.find(x => x.id === p.id)!;
    assert.ok(!pointInRing(p.pos, b.footprint), `place ${p.id} (${p.name}): marker inside its own footprint`);
    const d = nearestOnRing(b.footprint, p.pos).dist;
    assert.ok(d >= 1.4 && d <= 8.5, `place ${p.id} (${p.name}): marker ${d.toFixed(1)} m from the footprint`);
    const inside = zone.buildings.filter(o => o.id !== b.id && o.kind !== 'part' && pointInRing(p.pos, o.footprint)).map(o => o.name ?? o.id);
    assert.deepEqual(inside, [], `place ${p.id} (${p.name}): marker inside another building`);
  }
});

test('published facts.json: text length limits', () => {
  for (const f of file.facts) {
    assert.ok(f.title.length >= LIMITS.titleMin && f.title.length <= 60, `fact ${f.id}: title is ${f.title.length} chars`);
    assert.ok(f.text.length >= 40 && f.text.length <= 400, `fact ${f.id}: text is ${f.text.length} chars`);
    assert.ok(sentenceCount(f.text) >= 1 && sentenceCount(f.text) <= 3, `fact ${f.id}: ${sentenceCount(f.text)} sentences`);
    assert.equal(f.text, f.text.trim());
    assert.equal(f.title, f.title.trim());
  }
});

test('published facts.json: legend facts are flagged and say so in their text', () => {
  const legends = file.facts.filter(f => f.legend || f.category === 'legend');
  assert.ok(legends.length >= 1, 'at least one legend fact');
  for (const f of legends) {
    assert.equal(f.legend, true, `fact ${f.id}: category legend needs legend: true`);
    assert.match(f.text, LORE_WORDING, `fact ${f.id}: no lore wording`);
    assert.match(f.text, /\b(legend|lore|myth|rumou?r|tale|superstition)/i, `fact ${f.id}: no lore wording`);
  }
});

test(`published facts.json: at least ${TARGET_TOTAL} facts`, () => {
  assert.ok(file.facts.length >= 80, `only ${file.facts.length} facts published`);
});

test('published facts.json: no claim is published twice', () => {
  const anchor = (id: string) => placeById.get(id)!.buildingId ?? id;
  for (let i = 0; i < file.facts.length; i++) {
    for (let j = i + 1; j < file.facts.length; j++) {
      const a = file.facts[i], b = file.facts[j];
      assert.notEqual(a.text, b.text, `${a.id} / ${b.id}: identical text`);
      if (anchor(a.placeId) === anchor(b.placeId)) assert.ok(!sameClaim(a.text, b.text), `${a.id} / ${b.id}: same claim at the same place`);
    }
  }
});

test('published facts.json: every dorm in dorms.json has at least one fact', () => {
  const gaps = computeGaps(file, ctx);
  assert.deepEqual(gaps.dormsWithoutFact.map(d => d.id), []);
  for (const d of ctx.dorms.dorms) assert.ok(factsAt(p => p.dormId === d.id).length >= 1, `dorm ${d.id} (${d.name}) has no fact`);
});

test('published facts.json: the required landmarks have facts', () => {
  const need: [string, (p: FactPlace) => boolean][] = [
    ['Royce Hall', p => p.name === 'Royce Hall' && !!p.buildingId],
    ['Powell Library', p => p.name === 'Powell Library' && !!p.buildingId],
    ['Kerckhoff Hall', p => p.name === 'Kerckhoff Hall' && !!p.buildingId],
    ['Janss Steps', p => p.id === 'place/janss-steps'],
    ['Bruin Bear', p => p.id === 'place/bruin-bear'],
    ['Pauley Pavilion', p => /Pauley Pavilion/.test(p.name) && !!p.buildingId],
    ['Drake Stadium', p => p.name === 'Drake Stadium'],
    ['Inverted Fountain', p => p.id === 'place/inverted-fountain'],
    ['Boelter 3420', p => p.id === 'place/boelter-3420' && /Boelter Hall/.test(ctx.zones.ucla.buildings.find(b => b.id === p.buildingId)?.name ?? '')],
    ['Rose Bowl', p => p.zone === 'rosebowl' && /Rose Bowl/.test(p.name)],
  ];
  for (const [label, pred] of need) assert.ok(factsAt(pred).length >= 1, `no fact for ${label}`);
  // the Boelter 3420 facts are about the first Internet message / the Kleinrock site
  assert.ok(factsAt(p => p.id === 'place/boelter-3420').some(f => /3420|internet/i.test(f.text)));
  // LA 2028 Olympic Village: an 'olympics' fact that says so, placed on the Hill (where the village will be)
  const village = file.facts.filter(f => f.category === 'olympics' && /2028/.test(f.text) && /Olympic(?: and Paralympic)? Village/i.test(f.text));
  assert.ok(village.length >= 1, 'no fact about the LA 2028 Olympic Village');
  assert.ok(village.every(f => placeById.get(f.placeId)!.zone === 'ucla'));
  assert.deepEqual(computeGaps(file, ctx).landmarksWithoutFact, []);
  assert.equal(REQUIRED_LANDMARKS.length, 11);
});

test('published facts.json: scope additions - Westwood theaters, Jackie Robinson Stadium (zone jrs), the maintenance tunnels', () => {
  const fox = ctx.zones.ucla.buildings.find(b => b.id === 'way/425181752')!, bruin = ctx.zones.ucla.buildings.find(b => b.id === 'way/425181743')!;
  assert.equal(fox.name, 'Fox Westwood Village Theater');
  assert.equal(bruin.name, 'Bruin Theater');
  const foxFacts = factsAt(p => p.id === 'way/425181752' && p.zone === 'ucla' && p.buildingId === fox.id);
  assert.deepEqual(foxFacts.map(f => f.id).sort(), ['fox-village-170-foot-tower', 'fox-village-1931-percy-parke-lewis', 'fox-village-directors-buy-2024']);
  assert.ok(foxFacts.every(f => placeById.get(f.placeId)!.name === 'Fox Westwood Village Theater'));
  const bruinFacts = factsAt(p => p.id === 'way/425181743' && p.zone === 'ucla' && p.buildingId === bruin.id);
  assert.deepEqual(bruinFacts.map(f => f.id).sort(), ['bruin-theater-once-upon-a-time', 'bruin-theater-s-charles-lee-1937']);
  assert.ok(bruinFacts.every(f => placeById.get(f.placeId)!.name === 'Bruin Theater'));
  // no theater fact is left on the wrong side of Broxton Avenue
  for (const f of file.facts) if (/^fox-village-/.test(f.id)) assert.equal(f.placeId, fox.id, f.id);

  // Jackie Robinson Stadium lives in its own zone
  const stadium = ctx.zones.jrs.buildings.find(b => b.name === 'Jackie Robinson Stadium');
  assert.ok(stadium, 'jrs.json has the stadium');
  const jrsFacts = factsAt(p => p.zone === 'jrs');
  assert.deepEqual(jrsFacts.map(f => f.id).sort(), ['jackie-robinson-stadium-dodgers-dedication', 'jackie-robinson-stadium-namesake-pardee', 'jackie-robinson-stadium-sawtelle-field']);
  for (const f of jrsFacts) {
    const p = placeById.get(f.placeId)!;
    assert.equal(p.name, 'Jackie Robinson Stadium');
    assert.equal(p.buildingId, stadium!.id);
    assert.equal(f.category, 'sports');
  }
  assert.ok(file.facts.filter(f => /^jackie-robinson-stadium-/.test(f.id)).every(f => placeById.get(f.placeId)!.zone === 'jrs'), 'no stadium fact outside zone jrs');

  const tunnels = file.facts.find(f => f.id === 'ucla-six-mile-maintenance-tunnels');
  assert.ok(tunnels, 'the maintenance-tunnels fact is published');
  assert.equal(placeById.get(tunnels!.placeId)!.zone, 'ucla');
  assert.match(tunnels!.text, /tunnel/i);
});

test('published facts.json is exactly what the pipeline builds from data/facts/verified (only verified facts are published)', () => {
  const candidates = loadVerified();
  const built = buildFacts(candidates, ctx, file.sources.filter(s => !/^https:\/\//.test(s)));
  const { generatedAt: _g, ...published } = file;
  const rebuilt = JSON.parse(JSON.stringify(built.file)) as typeof published;
  assert.deepEqual(rebuilt.facts, published.facts, 'facts.json is stale: re-run `npm run facts`');
  assert.deepEqual(rebuilt.sources, published.sources, 'facts.json is stale: re-run `npm run facts`');
  assert.deepEqual(rebuilt.places.map(p => p.id), published.places.map(p => p.id), 'facts.json is stale: re-run `npm run facts`');
  // spot positions come from the raw OSM tiles; without that (gitignored) cache the pipeline falls back to
  // world/pois.json, whose merged features can sit a few metres elsewhere, so compare positions only with the cache
  if (Object.values(featureSource).every(s => s === 'osm-cache')) assert.deepEqual(rebuilt.places, published.places, 'facts.json is stale: re-run `npm run facts`');
  const byId = new Map(candidates.map(c => [c.id, c]));
  for (const f of file.facts) {
    const c = byId.get(f.id);
    assert.ok(c, `fact ${f.id} is not in data/facts/verified`);
    assert.equal(f.text, c!.text.trim(), `fact ${f.id}: text differs from the verified wording`);
    assert.equal(f.sourceUrl, c!.sourceUrl);
    assert.ok(c!.verification?.evidenceQuote && c!.verification.checkedUrl, `fact ${f.id}: no verification record`);
  }
  assert.equal(built.dropped.length + file.facts.length, candidates.length, 'every verified candidate is either published or dropped with a reason');
  for (const d of built.dropped) assert.ok(d.reason.length > 10, `dropped ${d.id}: no reason`);
});

test('data/facts/facts-report.json matches the published file', () => {
  const report = JSON.parse(readFileSync(REPORT_FILE, 'utf8'));
  assert.equal(report.published, file.facts.length);
  assert.equal(report.places, file.places.length);
  assert.equal(Object.values(report.byCategory as Record<string, number>).reduce((s, n) => s + n, 0), file.facts.length);
  assert.deepEqual(report.gaps, JSON.parse(JSON.stringify(computeGaps(file, ctx))));
  assert.equal(report.verifiedCandidates, report.published + report.dropped.length);
  assert.ok(report.gaps.classroomBuildingsWithoutFact.every((g: { classrooms: number }) => g.classrooms >= CLASSROOM_GAP_MIN_ROOMS));
});
