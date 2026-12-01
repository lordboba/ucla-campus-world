// The Rose Bowl as the exterior layer's MODEL (rose_bowl.glb + its 1.65 MB manifest), on the real zone and terrain,
// without a browser: the port of the exporter's geometry against the manifest, the collision rule of
// rosebowl/collision.ts (tunnels, fence, pavilion) walked with the game's CollisionGrid and climb rule, the levelled /
// sunk ground (rosebowl/glb.ts seatStadiumModel) under the model's apron and plaza, and the arrival points on it.
import { beforeAll, describe, expect, it } from 'vitest';
import type { TerrainFile, Zone } from '../../shared/types.ts';
import { RETURN_STOPS } from '../../shared/returnPoints.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';
import { canClimb } from '../src/player/climbRule.ts';
import { roseBowlCollision, withRoseBowlCollision } from '../src/rosebowl/collision.ts';
import {
  APRON_S, BAYS, CROSS_AISLE_ROW, FENCE_S, FIELD_Y, PAVILION_BLOCKS, PLAZA, ROW_S, SLOTS, TUNNELS, TUNNEL_S0, apronDistance, blockRing, contourPoint,
  contourS, contourUV, fenceSegments, parapetSegments, toLocal, toWorld, tunnelWallSegments, type P2,
} from '../src/rosebowl/geometry.ts';
import { APRON_SKIRT, SINK_UNDER, seatStadiumModel, type SeatedStadiumModel } from '../src/rosebowl/glb.ts';
import { StadiumModel, prepareStadiumZone } from '../src/rosebowl/model.ts';
import { flattenStadiumPad } from '../src/rosebowl/pad.ts';
import { flatTerrain, terrainFromFile, type TerrainData } from '../src/terrain/load.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import { landmarkFromManifest, rampHeight, type Landmark, type LandmarkManifest } from '../src/world/landmarks.ts';
import { Terrain } from '../src/world/terrain.ts';
import { terrainFromUsgs } from '../src/world/zoneTerrain.ts';
import { readWorld, readWorldText } from './terrain/helpers.ts';

const manifest = JSON.parse(new TextDecoder().decode(readWorld('../../src/world/landmarks/rose_bowl.json'))) as LandmarkManifest;
const zone = JSON.parse(readWorldText('rosebowl.json')) as Zone;
const usgs: TerrainData = terrainFromFile(JSON.parse(readWorldText('terrain-rosebowl.json')) as TerrainFile, readWorld('terrain-rosebowl.bin'));
const prepared = prepareStadiumZone(zone)!;
const raw = landmarkFromManifest(manifest);
const lm = withRoseBowlCollision(raw);
const SHUTTLE: P2 = zone.busStops.find((s) => s.id === 'synthetic/rosebowl-shuttle')!.pos as P2;
const STOPS: Array<{ id: string; pos: P2 }> = [{ id: 'shuttle', pos: SHUTTLE }, ...RETURN_STOPS.rosebowl!.map((s) => ({ id: s.id, pos: s.pos as P2 }))];

let seated: SeatedStadiumModel;
let g = 0;
/** The scene's collider for a landmark (ExteriorScene: solids and walls from 60 m under the base). */
function colliderOf(l: Landmark): CollisionGrid {
  const grid = new CollisionGrid();
  l.solids.forEach(([x0, x1, z0, z1, top], i) => { if (!l.replacedSolids?.has(i)) grid.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, 0); });
  for (const w of l.walls ?? []) grid.add(w.ring, undefined, g + (w.bottom ?? -60), g + w.top, 0);
  return grid;
}
let fixed: CollisionGrid, before: CollisionGrid;
/** ExteriorScene.groundAt: the terrain, or the model's ramps / the field where they are higher. */
const ground = (x: number, z: number): number => {
  const t = seated.terrain.heightAt(x, z), h = lm.groundAt(x, z);
  const s = h !== null ? g + h : seated.model.param(x, z).t < 0 ? seated.fieldY : undefined;
  return s !== undefined && s > t ? s : t;
};
/** The player controller's walk (0.3 m sub-steps, collider push-out, climb rule) straight at `to`; where it ends. */
function walk(grid: CollisionGrid, from: P2, to: P2, maxSteps = 4000): P2 {
  const p = { x: from[0], z: from[1] };
  let feet = ground(p.x, p.z), stuck = 0;
  for (let i = 0; i < maxSteps; i++) {
    const dx = to[0] - p.x, dz = to[1] - p.z, d = Math.hypot(dx, dz);
    if (d < 0.2) break;
    const ox = p.x, oz = p.z, step = Math.min(0.3, d);
    p.x += (dx / d) * step; p.z += (dz / d) * step;
    grid.resolveCircle(p, PLAYER_RADIUS, feet);
    if (!canClimb(ground, ox, oz, p.x, p.z, feet)) { p.x = ox; p.z = oz; }
    if (Math.hypot(p.x - ox, p.z - oz) < 0.02) { if (++stuck > 3) break; } else stuck = 0;
    feet = ground(p.x, p.z);
  }
  return [p.x, p.z];
}
const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const tunnelMid = (i: number): number => (TUNNELS[i].psi0 + TUNNELS[i].psi1) / 2;
/** Tunnels whose mouth lies under the pavilion (they end at its service block / in the pocket behind it). */
const underPavilion = (i: number): boolean => { const [u, v] = contourUV(1, tunnelMid(i)); return u < -100 && v > -69 && v < 59; };

