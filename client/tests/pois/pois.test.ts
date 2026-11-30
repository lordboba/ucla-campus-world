// POI layer logic against the REAL published data (client/public/world/pois.json, ucla.json, terrain-ucla.*).
import { describe, expect, it } from 'vitest';
import type { ClassroomFile, Poi, PoiFile, TerrainMeta, Zone } from '../../../shared/types.ts';
import { questDataFromFiles } from '../../../shared/quests/data.ts';
import { buildStampBook, parseStampKey, stampKey, stampsForEvent } from '../../../shared/quests/stamps.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { decodeTerrain } from '../../../shared/terrain.ts';
import { classifyPoi, DEFAULT_EXCLUDE, isKnownKind, PROP_TYPES, type PropType } from '../../src/pois/classify.ts';
import { PlaceDirectory, poiStampKey, stampInteractables } from '../../src/pois/directory.ts';
import { buildPropGeometry, buildFlagGeometry, buildFountainWaterGeometry } from '../../src/pois/models.ts';
import { buildPoiPlan, PROP_BUDGET, PROP_STRIDE, type PoiPlan } from '../../src/pois/plan.ts';
import { atlasCellUv, atlasLayout, planSigns } from '../../src/pois/signs.ts';
import { GeomBuilder } from '../../src/pois/geom.ts';
import { buildStaticJob, pitchSport, type StaticCtx } from '../../src/pois/static.ts';
import { buildStairCorridor, corridorSurfaceAt, STAIR_LIFT, SurfaceIndex } from '../../src/pois/surfaces.ts';
import { chunkKey, CHUNK_SIZE, hash01, normalizeText, orientedBox, PathIndex, pointAt, yawToward } from '../../src/pois/util.ts';

// node:fs without @types/node (the client tsconfig only loads vite/client types)
interface Fs { readFileSync(p: URL): Uint8Array; readFileSync(p: URL, enc: 'utf8'): string }
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as Fs;
const world = (f: string): URL => new URL(`../../public/world/${f}`, import.meta.url);
const file = JSON.parse(fs.readFileSync(world('pois.json'), 'utf8')) as PoiFile;
const zone = JSON.parse(fs.readFileSync(world('ucla.json'), 'utf8')) as Zone;
const terrainJson = JSON.parse(fs.readFileSync(world('terrain-ucla.json'), 'utf8')) as { meta: TerrainMeta };
const hf = decodeTerrain(terrainJson.meta, fs.readFileSync(world('terrain-ucla.bin')));
const groundAt = (x: number, z: number): number => hf.heightAt(x, z);
const pois = file.pois;
const ucla = pois.filter((p) => p.zone === 'ucla');
const paths = [...zone.paths, ...zone.roads];
const plans = new Map<QualityPreset, PoiPlan>();
const planFor = (q: QualityPreset): PoiPlan => {
  let p = plans.get(q);
  if (!p) { p = buildPoiPlan(pois, { zone: 'ucla', quality: q, exclude: DEFAULT_EXCLUDE, groundAt, paths }); plans.set(q, p); }
  return p;
};
const sum = (o: Record<string, number>): number => Object.values(o).reduce((a, b) => a + b, 0);

describe('classification', () => {
  it('knows every kind in the data and throws on an unknown one', () => {
    const unknown = new Set(pois.filter((p) => !isKnownKind(p.kind)).map((p) => p.kind));
    expect([...unknown]).toEqual([]);
    expect(() => classifyPoi({ id: 'node/1', kind: 'teleporter' as Poi['kind'], zone: 'ucla', pos: [0, 0] })).toThrow(/unhandled POI kind/);
  });

  it('every POI is rendered by a known builder, a named place, or not drawn with a reason', () => {
    expect(pois.length).toBeGreaterThan(2000);
    for (const p of pois) {
      const h = classifyPoi(p, DEFAULT_EXCLUDE);
      if (h.render) {
        if (h.render.mode === 'prop') expect(PROP_TYPES).toContain(h.render.prop);
        else expect(typeof h.render.builder).toBe('string');
        if (h.indoor) expect(h.reason, p.id).toBeTruthy();
      } else {
        expect(h.reason, `${p.id} ${p.kind}`).toBeTruthy();
      }
    }
  });

  it('landmark models, artworks and statues are excluded from rendering but stay in the directory', () => {
    for (const id of ['way/179397901', 'way/521857915', 'way/44653986', 'node/566579946']) {
      const p = pois.find((q) => q.id === id)!;
      expect(p, id).toBeTruthy();
      const h = classifyPoi(p, DEFAULT_EXCLUDE);
      expect(h.render).toBeNull();
      expect(h.reason).toMatch(/^excluded/);
    }
    for (const p of pois) if (p.kind === 'artwork' || p.kind === 'statue') expect(classifyPoi(p, DEFAULT_EXCLUDE).render).toBeNull();
    // without the exclude set they fall back to generic models
    expect(classifyPoi(pois.find((q) => q.id === 'way/179397901')!).render).toEqual({ mode: 'line', builder: 'stairs' });
    expect(classifyPoi(pois.find((q) => q.id === 'node/566579946')!).render).toEqual({ mode: 'prop', prop: 'sculpture' });
    expect(new PlaceDirectory(pois).get('node/566579946')?.name).toBe('Bruin Bear');
  });

  it('tenants are place-only; furniture inside buildings is flagged indoor', () => {
    const cafe = pois.find((p) => p.name === 'Kerckhoff Coffee House')!;
    const h = classifyPoi(cafe);
    expect(h.render).toBeNull();
    expect(h.place).toBe('cafe');
    expect(h.stamp).toBe(true);
    const indoorLamp = ucla.find((p) => p.kind === 'street_lamp' && p.buildingId)!;
    const hl = classifyPoi(indoorLamp);
    expect(hl.indoor).toBe(true);
    expect(hl.rooftop).toBe(true);
    const pe = ucla.find((p) => p.kind === 'parking_entrance' && p.buildingId)!;
    expect(classifyPoi(pe).indoor).toBeUndefined();
  });

  it('pitch sports resolve to a marking set', () => {
    const sports = new Set(pois.filter((p) => p.kind === 'pitch').map(pitchSport));
    for (const s of ['soccer', 'tennis', 'basketball', 'baseball', 'volleyball', 'american_football']) expect(sports).toContain(s);
    expect(pitchSport({ id: 'x', kind: 'pitch', zone: 'ucla', pos: [0, 0], tags: { sport: 'athletics;soccer' } })).toBe('soccer');
    expect(pitchSport({ id: 'x', kind: 'pitch', zone: 'ucla', pos: [0, 0], tags: { sport: 'golf' } })).toBe('plain');
  });
});

