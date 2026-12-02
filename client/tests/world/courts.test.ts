// Tennis court pads (world/courts.ts): planned on the bare ground, levelled into the heightfield, steps where the walk
// round a pad meets ground more than a step away, fence / net solids with a gate opening — on small fixtures, and on
// the published world (client/public/world: ucla.sites.json, ucla.terrain.*, ucla.json), positions read from there.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { XZ } from '../../../shared/types.ts';
import { APRON, COURT_STEP_MATERIALS, courtKeepOut, isCourtStairId, COURT_L, FENCE_H, GATE_W, openFencesForFlights, rectFrame, courtSolids, courtStairs, fenceRuns, levelCourtPads, padCorners, padDistance, planCourtPads, terraceStairs, type CourtPad, type SiteFeature } from '../../src/world/courts.ts';
import { pointInRing } from '../../src/world/landmarks.ts';
import { gradeTerrainForStairs } from '../../src/world/stairs.ts';
import { Terrain, type TerrainMeta } from '../../src/world/terrain.ts';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));

/** A 3 m grid over x, z in [-150, 150] with heights from `f`. */
function grid(f: (x: number, z: number) => number): { t: Terrain; h: Float32Array; meta: TerrainMeta } {
  const cell = 3, n = 101, x0 = -150, z0 = -150;
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = f(x0 + i * cell, z0 + j * cell);
  const meta: TerrainMeta = { zone: 'test', file: '', cell, x0, z0, nx: n, nz: n, h0: 0, scale: 0.01, bases: {} };
  return { t: new Terrain(meta, h), h, meta };
}
/** A tennis outline: a court's lines (10.97 x 23.77 m) centred at (cx, cz), its length along z. */
const court = (cx: number, cz: number): SiteFeature => ({ kind: 'pitch', sport: 'tennis', ring: [[cx - 5.5, cz - 12], [cx + 5.5, cz - 12], [cx + 5.5, cz + 12], [cx - 5.5, cz + 12]] });
/** Points over the pad rectangle (and `grow` m beyond it). */
function padPoints(p: CourtPad, grow = 0): XZ[] {
  const out: XZ[] = [], [a, b, , d] = padCorners(p, grow);
  for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) out.push([a[0] + ((b[0] - a[0]) * i) / 10 + ((d[0] - a[0]) * j) / 10, a[1] + ((b[1] - a[1]) * i) / 10 + ((d[1] - a[1]) * j) / 10]);
  return out;
}

describe('a court on a hillside', () => {
  // ground falling 12 cm per metre to the east, a path 30 m east of the court running north-south
  const { t, h, meta } = grid((x) => -0.12 * x);
  const pads = planCourtPads([court(0, 0)], (x, z) => t.heightAt(x, z), [{ points: [[30, -100], [30, 100]] }]);
  const pad = pads[0];
  levelCourtPads(pads, h, meta);
  const stairs = courtStairs(pads, (x, z) => t.heightAt(x, z));

  it('is one pad, with run-off round the lines, at the ground height under the court', () => {
    expect(pads).toHaveLength(1);
    expect(2 * Math.max(pad.hu, pad.hv)).toBeGreaterThanOrEqual(COURT_L + 10);
    expect(Math.abs(pad.level)).toBeLessThan(0.2);
  });
  it('is level: the playing surface and the walk round the fence answer the pad height', () => {
    for (const [x, z] of padPoints(pad, 1.2)) expect(t.heightAt(x, z)).toBeCloseTo(pad.level, 5);
  });
  it('eases back to the ground beyond the walk', () => {
    const far = APRON + 15;
    expect(t.heightAt(pad.c[0] + pad.hv + far, pad.c[1])).toBeCloseTo(-0.12 * (pad.c[0] + pad.hv + far), 1);
  });
  it('opens its gate towards the path, with steps down the bank to the ground', () => {
    expect(pad.gate.out[0]).toBeGreaterThan(0.9);
    expect(stairs).toHaveLength(1);
    const f = stairs[0].flights[0], [a, b] = [f.line[0], f.line[f.line.length - 1]];
    expect(f.topY).toBe(pad.level);
    expect(f.bottomY).toBeLessThan(pad.level - 0.3);
    expect(t.heightAt(a[0], a[1])).toBeCloseTo(f.bottomY, 1);
    expect(t.heightAt(b[0], b[1])).toBeCloseTo(f.topY, 1);
    expect(Math.abs((f.topY - f.bottomY) / f.steps - 0.155)).toBeLessThan(0.03);
    // the top lands on the walk straight out of the gate
    expect(Math.abs((b[0] - pad.gate.at[0]) * pad.gate.out[1] - (b[1] - pad.gate.at[1]) * pad.gate.out[0])).toBeLessThan(0.01);
  });
  it('keeps street furniture out of its gate and off its steps, not off the court beside them', () => {
    const f = stairs[0].flights[0], keep = courtKeepOut(pads, [f]);
    expect(isCourtStairId(stairs[0].id)).toBe(true);
    expect(keep(pad.gate.at[0], pad.gate.at[1])).toBe(true);
    const m: XZ = [(f.line[0][0] + f.line[1][0]) / 2, (f.line[0][1] + f.line[1][1]) / 2];
    expect(keep(m[0], m[1])).toBe(true);
    expect(keep(pad.c[0], pad.c[1])).toBe(false);
    expect(keep(pad.gate.at[0], pad.gate.at[1] + GATE_W + 2)).toBe(false);   // along the fence, clear of the opening
  });
  it('has a fence all round but the gate, 3 m high, and a net across the court', () => {
    const fence = fenceRuns(pad).reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
    expect(fence).toBeCloseTo(4 * (pad.hu + pad.hv) - GATE_W, 3);
    const solids = courtSolids(pad);
    expect(solids).toHaveLength(5 + 1);
    expect(Math.max(...solids.map((s) => s.top))).toBeCloseTo(pad.level + FENCE_H, 5);
  });
});

