// Adversarial / edge-case tests for the POI layer logic: degenerate geometry, empty data, out-of-range queries,
// hostile tags, determinism. Synthetic fixtures only (the real-data suite is pois.test.ts).
import { describe, expect, it } from 'vitest';
import type { Poi, PoiKind, XZ } from '../../../shared/types.ts';
import { classifyPoi, isKnownKind } from '../../src/pois/classify.ts';
import { PlaceDirectory, poiStampKey, stampInteractables } from '../../src/pois/directory.ts';
import { GeomBuilder } from '../../src/pois/geom.ts';
import { buildPoiPlan, PROP_STRIDE, type PoiPlan } from '../../src/pois/plan.ts';
import { planSigns } from '../../src/pois/signs.ts';
import { buildStaticJob, type StaticCtx } from '../../src/pois/static.ts';
import { buildBridgeCorridor, buildStairCorridor, corridorSurfaceAt, SurfaceIndex } from '../../src/pois/surfaces.ts';
import { cleanLine, cleanRing, normalizeText, orientedBox, PathIndex, pointInRing } from '../../src/pois/util.ts';

const ALL_KINDS: PoiKind[] = [
  'artwork', 'statue', 'memorial', 'historic', 'fountain', 'water', 'attraction', 'information', 'museum', 'gallery',
  'cafe', 'restaurant', 'fast_food', 'food_court', 'bar', 'shop', 'service', 'office', 'hotel', 'campus', 'library',
  'theatre', 'cinema', 'place_of_worship', 'bench', 'picnic_table', 'outdoor_seating', 'bicycle_parking',
  'bicycle_rental', 'bicycle_repair', 'drinking_water', 'toilets', 'shelter', 'post_box', 'atm', 'vending_machine',
  'waste_basket', 'recycling', 'street_lamp', 'fire_hydrant', 'emergency_phone', 'elevator', 'clock', 'flagpole',
  'mast', 'tower', 'parking', 'parking_entrance', 'garden', 'park', 'plaza', 'court', 'quad', 'playground', 'pitch',
  'pool', 'track', 'stadium', 'sports_venue', 'bleachers', 'gate', 'stairs', 'bridge', 'wall', 'fence', 'hedge',
  'bollard', 'other',
];

const slope = (x: number, z: number): number => 100 - z * 0.2 + x * 0.05;

function finitePlan(plan: PoiPlan): void {
  for (const c of plan.chunks.values()) {
    for (const [type, list] of c.props) {
      expect(list.length % PROP_STRIDE, type).toBe(0);
      let bad = 0;
      for (const v of list) if (!Number.isFinite(v)) bad++;
      expect(bad, `non-finite ${type} in ${c.key}`).toBe(0);
    }
  }
  for (const s of plan.solids) {
    expect(Number.isFinite(s.bottom) && Number.isFinite(s.top) && s.top > s.bottom, s.poiId).toBe(true);
    expect(s.ring.length).toBeGreaterThanOrEqual(3);
    for (const p of s.ring) expect(Number.isFinite(p[0]) && Number.isFinite(p[1]), s.poiId).toBe(true);
  }
  for (const c of plan.corridors) {
    for (const h of c.heights) expect(Number.isFinite(h), c.id).toBe(true);
    for (const h of c.profile) expect(Number.isFinite(h), c.id).toBe(true);
    expect(c.length).toBeGreaterThan(0);
  }
}

function buildAll(plan: PoiPlan, groundAt: (x: number, z: number) => number): number {
  let tris = 0;
  for (const c of plan.chunks.values()) {
    const ctx: StaticCtx = { solid: new GeomBuilder(), mark: new GeomBuilder(), water: new GeomBuilder(), groundAt, quality: plan.quality, lift: 0.06 };
    for (const job of c.jobs) buildStaticJob(job, ctx);
    for (const b of [ctx.solid, ctx.mark, ctx.water]) {
      let bad = 0;
      for (const v of b.pos) if (!Number.isFinite(v)) bad++;
      expect(bad, `non-finite coordinates in chunk ${c.key}`).toBe(0);
      tris += b.triangles;
    }
  }
  return tris;
}

describe('the kind table matches shared/types.ts', () => {
  it('every PoiKind literal is known (list kept in sync by the typecheck)', () => {
    for (const k of ALL_KINDS) expect(isKnownKind(k), k).toBe(true);
    expect(isKnownKind('toString')).toBe(false);
    expect(isKnownKind('constructor')).toBe(false);
    expect(isKnownKind('__proto__')).toBe(false);
  });
});