describe('plan: chunks, counts, caps', () => {
  it('every POI of the zone has a disposition and a chunk that contains its position', () => {
    const plan = planFor('desktop');
    expect(plan.dispositions.size).toBe(ucla.length);
    for (const p of ucla) {
      const d = plan.dispositions.get(p.id)!;
      expect(d, p.id).toBeTruthy();
      const c = plan.chunks.get(d.chunk)!;
      expect(c, p.id).toBeTruthy();
      expect(d.chunk).toBe(chunkKey(p.pos[0], p.pos[1]));
      expect(p.pos[0]).toBeGreaterThanOrEqual(c.cx * CHUNK_SIZE);
      expect(p.pos[0]).toBeLessThan((c.cx + 1) * CHUNK_SIZE);
      expect(p.pos[1]).toBeGreaterThanOrEqual(c.cz * CHUNK_SIZE);
      expect(p.pos[1]).toBeLessThan((c.cz + 1) * CHUNK_SIZE);
      if (d.status !== 'rendered') expect(d.reason, `${p.id} ${d.status}`).toBeTruthy();
    }
  });

  it('every instance lies in its chunk and static jobs are assigned exactly once', () => {
    const plan = planFor('desktop');
    let jobs = 0;
    const seen = new Set<string>();
    for (const c of plan.chunks.values()) {
      for (const [type, list] of c.props) {
        expect(list.length % PROP_STRIDE, type).toBe(0);
        for (let i = 0; i < list.length; i += PROP_STRIDE) {
          expect(chunkKey(list[i], list[i + 2])).toBe(c.key);
          for (let k = 0; k < PROP_STRIDE; k++) expect(Number.isFinite(list[i + k])).toBe(true);
        }
      }
      for (const j of c.jobs) { jobs++; expect(seen.has(j.poi.id)).toBe(false); seen.add(j.poi.id); expect(chunkKey(j.poi.pos[0], j.poi.pos[1])).toBe(c.key); }
    }
    const staticRendered = [...plan.dispositions.values()].filter((d) => d.status === 'rendered' && d.handling.render!.mode !== 'prop'
      && !['seating_area', 'bike_parking_area', 'bollard_row', 'bench_row'].includes((d.handling.render as { builder: string }).builder)).length;
    expect(jobs).toBe(staticRendered);
  });

  it('per-kind stats add up and match the data (desktop: nothing capped)', () => {
    const plan = planFor('desktop');
    for (const [kind, s] of plan.kindStats) {
      expect(s.total, kind).toBe(ucla.filter((p) => p.kind === kind).length);
      expect(s.rendered + s.placeOnly + s.excluded + s.indoor + s.capped + s.preset + s.filtered + s.noGeometry, kind).toBe(s.total);
      expect(s.capped, kind).toBe(0);
      expect(s.preset, kind).toBe(0);
    }
    // independent recount from the raw data for simple one-instance-per-POI props
    const outdoor = (kind: string): number => ucla.filter((p) => p.kind === kind && !p.buildingId && !(p.tags?.level && Number(p.tags.level) !== 0)).length;
    const simple: [string, PropType][] = [['street_lamp', 'lamp'], ['fire_hydrant', 'hydrant'], ['picnic_table', 'picnic_table'], ['mast', 'mast'],
      ['flagpole', 'flagpole'], ['post_box', 'post_box'], ['emergency_phone', 'emergency_phone'], ['waste_basket', 'waste_bin'], ['gate', 'gate_posts'],
      ['bicycle_rental', 'bike_dock'], ['recycling', 'recycling_bins'], ['drinking_water', 'drinking_fountain']];
    for (const [kind, type] of simple) expect(plan.propCounts[type], kind).toBe(outdoor(kind));
    expect(plan.propCounts.lamp).toBe(ucla.filter((p) => p.kind === 'street_lamp').length - 22);
    expect(plan.propCounts.parking_sign).toBe(ucla.filter((p) => p.kind === 'parking_entrance' && !(p.tags?.level && Number(p.tags.level) !== 0)).length);
    expect(plan.propCounts.bench).toBe(plan.kindStats.get('bench')!.rendered);
    expect(plan.propCounts.sculpture).toBe(0);                      // artworks / statues excluded
    expect(plan.kindStats.get('artwork')!.excluded).toBe(37);
    expect(plan.kindStats.get('statue')!.excluded).toBe(15);
    expect(plan.kindStats.get('stairs')!.rendered).toBe(ucla.filter((p) => p.kind === 'stairs').length - 1);   // minus Janss Steps
    expect(plan.kindStats.get('stairs')!.excluded).toBe(1);
    // bollards: nodes one each, rows several
    const rows = ucla.filter((p) => p.kind === 'bollard' && p.line);
    expect(plan.propCounts.bollard).toBeGreaterThanOrEqual(ucla.filter((p) => p.kind === 'bollard').length + rows.length);
    // instance totals agree with the chunk lists
    for (const t of PROP_TYPES) {
      let n = 0;
      for (const c of plan.chunks.values()) n += (c.props.get(t)?.length ?? 0) / PROP_STRIDE;
      expect(n, t).toBe(plan.propCounts[t]);
    }
  });

  it('caps: laptop and phone render data minus caps, never more than the cap', () => {
    for (const q of ['laptop', 'phone'] as const) {
      const plan = planFor(q), full = planFor('desktop');
      for (const [kind, s] of plan.kindStats) {
        const f = full.kindStats.get(kind)!;
        expect(s.rendered + s.capped + s.preset, `${q} ${kind}`).toBe(f.rendered);   // same candidates, some cut
      }
      const lampCap = PROP_BUDGET.lamp[q];
      expect(plan.propCounts.lamp).toBe(Math.min(lampCap, full.propCounts.lamp));
      expect(plan.kindStats.get('street_lamp')!.capped).toBe(Math.max(0, full.propCounts.lamp - lampCap));
      for (const t of ['bike', 'flower_clump'] as const) expect(plan.propCounts[t]).toBeLessThanOrEqual(PROP_BUDGET[t][q]);
    }
    const phone = planFor('phone');
    for (const t of PROP_TYPES) if (PROP_BUDGET[t].phone === 0) expect(phone.propCounts[t], t).toBe(0);
    expect(phone.kindStats.get('fire_hydrant')!.preset).toBe(29);
    expect(phone.propCounts.bench).toBeLessThanOrEqual(60);
    expect(phone.kindStats.get('stairs')!.rendered).toBe(planFor('desktop').kindStats.get('stairs')!.rendered);   // stairs always drawn
    expect(sum(phone.propCounts)).toBeLessThan(sum(planFor('laptop').propCounts));
    expect(sum(planFor('laptop').propCounts)).toBeLessThanOrEqual(sum(planFor('desktop').propCounts));
  });

  it('is deterministic and independent of input order', () => {
    const a = buildPoiPlan(pois, { zone: 'ucla', quality: 'laptop', exclude: DEFAULT_EXCLUDE, groundAt, paths });
    const b = buildPoiPlan([...pois].reverse(), { zone: 'ucla', quality: 'laptop', exclude: DEFAULT_EXCLUDE, groundAt, paths });
    const ser = (p: PoiPlan): string => JSON.stringify([...p.chunks.keys()].sort().map((k) => {
      const c = p.chunks.get(k)!;
      return [k, [...c.props.keys()].sort().map((t) => [t, c.props.get(t)!.length]), c.jobs.map((j) => j.poi.id).sort()];
    }));
    expect(ser(a)).toBe(ser(planFor('laptop')));
    expect(ser(b)).toBe(ser(a));
    expect(b.propCounts).toEqual(a.propCounts);
    const kept = (p: PoiPlan): string[] => [...p.dispositions.values()].filter((d) => d.status === 'rendered').map((d) => d.poiId).sort();
    expect(kept(b)).toEqual(kept(a));
    expect(hash01('node/123')).toBe(hash01('node/123'));
    expect(hash01('node/123')).not.toBe(hash01('node/124'));
  });

  it('kind filter, rooftop placement and the rosebowl zone', () => {
    const only = buildPoiPlan(pois, { zone: 'ucla', quality: 'desktop', only: new Set(['bench']), groundAt });
    expect(sum(only.propCounts)).toBe(only.propCounts.bench);
    expect(only.propCounts.bench).toBeGreaterThan(80);
    const roof = buildPoiPlan(pois, { zone: 'ucla', quality: 'desktop', groundAt, buildingTopAt: () => 30 });
    expect(roof.propCounts.lamp).toBe(ucla.filter((p) => p.kind === 'street_lamp').length);
    const rb = buildPoiPlan(pois, { zone: 'rosebowl', quality: 'desktop', exclude: DEFAULT_EXCLUDE });
    expect(rb.dispositions.size).toBe(pois.filter((p) => p.zone === 'rosebowl').length);
    expect(rb.propCounts.lamp).toBe(160);
    expect(rb.kindStats.get('pool')!.rendered).toBeGreaterThan(60);
  });

  it('props stand on the ground and face the nearest path', () => {
    const plan = planFor('desktop');
    const idx = new PathIndex(paths);
    let checked = 0, facing = 0;
    for (const c of plan.chunks.values()) {
      for (const type of ['bench', 'lamp'] as const) {
        const list = c.props.get(type);
        if (!list) continue;
        for (let i = 0; i < list.length; i += PROP_STRIDE) {
          expect(list[i + 1]).toBeCloseTo(groundAt(list[i], list[i + 2]), 5);
          if (type !== 'bench') continue;
          const near = idx.nearest(list[i], list[i + 2], 14);
          if (!near || near.dist < 0.4) continue;
          checked++;
          const fx = -Math.sin(list[i + 3]), fz = -Math.cos(list[i + 3]);
          if (fx * (near.px - list[i]) + fz * (near.pz - list[i + 2]) > 0.9 * near.dist) facing++;
        }
      }
    }
    expect(checked).toBeGreaterThan(40);
    expect(facing).toBeGreaterThanOrEqual(checked - 4);        // the 4 benches drawn as lines follow their own line
    expect(yawToward(0, -1)).toBeCloseTo(0);
    expect(Math.abs(yawToward(-1, 0))).toBeCloseTo(Math.PI / 2);
  });

  it('solids: walls, fountains, kiosks; bollards only on request', () => {
    const plan = planFor('desktop');
    const kinds = new Set(plan.solids.map((s) => s.kind));
    for (const k of ['wall', 'hedge', 'fence', 'bridge', 'vending_machine', 'fountain']) expect(kinds, k).toContain(k);
    expect(kinds).not.toContain('bollard');
    for (const s of plan.solids) {
      expect(s.ring.length).toBeGreaterThanOrEqual(3);
      expect(s.top).toBeGreaterThan(s.bottom);
      for (const p of s.ring) { expect(Number.isFinite(p[0])).toBe(true); expect(Number.isFinite(p[1])).toBe(true); }
    }
    const withB = buildPoiPlan(pois, { zone: 'ucla', quality: 'desktop', exclude: DEFAULT_EXCLUDE, groundAt, bollardSolids: true });
    expect(withB.solids.filter((s) => s.kind === 'bollard').length).toBe(withB.propCounts.bollard);
  });
});