beforeAll(() => {
  seated = seatStadiumModel(usgs, prepared, lm)!;
  g = seated.groundY;
  fixed = colliderOf(lm); before = colliderOf(raw);
});

describe('exporter geometry port (rosebowl/geometry.ts) against the manifest', () => {
  it('finds every wall box of the manifest and replaces it by an oriented wall', () => {
    const { report, walls, replaced } = roseBowlCollision(manifest.solids);
    console.log('[rosebowl collision]', JSON.stringify(report));
    expect(report.unmatched).toBe(0);
    expect(report.removed).toEqual({ tunnel: 336, parapet: 140, fence: 42 });
    expect(report.added).toEqual({ tunnel: 336, parapet: 140, fence: 98, pavilion: PAVILION_BLOCKS.length });
    expect([report.solidsBefore, report.solidsAfter]).toEqual([618, 100]); // left: 92 columns, 4 palms, 2 goal posts, 2 video board legs
    expect([replaced.size, walls.length]).toEqual([518, 336 + 140 + 98 + 5]);
    // the landmark keeps the manifest's list as authored (the scene skips the replaced boxes)
    expect(lm.solids).toBe(manifest.solids); expect(manifest.solids.length).toBe(618);
    expect(lm.replacedSolids?.size).toBe(518); expect(raw.replacedSolids).toBeUndefined();
    expect(tunnelWallSegments().length).toBe(BAYS * 2 * 6);
    expect(parapetSegments().length).toBe(140);
    expect(fenceSegments().filter((f) => !f.boxed).length).toBe(56);
  });
  it('contourS inverts contourPoint, and the frame is the pitch', () => {
    for (const s of [0, 0.3, 0.7, 1, FENCE_S]) for (const psi of [-1.5, -0.6, 0.2, 1.1, 2.4, 3.9]) {
      const p = contourPoint(s, psi);
      expect(Math.abs(contourS(p[0], p[1]) - s)).toBeLessThan(2e-3); // (the exporter's axis vectors are unit to 4 digits)
    }
    expect(dist(toWorld(0, 0), [prepared.frame.cx, prepared.frame.cz])).toBeLessThan(1.5);
    const back = toLocal(...toWorld(12, -34));
    expect(back[0]).toBeCloseTo(12, 2); expect(back[1]).toBeCloseTo(-34, 2);
  });
});