describe('degenerate inputs never produce NaN or throw', () => {
  const shapes: { label: string; ring?: XZ[]; line?: XZ[] }[] = [
    { label: 'node only' },
    { label: 'empty arrays', ring: [], line: [] },
    { label: 'single point', ring: [[5, 5]], line: [[5, 5]] },
    { label: 'two identical points', ring: [[5, 5], [5, 5]], line: [[5, 5], [5, 5]] },
    { label: 'all vertices identical', ring: [[5, 5], [5, 5], [5, 5], [5, 5]], line: [[5, 5], [5, 5], [5, 5]] },
    { label: 'collinear ring / tiny line', ring: [[0, 0], [10, 0], [20, 0], [0, 0]], line: [[5, 5], [5.1, 5]] },
    { label: 'sliver ring', ring: [[0, 0], [30, 0], [30, 0.001], [0, 0]], line: [[0, 0], [0.2, 0], [0.2, 0.05]] },
    { label: 'closed + duplicated vertices', ring: [[0, 0], [0, 0], [12, 0], [12, 9], [12, 9], [0, 9], [0, 0]], line: [[0, 0], [0, 0], [6, 0], [6, 0], [6, 8]] },
    { label: 'self-intersecting bow-tie', ring: [[0, 0], [20, 20], [20, 0], [0, 20]], line: [[0, 0], [20, 20], [20, 0], [0, 20], [0, 0]] },
    { label: 'huge', ring: [[-700, -800], [700, -800], [700, 800], [-700, 800]], line: [[-700, -800], [700, 800]] },
  ];

  for (const q of ['phone', 'laptop', 'desktop'] as const) {
    it(`all kinds x ${shapes.length} shapes on a slope (${q})`, () => {
      const pois: Poi[] = [];
      let n = 0;
      for (const kind of ALL_KINDS) for (const s of shapes) {
        const p: Poi = { id: `way/${n++}`, kind, zone: 'ucla', pos: [5 + (n % 7), 5 - (n % 5)], name: `Test ${kind} ${n}` };
        if (s.ring) p.ring = s.ring;
        if (s.line) p.line = s.line;
        pois.push(p);
      }
      const plan = buildPoiPlan(pois, { zone: 'ucla', quality: q, groundAt: slope, bollardSolids: true });
      expect(plan.dispositions.size).toBe(pois.length);
      finitePlan(plan);
      expect(buildAll(plan, slope)).toBeLessThan(400000);       // even absurd outlines stay bounded
      const index = new SurfaceIndex();
      for (const c of plan.corridors) index.add(c);
      for (const [x, z] of [[5, 5], [0, 0], [1e6, -1e6], [NaN, 0], [Infinity, 0]] as XZ[]) {
        const y = index.surfaceAt(x, z);
        expect(y === undefined || Number.isFinite(y)).toBe(true);
      }
      const dir = new PlaceDirectory(pois);
      const signs = planSigns(dir.entries, 'ucla', slope, [{ id: 'b', footprint: [] }, { id: 'c', footprint: [[0, 0], [0, 0], [0, 0]] }]);
      for (const s of signs) expect(Number.isFinite(s.x + s.y + s.z)).toBe(true);
    });
  }

  it('hostile tags are ignored (width, step_count, height, capacity, level, sport)', () => {
    const bad = ['NaN', '-5', '0', '1e9', 'Infinity', '', 'wide', '3 m', '2;4'];
    const pois: Poi[] = [];
    let n = 0;
    for (const v of bad) {
      const tags = { width: v, step_count: v, height: v, capacity: v, level: v, sport: v, incline: v, handrail: v, surface: v };
      pois.push({ id: `way/s${n}`, kind: 'stairs', zone: 'ucla', pos: [0, n * 30], line: [[0, n * 30], [0, n * 30 - 12]], tags });
      pois.push({ id: `way/b${n}`, kind: 'bridge', zone: 'ucla', pos: [40, n * 30], line: [[40, n * 30], [70, n * 30]], tags });
      pois.push({ id: `way/w${n}`, kind: 'wall', zone: 'ucla', pos: [80, n * 30], line: [[80, n * 30], [95, n * 30]], tags });
      pois.push({ id: `way/p${n}`, kind: 'pitch', zone: 'ucla', pos: [120, n * 30], ring: [[110, n * 30 - 8], [130, n * 30 - 8], [130, n * 30 + 8], [110, n * 30 + 8]], tags });
      pois.push({ id: `node/r${n}`, kind: 'bicycle_parking', zone: 'ucla', pos: [150, n * 30], tags });
      pois.push({ id: `way/h${n}`, kind: 'shelter', zone: 'ucla', pos: [170, n * 30], ring: [[165, n * 30 - 2], [175, n * 30 - 2], [175, n * 30 + 2], [165, n * 30 + 2]], tags });
      n++;
    }
    const plan = buildPoiPlan(pois, { zone: 'ucla', quality: 'desktop', groundAt: slope });
    finitePlan(plan);
    expect(buildAll(plan, slope)).toBeGreaterThan(0);
    for (const c of plan.corridors) {
      expect(c.width).toBeGreaterThanOrEqual(0.6);
      expect(c.width).toBeLessThanOrEqual(40);
      if (c.kind === 'stairs') { expect(c.heights.length).toBeLessThanOrEqual(400); expect(c.tread).toBeGreaterThanOrEqual(0.27 - 1e-9); }
    }
    expect(plan.propCounts.bike_rack).toBeLessThanOrEqual(bad.length * 3);
  });

  it('a non-finite ground function cannot poison stairs, bridges or props', () => {
    const holes = (x: number, z: number): number => (Math.abs(x) < 1 && Math.abs(z + 4) < 1 ? NaN : 50 - z * 0.3);
    const pois: Poi[] = [
      { id: 'way/1', kind: 'stairs', zone: 'ucla', pos: [0, -4], line: [[0, 0], [0, -8]] },
      { id: 'way/2', kind: 'bridge', zone: 'ucla', pos: [0, -4], line: [[0, 0], [0, -8]] },
      { id: 'node/3', kind: 'bench', zone: 'ucla', pos: [0, -4] },
    ];
    const plan = buildPoiPlan(pois, { zone: 'ucla', quality: 'desktop', groundAt: holes });
    finitePlan(plan);
    buildAll(plan, holes);
  });
});

