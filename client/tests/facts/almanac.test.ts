import { describe, expect, it } from 'vitest';
import { Almanac, ALMANAC_STORAGE_KEY, GentleHint, migrateAlmanacData, type AlmanacChange } from '../../src/facts/almanac.ts';
import { poiStampCategory, StampCatalog } from '../../src/facts/catalog.ts';
import { FactIndex } from '../../src/facts/factIndex.ts';
import { FIXTURE_FACTS } from '../../src/facts/fixture.ts';
import type { FactFile } from '../../../shared/types.ts';
import * as questStamps from '../../../shared/quests/stamps.ts';
import { buildLandmarks, landmarksFromStampKeys } from '../../src/facts/landmarks.ts';
import { parseStampKey, STAMP_CATEGORIES, stampKey } from '../../src/facts/types.ts';
import { MemoryStorage, worldFiles } from './_data.ts';

const index = new FactIndex(FIXTURE_FACTS);

describe('Almanac: discovering', () => {
  it('records a fact once, with the timestamp of the first discovery', () => {
    const a = new Almanac({ now: () => 1000 });
    expect(a.discoverFact('royce-1929')).toBe(true);
    expect(a.discoverFact('royce-1929', 5000)).toBe(false);
    expect(a.hasFact('royce-1929')).toBe(true);
    expect(a.factTime('royce-1929')).toBe(1000);
    expect(a.factCount).toBe(1);
    expect(a.discoverFact('')).toBe(false);
  });

  it('stamps are idempotent per category and counted per category', () => {
    const a = new Almanac({ now: () => 7 });
    expect(a.stamp('building', 'way/1')).toBe(true);
    expect(a.stamp('building', 'way/1')).toBe(false);
    expect(a.stamp('dorm', 'way/1')).toBe(true); // same id, other category = other stamp
    expect(a.count('building')).toBe(1);
    expect(a.count('dorm')).toBe(1);
    expect(a.hasStamp('building', 'way/1')).toBe(true);
    expect(a.hasKey('building:way/1')).toBe(true);
    expect(a.hasKey('nonsense')).toBe(false);
    expect(a.stampTime('dorm', 'way/1')).toBe(7);
  });

  it("category 'fact' is the fact log (never stored twice)", () => {
    const a = new Almanac();
    expect(a.stamp('fact', 'janss-87', 3)).toBe(true);
    expect(a.hasFact('janss-87')).toBe(true);
    expect(a.hasStamp('fact', 'janss-87')).toBe(true);
    expect(a.count('fact')).toBe(1);
    expect(a.stampKeys()).toEqual([]);
    expect(Object.keys(a.toJSON().stamps)).toEqual([]);
  });

  it('notifies listeners only for real changes and can unsubscribe', () => {
    const a = new Almanac({ now: () => 1 });
    const seen: AlmanacChange[] = [];
    const off = a.onChange((c) => seen.push(c));
    a.discoverFact('x'); a.discoverFact('x'); a.stamp('tunnel', 'stamp/a'); a.stamp('tunnel', 'stamp/a');
    expect(seen).toEqual([{ type: 'fact', id: 'x', at: 1 }, { type: 'stamp', key: 'tunnel:stamp/a', category: 'tunnel', id: 'stamp/a', at: 1 }]);
    off();
    a.discoverFact('y');
    expect(seen).toHaveLength(2);
  });

  it('recent() lists newest first across facts and stamps', () => {
    const a = new Almanac();
    a.discoverFact('a', 10); a.stamp('library', 'node/1', 30); a.discoverFact('b', 20);
    expect(a.recent(2)).toEqual([{ key: 'library:node/1', at: 30 }, { key: 'fact:b', at: 20 }]);
  });
});

describe('stamp keys', () => {
  it('round-trip, including ids that contain ":" and "/"', () => {
    for (const c of STAMP_CATEGORIES) {
      const key = stampKey(c, 'relation/12:x#1');
      expect(parseStampKey(key)).toEqual({ category: c, id: 'relation/12:x#1' });
    }
    expect(stampKey('tunnel', 'stamp/steam-junction')).toBe('tunnel:stamp/steam-junction');
    expect(parseStampKey('bogus:1')).toBeNull();
    expect(parseStampKey(':1')).toBeNull();
    expect(parseStampKey('building')).toBeNull();
  });
});