describe('stairs and bridges', () => {
  it('every generic stair run is monotonic, hugs the terrain and has sane treads', () => {
    const plan = planFor('desktop');
    const stairs = plan.corridors.filter((c) => c.kind === 'stairs');
    expect(stairs.length).toBe(292);
    const pt = { x: 0, z: 0, tx: 0, tz: 0 };
    let climbing = 0;
    for (const c of stairs) {
      expect(c.heights.length).toBeGreaterThanOrEqual(1);
      expect(c.tread * c.heights.length).toBeCloseTo(c.length, 6);
      expect(c.tread).toBeGreaterThanOrEqual(0.27 - 1e-9);
      for (let i = 1; i < c.heights.length; i++) expect(c.heights[i], c.id).toBeGreaterThanOrEqual(c.heights[i - 1]);
      expect(c.heights[c.heights.length - 1]).toBeCloseTo(c.y1 + STAIR_LIFT, 6);
      expect(c.heights[0]).toBeGreaterThanOrEqual(c.y0 - 1e-9);
      expect(c.y1).toBeGreaterThanOrEqual(c.y0);
      // bottom -> top orientation on the real terrain
      expect(groundAt(c.pts[c.pts.length - 1][0], c.pts[c.pts.length - 1][1])).toBeGreaterThanOrEqual(groundAt(c.pts[0][0], c.pts[0][1]) - 0.05);
      // steps never sink below the ground at the tread centre (5 cm slack for bilinear terrain between samples)
      for (let i = 0; i < c.heights.length; i++) {
        pointAt(c.pts, c.cum, (i + 0.5) * c.tread, pt);
        expect(c.heights[i], c.id).toBeGreaterThanOrEqual(groundAt(pt.x, pt.z) - 0.05);
      }
      if (c.y1 - c.y0 > 1) climbing++;
    }
    expect(climbing).toBeGreaterThan(60);     // plenty of real flights on the hills
  });

  it('every real stair run is climbable: even risers, no knee-high step', () => {
    let worst = 0, over = 0;
    const stairs = planFor('desktop').corridors.filter((c) => c.kind === 'stairs');
    for (const c of stairs) {
      let r = c.heights[0] - STAIR_LIFT - c.y0;
      for (let i = 1; i < c.heights.length; i++) r = Math.max(r, c.heights[i] - c.heights[i - 1]);
      if (r > worst) worst = r;
      if (r > 0.2 + 1e-6) {
        over++;
        // only when the treads are already as short as allowed (terrain steeper than a staircase can be)
        expect(c.tread, `${c.id} riser ${r.toFixed(2)}`).toBeLessThan(0.27 * 2);
      }
    }
    expect(worst).toBeLessThan(0.45);          // below any sane character step-up + jump
    expect(over).toBeLessThan(stairs.length * 0.05);
  });

  it('surfaceAt follows the steps and is undefined off the stairs', () => {
    const plan = planFor('desktop');
    const index = new SurfaceIndex();
    for (const c of plan.corridors) index.add(c);
    const c = plan.corridors.filter((k) => k.kind === 'stairs').sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0))[0];
    expect(c.y1 - c.y0).toBeGreaterThan(4);
    const pt = { x: 0, z: 0, tx: 0, tz: 0 };
    let prev = -Infinity;
    for (let i = 0; i < c.heights.length; i++) {
      pointAt(c.pts, c.cum, (i + 0.5) * c.tread, pt);
      const y = index.surfaceAt(pt.x, pt.z)!;
      expect(y).toBeDefined();
      expect(y).toBeGreaterThanOrEqual(c.heights[i] - 1e-9);    // another corridor may overlap, never lower
      expect(corridorSurfaceAt(c, pt.x, pt.z)).toBeCloseTo(c.heights[i], 9);
      expect(corridorSurfaceAt(c, pt.x, pt.z)!).toBeGreaterThanOrEqual(prev);
      prev = c.heights[i];
    }
    pointAt(c.pts, c.cum, c.length / 2, pt);
    const off = c.width / 2 + 0.5;
    expect(corridorSurfaceAt(c, pt.x - pt.tz * off, pt.z + pt.tx * off)).toBeUndefined();
    expect(corridorSurfaceAt(c, pt.x - pt.tz * (off - 0.7), pt.z + pt.tx * (off - 0.7))).toBeDefined();
    // beyond the ends
    const a = c.pts[0], b = c.pts[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    expect(corridorSurfaceAt(c, a[0] - ((b[0] - a[0]) / l) * 0.5, a[1] - ((b[1] - a[1]) / l) * 0.5)).toBeUndefined();
    expect(index.surfaceAt(5000, 5000)).toBeUndefined();
  });

  it('synthetic stairs: tags, flat ground and reversed lines', () => {
    const slope = (x: number): number => x * 0.5;
    const up = buildStairCorridor({ id: 's1', kind: 'stairs', zone: 'ucla', pos: [5, 0], line: [[0, 0], [10, 0]], tags: { step_count: '25', handrail: 'yes' } }, slope)!;
    expect(up.heights.length).toBe(25);
    expect(up.reversed).toBe(false);
    expect(up.handrail).toBe(true);
    expect(up.width).toBe(2.5);
    expect(up.y1 - up.y0).toBeCloseTo(5);
    const down = buildStairCorridor({ id: 's2', kind: 'stairs', zone: 'ucla', pos: [5, 0], line: [[10, 0], [0, 0]], tags: { width: '4' } }, slope)!;
    expect(down.reversed).toBe(true);
    expect(down.pts[0]).toEqual([0, 0]);
    expect(down.width).toBe(4);
    expect(down.heights.length).toBe(Math.round(5 / 0.165));
    const flat = buildStairCorridor({ id: 's3', kind: 'stairs', zone: 'ucla', pos: [5, 0], line: [[0, 0], [10, 0]] }, () => 3)!;
    expect(new Set(flat.heights)).toEqual(new Set([3 + STAIR_LIFT]));
    expect(flat.heights.length).toBe(Math.ceil(10 / 1.6));
    // a hump mid-way: still monotonic
    const hump = buildStairCorridor({ id: 's4', kind: 'stairs', zone: 'ucla', pos: [5, 0], line: [[0, 0], [10, 0]] }, (x) => (x < 5 ? x : 5 - (x - 5) * 0.2))!;
    for (let i = 1; i < hump.heights.length; i++) expect(hump.heights[i]).toBeGreaterThanOrEqual(hump.heights[i - 1]);
    expect(buildStairCorridor({ id: 's5', kind: 'stairs', zone: 'ucla', pos: [0, 0], line: [[0, 0], [0.1, 0]] }, slope)).toBeNull();
  });

  it('bridge decks span between their ends and never dip under the terrain', () => {
    const plan = planFor('desktop');
    const bridges = plan.corridors.filter((c) => c.kind === 'bridge');
    expect(bridges.length).toBe(ucla.filter((p) => p.kind === 'bridge' && p.line).length);
    const pt = { x: 0, z: 0, tx: 0, tz: 0 };
    let spanning = 0;
    for (const c of bridges) {
      expect(c.profile.length).toBeGreaterThanOrEqual(2);
      let maxGap = 0;
      for (let i = 0; i < c.profile.length; i++) {
        pointAt(c.pts, c.cum, Math.min(c.length, i * c.profileStep), pt);
        const gap = c.profile[i] - groundAt(pt.x, pt.z);
        expect(gap, c.id).toBeGreaterThanOrEqual(0.12 - 1e-6);
        if (gap > maxGap) maxGap = gap;
      }
      if (maxGap > 1) spanning++;
      pointAt(c.pts, c.cum, c.length / 2, pt);
      expect(corridorSurfaceAt(c, pt.x, pt.z)).toBeDefined();
    }
    expect(spanning).toBeGreaterThan(0);
  });
});

