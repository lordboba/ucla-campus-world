// Adversarial edge cases added by the independent review: degenerate positions and frame times, malformed
// data files, late-arriving data, compatibility with shared/quests, hostile storage content.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { FactFile } from '../../../shared/types.ts';
import * as questStamps from '../../../shared/quests/stamps.ts';
import { Almanac, migrateAlmanacData } from '../../src/facts/almanac.ts';
import { StampCatalog } from '../../src/facts/catalog.ts';
import { FactIndex } from '../../src/facts/factIndex.ts';
import { FactMarkers } from '../../src/facts/factMarkers.ts';
import { FIXTURE_FACTS } from '../../src/facts/fixture.ts';
import { buildLandmarks, landmarksFromStampKeys } from '../../src/facts/landmarks.ts';
import { FactField, layoutMarkers, selectVisible } from '../../src/facts/markerModel.ts';
import { ProximityStamper } from '../../src/facts/stamper.ts';
import { parseStampKey, STAMP_CATEGORIES, stampKey } from '../../src/facts/types.ts';

const index = new FactIndex(FIXTURE_FACTS);

describe('degenerate positions and frame times', () => {
  it('a NaN / infinite player position discovers nothing (it used to discover every plaque in the zone)', () => {
    for (const [x, z] of [[NaN, NaN], [NaN, 0], [0, NaN], [Infinity, 0], [0, -Infinity]]) {
      const almanac = new Almanac();
      const field = new FactField(index, 'ucla', almanac);
      expect(field.update(x, z)).toHaveLength(0);
      expect(almanac.factCount).toBe(0);
    }
  });

  it('a NaN position awards no proximity stamps and a far-out-of-range one is harmless', () => {
    const catalog = new StampCatalog({ landmarks: [{ id: 'a', name: 'A', zone: 'ucla', pos: [0, 0] }] });
    const almanac = new Almanac();
    const st = new ProximityStamper(catalog, 'ucla', almanac);
    expect(st.update(NaN, NaN)).toHaveLength(0);
    expect(st.update(1e9, -1e9)).toHaveLength(0);
    expect(st.update(-5000, 5000)).toHaveLength(0);
    expect(st.update(3, 4).map((d) => d.id)).toEqual(['a']);
    expect(st.update(3, 4)).toHaveLength(0);
  });

  it('FactMarkers survives NaN / negative / huge dt and NaN positions without poisoning its clock', () => {
    const almanac = new Almanac();
    let discovered = 0;
    const m = new FactMarkers({ index, zone: 'ucla', almanac, quality: 'phone', onDiscover: (f) => { discovered += f.length; } });
    const glow = m.object.children[1] as THREE.Mesh;
    const time = (): number => (glow.material as THREE.ShaderMaterial).uniforms.uTime.value as number;
    m.update(NaN, 0, 0);
    m.update(-5, 0, 0);
    m.update(Infinity, 0, 0);
    m.update(0, 0, 0);
    expect(time()).toBe(0);
    m.update(1e5, 0, 0);
    expect(time()).toBe(1); // clamped to one second per frame
    m.update(0.016, NaN, NaN);
    m.update(0.016, Infinity, 0);
    expect(discovered).toBe(0);
    expect(Number.isFinite(time())).toBe(true);
    const royce = m.field.marker('way/422876632')!;
    m.update(0.016, royce.x, royce.z);
    expect(discovered).toBe(1);
    expect(m.visibleCount).toBeGreaterThan(0);
    // every uploaded instance attribute is finite
    const geo = glow.geometry as THREE.InstancedBufferGeometry;
    for (const name of ['iPos', 'iParams', 'iSlope']) {
      const arr = geo.getAttribute(name).array as Float32Array;
      expect(arr.every((v) => Number.isFinite(v)), name).toBe(true);
    }
    expect(m.object.children).toHaveLength(2);
    m.dispose();
    m.dispose(); // idempotent
    expect(m.object.children).toHaveLength(0);
    m.update(0.016, royce.x, royce.z); // no throw after dispose
  });

  it('teleporting far away and back re-arms a plaque exactly once per visit', () => {
    const almanac = new Almanac();
    const field = new FactField(index, 'ucla', almanac);
    const m = field.marker('way/422876632')!; // Royce Hall: 2 facts
    expect(field.update(m.x, m.z)).toHaveLength(1);
    for (let i = 0; i < 50; i++) expect(field.update(m.x + 0.1 * Math.sin(i), m.z)).toHaveLength(0);
    expect(field.update(1e6, 1e6)).toHaveLength(0);
    expect(field.update(m.x, m.z)).toHaveLength(1);
    expect(field.update(-1e6, 0)).toHaveLength(0);
    expect(field.update(m.x, m.z)).toHaveLength(0); // nothing left
    expect(field.state(m.index)).toBe(1);
  });
});