describe('empty and foreign data', () => {
  it('empty POI list / other zone only', () => {
    for (const list of [[], [{ id: 'node/1', kind: 'bench', zone: 'rosebowl', pos: [0, 0] } as Poi]]) {
      const plan = buildPoiPlan(list, { zone: 'ucla', quality: 'laptop' });
      expect(plan.chunks.size).toBe(0);
      expect(plan.solids.length + plan.corridors.length).toBe(0);
      const dir = new PlaceDirectory(list);
      expect(dir.search('anything')).toEqual([]);
      expect(dir.search('')).toEqual([]);
      expect(dir.nearest('ucla', 0, 0, 5)).toEqual([]);
      expect(dir.categories()).toEqual([]);
      expect(stampInteractables(dir, 'ucla')).toEqual([]);
      expect(planSigns(dir.entries, 'ucla', () => 0)).toEqual([]);
    }
  });

  it('duplicate ids do not double-count or crash', () => {
    const p: Poi = { id: 'node/1', kind: 'cafe', name: 'Twice', zone: 'ucla', pos: [1, 1] };
    const b: Poi = { id: 'node/2', kind: 'bench', zone: 'ucla', pos: [1, 1] };
    const dir = new PlaceDirectory([p, p]);
    expect(dir.size).toBe(1);
    expect(dir.search('twice').length).toBe(1);
    const plan = buildPoiPlan([b, b], { zone: 'ucla', quality: 'desktop' });
    expect(plan.dispositions.size).toBe(1);
    expect(plan.propCounts.bench).toBe(1);
  });
});