describe('Almanac: totals and progress', () => {
  it('progress against the fixture catalog', () => {
    const catalog = new StampCatalog({ facts: FIXTURE_FACTS, landmarks: [{ id: 'royce-hall', name: 'Royce Hall', zone: 'ucla' }] });
    expect(catalog.total('fact')).toBe(12);
    expect(catalog.totalAll).toBe(13);
    const a = new Almanac();
    expect(a.progress(catalog)).toMatchObject({ have: 0, total: 13, ratio: 0, percent: 0 });
    a.discoverFact('royce-1929'); a.discoverFact('janss-87'); a.stamp('landmark', 'royce-hall');
    a.discoverFact('not-in-the-data'); a.stamp('building', 'way/unknown'); // unknown ids never inflate progress
    const p = a.progress(catalog);
    expect(p.have).toBe(3);
    expect(p.categories.map((c) => [c.category, c.have, c.total])).toEqual([['fact', 2, 12], ['landmark', 1, 1]]);
    expect(p.percent).toBe(23);
  });

  it('shows 100 % only when everything is collected', () => {
    const catalog = new StampCatalog({ facts: FIXTURE_FACTS });
    const a = new Almanac();
    FIXTURE_FACTS.facts.slice(0, 11).forEach((f) => a.discoverFact(f.id));
    expect(a.progress(catalog).percent).toBe(91);
    a.discoverFact(FIXTURE_FACTS.facts[11].id);
    expect(a.progress(catalog).percent).toBe(100);
    expect(new Almanac().progress(new StampCatalog()).percent).toBe(0); // empty catalog: no division by zero
  });

  it('placeProgress counts the facts of one place', () => {
    const a = new Almanac();
    a.discoverFact('arpanet-lo');
    expect(a.placeProgress(index, 'place/boelter-3420')).toEqual({ have: 1, total: 2 });
    expect(a.placeProgress(index, 'nope')).toEqual({ have: 0, total: 0 });
  });

  it('totals are computed from the real data files', async () => {
    const w = await worldFiles();
    expect(w.pois && w.classrooms && w.dorms && w.tunnels && w.ucla).toBeTruthy();
    const zones = [w.ucla, w.rosebowl, w.jrs].filter((z) => !!z) as NonNullable<typeof w.ucla>[];
    const { landmarks } = buildLandmarks({ zones, pois: w.pois, facts: w.facts ?? FIXTURE_FACTS, classrooms: w.classrooms });
    const facts = w.facts ?? FIXTURE_FACTS;
    const catalog = new StampCatalog({ facts, zones, classrooms: w.classrooms, dorms: w.dorms, pois: w.pois, tunnels: w.tunnels, landmarks });

    // classrooms: only rooms that can be entered (on campus, building present in the zone file)
    const uclaIds = new Set(w.ucla!.buildings.map((b) => b.id));
    const reachable = new Set(w.classrooms!.classrooms.filter((c) => c.offCampusId === undefined && c.osmBuildingId !== undefined && uclaIds.has(c.osmBuildingId)).map((c) => c.id));
    expect(catalog.total('classroom')).toBeGreaterThan(900);
    expect(catalog.total('classroom')).toBeLessThanOrEqual(reachable.size);
    expect(catalog.list('classroom').every((d) => reachable.has(d.id))).toBe(true);
    expect(catalog.total('dorm')).toBe(w.dorms!.dorms.filter((d) => d.inZone && d.osmBuildingIds.length > 0 && d.osmBuildingIds.every((id) => uclaIds.has(id))).length);
    expect(catalog.total('tunnel')).toBe(w.tunnels!.stamps.length);
    expect(catalog.total('fact')).toBe(new Set(facts.facts.map((f) => f.id)).size);
    expect(catalog.total('landmark')).toBe(landmarks.length);
    const named = (z: NonNullable<typeof w.ucla>): number => z.buildings.filter((b) => b.name && b.kind !== 'part').length;
    expect(catalog.total('building')).toBe(zones.reduce((n, z) => n + named(z), 0));
    for (const cat of ['dining', 'library', 'sports', 'sculpture'] as const) {
      const expected = w.pois!.pois.filter((p) => poiStampCategory(p) === cat).length;
      expect(catalog.total(cat)).toBe(expected);
      expect(expected).toBeGreaterThan(0);
    }
    expect(catalog.totalAll).toBe(STAMP_CATEGORIES.reduce((n, c) => n + catalog.total(c), 0));
    // every def is addressable by its key and tunnel stamps got a position from their node
    expect(catalog.list('tunnel').every((d) => catalog.get(d.key) === d && Array.isArray(d.pos))).toBe(true);

    const a = new Almanac();
    a.stamp('tunnel', w.tunnels!.stamps[0].id);
    a.stamp('classroom', catalog.list('classroom')[0].id);
    a.stamp('classroom', 'OFF-CAMPUS-NOT-IN-CATALOG'); // held, but never counted towards progress
    const p = a.progress(catalog);
    expect(p.have).toBe(2);
    expect(p.total).toBe(catalog.totalAll);
    expect(p.percent).toBe(0);
  });

  it('the default landmark list resolves against the real data', async () => {
    const w = await worldFiles();
    const zones = [w.ucla, w.rosebowl, w.jrs].filter((z) => !!z) as NonNullable<typeof w.ucla>[];
    const { landmarks, unresolved } = buildLandmarks({ zones, pois: w.pois, facts: w.facts ?? FIXTURE_FACTS });
    const ids = landmarks.map((l) => l.id);
    for (const id of ['royce-hall', 'powell-library', 'janss-steps', 'bruin-bear', 'inverted-fountain', 'pauley-pavilion', 'boelter-3420', 'fox-theater', 'rose-bowl']) {
      expect(ids).toContain(id);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(landmarks.every((l) => l.pos && Number.isFinite(l.pos[0]) && Number.isFinite(l.pos[1]))).toBe(true);
    expect(landmarks.find((l) => l.id === 'rose-bowl')?.zone).toBe('rosebowl');
    // anything the data cannot place is reported, not invented
    for (const name of unresolved) expect(landmarks.some((l) => l.name === name)).toBe(false);
  });
});

describe('Almanac: nearest undiscovered (gentle hint)', () => {
  it('finds the closest place with something left, with distance and bearing', () => {
    const a = new Almanac();
    const h = a.nearestUndiscovered(index, 'ucla', 187, -137.8)!; // 100 m south of Royce, 37 m from Powell
    expect(h.place.name).toBe('Powell Library');
    a.discoverFact('powell-namesake');
    const h2 = a.nearestUndiscovered(index, 'ucla', 187, -137.8)!;
    expect(h2.place.name).toBe('Royce Hall');
    expect(h2.distance).toBeCloseTo(100, 5);
    expect(h2.bearing).toBeCloseTo(0, 5);
    expect(h2.compass).toBe('north');
    expect(h2.remaining).toBe(2);
    expect(a.nearestUndiscovered(index, 'ucla', 87, -237.8, { maxDistance: 120 })!.compass).toBe('east');
  });

  it('respects zone, distance limits, and returns null when everything is found', () => {
    const a = new Almanac();
    expect(a.nearestUndiscovered(index, 'rosebowl', 0, 0)!.place.id).toBe('place/rose-bowl');
    expect(a.nearestUndiscovered(index, 'ucla', 5000, 5000, { maxDistance: 200 })).toBeNull();
    expect(a.nearestUndiscovered(index, 'ucla', 187, -237.8, { minDistance: 10 })!.place.name).not.toBe('Royce Hall');
    FIXTURE_FACTS.facts.forEach((f) => a.discoverFact(f.id));
    expect(a.nearestUndiscovered(index, 'ucla', 0, 0)).toBeNull();
  });

  it('GentleHint never nags: idle time, cooldown, disable switch', () => {
    const a = new Almanac();
    const g = new GentleHint({ idleMs: 1000, cooldownMs: 5000 });
    expect(g.poll(a, index, 'ucla', 100, -137, 0)).toBeNull();          // just started
    expect(g.poll(a, index, 'ucla', 100, -137, 900)).toBeNull();
    const h = g.poll(a, index, 'ucla', 100, -137, 1200);
    expect(h).not.toBeNull();
    expect(GentleHint.text(h!)).toMatch(/^A plaque is glinting about \d+ m to the [a-z-]+\.$/);
    expect(g.poll(a, index, 'ucla', 100, -137, 3000)).toBeNull();       // cooldown
    g.noteDiscovery(6500);
    expect(g.poll(a, index, 'ucla', 100, -137, 7000)).toBeNull();       // just discovered something
    g.enabled = false;
    expect(g.poll(a, index, 'ucla', 100, -137, 1e9)).toBeNull();
  });
});

describe('Almanac: export / import / merge', () => {
  it('export -> import round-trips', () => {
    const a = new Almanac({ now: () => 50 });
    a.discoverFact('a', 10); a.stamp('building', 'way/1', 20); a.stamp('tunnel', 'stamp/x', 30);
    const b = new Almanac({ now: () => 50 });
    expect(b.importJSON(a.exportJSON())).toBe(3);
    expect(b.toJSON()).toEqual(a.toJSON());
    expect(b.count('building')).toBe(1);
    expect(b.importJSON(a.exportJSON())).toBe(0); // idempotent
  });

  it('merge is a union where the earliest timestamp wins', () => {
    const a = new Almanac(); a.discoverFact('x', 100); a.stamp('dorm', 'd1', 100);
    const b = new Almanac(); b.discoverFact('x', 40); b.discoverFact('y', 60); b.stamp('dorm', 'd1', 300); b.stamp('dorm', 'd2', 5);
    expect(a.merge(b)).toBe(2);
    expect(a.factTime('x')).toBe(40);
    expect(a.factTime('y')).toBe(60);
    expect(a.stampTime('dorm', 'd1')).toBe(100);
    expect(a.count('dorm')).toBe(2);
  });

  it("import 'replace' swaps the collection, invalid input changes nothing", () => {
    const a = new Almanac(); a.discoverFact('keep', 1);
    for (const bad of ['', 'not json', '42', 'null', '{"v":2}', '{"facts":3}', '"str"']) expect(a.importJSON(bad)).toBe(-1);
    expect(a.factIds()).toEqual(['keep']);
    expect(a.importJSON('{"v":2,"facts":{"n":5},"stamps":{}}', 'replace')).toBe(1);
    expect(a.factIds()).toEqual(['n']);
  });

  it('import sanitises entries: bad keys dropped, bad timestamps replaced', () => {
    const a = new Almanac({ now: () => 99 });
    const n = a.importJSON(JSON.stringify({ v: 2, facts: { ok: 'yesterday', neg: -5, fine: 12 }, stamps: { 'building:w/1': 3, 'fact:dup': 3, 'weird': 3, 'nocat:1': 3 } }));
    expect(n).toBe(4);
    expect(a.factTime('ok')).toBe(99);
    expect(a.factTime('neg')).toBe(99);
    expect(a.factTime('fine')).toBe(12);
    expect(a.stampKeys()).toEqual(['building:w/1']);
  });

  it('remapKeys renames and drops stamps', () => {
    const a = new Almanac(); a.stamp('building', 'old', 5); a.stamp('building', 'gone', 6); a.stamp('dorm', 'd', 7);
    a.remapKeys((k) => (k === 'building:old' ? 'building:new' : k === 'building:gone' ? null : k));
    expect(a.stampKeys().sort()).toEqual(['building:new', 'dorm:d']);
    expect(a.count('building')).toBe(1);
  });
});

describe('Almanac: persistence', () => {
  it('saves automatically and loads back (version 2)', () => {
    const s = new MemoryStorage();
    const a = new Almanac({ storage: s, now: () => 5 });
    expect(a.load()).toBe('empty');
    a.discoverFact('royce-1929'); a.stamp('library', 'node/9');
    expect(JSON.parse(s.data.get(ALMANAC_STORAGE_KEY)!)).toEqual({ v: 2, facts: { 'royce-1929': 5 }, stamps: { 'library:node/9': 5 }, updatedAt: 5 });
    const b = new Almanac({ storage: s });
    expect(b.load()).toBe('loaded');
    expect(b.hasFact('royce-1929')).toBe(true);
    expect(b.hasStamp('library', 'node/9')).toBe(true);
  });

  it('migrates version 1 (id arrays) and rewrites it as version 2', () => {
    const s = new MemoryStorage();
    s.data.set(ALMANAC_STORAGE_KEY, JSON.stringify({ version: 1, discovered: ['janss-87', 'janss-87', 7], stamps: ['building:way/1', 'fact:janss-87', 'junk'], savedAt: 1234 }));
    const a = new Almanac({ storage: s });
    expect(a.load()).toBe('migrated');
    expect(a.factIds()).toEqual(['janss-87']);
    expect(a.factTime('janss-87')).toBe(1234);
    expect(a.stampKeys()).toEqual(['building:way/1']);
    expect(JSON.parse(s.data.get(ALMANAC_STORAGE_KEY)!).v).toBe(2);
  });

  it('migrates version 0 (bare array of fact ids)', () => {
    expect(migrateAlmanacData(['a', 'b'], 9)).toEqual({ data: { v: 2, facts: { a: 9, b: 9 }, stamps: {}, updatedAt: 9 }, from: 0 });
  });

  it('reads a newer version best-effort and backs the original up before overwriting', () => {
    const s = new MemoryStorage();
    const future = JSON.stringify({ v: 3, facts: { a: 1 }, stamps: { 'dorm:x': 2 }, updatedAt: 3, extras: { shiny: true } });
    s.data.set(ALMANAC_STORAGE_KEY, future);
    const a = new Almanac({ storage: s });
    expect(a.load()).toBe('migrated');
    expect(a.hasFact('a')).toBe(true);
    expect(s.data.get(`${ALMANAC_STORAGE_KEY}:backup-v3`)).toBe(future);
  });

  it('survives corrupt storage: keeps the raw text aside, starts empty, keeps working', () => {
    for (const junk of ['{"v":2,"facts":', 'hello', '{"v":2}', '[1,2', 'null', '{"v":"2","facts":{}}']) {
      const s = new MemoryStorage();
      s.data.set(ALMANAC_STORAGE_KEY, junk);
      const a = new Almanac({ storage: s });
      expect(a.load()).toBe('corrupt');
      expect(a.factCount).toBe(0);
      expect(s.data.get(`${ALMANAC_STORAGE_KEY}:corrupt`)).toBe(junk);
      expect(a.discoverFact('x')).toBe(true);
      expect(new Almanac({ storage: s }).load()).toBe('loaded');
    }
  });

  it('load merges into what is already in memory instead of replacing it', () => {
    const s = new MemoryStorage();
    s.data.set(ALMANAC_STORAGE_KEY, '{"v":2,"facts":{"stored":1},"stamps":{}}');
    const a = new Almanac({ storage: s, autosave: false });
    a.discoverFact('fresh', 2);
    a.load();
    expect(a.factIds().sort()).toEqual(['fresh', 'stored']);
  });

  it('never throws when storage is missing, unreadable or full', () => {
    const none = new Almanac({ storage: null });
    expect(none.load()).toBe('unavailable');
    expect(none.save()).toBe(false);
    expect(none.discoverFact('a')).toBe(true);

    const s = new MemoryStorage();
    s.failReads = true;
    const a = new Almanac({ storage: s });
    expect(a.load()).toBe('unavailable');
    expect(a.lastStorageError).toMatch(/SecurityError/);

    s.failReads = false; s.failWrites = true;
    expect(a.discoverFact('b')).toBe(true); // in-memory state is kept
    expect(a.hasFact('b')).toBe(true);
    expect(a.save()).toBe(false);
    expect(a.lastStorageError).toMatch(/Quota/);
    s.failWrites = false;
    expect(a.save()).toBe(true);
    expect(a.lastStorageError).toBeNull();
  });
});

describe('half-written data files, the shared stamp vocabulary and hostile storage', () => {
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