describe('courts on flat ground', () => {
  const { t, h, meta } = grid(() => 2);
  const pads = planCourtPads([court(0, 0), court(18, 0), court(36, 0), court(0, 70)], (x, z) => t.heightAt(x, z), [{ points: [[-60, -100], [-60, 100]] }]);
  levelCourtPads(pads, h, meta);
  it('a row side by side shares one pad; a court further off is its own', () => {
    expect(pads.map((p) => p.courts.length).sort()).toEqual([1, 3]);
  });
  it('needs no steps', () => {
    expect(courtStairs(pads, (x, z) => t.heightAt(x, z))).toHaveLength(0);
  });
  it('a court mapped inside a building is left alone (a roof court)', () => {
    expect(planCourtPads([court(0, 0)], () => 2, [], () => true)).toHaveLength(0);
  });
});

describe('terraced rows', () => {
  // two rows of courts side by side across x, 2 m apart in height (a terrace edge between them at x = 14)
  const { t, h, meta } = grid((x) => (x > 14 ? 2 : 0));
  const pads = planCourtPads([court(0, 0), court(26, 0)], (x, z) => t.heightAt(x, z), []);
  levelCourtPads(pads, h, meta);
  const st = terraceStairs(pads);
  it('are separate pads, each level', () => {
    expect(pads.map((p) => p.level).sort()).toEqual([0, 2]);
    for (const p of pads) for (const [x, z] of padPoints(p)) expect(t.heightAt(x, z)).toBeCloseTo(p.level, 5);
  });
  it('get a flight between their walks, from the lower level to the upper', () => {
    expect(st).toHaveLength(1);
    const f = st[0].flights[0], [a, b] = [f.line[0], f.line[f.line.length - 1]];
    expect([f.bottomY, f.topY]).toEqual([0, 2]);
    for (const p of pads) { expect(padDistance(p, a[0], a[1])).toBeGreaterThan(0.4); expect(padDistance(p, b[0], b[1])).toBeGreaterThan(0.4); }
  });
  it('and both fences open where that flight leads', () => {
    for (const p of pads) {
      expect(p.openings).toHaveLength(1);
      expect(fenceRuns(p).reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0)).toBeCloseTo(4 * (p.hu + p.hv) - 2 * GATE_W, 3);
    }
  });
  it('a mapped flight running into a fence opens it there', () => {
    const p = pads[0], at: XZ = [p.c[0], p.c[1] - p.hu], n = p.openings.length;
    // a flight ending 1 m short of the north fence, heading at it
    expect(openFencesForFlights([p], [{ line: [[at[0], at[1] - 4], [at[0], at[1] - 1]] }])).toBe(1);
    expect(p.openings).toHaveLength(n + 1);
    expect(Math.hypot(p.openings[n][0] - at[0], p.openings[n][1] - at[1])).toBeLessThan(0.01);
  });
});