describe('directory queries: odd input', () => {
  const pois: Poi[] = [
    { id: 'node/1', kind: 'cafe', name: 'Café Synapse', zone: 'ucla', pos: [0, 0] },
    { id: 'node/2', kind: 'library', name: 'Powell Library', zone: 'ucla', pos: [100, 0], landmark: true },
    { id: 'node/3', kind: 'restaurant', name: '!!!', zone: 'ucla', pos: [50, 0] },
    { id: 'node/4', kind: 'restaurant', name: '北京楼', zone: 'ucla', pos: [60, 0] },
    { id: 'node/5', kind: 'bench', name: 'Named bench', zone: 'ucla', pos: [5, 0] },
  ];
  const dir = new PlaceDirectory(pois);

  it('diacritics, case, punctuation-only and non-latin names', () => {
    expect(dir.search('CAFE synapse')[0].entry.id).toBe('node/1');
    expect(dir.search('cafè')[0].entry.id).toBe('node/1');
    expect(dir.search('powel')[0].entry.id).toBe('node/2');
    expect(dir.size).toBe(4);                                   // the bench is furniture, not a place
    // names that normalise to nothing are still listed and reachable by their own text
    expect(dir.get('node/3')).toBeTruthy();
    expect(dir.search('北京楼').map((h) => h.entry.id)).toContain('node/4');
    expect(dir.search('北京').map((h) => h.entry.id)).toContain('node/4');
    expect(dir.search('zzzz')).toEqual([]);
  });

  it('whitespace / punctuation-only queries list everything; limits and n are respected', () => {
    expect(dir.search('   ').length).toBe(4);
    expect(dir.search('?!').length).toBe(4);
    expect(dir.search('', { limit: 0 })).toEqual([]);
    expect(dir.search('', { limit: -3 })).toEqual([]);
    expect(dir.search('', { limit: 2 }).length).toBe(2);
    expect(dir.nearest('ucla', 0, 0, 0)).toEqual([]);
    expect(dir.nearest('ucla', 0, 0, -1)).toEqual([]);
    expect(dir.nearest('ucla', 0, 0, 99).length).toBe(4);
    expect(dir.nearest('ucla', NaN, 0, 3).length).toBeLessThanOrEqual(3);
    expect(dir.search('x'.repeat(5000))).toEqual([]);
    const near = dir.search('', { near: [100, 0] });
    expect(near[0].entry.id).toBe('node/2');
  });

  it('stamp keys follow shared/quests stampKey categories', () => {
    expect(poiStampKey({ id: 'node/1', kind: 'cafe' })).toBe('dining:node/1');
    expect(poiStampKey({ id: 'node/2', kind: 'library' })).toBe('library:node/2');
    expect(poiStampKey({ id: 'way/9', kind: 'sports_venue' })).toBe('sports:way/9');
    expect(poiStampKey({ id: 'way/9', kind: 'fountain' })).toBe('sculpture:way/9');
    expect(poiStampKey({ id: 'way/9', kind: 'garden', landmark: true })).toBe('landmark:way/9');
    const its = stampInteractables(dir, 'ucla');
    expect(its.map((i) => i.data.stampKey).sort()).toEqual(['dining:node/1', 'dining:node/3', 'dining:node/4', 'library:node/2']);
    expect(new Set(its.map((i) => i.id)).size).toBe(its.length);
  });
});