describe('the model on the terrain (seatStadiumModel)', () => {
  it('refuses a flat world (the caller falls back to the procedural bowl)', () => {
    expect(seatStadiumModel(flatTerrain('rosebowl', zone.bounds), prepared, lm)).toBeNull();
    expect(seatStadiumModel(null, prepared, lm)).toBeNull();
  });
  it('seats the stadium on the pad and sinks the bowl to just under the field', () => {
    const f = prepared.frame;
    expect(seated.terrain.baseOf(prepared.stadium.id)).toBeCloseTo(g, 2);
    expect(seated.fieldRel).toBeCloseTo(FIELD_Y, 2);
    expect(seated.fieldY).toBeCloseTo(g - 8.4, 2);
    expect(seated.terrain.heightAt(f.cx, f.cz)).toBeCloseTo(seated.fieldY - SINK_UNDER, 1);
    // no ground shows through the model anywhere inside the rim: the terrain is under every ramp it lies below
    let poke = 0;
    for (let i = 0; i < 4000; i++) {
      const x = f.cx + (rnd() - 0.5) * 260, z = f.cz + (rnd() - 0.5) * 300, h = lm.groundAt(x, z);
      if (h !== null && contourS(x, z) < 0.99) poke = Math.max(poke, seated.terrain.heightAt(x, z) - (g + h));
    }
    expect(poke).toBeLessThan(0.05);
    expect(ground(f.cx, f.cz)).toBeCloseTo(seated.fieldY, 2);
    expect(seated.zone.buildings.some((b) => b.id === prepared.stadium.id && b.entrances.length === 0)).toBe(true);
  });
  it('Terrain.setBase seats a building by hand', () => {
    const t = Terrain.flat();
    expect(t.baseOf('x', [0, 0])).toBe(0);
    t.setBase('x', 3.456);
    expect(t.baseOf('x', [0, 0])).toBe(3.46);
  });
  it('describes field, seats and sections on the real ramps', () => {
    const m = seated.model, f = prepared.frame;
    expect(m.describe(f.cx, f.cz, 0)).toBe('On the field');
    expect(m.describe(f.cx + 400, f.cz, 0)).toBeNull();
    const sections = new Set<string>();
    let lastRow = 0;
    for (const sl of SLOTS) {
      if (sl.kind !== 'S') continue;
      const p = contourPoint(0.6, (sl.psi0 + sl.psi1) / 2), y = (lm.groundAt(p[0], p[1]) ?? 0) - seated.fieldRel;
      const d = m.describe(p[0], p[1], y)!;
      expect(d).toMatch(/^Section \d+ · Row \d+$/);
      sections.add(d.split(' · ')[0]);
    }
    expect(sections.size).toBe(24);
    // rows count up from the field wall to the rim along a seating line
    const seats = SLOTS.find((sl) => sl.kind === 'S' && sl.bay === 3)!;
    for (const k of [2, 15, 30, 50, 74]) {
      const p = contourPoint((ROW_S[k] + ROW_S[k + 1]) / 2, (seats.psi0 + seats.psi1) / 2), y = (lm.groundAt(p[0], p[1]) ?? 0) - seated.fieldRel;
      const row = Number(/Row (\d+)/.exec(m.describe(p[0], p[1], y)!)![1]);
      expect(row).toBeGreaterThan(lastRow); lastRow = row;
    }
    expect(lastRow).toBeGreaterThan(60); expect(lastRow).toBeLessThanOrEqual(77);
    // far below a row (under the stands): the concourse
    const q = contourPoint(ROW_S[70], (seats.psi0 + seats.psi1) / 2);
    expect(m.describe(q[0], q[1], 8.4)).toBe('Concourse');
    // in a gate corridor (tunnel 4, under the upper rows) and on the cross-aisle in front of it
    const c = contourPoint(0.72, tunnelMid(4)), x = contourPoint((ROW_S[CROSS_AISLE_ROW] + TUNNEL_S0) / 2, tunnelMid(4));
    expect(m.describe(c[0], c[1], -seated.fieldRel)).toBe('Gate tunnel');
    expect(m.describe(x[0], x[1], -seated.fieldRel)).toMatch(/^Section \d+ · Row \d+$/);
  });
  it('the grid-indexed groundAt equals a scan over all 13,278 ramps', () => {
    expect(lm.ramps.length).toBe(13278);
    let hits = 0;
    for (let i = 0; i < 400; i++) {
      const x = -3 + (rnd() - 0.5) * 250, z = -3 + (rnd() - 0.5) * 300;
      let best: number | null = null;
      for (const r of lm.ramps) { const h = rampHeight(r, x, z); if (h !== null && (best === null || h > best)) best = h; }
      expect(lm.groundAt(x, z)).toBe(best);
      if (best !== null) hits++;
    }
    expect(hits).toBeGreaterThan(200);
  });
});