describe('place directory', () => {
  const dir = new PlaceDirectory(pois);

  it('finds the well-known places', () => {
    expect(dir.search('Kerckhoff Coffee House')[0].entry.name).toBe('Kerckhoff Coffee House');
    expect(dir.search('kerckhoff coffee')[0].entry.name).toBe('Kerckhoff Coffee House');
    expect(dir.search('Powell')[0].entry.name).toBe('Powell Library');
    expect(dir.search('powell')[0].entry.category).toBe('library');
    expect(dir.search('Bruin Plate')[0].entry.name).toBe('Bruin Plate');
    expect(dir.search('BRUIN  plate!')[0].entry.name).toBe('Bruin Plate');
    expect(dir.search('bru plat')[0].entry.name).toBe('Bruin Plate');
    expect(dir.search('zzzz-no-such-place')).toEqual([]);
  });

  it('is case- and diacritic-insensitive and ranks exact > prefix > word matches', () => {
    expect(normalizeText('Café Élan’s  Crêpes & Co.')).toBe('cafe elans crepes and co');
    const accented = dir.entries.find((e) => /[^\u0000-\u007f]/.test(e.name));
    if (accented) expect(dir.search(accented.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()).map((h) => h.entry.id)).toContain(accented.id);
    const fake: Poi[] = [
      { id: 'node/1', kind: 'cafe', zone: 'ucla', pos: [0, 0], name: 'Café Synapse' },
      { id: 'node/2', kind: 'cafe', zone: 'ucla', pos: [50, 0], name: 'Synapse' },
      { id: 'node/3', kind: 'restaurant', zone: 'ucla', pos: [9, 0], name: 'The Synapse Grill', tags: { cuisine: 'burger' } },
      { id: 'node/4', kind: 'library', zone: 'rosebowl', pos: [0, 0], name: 'Presynapse Library' },
      { id: 'node/5', kind: 'bench', zone: 'ucla', pos: [0, 0], name: 'Named bench' },
    ];
    const d = new PlaceDirectory(fake);
    expect(d.size).toBe(4);                                         // benches are not places
    expect(d.search('synapse').map((h) => h.entry.id)).toEqual(['node/2', 'node/1', 'node/3', 'node/4']);
    expect(d.search('CAFE SYNAPSE')[0].entry.id).toBe('node/1');
    expect(d.search('cafe synapse').length).toBe(2);                // "cafe" also matches node/2 via its category
    expect(d.search('burger').map((h) => h.entry.id)).toEqual(['node/3']);
    expect(d.search('synapse', { zone: 'rosebowl' }).map((h) => h.entry.id)).toEqual(['node/4']);
    expect(d.search('synapse', { category: 'dining' }).map((h) => h.entry.id)).toEqual(['node/3']);
    expect(d.search('', { near: [10, 0], limit: 2 }).map((h) => h.entry.id)).toEqual(['node/3', 'node/1']);
    expect(d.search('syn', { limit: 1 }).length).toBe(1);
  });

  it('categories cover the campus and entries carry waypoint targets', () => {
    const cats = dir.categories('ucla');
    const ids = cats.map((c) => c.id);
    for (const c of ['dining', 'cafe', 'shop', 'library', 'theatre', 'museum', 'sports', 'garden', 'plaza', 'sight']) expect(ids, c).toContain(c);
    expect(cats.reduce((n, c) => n + c.count, 0)).toBe(dir.entries.filter((e) => e.zone === 'ucla').length);
    expect(dir.byCategory('library', 'ucla').length).toBe(10);
    expect(dir.byCategory('cafe').length).toBe(36);
    for (const e of dir.entries) {
      expect(e.target.pos).toEqual(e.pos);
      expect(e.target.zone).toBe(e.zone);
      expect(e.target.label).toBe(e.name);
      if (e.buildingId) expect(e.target.buildingId).toBe(e.buildingId);
      expect(e.stamp).toBe(e.stampKey !== undefined);
    }
    const powell = dir.search('Powell Library')[0].entry;
    expect(powell.buildingId).toBe('way/422876626');
    expect(powell.stampKey).toBe(`library:${powell.id}`);
    expect(powell.stampKey).toBe(poiStampKey(pois.find((p) => p.id === powell.id)!));
    expect(new PlaceDirectory(pois, { stampKeyOf: (p) => `q:${p.id}` }).get(powell.id)!.stampKey).toBe(`q:${powell.id}`);
  });

  it('nearest-N is sorted, zone-scoped and filterable', () => {
    const k = dir.search('Kerckhoff Coffee House')[0].entry;
    const near = dir.nearest('ucla', k.pos[0], k.pos[1], 8);
    expect(near.length).toBe(8);
    expect(near[0].entry.id).toBe(k.id);
    expect(near[0].distance).toBe(0);
    for (let i = 1; i < near.length; i++) expect(near[i].distance!).toBeGreaterThanOrEqual(near[i - 1].distance!);
    const libs = dir.nearest('ucla', k.pos[0], k.pos[1], 3, { category: 'library' });
    expect(libs.every((h) => h.entry.category === 'library')).toBe(true);
    expect(dir.nearest('ucla', k.pos[0], k.pos[1], 50, { maxDist: 30 }).every((h) => h.distance! <= 30)).toBe(true);
    expect(dir.nearest('rosebowl', 0, 0, 500).every((h) => h.entry.zone === 'rosebowl')).toBe(true);
  });

  it('stamp interactables: dining, libraries, sports venues, gardens and landmarks', () => {
    const items = stampInteractables(dir, 'ucla');
    const ids = new Set(items.map((i) => i.id));
    expect(ids.size).toBe(items.length);
    const cats = new Set(items.map((i) => i.data.category));
    for (const c of ['dining', 'cafe', 'library', 'sports', 'garden']) expect(cats, c).toContain(c);
    for (const lm of pois.filter((p) => p.landmark && p.zone === 'ucla' && p.name && classifyPoi(p).place)) expect(ids, lm.name).toContain(`poi:${lm.id}`);
    for (const it of items) {
      expect(it.kind).toBe('poi');
      expect(it.owner).toBe('pois:ucla');
      expect(it.radius).toBeLessThanOrEqual(8);
      expect(it.data.stampKey).toMatch(/^(dining|library|sports|sculpture|landmark):/);
      expect(it.data.stampKey.slice(it.data.stampKey.indexOf(':') + 1)).toBe(it.data.poiId);
      expect(it.prompt.length).toBeGreaterThan(6);
    }
    expect(cats).not.toContain('shop');
    const moved = stampInteractables(dir, 'ucla', () => [1, 2]);
    expect(moved[0].x).toBe(1);
    expect(moved[0].z).toBe(2);
  });

  it('stamp keys are the ones shared/quests.ts puts in its stamp book', () => {
    const book = buildStampBook(questDataFromFiles({ ucla: zone, classrooms: { classrooms: [] } as unknown as ClassroomFile, pois: file }));
    const items = stampInteractables(dir, 'ucla');
    let inBook = 0;
    for (const it of items) {
      const p = pois.find((q) => q.id === it.data.poiId)!;
      expect(it.data.stampKey).toBe(poiStampKey(p));
      const parsed = parseStampKey(it.data.stampKey);
      expect(parsed, it.data.stampKey).not.toBeNull();
      expect(it.data.stampKey).toBe(stampKey(parsed!.category, p.id));
      const earned = stampsForEvent(book, { t: 'reached-poi', poiId: p.id });
      if (['cafe', 'restaurant', 'fast_food', 'food_court', 'library', 'stadium', 'sports_venue', 'memorial', 'fountain'].includes(p.kind)) {
        expect(book.all.has(it.data.stampKey), it.data.stampKey).toBe(true);
        expect(earned, p.id).toContain(it.data.stampKey);
        inBook++;
      }
    }
    expect(inBook).toBeGreaterThan(100);
    // every dining / library / sports-venue stamp of the book in this zone has an interactable here
    const keys = new Set(items.map((i) => i.data.stampKey));
    for (const cat of ['dining', 'library', 'sports'] as const) {
      for (const k of book.keys[cat]) {
        const id = k.slice(cat.length + 1);
        if (pois.find((q) => q.id === id)!.zone === 'ucla') expect(keys, k).toContain(k);
      }
    }
  });
});