describe('walkable surfaces: gameplay edge cases', () => {
  const flat = (): number => 10;
  const valley = (x: number): number => 10 - Math.max(0, 6 - Math.abs(x - 20) * 0.5);   // 6 m dip under the middle of the bridge

  it('a bridge is not a ceiling: with fromY the deck is only returned when it is reachable from below', () => {
    const bridge = buildBridgeCorridor({ id: 'way/1', kind: 'bridge', zone: 'ucla', pos: [20, 0], line: [[0, 0], [40, 0]] }, (x) => valley(x))!;
    const idx = new SurfaceIndex();
    idx.add(bridge);
    const deck = idx.surfaceAt(20, 0)!;
    expect(deck).toBeGreaterThan(10);
    const under = valley(20);
    expect(deck - under).toBeGreaterThan(5);
    expect(idx.surfaceAt(20, 0, under)).toBeUndefined();          // walking in the valley under the span
    expect(idx.surfaceAt(20, 0, deck)).toBeCloseTo(deck, 6);      // walking on the deck
    expect(idx.surfaceAt(20, 0, deck + 30)).toBeCloseTo(deck, 6); // falling onto it from above
    expect(idx.surfaceAt(1, 0, valley(1))).toBeCloseTo(deck, 1);  // stepping on at the abutment
  });

  it('stacked corridors: the highest reachable one wins', () => {
    const idx = new SurfaceIndex();
    idx.add(buildBridgeCorridor({ id: 'way/1', kind: 'bridge', zone: 'ucla', pos: [0, 0], line: [[-10, 0], [10, 0]] }, flat)!);
    idx.add(buildBridgeCorridor({ id: 'way/2', kind: 'bridge', zone: 'ucla', pos: [0, 0], line: [[0, -10], [0, 10]] }, () => 16)!);
    expect(idx.surfaceAt(0, 0)).toBeCloseTo(16.12, 6);
    expect(idx.surfaceAt(0, 0, 10)).toBeCloseTo(10.12, 6);
    expect(idx.surfaceAt(0, 0, 16.2)).toBeCloseTo(16.12, 6);
  });

  it('stairs: every step is climbable (risers bounded) on a steep synthetic hill and across the whole width', () => {
    const hill = (_x: number, z: number): number => -z * 0.6;
    const c = buildStairCorridor({ id: 'way/1', kind: 'stairs', zone: 'ucla', pos: [0, -10], line: [[0, 0], [0, -20]], tags: { width: '4' } }, hill)!;
    expect(c.reversed).toBe(false);
    for (let i = 1; i < c.heights.length; i++) {
      expect(c.heights[i]).toBeGreaterThanOrEqual(c.heights[i - 1]);
      expect(c.heights[i] - c.heights[i - 1]).toBeLessThan(0.5);
    }
    for (const x of [-1.99, 0, 1.99]) expect(corridorSurfaceAt(c, x, -10)).toBeDefined();
    expect(corridorSurfaceAt(c, 2.2, -10)).toBeUndefined();
    expect(corridorSurfaceAt(c, 0, 0.5)).toBeUndefined();
    expect(corridorSurfaceAt(c, 0, -20.5)).toBeUndefined();
  });

  it('a polyline with a hairpin and a closed loop still gives finite, monotonic stairs', () => {
    const hill = (x: number, z: number): number => x * 0.3 - z * 0.1;
    for (const line of [[[0, 0], [10, 0], [0, 0.5], [10, 1]], [[0, 0], [8, 0], [8, 8], [0, 8], [0, 0]]] as XZ[][]) {
      const c = buildStairCorridor({ id: 'way/1', kind: 'stairs', zone: 'ucla', pos: [5, 0], line }, hill);
      if (!c) continue;
      for (let i = 0; i < c.heights.length; i++) {
        expect(Number.isFinite(c.heights[i])).toBe(true);
        if (i) expect(c.heights[i]).toBeGreaterThanOrEqual(c.heights[i - 1]);
      }
    }
  });
});

describe('helpers', () => {
  it('cleanRing / cleanLine / orientedBox / pointInRing on degenerate input', () => {
    expect(cleanRing([])).toEqual([]);
    expect(cleanLine([])).toEqual([]);
    expect(cleanRing([[1, 1], [1, 1]])).toEqual([[1, 1]]);
    const ob = orientedBox([]);
    expect(Number.isFinite(ob.cx + ob.cz + ob.halfL + ob.halfW)).toBe(true);
    const ob1 = orientedBox([[3, 4]]);
    expect(Number.isFinite(ob1.cx + ob1.cz + ob1.halfL + ob1.halfW)).toBe(true);
    expect(pointInRing(0, 0, [])).toBe(false);
    expect(normalizeText('  Çà & là — “Ünï” ')).toBe('ca and la uni');
  });

  it('PathIndex: empty, zero-length segments, far queries', () => {
    expect(new PathIndex([]).nearest(0, 0, 14)).toBeNull();
    const idx = new PathIndex([{ points: [[0, 0], [0, 0]] }, { points: [[5, 5]] }, { points: [] }, { points: [[0, 10], [100, 10]] }]);
    expect(idx.nearest(50, 0, 14)!.dist).toBeCloseTo(10, 6);
    expect(idx.nearest(50, -100, 14)).toBeNull();
    expect(idx.nearest(1e7, 1e7, 14)).toBeNull();
  });

  it('classification is pure: same POI, same answer; exclusion by id and by kind', () => {
    const p: Poi = { id: 'node/7', kind: 'bench', zone: 'ucla', pos: [0, 0] };
    expect(classifyPoi(p)).toEqual(classifyPoi(p));
    expect(classifyPoi(p, new Set(['node/7'])).render).toBeNull();
    expect(classifyPoi(p, new Set(['bench'])).render).toBeNull();
    expect(classifyPoi(p, new Set(['node/8', 'lamp'])).render).not.toBeNull();
  });
});