describe('the published campus courts', () => {
  const meta = JSON.parse(readFileSync(`${PUBLIC}world/ucla.terrain.json`, 'utf8')) as TerrainMeta;
  const raw = readFileSync(`${PUBLIC}world/${meta.file}`);
  const i16 = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2), h = new Float32Array(i16.length);
  for (let k = 0; k < i16.length; k++) h[k] = i16[k] * meta.scale;
  const t = new Terrain(meta, h);
  const { features } = JSON.parse(readFileSync(`${PUBLIC}world/ucla.sites.json`, 'utf8')) as { features: SiteFeature[] };
  const zone = JSON.parse(readFileSync(`${PUBLIC}world/ucla.json`, 'utf8')) as { paths: { points: XZ[] }[]; roads: { points: XZ[] }[]; buildings: { footprint: XZ[] }[] };
  // (the game also uses the blocks of landmark models that are their own collision: world/zoneTerrain.ts)
  const blocked = (x: number, z: number): boolean => zone.buildings.some((b) => pointInRing(b.footprint, x, z));
  const tennis = features.filter((f) => f.sport === 'tennis' && f.ring && !blocked(...rectFrame(f.ring).c)).length;
  const pads = planCourtPads(features, (x, z) => t.heightAt(x, z), [...zone.paths, ...zone.roads], blocked);
  levelCourtPads(pads, h, meta);
  const stairs = [...courtStairs(pads, (x, z) => t.heightAt(x, z)), ...terraceStairs(pads)];
  // as world/terrain.ts: the ground beside every flight is graded to it
  gradeTerrainForStairs({ stairs }, h, meta, (x, z) => t.heightAt(x, z));

  it('every tennis outline is on a pad', () => {
    expect(tennis).toBeGreaterThan(20);
    expect(pads.reduce((s, p) => s + p.courts.length, 0)).toBeGreaterThanOrEqual(tennis);
    expect(pads.length).toBeGreaterThan(5);
  });
  it('every court is level, and so is every pad with no terrace beside it out to its walk (no court tilts with the hill)', () => {
    for (const p of pads) {
      for (const c of p.courts) for (let i = -1; i <= 1; i += 0.25) for (let j = -1; j <= 1; j += 0.25) {
        const u = i * (COURT_L / 2 + 1), v = j * 6.5, x = c.c[0] + c.ax[0] * u - c.ax[1] * v, z = c.c[1] + c.ax[1] * u + c.ax[0] * v;
        expect(Math.abs(t.heightAt(x, z) - p.level), `${p.id} court at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBeLessThan(1e-4);
      }
      // (two terraces closer than two grid diagonals share the 3 m cells between them: the step between them is there)
      if (pads.some((q) => q !== p && padCorners(q).some(([x, z]) => padDistance(p, x, z) < 2 * Math.SQRT2 * meta.cell + 1))) continue;
      for (const [x, z] of padPoints(p, 1)) expect(Math.abs(t.heightAt(x, z) - p.level), `${p.id} at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBeLessThan(1e-4);
    }
  });
  it('every pad whose way out of the gate meets ground more than a step away has steps, ending on the ground', () => {
    for (const p of pads) {
      const end = APRON + 8, g = t.heightAt(p.gate.at[0] + p.gate.out[0] * end, p.gate.at[1] + p.gate.out[1] * end);
      if (Math.abs(g - p.level) > 0.5) expect(p.flight, `${p.id}: ${(g - p.level).toFixed(2)} m at the gate's way out`).toBeDefined();
    }
    for (const st of stairs) for (const f of st.flights) {
      const [a, b] = [f.line[0], f.line[f.line.length - 1]];
      // (the world sweep's rule for every outdoor flight, section 5: each end within half a metre of the ground beyond it;
      // grading the bank beside a long flight moves the ground at its foot by a few decimetres)
      expect(Math.abs(t.heightAt(a[0], a[1]) - f.bottomY), `${st.id} bottom`).toBeLessThan(0.5);
      expect(Math.abs(t.heightAt(b[0], b[1]) - f.topY), `${st.id} top`).toBeLessThan(0.5);
    }
  });
  it('the steps are grey concrete: materials the floors manifest knows', () => {
    const man = JSON.parse(readFileSync(`${PUBLIC}textures/floors/manifest.json`, 'utf8')) as { materials: Record<string, unknown> };
    for (const st of stairs) {
      expect(st.materials).toEqual(COURT_STEP_MATERIALS);
      for (const id of Object.values(st.materials)) expect(man.materials[id], id).toBeDefined();
    }
  });
  it('the Sunset Canyon terraces are joined by steps', () => {
    expect(stairs.some((s) => /-court-pad-\d+-steps$/.test(s.id))).toBe(true);
  });
});