describe('ground following', () => {
  it('records the ground slope under each marker (clamped, deterministic) and zero on flat ground', () => {
    const flat = layoutMarkers(index, 'ucla');
    expect(flat.every((m) => m.sx === 0 && m.sz === 0)).toBe(true);
    const ramp = layoutMarkers(index, 'ucla', { groundAt: (x, z) => 0.1 * x - 0.2 * z });
    for (const m of ramp) { expect(m.sx).toBeCloseTo(0.1, 3); expect(m.sz).toBeCloseTo(-0.2, 3); }
    const cliff = layoutMarkers(index, 'ucla', { groundAt: (x) => 40 * x });
    expect(cliff.every((m) => m.sx === 0.5 && m.sz === 0)).toBe(true);
    const broken = layoutMarkers(index, 'ucla', { groundAt: () => NaN });
    expect(broken.every((m) => m.y === 0 && m.sx === 0 && m.sz === 0)).toBe(true);
    expect(layoutMarkers(index, 'ucla', { groundAt: (x, z) => Math.sin(x) + z })).toEqual(layoutMarkers(index, 'ucla', { groundAt: (x, z) => Math.sin(x) + z }));
  });
});

describe('selectVisible edge cases', () => {
  const ms = layoutMarkers(index, 'ucla');
  it('handles zero capacity, zero distance and empty input', () => {
    const out = new Uint16Array(8), scratch = new Float32Array(8);
    expect(selectVisible(ms, 0, 0, 0, 1000, out, scratch)).toBe(0);
    expect(selectVisible([], 0, 0, 8, 1000, out, scratch)).toBe(0);
    expect(selectVisible(ms, 1e7, 1e7, 8, 100, out, scratch)).toBe(0);
    expect(selectVisible(ms, ms[3].x, ms[3].z, 8, 0, out, scratch)).toBe(1);
    expect(out[0]).toBe(3);
  });
});

describe('malformed and empty data', () => {
  it('the catalog tolerates half-written files and only counts facts that can be found in the world', () => {
    const facts = {
      places: [FIXTURE_FACTS.places[0], null],
      facts: [FIXTURE_FACTS.facts[0], FIXTURE_FACTS.facts[0], { ...FIXTURE_FACTS.facts[0], id: 'orphan', placeId: 'nowhere' }, { id: 7 }, null],
    } as unknown as FactFile;
    const catalog = new StampCatalog({
      facts,
      zones: [{ id: 'ucla', buildings: [null, { id: 'way/1', name: 'A', centroid: [0, 0] }, { id: 'way/1#1', name: 'A wing', kind: 'part' }, { id: 'way/2' }] as never }, null as never],
      classrooms: { classrooms: [null, { id: 'C-1', buildingName: 'A', room: '1', osmBuildingId: 'way/1' }, { id: 'C-2', buildingName: 'Far', room: '2', offCampusId: 'x' },
        { id: 'C-3', buildingName: 'Gone', room: '3', osmBuildingId: 'way/404' }] } as never,
      dorms: { dorms: [null, { id: 'd', name: 'D', inZone: true, osmBuildingIds: ['way/1'] }, { id: 'e', name: 'E', inZone: true, osmBuildingIds: ['way/404'] }, { id: 'f', name: 'F', inZone: false, osmBuildingIds: ['way/1'] }] } as never,
      pois: { pois: [null, { id: 'p', kind: 'library', name: 7 }, { id: 'q', kind: 'library', name: 'Q', zone: 'ucla', pos: [0, 0] }] } as never,
      tunnels: { stamps: [null, { id: 's', name: 'S', nodeId: 'n' }] } as never,
    });
    expect(catalog.total('fact')).toBe(1); // the orphan can never be discovered, so it must not count
    expect(catalog.total('building')).toBe(1);
    expect(catalog.total('classroom')).toBe(1);
    expect(catalog.total('dorm')).toBe(1);
    expect(catalog.total('library')).toBe(1);
    expect(catalog.total('tunnel')).toBe(1);
    expect(() => new StampCatalog({ facts: {} as never })).not.toThrow();
    expect(() => buildLandmarks({ facts: {} as never, pois: { pois: [null] } as never, zones: [null as never] })).not.toThrow();
    // 100 % is reachable: discovering every indexed fact completes the fact category
    const idx = new FactIndex(facts), almanac = new Almanac();
    for (const f of idx.facts) almanac.discoverFact(f.id);
    expect(almanac.progress(new StampCatalog({ facts })).percent).toBe(100);
  });
});

