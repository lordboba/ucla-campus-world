import { describe, expect, it } from 'vitest';
import type { Building, Dorm } from '../../../shared/types.ts';
import { Almanac } from '../../src/facts/almanac.ts';
import { buildFactsView, buildLandmarkView, buildStampPage, factRow, tileLabel } from '../../src/facts/almanacView.ts';
import { StampCatalog } from '../../src/facts/catalog.ts';
import { FactIndex } from '../../src/facts/factIndex.ts';
import { FIXTURE_FACTS } from '../../src/facts/fixture.ts';
import { buildingPlaque, dormPlaque } from '../../src/facts/infoPlaque.ts';
import { areaOf, type LandmarkDef } from '../../src/facts/types.ts';
import { worldFiles } from './_data.ts';

const index = new FactIndex(FIXTURE_FACTS);
const landmarks: LandmarkDef[] = [
  { id: 'royce-hall', name: 'Royce Hall', zone: 'ucla', pos: [187, -237.8], buildingId: 'way/422876632' },
  { id: 'boelter-3420', name: 'Boelter 3420', zone: 'ucla', classroomId: 'BOELTER-3420' },
  { id: 'janss-steps', name: 'Janss Steps', zone: 'ucla', pos: [75, -130] },
  { id: 'rose-bowl', name: 'Rose Bowl', zone: 'rosebowl' },
];

describe('Facts tab view-model', () => {
  it('masks undiscovered facts completely', () => {
    const a = new Almanac();
    const groups = buildFactsView(index, a);
    expect(groups).toHaveLength(10);
    const json = JSON.stringify(groups);
    for (const f of FIXTURE_FACTS.facts) {
      expect(json).not.toContain(f.title);
      expect(json).not.toContain(f.text.slice(0, 25));
      expect(json).not.toContain(f.sourceUrl);
    }
    const row = groups[0].rows[0];
    expect(row).toMatchObject({ known: false, title: '???', text: '', category: null, legend: false, link: null, teaser: 'Somewhere around North Campus' });
    expect(groups[0]).toMatchObject({ title: 'Royce Hall', subtitle: 'North Campus', have: 0, total: 2 });
  });

  it('shows discovered facts with chip, legend flag, safe link and timestamp', () => {
    const a = new Almanac();
    a.discoverFact('inverted-fountain-legend', 123);
    const g = buildFactsView(index, a).find((x) => x.id === 'place/inverted-fountain')!;
    expect(g.have).toBe(1);
    expect(g.rows[0]).toMatchObject({
      known: true, title: 'Don’t touch the water (twice)', category: 'legend', categoryLabel: 'Legend', legend: true, discoveredAt: 123,
      link: { href: 'https://en.wikipedia.org/wiki/University_of_California,_Los_Angeles', host: 'en.wikipedia.org' },
    });
    const evil = factRow({ ...FIXTURE_FACTS.facts[0], id: 'evil', sourceUrl: 'javascript:alert(1)' }, undefined, (() => { const x = new Almanac(); x.discoverFact('evil'); return x; })());
    expect(evil.link).toBeNull();
    expect(evil.known).toBe(true);
  });

  it('search matches known text, but can only find unknown facts by place or area', () => {
    const a = new Almanac();
    a.discoverFact('royce-1929');
    expect(buildFactsView(index, a, { query: 'sant’ambrogio' }).map((g) => g.id)).toEqual(['way/422876632']);
    expect(buildFactsView(index, a, { query: 'basilica' })[0].rows.map((r) => r.id)).toEqual(['royce-1929']);
    // 'philosopher' is in the still-hidden second Royce fact: must not be findable
    expect(buildFactsView(index, a, { query: 'philosopher' })).toEqual([]);
    expect(buildFactsView(index, a, { query: 'ARPANET' })).toEqual([]);
    // by place name / area the hidden rows are listed (as ???)
    const byPlace = buildFactsView(index, a, { query: 'boelter' });
    expect(byPlace).toHaveLength(1);
    expect(byPlace[0].rows.every((r) => !r.known && r.title === '???')).toBe(true);
    expect(buildFactsView(index, a, { query: 'the hill' }).map((g) => g.title)).toEqual(['Dykstra Hall']);
    expect(buildFactsView(index, a, { query: '   ' })).toHaveLength(10);
  });

  it('grouping by category keeps the category of unknown facts secret', () => {
    const a = new Almanac();
    a.discoverFact('royce-1929'); a.discoverFact('pauley-1965'); a.discoverFact('drake-namesake');
    const groups = buildFactsView(index, a, { groupBy: 'category' });
    expect(groups.map((g) => [g.id, g.have, g.total])).toEqual([['cat:architecture', 1, 1], ['cat:sports', 2, 2], ['cat:?', 0, 9]]);
    const rest = groups[2];
    expect(rest.rows).toHaveLength(9);
    expect(rest.rows.every((r) => r.category === null && r.title === '???' && r.teaser.startsWith('Somewhere around '))).toBe(true);
  });

  it('areaOf gives a coarse region for every fixture place', () => {
    const areas = Object.fromEntries(FIXTURE_FACTS.places.map((p) => [p.name, areaOf(p)]));
    expect(areas['Royce Hall']).toBe('North Campus');
    expect(areas['Boelter Hall 3420']).toBe('South Campus');
    expect(areas['Dykstra Hall']).toBe('the Hill');
    expect(areas['Bruin Bear']).toBe('the heart of campus');
    expect(areas['Rose Bowl Stadium']).toBe('the Rose Bowl');
    expect(areaOf({ zone: 'ucla', pos: [-300, 920] })).toBe('Westwood Village');
    // the off-campus stadium zone must not be described as part of the UCLA campus
    expect(areaOf({ zone: 'jrs', pos: [0, 0] })).toBe('the Jackie Robinson Stadium grounds');
  });
});