describe('ground under the apron, plaza and fence', () => {
  /** Every ~5 m along what the model draws at its ground level: the fence, the asphalt ring's edge, the plaza's edge. */
  function perimeter(): P2[] {
    const pts: P2[] = [];
    for (let i = 0; i < 220; i++) { const psi = (i / 220) * Math.PI * 2; pts.push(contourPoint(FENCE_S, psi), contourPoint(APRON_S, psi)); }
    for (let u = PLAZA.u0; u <= PLAZA.u1; u += 4) pts.push(toWorld(u, PLAZA.v0), toWorld(u, PLAZA.v1));
    for (let v = PLAZA.v0; v <= PLAZA.v1; v += 4) pts.push(toWorld(PLAZA.u0, v), toWorld(PLAZA.u1, v));
    return pts;
  }
  it('is level with the model everywhere on its perimeter (it was up to metres off under the old pad)', () => {
    const old = flattenStadiumPad(usgs, new StadiumModel(prepared.frame)).terrain.heightfield;
    let was = 0, now = 0, worstAt: P2 = [0, 0];
    for (const p of perimeter()) {
      if (Math.abs(old.heightAt(p[0], p[1]) - g) > was) { was = Math.abs(old.heightAt(p[0], p[1]) - g); worstAt = p; }
      now = Math.max(now, Math.abs(seated.terrain.heightAt(p[0], p[1]) - g));
    }
    console.log(`[rosebowl apron] max |terrain - model ground| on the perimeter: before ${was.toFixed(2)} m, after ${now.toFixed(2)} m (pad ${g.toFixed(2)}; worst was at ${worstAt.map((v) => v.toFixed(0)).join(', ')}: ${old.heightAt(worstAt[0], worstAt[1]).toFixed(2)})`);
    expect(was).toBeGreaterThan(2);
    expect(now).toBeLessThan(0.03);
  });
  it('the skirt is a walkable slope and the terrain beyond it is untouched', () => {
    const untouched = terrainFromUsgs(usgs, zone);
    let steep = 0, far = 0;
    for (let i = 0; i < 360; i++) {
      const a = (i / 360) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      let prev: number | null = null;
      for (let r = 100; r < 330; r += 1) {
        const x = -3.1 + c * r, z = -2.65 + s * r, d = apronDistance(x, z);
        if (d <= 0) { prev = null; continue; }
        const h = seated.terrain.heightAt(x, z);
        if (d > APRON_SKIRT + 8) { far = Math.max(far, Math.abs(h - untouched.heightAt(x, z))); break; }
        if (prev !== null) steep = Math.max(steep, Math.abs(h - prev));
        prev = h;
      }
    }
    console.log(`[rosebowl apron] steepest metre of the skirt: ${(steep * 100).toFixed(0)} %`);
    expect(steep).toBeLessThan(0.6);
    expect(far).toBeLessThan(0.02);
  });
  it('the shuttle stop and the 7 return stops stand on the pad, clear of every solid', () => {
    expect(STOPS.length).toBe(8);
    for (const s of STOPS) {
      const [x, z] = s.pos;
      expect(Math.abs(seated.terrain.heightAt(x, z) - g), s.id).toBeLessThan(0.03);
      expect(Math.abs(ground(x, z) - g), s.id).toBeLessThan(0.03);
      expect(apronDistance(x, z), s.id).toBeLessThanOrEqual(0);
      const p = { x, z };
      expect(fixed.resolveCircle(p, 3, g), s.id).toBe(false); // nothing within 3 m
    }
  });
});

