import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import type { FactFile } from '../../../shared/types.ts';
import { Almanac } from '../../src/facts/almanac.ts';
import { StampCatalog } from '../../src/facts/catalog.ts';
import { FactIndex } from '../../src/facts/factIndex.ts';
import { FactMarkers } from '../../src/facts/factMarkers.ts';
import { FIXTURE_FACTS } from '../../src/facts/fixture.ts';
import { FactField, layoutMarkers, selectVisible, type MarkerSpec } from '../../src/facts/markerModel.ts';
import { ProximityStamper } from '../../src/facts/stamper.ts';
import { worldFiles } from './_data.ts';

const index = new FactIndex(FIXTURE_FACTS);
const hill = (x: number, z: number): number => Math.round((x * 0.01 + z * 0.02) * 100) / 100;

/** n places on a line, 10 m apart, one fact each (place i also gets a second fact when i % 5 === 0). */
function synthetic(n: number): FactFile {
  const places = [], facts = [];
  for (let i = 0; i < n; i++) {
    places.push({ id: `place/p${i}`, name: `Place ${i}`, zone: 'ucla' as const, pos: [i * 10, 0] as [number, number] });
    facts.push({ id: `f${i}`, placeId: `place/p${i}`, title: `T${i}`, text: 'x', sourceUrl: 'https://example.org/', category: 'history' as const, verifiedAt: '2026-01-01' });
    if (i % 5 === 0) facts.push({ id: `g${i}`, placeId: `place/p${i}`, title: `U${i}`, text: 'y', sourceUrl: 'https://example.org/', category: 'science' as const, verifiedAt: '2026-01-01' });
  }
  return { generatedAt: '', sources: [], places, facts };
}

describe('FactIndex', () => {
  it('indexes places and facts and tolerates sloppy data', () => {
    expect(index.places).toHaveLength(10);
    expect(index.facts).toHaveLength(12);
    expect(index.factsAt('place/boelter-3420').map((f) => f.id)).toEqual(['arpanet-first-message', 'arpanet-lo']);
    expect(index.placesFor('BOELTER-3420').map((p) => p.id)).toEqual(['place/boelter-3420']);
    expect(index.placesFor('dykstra-hall').map((p) => p.name)).toEqual(['Dykstra Hall']);
    expect(index.placesFor('relation/6287582').map((p) => p.id)).toEqual(['place/boelter-3420']);
    const messy = new FactIndex({
      places: [FIXTURE_FACTS.places[0], FIXTURE_FACTS.places[0], { id: 'bad', name: 'x', zone: 'ucla', pos: [NaN, 0] }, null as never],
      facts: [FIXTURE_FACTS.facts[0], FIXTURE_FACTS.facts[0], { ...FIXTURE_FACTS.facts[0], id: 'orphan', placeId: 'nowhere' }, { id: 'broken' } as never],
    });
    expect(messy.places).toHaveLength(1);
    expect(messy.facts).toHaveLength(1);
    expect(messy.warnings.length).toBe(6);
    expect(new FactIndex(null).facts).toEqual([]);
  });
});