describe('signs', () => {
  const dir = new PlaceDirectory(pois);
  it('tenant signs stand just outside their building; outdoor places get plaques', () => {
    const signs = planSigns(dir.entries, 'ucla', groundAt, zone.buildings);
    expect(signs.length).toBeGreaterThan(300);
    expect(new Set(signs.map((s) => s.id)).size).toBe(signs.length);
    for (let i = 1; i < signs.length; i++) expect(signs[i].rank).toBeGreaterThanOrEqual(signs[i - 1].rank);
    const byId = new Map(zone.buildings.map((b) => [b.id, b]));
    let blades = 0;
    for (const s of signs) {
      const e = dir.get(s.id)!;
      expect(s.y).toBeGreaterThan(s.groundY + 1);
      if (s.style !== 'blade') continue;
      blades++;
      const b = byId.get(e.buildingId!)!;
      let d = Infinity;
      for (let i = 0, j = b.footprint.length - 1; i < b.footprint.length; j = i++) {
        const [ax, az] = b.footprint[j], dx = b.footprint[i][0] - ax, dz = b.footprint[i][1] - az;
        const t = Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.z - az) * dz) / (dx * dx + dz * dz || 1)));
        d = Math.min(d, Math.hypot(s.x - ax - dx * t, s.z - az - dz * t));
      }
      expect(d, e.name).toBeLessThanOrEqual(0.9 + 1e-6);
    }
    expect(blades).toBeGreaterThan(150);
    expect(planSigns(dir.entries, 'ucla', groundAt).every((s) => s.style === 'plaque')).toBe(true);
    // a named pool's plaque stands on the deck, not in the water
    const pool = pois.find((p) => p.name === 'Park Pool')!;
    const sp = signs.find((s) => s.id === pool.id)!;
    let inside = false;
    for (let i = 0, j = pool.ring!.length - 1; i < pool.ring!.length; j = i++) {
      const [xi, zi] = pool.ring![i], [xj, zj] = pool.ring![j];
      if ((zi > sp.z) !== (zj > sp.z) && sp.x < ((xj - xi) * (sp.z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    expect(inside).toBe(false);
  });

  it('atlas cells tile the texture without overlap', () => {
    const l = atlasLayout(2048);
    expect(l.capacity).toBe(8 * 51);
    const seen = new Set<string>();
    for (let i = 0; i < l.capacity; i++) {
      const [u, v, du, dv] = atlasCellUv(l, i);
      expect(u).toBeGreaterThanOrEqual(0); expect(v).toBeGreaterThanOrEqual(0);
      expect(u + du).toBeLessThanOrEqual(1 + 1e-9); expect(v + dv).toBeLessThanOrEqual(1 + 1e-9);
      seen.add(`${u.toFixed(4)},${v.toFixed(4)}`);
    }
    expect(seen.size).toBe(l.capacity);
  });
});