describe('Stamps tab view-model', () => {
  const catalog = new StampCatalog({ facts: FIXTURE_FACTS, landmarks });

  it('lists collected stamps first (newest first), then the rest; pages large categories', () => {
    const a = new Almanac();
    a.discoverFact('janss-87', 10); a.discoverFact('dykstra-first', 30);
    const page = buildStampPage(catalog, a, 'fact', { limit: 5 });
    expect(page).toMatchObject({ category: 'fact', have: 2, total: 12, matched: 12 });
    expect(page.tiles).toHaveLength(5);
    expect(page.tiles.map((t) => t.def.id).slice(0, 3)).toEqual(['dykstra-first', 'janss-87', 'royce-1929']);
    expect(page.tiles.map((t) => t.have)).toEqual([true, true, false, false, false]);
  });

  it('locked fact stamps never reveal their title (label or search)', () => {
    const a = new Almanac();
    a.discoverFact('janss-87', 10);
    const page = buildStampPage(catalog, a, 'fact');
    expect(page.tiles.filter((t) => !t.have).every((t) => tileLabel(t) === '???')).toBe(true);
    expect(tileLabel(page.tiles[0])).toBe('Eighty-seven steps');
    expect(buildStampPage(catalog, a, 'fact', { query: 'birthplace' }).matched).toBe(0);
    expect(buildStampPage(catalog, a, 'fact', { query: 'eighty' }).matched).toBe(1);
    // other categories are public knowledge (place names): searchable and labelled while locked
    const lm = buildStampPage(catalog, a, 'landmark', { query: 'royce' });
    expect(lm.matched).toBe(1);
    expect(tileLabel(lm.tiles[0])).toBe('Royce Hall');
  });

  it('handles the real classroom list (over a thousand tiles) through paging', async () => {
    const w = await worldFiles();
    const big = new StampCatalog({ classrooms: w.classrooms });
    const a = new Almanac();
    const id = w.classrooms!.classrooms[500].id;
    a.stamp('classroom', id, 5);
    const page = buildStampPage(big, a, 'classroom', { limit: 48 });
    expect(page.total).toBeGreaterThan(1000);
    expect(page.tiles).toHaveLength(48);
    expect(page.tiles[0].def.id).toBe(id);
    expect(page.have).toBe(1);
  });
});