describe('marker placement', () => {
  it('puts one marker per place of the zone at place.pos on the supplied ground height', () => {
    const ms = layoutMarkers(index, 'ucla', { groundAt: hill });
    expect(ms).toHaveLength(9);
    expect(layoutMarkers(index, 'rosebowl')).toHaveLength(1);
    for (const m of ms) {
      const p = index.place(m.placeId)!;
      expect([m.x, m.z]).toEqual(p.pos);
      expect(m.y).toBe(hill(m.x, m.z));
      expect(m.factCount).toBe(index.factsAt(p.id).length);
      expect(m.yaw).toBeGreaterThanOrEqual(0);
      expect(m.yaw).toBeLessThan(Math.PI * 2);
      expect(m.phase).toBeGreaterThanOrEqual(0);
      expect(m.phase).toBeLessThan(1);
    }
    expect(ms.map((m) => m.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ms.find((m) => m.placeId === 'place/boelter-3420')!.indoor).toBe(true);
    expect(layoutMarkers(index, 'ucla', { skipIndoor: true }).some((m) => m.indoor)).toBe(false);
  });

  it('is deterministic: identical output on every call and independent of fact order', () => {
    const a = layoutMarkers(index, 'ucla', { groundAt: hill });
    const b = layoutMarkers(new FactIndex({ places: FIXTURE_FACTS.places, facts: [...FIXTURE_FACTS.facts].reverse() }), 'ucla', { groundAt: hill });
    expect(JSON.stringify(a)).toBe(JSON.stringify(layoutMarkers(index, 'ucla', { groundAt: hill })));
    expect(b.map((m) => [m.placeId, m.x, m.z, m.yaw, m.phase])).toEqual(a.map((m) => [m.placeId, m.x, m.z, m.yaw, m.phase]));
  });

  it('nudges coinciding places apart deterministically and never drops one', () => {
    const file = synthetic(6);
    for (const p of file.places) p.pos = [5, 5];
    const ms = layoutMarkers(new FactIndex(file), 'ucla');
    expect(ms).toHaveLength(6);
    expect([ms[0].x, ms[0].z]).toEqual([5, 5]);
    for (let i = 0; i < ms.length; i++) {
      for (let j = i + 1; j < ms.length; j++) expect(Math.hypot(ms[i].x - ms[j].x, ms[i].z - ms[j].z)).toBeGreaterThan(1.55);
      expect(Math.hypot(ms[i].x - 5, ms[i].z - 5)).toBeLessThan(7);
    }
    expect(JSON.stringify(layoutMarkers(new FactIndex(file), 'ucla'))).toBe(JSON.stringify(ms));
  });

  it('non-finite ground heights fall back to 0', () => {
    expect(layoutMarkers(index, 'ucla', { groundAt: () => NaN }).every((m) => m.y === 0)).toBe(true);
  });

  it('explicit placements (interiors) replace the automatic layout', () => {
    const ms = layoutMarkers(index, 'ucla', { placements: [
      { placeId: 'place/boelter-3420', x: 1, y: 12.5, z: 2, yaw: 1.5 }, { placeId: 'place/boelter-3420', x: 9, y: 9, z: 9 }, { placeId: 'nope', x: 0, y: 0, z: 0 },
    ] });
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({ placeId: 'place/boelter-3420', x: 1, y: 12.5, z: 2, yaw: 1.5, factCount: 2, indoor: true });
  });

  it('works at real scale: 80-150 facts over ~100 places (or the real file when present)', async () => {
    const real = (await worldFiles()).facts;
    const file = real ?? synthetic(110);
    const idx = new FactIndex(file);
    const t0 = performance.now();
    const ms = layoutMarkers(idx, 'ucla');
    expect(ms.length).toBe(idx.placesIn('ucla').length);
    expect(ms.length).toBeGreaterThan(real ? 10 : 100);
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      expect(Math.hypot(ms[i].x - ms[j].x, ms[i].z - ms[j].z)).toBeGreaterThan(1.5);
    }
    // generous: a wall-clock check on a busy CI machine; it catches an accidental O(n^3), not jitter
    expect(performance.now() - t0).toBeLessThan(3000);
    if (real) expect(idx.warnings).toEqual([]);
  });
});