describe('collision walk (CollisionGrid + climb rule, no browser)', () => {
  const start = (i: number): P2 => contourPoint((ROW_S[CROSS_AISLE_ROW] + TUNNEL_S0) / 2, tunnelMid(i));
  const outside = (i: number): P2 => contourPoint(underPavilion(i) ? 0.9 : 1 + 6 / 62, tunnelMid(i));
  it('all 28 tunnels are walkable from the cross-aisle out (7 before the fix)', () => {
    const through = (grid: CollisionGrid): number[] => TUNNELS.map((_, i) => i).filter((i) => dist(walk(grid, start(i), outside(i)), outside(i)) < 0.5);
    const was = through(before), now = through(fixed);
    console.log(`[rosebowl tunnels] passable before ${was.length}/28 [${was.join(',')}], after ${now.length}/28; under the pavilion (dead ends at its wall): [${TUNNELS.map((_, i) => i).filter(underPavilion).join(',')}]`);
    expect(was.length).toBeLessThan(10);
    expect(now.length).toBe(28);
    // and back in
    for (let i = 0; i < 28; i++) expect(dist(walk(fixed, outside(i), start(i)), start(i)), `tunnel ${i} inward`).toBeLessThan(0.5);
  });
  it('nobody leaves a tunnel sideways', () => {
    let worst = 0;
    for (let i = 0; i < 28; i++) {
      for (const s of [TUNNEL_S0 + 0.04, 0.5, 0.62, 0.8, 0.97]) { // (the first metres are the open cross-aisle's)
        const c = contourPoint(s, tunnelMid(i)), e = contourPoint(s, TUNNELS[i].psi1), w = dist(c, e);
        const n: P2 = [(e[0] - c[0]) / w, (e[1] - c[1]) / w];
        for (const side of [-1, 1]) {
          const end = walk(fixed, c, [c[0] + n[0] * side * 9, c[1] + n[1] * side * 9], 60);
          const off = Math.abs((end[0] - c[0]) * n[0] + (end[1] - c[1]) * n[1]), sEnd = contourS(end[0], end[1]);
          // sliding along the wall to its end and out through the mouth (or onto the cross-aisle) is the way out;
          // what must not happen is ending up beside the corridor while still inside the stand
          if (sEnd < TUNNEL_S0 + 0.005 || sEnd > 0.995) continue;
          worst = Math.max(worst, off - w);
          expect(off, `tunnel ${i} at s ${s.toFixed(2)} side ${side}`).toBeLessThan(w + 1); // (the corridor widens towards the rim)
        }
      }
    }
    expect(worst).toBeLessThan(1);
  });
  it('the fence blocks on all 98 runs (56 were walk-through) and its gates are open', () => {
    const crossable = (grid: CollisionGrid): number => fenceSegments().filter((f) => {
      const mx = (f.a[0] + f.b[0]) / 2, mz = (f.a[1] + f.b[1]) / 2, len = dist(f.a, f.b);
      const nx = -(f.b[1] - f.a[1]) / len, nz = (f.b[0] - f.a[0]) / len;
      const side = (p: P2): number => Math.sign((p[0] - mx) * nx + (p[1] - mz) * nz);
      const a: P2 = [mx - nx * 3, mz - nz * 3], b: P2 = [mx + nx * 3, mz + nz * 3];
      return side(walk(grid, a, b, 40)) === side(b) || side(walk(grid, b, a, 40)) === side(a);
    }).length;
    const was = crossable(before), now = crossable(fixed);
    console.log(`[rosebowl fence] runs that can be walked through: before ${was}/98, after ${now}/98`);
    expect(was).toBe(56);
    expect(now).toBe(0);
    // gates: south (main), north, east — from inside the fence line to outside it
    for (const [u, v, du, dv] of [[-3.9, -150, 0, -20], [-3.9, 148, 0, 20], [121, -1, 20, 0]] as const) {
      const to = toWorld(u + du, v + dv);
      expect(dist(walk(fixed, toWorld(u, v), to), to), `gate at ${u},${v}`).toBeLessThan(0.5);
    }
  });
  it('the pavilion is solid, and the west stop is reached on foot from the shuttle stop round the north side', () => {
    for (const b of PAVILION_BLOCKS) {
      const c = toWorld((b.u0 + b.u1) / 2, (b.v0 + b.v1) / 2), ring = blockRing(b);
      expect(fixed.polyAt(c[0], c[1]), b.name).toBe(0);
      expect(before.polyAt(c[0], c[1]), b.name).toBe(-1);
      expect(ring.length).toBe(4);
    }
    const west = STOPS.find((s) => s.id === 'return/rosebowl-west')!.pos;
    // straight at the bowl from the stop: stopped by the pavilion's back wall (u -116)
    const end = walk(fixed, west, toWorld(-60, toLocal(west[0], west[1])[1]), 200);
    expect(toLocal(end[0], end[1])[0]).toBeLessThan(-116);
    expect(toLocal(walk(before, west, toWorld(-60, toLocal(west[0], west[1])[1]), 400)[0], 0)[0]).toBeGreaterThan(-116); // (was walk-through)
    // shuttle stop -> south gate -> inside the fence round the east and north sides -> west stop
    const route: P2[] = [toWorld(-3.9, -160)];
    for (let psi = -Math.PI / 2; psi < Math.PI * 0.84; psi += 0.05) route.push(contourPoint(1.28, psi));
    route.push(west);
    let p: P2 = SHUTTLE;
    for (const wpt of route) { p = walk(fixed, p, wpt); expect(dist(p, wpt), `waypoint ${wpt.map((v) => v.toFixed(0)).join(',')}`).toBeLessThan(0.5); }
    // every other return stop is on that ring too: a short straight walk from it
    for (const s of STOPS) {
      const s0 = contourS(s.pos[0], s.pos[1]);
      if (s.id !== 'shuttle') { expect(s0, s.id).toBeGreaterThan(1.05); expect(s0, s.id).toBeLessThan(FENCE_S - 0.03); }
    }
  });
});

// deterministic samples
let seed = 12345;
function rnd(): number { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