describe('compatibility with shared/quests (stamp vocabulary)', () => {
  it('uses the same categories and key format', () => {
    expect([...STAMP_CATEGORIES]).toEqual([...questStamps.STAMP_CATEGORIES]);
    for (const c of STAMP_CATEGORIES) {
      for (const id of ['way/1', 'stamp/steam-junction', 'a:b:c', 'BOELTER-3420']) {
        expect(stampKey(c, id)).toBe(questStamps.stampKey(c, id));
        expect(parseStampKey(stampKey(c, id))).toEqual(questStamps.parseStampKey(questStamps.stampKey(c, id)));
      }
    }
    expect(parseStampKey('bogus:1')).toBeNull();
    expect(parseStampKey(':1')).toBeNull();
    expect(parseStampKey('fact')).toBeNull();
  });

  it('landmarksFromStampKeys skips unknown keys and duplicates', () => {
    const refs = [{ id: 'a', name: 'A', zone: 'ucla' as const, pos: [1, 2] as [number, number] }];
    const pois = { pois: [{ id: 'node/9', name: 'Nine', zone: 'ucla', pos: [3, 4], kind: 'artwork' }, null] } as never;
    expect(landmarksFromStampKeys(['landmark:a', 'landmark:node/9', 'landmark:zzz', 'landmark:a', 'a', ''], refs, pois).map((l) => l.id)).toEqual(['a', 'node/9']);
    expect(landmarksFromStampKeys([], refs)).toEqual([]);
  });
});

describe('storage and import hardening', () => {
  it('ignores hostile keys, non-numeric and negative timestamps, and oversized ids', () => {
    const raw = JSON.parse('{"v":2,"facts":{"__proto__":5,"constructor":1,"ok":-3,"fine":12,"":1},"stamps":{"fact:x":1,"bogus:1":1,"building:way/1":"soon","tunnel:t":7},"updatedAt":"x"}') as unknown;
    const m = migrateAlmanacData(raw, 99)!;
    expect(m.data.facts.fine).toBe(12);
    expect(m.data.facts.ok).toBe(99);
    expect(Object.keys(m.data.stamps).sort()).toEqual(['building:way/1', 'tunnel:t']);
    expect(m.data.stamps['building:way/1']).toBe(99);
    expect(m.data.updatedAt).toBe(99);
    expect(({} as Record<string, unknown>).fine).toBeUndefined(); // no prototype pollution
    const a = new Almanac();
    expect(a.importJSON(JSON.stringify({ v: 2, facts: { ['x'.repeat(201)]: 1 }, stamps: {} }))).toBe(0);
    for (const junk of ['', 'null', '42', '"str"', '{}', '{"v":2}', '{"v":"2","facts":{}}', '[1,2']) expect(a.importJSON(junk), junk).toBe(-1);
    expect(a.factCount).toBe(0);
  });

});