describe('visibility capping', () => {
  const ms: MarkerSpec[] = layoutMarkers(new FactIndex(synthetic(120)), 'ucla');

  it('selects the nearest N within range, nearest first, never more than the cap', () => {
    const out = new Uint16Array(8), scratch = new Float32Array(8);
    const n = selectVisible(ms, 502, 0, 8, 1000, out, scratch);
    expect(n).toBe(8);
    expect([...out]).toEqual([50, 51, 49, 52, 48, 53, 47, 54]);
    // range limit
    expect(selectVisible(ms, 502, 0, 8, 15, out, scratch)).toBe(3);
    expect([...out.slice(0, 3)]).toEqual([50, 51, 49]);
    expect(selectVisible(ms, 5000, 0, 8, 100, out, scratch)).toBe(0);
    expect(selectVisible(ms, 0, 0, 0, 100, out, scratch)).toBe(0);
  });

  it('is deterministic with ties (lower index wins) and bounded by the buffers', () => {
    const out = new Uint16Array(4), scratch = new Float32Array(4);
    selectVisible(ms, 505, 0, 99, 1000, out, scratch); // equidistant pairs: 50/51, 49/52, ...
    expect([...out]).toEqual([50, 51, 49, 52]);
    const again = new Uint16Array(4);
    selectVisible(ms, 505, 0, 99, 1000, again, new Float32Array(4));
    expect([...again]).toEqual([...out]);
  });

});

describe('FactField: proximity discovery', () => {
  it('discovers one fact on entering the radius and nothing while standing there', () => {
    const a = new Almanac({ now: () => 77 });
    const f = new FactField(index, 'ucla', a);
    expect(f.update(187, -230)).toHaveLength(0);              // 7.8 m away
    const got = f.update(187, -235.5);                         // 2.3 m away
    expect(got.map((x) => x.id)).toEqual(['royce-1929']);
    expect(a.factTime('royce-1929')).toBe(77);
    expect(f.update(187, -236)).toHaveLength(0);
    expect(f.update(187, -237)).toHaveLength(0);
    expect(a.factCount).toBe(1);
    expect(f.state(f.marker('way/422876632')!.index)).toBe(0); // one fact still waiting -> stays gold
  });

  it('needs the player to step out before the same plaque triggers again (hysteresis)', () => {
    const a = new Almanac();
    const f = new FactField(index, 'ucla', a);
    f.update(187, -237.8);
    expect(f.update(187, -233.8)).toHaveLength(0);             // 4 m: outside radius, inside exit radius
    expect(f.update(187, -237.8)).toHaveLength(0);
    f.update(187, -232);                                       // 5.8 m: out
    expect(f.update(187, -237.8).map((x) => x.id)).toEqual(['royce-namesake']);
    expect(f.state(f.marker('way/422876632')!.index)).toBe(1); // all found -> blue check
    f.update(0, 0);
    expect(f.update(187, -237.8)).toHaveLength(0);             // nothing left
  });

  it('proximityDiscoversAll takes every fact of the place at once', () => {
    const a = new Almanac();
    const f = new FactField(index, 'ucla', a, { proximityDiscoversAll: true });
    expect(f.update(133.6, 200.2).map((x) => x.id)).toEqual(['arpanet-first-message', 'arpanet-lo']);
  });

  it('only reacts to its own zone and respects a custom radius', () => {
    const a = new Almanac();
    const rb = new FactField(index, 'rosebowl', a, { radius: 6 });
    expect(rb.markers).toHaveLength(1);
    expect(rb.update(187, -237.8)).toHaveLength(0);
    expect(rb.update(-6, 4).map((x) => x.id)).toEqual(['rose-bowl-1984']);
  });

  it('already-known facts (loaded almanac) are not re-announced', () => {
    const a = new Almanac();
    FIXTURE_FACTS.facts.forEach((x) => a.discoverFact(x.id));
    const f = new FactField(index, 'ucla', a);
    for (const m of f.markers) { expect(f.update(m.x, m.z)).toHaveLength(0); expect(f.state(m.index)).toBe(1); }
  });
});