describe('geometry (no WebGL)', () => {
  it('every prop model builds with sane bounds, colours and a modest triangle count', () => {
    for (const t of PROP_TYPES) {
      for (const detail of [0, 1] as const) {
        const g = buildPropGeometry(t, detail);
        const tris = g.getAttribute('position').count / 3;
        expect(tris, t).toBeGreaterThan(8);
        expect(tris, t).toBeLessThan(700);
        expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count);
        expect(g.getAttribute('glow').count).toBe(g.getAttribute('position').count);
        const bb = g.boundingBox!;
        expect(bb.min.y, t).toBeGreaterThanOrEqual(-0.05);
        expect(bb.max.y, t).toBeLessThan(19);
        expect(Math.max(-bb.min.x, bb.max.x, -bb.min.z, bb.max.z), t).toBeLessThan(3.5);
        for (const v of g.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true);
        g.dispose();
      }
    }
    expect(buildPropGeometry('lamp', 0).getAttribute('position').count).toBeLessThan(buildPropGeometry('lamp', 1).getAttribute('position').count);
    const lamp = buildPropGeometry('lamp');
    expect(Math.max(...(lamp.getAttribute('glow').array as Float32Array))).toBe(1);        // emissive head
    expect(buildFlagGeometry().getAttribute('glow').array.includes(0)).toBe(true);          // pinned hoist
    expect(buildFountainWaterGeometry().getAttribute('position').count).toBeGreaterThan(30);
  });

  it('box faces point outwards (winding)', () => {
    const b = new GeomBuilder();
    b.box(0, 0, 0, 2, 2, 2, 0.7);
    b.beam(5, 0, 0, 7, 3, 1, 0.4, 0.4);
    b.cyl(-5, 0, 0, 1, 0.5, 2, 6);
    const g = b.build();
    const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
    const centres = [[0, 0, 0], [6, 1.5, 0.5], [-5, 1, 0]];
    for (let i = 0; i < pos.count; i += 3) {
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3, cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const c = centres.reduce((a, q) => (Math.hypot(q[0] - cx, q[1] - cy, q[2] - cz) < Math.hypot(a[0] - cx, a[1] - cy, a[2] - cz) ? q : a));
      expect((cx - c[0]) * nor.getX(i) + (cy - c[1]) * nor.getY(i) + (cz - c[2]) * nor.getZ(i)).toBeGreaterThan(0);
    }
  });

  it('static builders produce finite geometry for every job on the real terrain', () => {
    const plan = planFor('laptop');
    const ctx: StaticCtx = { solid: new GeomBuilder(), mark: new GeomBuilder(), water: new GeomBuilder(), groundAt, quality: 'laptop', lift: 0.06 };
    const builders = new Set<string>();
    let jobs = 0;
    for (const c of plan.chunks.values()) for (const j of c.jobs) { buildStaticJob(j, ctx); builders.add(j.builder); jobs++; }
    expect(jobs).toBeGreaterThan(400);
    for (const b of ['stairs', 'bridge', 'wall', 'fence', 'hedge', 'stream', 'pool', 'pond', 'pitch', 'garden', 'playground', 'shelter', 'fountain_basin', 'bridge_deck']) expect(builders, b).toContain(b);
    expect(ctx.solid.triangles).toBeGreaterThan(10000);
    expect(ctx.mark.triangles).toBeGreaterThan(2000);
    expect(ctx.water.triangles).toBeGreaterThan(100);
    expect(ctx.solid.triangles + ctx.mark.triangles + ctx.water.triangles).toBeLessThan(400000);
    for (const b of [ctx.solid, ctx.mark, ctx.water]) for (const v of b.pos) if (!Number.isFinite(v)) throw new Error('non-finite vertex');
    // markings sit on the terrain: every marking vertex is within 2 m of the ground under it (flat water aside)
    let far = 0;
    for (let i = 0; i < ctx.mark.pos.length; i += 3) if (Math.abs(ctx.mark.pos[i + 1] - groundAt(ctx.mark.pos[i], ctx.mark.pos[i + 2])) > 2) far++;
    expect(far).toBe(0);
  });

  it('oriented boxes recover a rotated rectangle', () => {
    const c = Math.cos(0.4), s = Math.sin(0.4);
    const ring = [[-20, -5], [20, -5], [20, 5], [-20, 5]].map(([u, v]): [number, number] => [100 + u * c - v * s, 50 + u * s + v * c]);
    const ob = orientedBox(ring);
    expect(ob.halfL).toBeCloseTo(20, 5);
    expect(ob.halfW).toBeCloseTo(5, 5);
    expect(ob.cx).toBeCloseTo(100, 5);
    expect(ob.cz).toBeCloseTo(50, 5);
    expect(Math.abs(ob.ux * c + ob.uz * s)).toBeCloseTo(1, 5);
  });
});