describe('Landmarks tab view-model', () => {
  it('reports visits and the facts tied to each landmark (by building, classroom or position)', () => {
    const a = new Almanac();
    a.stamp('landmark', 'royce-hall', 42); a.discoverFact('royce-1929'); a.discoverFact('arpanet-lo');
    const rows = buildLandmarkView(landmarks, a, index);
    expect(rows.map((r) => [r.def.id, r.visited, r.factsHave, r.factsTotal])).toEqual([
      ['royce-hall', true, 1, 2], ['boelter-3420', false, 1, 2], ['janss-steps', false, 0, 1], ['rose-bowl', false, 0, 0],
    ]);
    expect(rows[0].at).toBe(42);
    expect(rows[0].area).toBe('North Campus');
    expect(rows[3].area).toBe('Pasadena');
    expect(buildLandmarkView(landmarks, a, index, 'royce').map((r) => r.def.id)).toEqual(['royce-hall']); // names only: blurbs are not searched or shown
    expect(buildLandmarkView(landmarks, a, index, 'zzz')).toEqual([]);
  });
});

describe('info plaques', () => {
  it('building plaque: name, type, key details, OSM source', () => {
    const b = { id: 'relation/6287582', name: 'Boelter Hall', code: 'BOELTER', kind: 'university', levels: 9, basementLevels: 1, height: 31.6, levelsSource: 'rooms' } as Building;
    expect(buildingPlaque(b, { classrooms: 41 })).toEqual({
      title: 'Boelter Hall', subtitle: 'University building',
      rows: [{ label: 'Floors', value: '9 + 1 below ground' }, { label: 'Height', value: 'about 32 m' }, { label: 'Registrar code', value: 'BOELTER' }, { label: 'Classrooms', value: '41' }],
      source: { href: 'https://www.openstreetmap.org/relation/6287582', host: 'openstreetmap.org' }, note: undefined,
    });
    const est = buildingPlaque({ id: 'synthetic/x', kind: 'sports_hall', levels: 2, height: 0, levelsSource: 'default' } as Building);
    expect(est).toMatchObject({ title: 'Unnamed building', subtitle: 'Sports hall', source: null, note: 'Floor count is an estimate from map data.' });
    expect(est.rows).toEqual([{ label: 'Floors', value: '2' }]);
    expect(buildingPlaque({ id: 'way/1', kind: 'odd_kind', levels: 1, height: 3 } as Building, { sourceUrl: 'javascript:1' }).source).toBeNull();
    expect(buildingPlaque({ id: 'way/1', kind: 'odd_kind', levels: 1, height: 3 } as Building).subtitle).toBe('Odd kind');
  });

  it('dorm plaque from the real dorm file: only published values, safe source', async () => {
    const w = await worldFiles();
    const d = w.dorms!.dorms.find((x) => x.id === 'dykstra-hall') as Dorm;
    const m = dormPlaque(d);
    expect(m.title).toBe(d.shortName ?? d.name);
    expect(m.subtitle).toBe('Classic residence hall');
    expect(m.rows.find((r) => r.label === 'Floors')!.value).toBe(String(d.floors));
    if (d.yearOpened) expect(m.rows.find((r) => r.label === 'Opened')!.value).toBe(String(d.yearOpened));
    expect(m.rows.length).toBeLessThanOrEqual(6);
    expect(m.source!.href).toMatch(/^https:\/\//);
    for (const dorm of w.dorms!.dorms) {
      const p = dormPlaque(dorm);
      expect(p.title.length).toBeGreaterThan(0);
      expect(p.rows.every((r) => r.label && r.value && !/undefined|NaN/.test(r.value))).toBe(true);
    }
  });
});