describe('FactField: interaction', () => {
  it('reveals undiscovered facts first, then cycles through the known ones', () => {
    const a = new Almanac();
    const f = new FactField(index, 'ucla', a);
    const r1 = f.interact('place/boelter-3420')!;
    expect([r1.fact.id, r1.isNew, r1.position, r1.count]).toEqual(['arpanet-first-message', true, 1, 2]);
    const r2 = f.interact('place/boelter-3420')!;
    expect([r2.fact.id, r2.isNew, r2.position]).toEqual(['arpanet-lo', true, 2]);
    const r3 = f.interact('place/boelter-3420')!;
    expect([r3.fact.id, r3.isNew]).toEqual(['arpanet-first-message', false]);
    expect(f.interact('place/boelter-3420')!.fact.id).toBe('arpanet-lo');
    expect(a.factCount).toBe(2);
    expect(f.interact('nope')).toBeNull();
  });

  it('interaction after proximity continues with the next fact', () => {
    const a = new Almanac();
    const f = new FactField(index, 'ucla', a);
    f.update(187, -237.8);
    expect(f.interact('way/422876632')!.fact.id).toBe('royce-namesake');
    expect(f.interact('way/422876632')!.fact.id).toBe('royce-1929');
  });

  it('exposes interactables in the InteractionSystem shape with live prompts', () => {
    const a = new Almanac();
    const f = new FactField(index, 'ucla', a);
    const list = f.interactables('exterior:ucla');
    expect(list).toHaveLength(9);
    const royce = list.find((i) => i.id === 'fact:way/422876632')!;
    expect(royce).toEqual({ id: 'fact:way/422876632', kind: 'fact', x: 187, z: -237.8, radius: 3.75, prompt: 'Read the plaque: Royce Hall (0/2 found)', owner: 'exterior:ucla', data: { placeId: 'way/422876632' } });
    expect(new Set(list.map((i) => i.id)).size).toBe(9);
    expect(list.every((i) => i.radius <= 8 && i.radius > f.radius)).toBe(true);
    f.interact('way/422876632');
    expect(f.promptFor('way/422876632')).toBe('Read the plaque: Royce Hall (1/2 found)');
    f.interact('way/422876632');
    expect(f.promptFor('way/422876632')).toBe('Re-read the plaque: Royce Hall (2 facts)');
    expect(f.promptFor('place/janss-steps')).toBe('Read the plaque: Janss Steps');
    expect(f.interactable('nope', 'o')).toBeNull();
  });

  it('plaquesFor resolves building, dorm and classroom ids', () => {
    const a = new Almanac();
    const f = new FactField(index, 'ucla', a);
    a.discoverFact('arpanet-lo');
    const byRoom = f.plaquesFor('BOELTER-3420');
    expect(byRoom).toHaveLength(1);
    expect([byRoom[0].place.name, byRoom[0].facts.length, byRoom[0].discovered]).toEqual(['Boelter Hall 3420', 2, 1]);
    expect(f.plaquesFor('relation/6287582')[0].place.id).toBe('place/boelter-3420');
    expect(f.plaquesFor('dykstra-hall')[0].facts[0].id).toBe('dykstra-first');
    expect(f.plaquesFor('way/422876544')[0].place.dormId).toBe('dykstra-hall');
    expect(f.plaquesFor('unknown')).toEqual([]);
  });
});

describe('ProximityStamper', () => {
  const catalog = new StampCatalog({
    landmarks: [{ id: 'bruin-bear', name: 'Bruin Bear', zone: 'ucla', pos: [-93.4, 6.5] }, { id: 'no-pos', name: 'Somewhere', zone: 'ucla' }, { id: 'rose-bowl', name: 'Rose Bowl', zone: 'rosebowl', pos: [0, 0] }],
    pois: { generatedAt: '', attribution: '', pois: [
      { id: 'node/1', kind: 'cafe', name: 'Bean There', zone: 'ucla', pos: [-90, 10] },
      { id: 'node/2', kind: 'bench', name: 'A bench', zone: 'ucla', pos: [-90, 10] },
      { id: 'node/3', kind: 'artwork', zone: 'ucla', pos: [-90, 10] },
      { id: 'node/4', kind: 'library', name: 'Far Library', zone: 'ucla', pos: [400, 400] },
    ] },
  });

  it('only named collectible POIs enter the catalog', () => {
    expect(catalog.total('dining')).toBe(1);
    expect(catalog.total('library')).toBe(1);
    expect(catalog.total('sculpture')).toBe(0);
    expect(catalog.categories()).toEqual(['landmark', 'dining', 'library']);
  });

  it('awards landmark and POI stamps once when the player is close', () => {
    const a = new Almanac();
    const s = new ProximityStamper(catalog, 'ucla', a);
    expect(s.count).toBe(3); // bear, cafe, library (no-pos and the other zone are skipped)
    expect(s.update(-70, 6.5)).toHaveLength(0);
    expect(s.update(-81, 6.5).map((d) => d.key)).toEqual(['landmark:bruin-bear']);   // 12.4 m: landmark radius 14
    expect(s.update(-86, 8).map((d) => d.key)).toEqual(['dining:node/1']);          // 4.5 m: POI radius 9
    expect(s.update(-86, 8)).toHaveLength(0);
    expect(a.hasStamp('landmark', 'bruin-bear') && a.hasStamp('dining', 'node/1')).toBe(true);
    expect(a.hasStamp('library', 'node/4')).toBe(false);
    expect(s.update(399, 401).map((d) => d.id)).toEqual(['node/4']);
  });
});

describe('regressions', () => {
  it('a NaN player position discovers nothing and awards no stamps (it used to discover every plaque in the zone)', () => {
    const almanac = new Almanac();
    const field = new FactField(new FactIndex(FIXTURE_FACTS), 'ucla', almanac);
    expect(field.update(NaN, 0)).toHaveLength(0);
    expect(almanac.factCount).toBe(0);
    const st = new ProximityStamper(new StampCatalog({ landmarks: [{ id: 'a', name: 'A', zone: 'ucla', pos: [0, 0] }] }), 'ucla', almanac);
    expect(st.update(NaN, NaN)).toHaveLength(0);
    expect(st.update(3, 4).map((d) => d.id)).toEqual(['a']);
  });

  it('FactMarkers: a frame spike advances the glow clock by at most one second; discovery works through the renderer; dispose is idempotent', () => {
    const almanac = new Almanac();
    let discovered = 0;
    const m = new FactMarkers({ index: new FactIndex(FIXTURE_FACTS), zone: 'ucla', almanac, quality: 'phone', onDiscover: (f) => { discovered += f.length; } });
    const glow = m.object.children[1] as THREE.Mesh;
    m.update(1e5, 0, 0);
    expect((glow.material as THREE.ShaderMaterial).uniforms.uTime.value).toBe(1);
    const royce = m.field.marker('way/422876632')!;
    m.update(0.016, royce.x, royce.z);
    expect(discovered).toBe(1);
    expect(m.visibleCount).toBeGreaterThan(0);
    m.dispose();
    m.dispose();
    expect(m.object.children).toHaveLength(0);
    m.update(0.016, royce.x, royce.z); // no throw after dispose
  });
});

// regression (fun review r1): "Venice-Barry Apartments (off campus)" popped up at the Gateway Plaza bus stop
describe('FactField: off-campus places are not proximity triggers', () => {
  it('walking over an off-campus plaque (parked at the bus stop) discovers nothing; reading it on purpose still works', () => {
    const file: FactFile = {
      ...FIXTURE_FACTS,
      places: [{ id: 'place/off-campus-venice-barry', name: 'Venice-Barry Apartments (off campus)', zone: 'ucla', pos: [-75.7, 158.6], dormId: 'venice-barry' }],
      facts: [{ ...FIXTURE_FACTS.facts[0]!, id: 'venice-barry-140-units-shuttle', placeId: 'place/off-campus-venice-barry' }],
    };
    const a = new Almanac(), f = new FactField(new FactIndex(file), 'ucla', a);
    const m = f.marker('place/off-campus-venice-barry')!;
    expect(m).toBeDefined();
    expect(f.update(m.x, m.z)).toHaveLength(0);
    expect(a.factCount).toBe(0);
    expect(f.interact('place/off-campus-venice-barry')?.isNew).toBe(true);
  });
});
