// The Rose Bowl as the exterior layer's MODEL (rose_bowl.glb + its 1.7 MB manifest), on the real zone and terrain,
// without a browser: the manifest's oriented walls / blocks / decks / apron as the game reads them (world/landmarks.ts,
// rosebowl/collision.ts) walked with the game's CollisionGrid and climb rule, the levelled / sunk ground
// (rosebowl/glb.ts seatStadiumModel) under the model's apron and plaza, and the arrival points on it.
// Every position comes from the manifest (frame, tunnels, gates, walls, decks, apron): no constants of the model here.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { TerrainFile, Zone } from '../../shared/types.ts';
import { RETURN_STOPS } from '../../shared/returnPoints.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';
import { canClimb } from '../src/player/climbRule.ts';
import { LEGACY_WALL_TOPS, legacyWallBoxes, withRoseBowlCollision } from '../src/rosebowl/collision.ts';
import { APRON_SKIRT, MODEL_REPLACED_OUTLINES, SINK_UNDER, apronOf, seatStadiumModel, type SeatedStadiumModel } from '../src/rosebowl/glb.ts';
import { StadiumModel, prepareStadiumZone } from '../src/rosebowl/model.ts';
import { areaPlaces, directoryPlaces, placeAt } from '../src/rosebowl/places.ts';
import { roseBowlCheerSpot, stadiumCheer, StadiumCheerBoard } from '../src/rosebowl/eightClap.ts';
import { EIGHT_CLAP_BEATS } from '../src/social/eightClap.ts';
import { flattenStadiumPad } from '../src/rosebowl/pad.ts';
import { flatTerrain, terrainFromFile, type TerrainData } from '../src/terrain/load.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import {
  DECK_REACH, deckHeight, frameAxes, landmarkFromManifest, modelFillsHole, pointInRing, rampHeight, ringOutside, segmentDistance,
  type Landmark, type LandmarkManifest, type LandmarkPlace, type XZ,
} from '../src/world/landmarks.ts';
import { Terrain } from '../src/world/terrain.ts';
import { terrainFromUsgs } from '../src/world/zoneTerrain.ts';
import { readWorld, readWorldText } from './terrain/helpers.ts';

type P2 = XZ;
const manifest = JSON.parse(new TextDecoder().decode(readWorld('../../src/world/landmarks/rose_bowl.json'))) as LandmarkManifest;
const zone = JSON.parse(readWorldText('rosebowl.json')) as Zone;
const usgs: TerrainData = terrainFromFile(JSON.parse(readWorldText('terrain-rosebowl.json')) as TerrainFile, readWorld('terrain-rosebowl.bin'));
const prepared = prepareStadiumZone(zone)!;
const raw = landmarkFromManifest(manifest);
const lm = withRoseBowlCollision(raw);
/** The manifest as an exporter without the optional fields wrote it (legacy boxes and ramps only). */
const legacy = landmarkFromManifest({ slug: manifest.slug, name: manifest.name, zone: manifest.zone, buildingId: manifest.buildingId, url: manifest.url, solids: manifest.solids, ramps: manifest.ramps });
const SHUTTLE: P2 = zone.busStops.find((s) => s.id === 'synthetic/rosebowl-shuttle')!.pos as P2;
const STOPS: Array<{ id: string; pos: P2 }> = [{ id: 'shuttle', pos: SHUTTLE }, ...RETURN_STOPS.rosebowl!.map((s) => ({ id: s.id, pos: s.pos as P2 }))];
const { toWorld, toLocal } = frameAxes(manifest.frame!);
const TUNNELS = manifest.tunnels!, WALLS = manifest.walls!, BLOCKS = manifest.blocks!, DECKS = manifest.decks!, APRON = manifest.apron!;
const FENCE = WALLS.filter((w) => w.kind === 'fence');
const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const tunnelLength = (i: number): number => dist(TUNNELS[i].a, TUNNELS[i].b);
/** Unit vector along tunnel i, cross-aisle -> rim, and across it. */
const tunnelDir = (i: number): P2 => { const t = TUNNELS[i], l = tunnelLength(i); return [(t.b[0] - t.a[0]) / l, (t.b[1] - t.a[1]) / l]; };
/** The point `d` metres along tunnel i's centre line from its cross-aisle end (negative: on the cross-aisle), `off` metres aside. */
const along = (i: number, d: number, off = 0): P2 => { const t = TUNNELS[i], [dx, dz] = tunnelDir(i); return [t.a[0] + dx * d - dz * off, t.a[1] + dz * d + dx * off]; };
/** On the cross-aisle in front of tunnel i. */
const start = (i: number): P2 => along(i, -1.4);
/** Tunnels that run out beneath an overhanging block (the pavilion's arcade): a few metres past their rim end is under it. */
const underBlock = (i: number): boolean => BLOCKS.some((b) => b.base > 0 && pointInRing(b.ring, ...along(i, tunnelLength(i) + 1.5)));
/** Outside tunnel i: 6 m out on the apron — or, under the pavilion, just out of the corridor in its arcade. */
const outside = (i: number): P2 => along(i, tunnelLength(i) + (underBlock(i) ? 1.5 : 6));

let seated: SeatedStadiumModel;
let g = 0;
/** The scene's collider for a landmark (ExteriorScene: boxes from 60 m under the base, walls from their own base). */
function colliderOf(l: Landmark): CollisionGrid {
  const grid = new CollisionGrid();
  l.solids.forEach(([x0, x1, z0, z1, top], i) => { if (!l.replacedSolids?.has(i)) grid.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, 0); });
  for (const w of l.walls ?? []) grid.add(w.ring, undefined, g + (w.bottom ?? -60), g + w.top, 0);
  return grid;
}
let fixed: CollisionGrid, before: CollisionGrid;
/** ExteriorScene.groundAt for somebody whose feet are at fromY: the terrain, or the model's ramps / decks / the field where they are higher. */
const groundOf = (l: Landmark) => (x: number, z: number, fromY?: number): number => {
  const t = seated.terrain.heightAt(x, z), h = l.groundAt(x, z, fromY === undefined ? undefined : fromY - g);
  const s = h !== null ? g + h : seated.model.param(x, z).t < 0 ? seated.fieldY : undefined;
  return s !== undefined && s > t ? s : t;
};
const ground = groundOf(lm);
interface Walked { end: P2; minY: number; maxY: number }
/**
 * The player controller's walk (0.3 m sub-steps, collider push-out, climb rule) straight at `to`; where it ends and
 * the range of feet heights on the way. `feet`: the height it starts at (default: the lower layer; Infinity: on top).
 */
function trace(grid: CollisionGrid, from: P2, to: P2, maxSteps = 4000, feet?: number, probe = ground): Walked {
  const p = { x: from[0], z: from[1] };
  let y = probe(p.x, p.z, feet), stuck = 0, minY = y, maxY = y;
  for (let i = 0; i < maxSteps; i++) {
    const dx = to[0] - p.x, dz = to[1] - p.z, d = Math.hypot(dx, dz);
    if (d < 0.2) break;
    const ox = p.x, oz = p.z, step = Math.min(0.3, d);
    p.x += (dx / d) * step; p.z += (dz / d) * step;
    grid.resolveCircle(p, PLAYER_RADIUS, y);
    if (!canClimb(probe, ox, oz, p.x, p.z, y)) { p.x = ox; p.z = oz; }
    if (Math.hypot(p.x - ox, p.z - oz) < 0.02) { if (++stuck > 3) break; } else stuck = 0;
    y = probe(p.x, p.z, y);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return { end: [p.x, p.z], minY, maxY };
}
const walk = (grid: CollisionGrid, from: P2, to: P2, maxSteps = 4000): P2 => trace(grid, from, to, maxSteps).end;

beforeAll(() => {
  seated = seatStadiumModel(usgs, prepared, lm)!;
  g = seated.groundY;
  fixed = colliderOf(lm); before = colliderOf(legacy);
});

describe('the manifest as the game reads it (world/landmarks.ts, rosebowl/collision.ts)', () => {
  it('oriented walls and blocks collide; the legacy wall boxes do not; columns and posts stay', () => {
    const kinds: Record<string, number> = {};
    for (const w of lm.walls!) kinds[w.kind!] = (kinds[w.kind!] ?? 0) + 1;
    const replaced = legacyWallBoxes(manifest.solids), kept = manifest.solids.filter((_, i) => !replaced.has(i));
    console.log(`[rosebowl collision] walls ${JSON.stringify(kinds)}; legacy boxes ${manifest.solids.length}, replaced ${replaced.size}, kept ${kept.length}; decks ${DECKS.length}, tunnels ${TUNNELS.length}, apron ${APRON.length} points`);
    expect(lm.walls!.length).toBe(WALLS.length + BLOCKS.length);
    for (const k of ['tunnel', 'headwall', 'parapet', 'fence', 'fieldtunnel', 'pavilion']) expect(kinds[k], k).toBeGreaterThan(0);
    expect(WALLS.length).toBeGreaterThan(400); expect(WALLS.length).toBeLessThan(1500);
    // the landmark keeps the manifest's list as authored (the scene skips the replaced boxes)
    expect(lm.solids).toBe(manifest.solids); expect(raw.replacedSolids).toBeUndefined();
    expect(lm.replacedSolids).toEqual(replaced);
    expect(replaced.size).toBe(manifest.solids.filter((s) => LEGACY_WALL_TOPS.includes(s[4])).length);
    expect(replaced.size).toBeGreaterThan(400); expect(kept.length).toBeGreaterThan(50);
    // what goes is wall-sized, what stays is a column / post / trunk (no box over 1.5 m)
    for (const i of replaced) { const s = manifest.solids[i]; expect(Math.max(s[1] - s[0], s[3] - s[2]), JSON.stringify(s)).toBeGreaterThan(1.5); }
    for (const s of kept) expect(Math.max(s[1] - s[0], s[3] - s[2]), JSON.stringify(s)).toBeLessThan(1.5);
    // every wall keeps its own base: the rim parapet and the head walls stand clear of the corridors beneath them
    for (const w of lm.walls!) expect(w.bottom, w.kind).toBeTypeOf('number');
    expect(TUNNELS.length).toBeGreaterThanOrEqual(20); expect(TUNNELS.length).toBeLessThanOrEqual(40);
    expect(TUNNELS.every((t) => t.open)).toBe(true);
  });
  it('a manifest without the optional fields still loads: legacy boxes, one layer, default pad', () => {
    expect(legacy.walls).toBeUndefined(); expect(legacy.decks).toBeUndefined();
    const same = withRoseBowlCollision(legacy);
    expect(same).toBe(legacy); expect(same.replacedSolids).toBeUndefined(); // every box collides
    const p = along(4, tunnelLength(4) * 0.7);
    expect(legacy.groundAt(p[0], p[1], Infinity)).toBe(legacy.groundAt(p[0], p[1]));
    expect(apronOf(legacy, [0, 0])).toBeUndefined();
    const s = seatStadiumModel(usgs, prepared, legacy)!;
    expect(s.fieldRel).toBeCloseTo(manifest.frame!.field!, 2);
    expect(s.model.describe(prepared.frame.cx, prepared.frame.cz, 0)).toBe('On the field');
  });
  it('the frame is the pitch', () => {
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
    expect(seated.fieldRel).toBeCloseTo(manifest.frame!.field!, 2);
    expect(seated.fieldY).toBeCloseTo(g + manifest.frame!.field! - manifest.frame!.ground, 2);
    expect(seated.terrain.heightAt(f.cx, f.cz)).toBeCloseTo(seated.fieldY - SINK_UNDER, 1);
    // no ground shows through the model anywhere inside the rim: the terrain is under every ramp it lies below
    let poke = 0;
    for (let i = 0; i < 4000; i++) {
      const x = f.cx + (rnd() - 0.5) * 260, z = f.cz + (rnd() - 0.5) * 300, h = lm.groundAt(x, z);
      if (h !== null && seated.model.param(x, z).t < 0.97) poke = Math.max(poke, seated.terrain.heightAt(x, z) - (g + h));
    }
    expect(poke).toBeLessThan(0.05);
    expect(ground(f.cx, f.cz)).toBeCloseTo(seated.fieldY, 2);
    expect(seated.zone.buildings.some((b) => b.id === prepared.stadium.id && b.entrances.length === 0)).toBe(true);
    // the plain OSM outlines under the model's pavilion are not in the scene's zone (neither drawn nor a collision prism);
    // every one of them is a real building of the zone that overlaps the pavilion's blocks, and nothing else goes
    expect(MODEL_REPLACED_OUTLINES.size).toBe(6);
    for (const id of MODEL_REPLACED_OUTLINES) {
      const b = zone.buildings.find((x) => x.id === id)!;
      expect(b, id).toBeDefined(); expect(b.name, id).toBeFalsy();
      expect(seated.zone.buildings.some((x) => x.id === id), id).toBe(false);
      const near = BLOCKS.some((k) => k.ring.some((p) => pointInRing(b.footprint, p[0], p[1])) || b.footprint.some((p) => pointInRing(k.ring, p[0], p[1]))
        || Math.min(...k.ring.map((p) => Math.min(...b.footprint.map((q) => dist(p, q as P2))))) < 12);
      expect(near, `${id} is at the pavilion`).toBe(true);
    }
    expect(seated.zone.buildings.length).toBe(prepared.zone.buildings.length + 1 - MODEL_REPLACED_OUTLINES.size);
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
    const inTunnel = (p: P2): boolean => TUNNELS.some((t) => segmentDistance(t.a, t.b, p[0], p[1]) < t.width / 2 + 1);
    const top = (p: P2): number => (lm.groundAt(p[0], p[1], Infinity) ?? 0) - seated.fieldRel;
    const sections = new Set<string>();
    for (let seg = 0; seg < 192; seg++) {
      const p = m.point(0.3, StadiumModel.centrePhi(seg));
      if (inTunnel(p)) continue;
      const d = m.describe(p[0], p[1], top(p))!;
      expect(d, `segment ${seg}`).toMatch(/^Section \d+ · Row \d+( · (UCLA Student Section|Field Club))?$/);
      sections.add(d.split(' · ')[0]);
    }
    expect(sections.size).toBe(24);
    // rows count up from the field wall to the rim along a seating line
    const seg = Array.from({ length: 192 }, (_, i) => i).find((i) => [0.05, 0.25, 0.45, 0.65, 0.85].every((t) => !inTunnel(m.point(t, StadiumModel.centrePhi(i)))))!;
    let lastRow = 0;
    for (const t of [0.05, 0.25, 0.45, 0.65, 0.85]) {
      const p = m.point(t, StadiumModel.centrePhi(seg));
      const row = Number(/Row (\d+)/.exec(m.describe(p[0], p[1], top(p))!)![1]);
      expect(row).toBeGreaterThan(lastRow); lastRow = row;
    }
    expect(lastRow).toBeGreaterThan(60); expect(lastRow).toBeLessThanOrEqual(77);
    // far below a row (under the stands): the concourse
    const q = m.point(0.85, StadiumModel.centrePhi(seg));
    expect(m.describe(q[0], q[1], -seated.fieldRel)).toBe('Concourse');
    // in a gate corridor (tunnel 4, under the upper rows), on the rows carried over it, and on the cross-aisle in front of it
    const c = along(4, tunnelLength(4) * 0.7), x = start(4);
    expect(m.describe(c[0], c[1], -seated.fieldRel)).toBe('Gate tunnel');
    expect(m.describe(c[0], c[1], top(c))).toMatch(/^Section \d+ · Row [4-7]\d$/);
    expect(m.describe(x[0], x[1], -seated.fieldRel)).toMatch(/^Section \d+ · Row \d+$/);
  });
  it('the grid-indexed groundAt (no feet height: the ramps) equals a scan over all ramps', () => {
    expect(lm.ramps.length).toBeGreaterThan(5000);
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
  /** What the model draws at its ground level: every fence run and gate post, and the apron polygon's own outline every ~4 m. */
  function perimeter(): P2[] {
    const pts: P2[] = [];
    for (const f of FENCE) pts.push(f.a, f.b, [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2]);
    for (const gate of manifest.gates!) pts.push(gate.a, gate.b);
    // (the polygon is drawn 3 m outside everything: 3 m inside its outline is the edge of the paving / the fence line)
    APRON.forEach((a, i) => {
      const b = APRON[(i + 1) % APRON.length], l = dist(a, b), n = Math.max(1, Math.ceil(l / 4));
      for (let k = 0; k < n; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n;
        for (const sgn of [-1, 1]) { const q: P2 = [x - ((b[1] - a[1]) / l) * 3 * sgn, z + ((b[0] - a[0]) / l) * 3 * sgn]; if (ringOutside(APRON, q[0], q[1]) === 0 && APRON.every((c, j) => segmentDistance(c, APRON[(j + 1) % APRON.length], q[0], q[1]) > 2.9)) pts.push(q); }
      }
    });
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
        const x = prepared.frame.cx + c * r, z = prepared.frame.cz + s * r, d = ringOutside(APRON, x, z);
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
      expect(ringOutside(APRON, x, z), s.id).toBe(0);
      const p = { x, z };
      expect(fixed.resolveCircle(p, 3, g), s.id).toBe(false); // nothing within 3 m
    }
  });
});


describe('collision walk (CollisionGrid + climb rule, no browser)', () => {
  const ALL = TUNNELS.map((_, i) => i);
  it('every tunnel is a through-route: concourse -> cross-aisle and back, at grade all the way', () => {
    const through = (grid: CollisionGrid, probe = ground): number[] => ALL.filter((i) => dist(trace(grid, start(i), outside(i), 4000, undefined, probe).end, outside(i)) < 0.5);
    const was = through(before, groundOf(legacy)), now = through(fixed);
    console.log(`[rosebowl tunnels] passable with the legacy boxes ${was.length}/${ALL.length} [${was.join(',')}], with the oriented walls ${now.length}/${ALL.length}; under the pavilion's arcade: [${ALL.filter(underBlock).join(',')}]`);
    expect(was.length).toBeLessThan(ALL.length);
    expect(now).toEqual(ALL);
    for (const i of ALL) {
      const inward = trace(fixed, outside(i), start(i));
      expect(dist(inward.end, start(i)), `tunnel ${i} inward`).toBeLessThan(0.5);
      // never lifted onto the rows carried over the corridor
      expect(inward.maxY - g, `tunnel ${i} stays at grade`).toBeLessThan(0.1);
      expect(inward.minY - g, `tunnel ${i} stays at grade`).toBeGreaterThan(-0.1);
    }
    expect(ALL.filter(underBlock).length).toBeGreaterThan(0);
  });
  it('on foot at grade from the shuttle stop: every return stop and every tunnel, the pavilion ones through its arcade', () => {
    // flood over a 0.5 m grid of everything at the stadium's ground level that the collider leaves free
    const CELL = 0.5, xs = APRON.map((p) => p[0]), zs = APRON.map((p) => p[1]);
    const x0 = Math.min(...xs, SHUTTLE[0]) - 5, z0 = Math.min(...zs, SHUTTLE[1]) - 5, nx = Math.ceil((Math.max(...xs, SHUTTLE[0]) + 5 - x0) / CELL), nz = Math.ceil((Math.max(...zs, SHUTTLE[1]) + 5 - z0) / CELL);
    const feet = new Float32Array(nx * nz).fill(NaN), cell = (p: P2): number => Math.round((p[1] - z0) / CELL) * nx + Math.round((p[0] - x0) / CELL);
    const free = (x: number, z: number, y: number): boolean => { const q = { x, z }; return !fixed.resolveCircle(q, PLAYER_RADIUS, y) || Math.hypot(q.x - x, q.z - z) < 0.05; };
    const queue = [cell(SHUTTLE)];
    feet[queue[0]] = ground(SHUTTLE[0], SHUTTLE[1]);
    for (let head = 0; head < queue.length; head++) {
      const k = queue[head], i = k % nx, j = (k - i) / nx, y = feet[k];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj, n = b * nx + a;
        if (a < 0 || b < 0 || a >= nx || b >= nz || feet[n] === feet[n]) continue;
        const x = x0 + a * CELL, z = z0 + b * CELL, gy = ground(x, z, y);
        if (Math.abs(gy - g) > 0.1 || !free(x, z, gy)) continue;
        feet[n] = gy; queue.push(n);
      }
    }
    const reached = (p: P2): boolean => feet[cell(p)] === feet[cell(p)];
    for (const s of STOPS) expect(reached(s.pos), s.id).toBe(true);
    for (const i of ALL) {
      expect(reached(outside(i)), `outside tunnel ${i}`).toBe(true);
      expect(reached(along(i, tunnelLength(i) / 2)), `in tunnel ${i}`).toBe(true);
      expect(feet[cell(along(i, tunnelLength(i) / 2))] - g, `in tunnel ${i}: at grade`).toBeLessThan(0.1);
    }
    console.log(`[rosebowl flood] ${queue.length} cells (${(queue.length * CELL * CELL / 1e4).toFixed(1)} ha) reached at grade from the shuttle stop`);
    expect(queue.length).toBeGreaterThan(50000);
  });
  it('nobody leaves a tunnel sideways', () => {
    let worst = 0;
    for (const i of ALL) {
      const L = tunnelLength(i), half = TUNNELS[i].width / 2;
      for (const f of [0.06, 0.15, 0.27]) { // the walled part (the well between its cheek walls, the roofed part); beyond the concourse's inner wall (~31 %) a tunnel opens into the concourse
        const c = along(i, L * f);
        for (const side of [-1, 1]) {
          const t = trace(fixed, c, along(i, L * f, side * 9), 60), [dx, dz] = tunnelDir(i);
          const d = (t.end[0] - TUNNELS[i].a[0]) * dx + (t.end[1] - TUNNELS[i].a[1]) * dz, off = Math.abs(-(t.end[0] - c[0]) * dz + (t.end[1] - c[1]) * dx);
          // sliding along the wall to its end and out through the mouth (or onto the cross-aisle) is the way out;
          // what must not happen is ending up beside the corridor while still inside the stand — or up on the rows
          if (d < 0.3 || d > L - 0.3) continue;
          worst = Math.max(worst, off - half);
          expect(off, `tunnel ${i} at ${(L * f).toFixed(0)} m side ${side}`).toBeLessThan(half + 1.5); // (the corridor widens towards the rim)
          expect(t.maxY - g, `tunnel ${i} at ${(L * f).toFixed(0)} m side ${side}`).toBeLessThan(0.1);
        }
      }
    }
    expect(worst).toBeLessThan(1.5);
  });
  it('the rows carried over a tunnel are a second layer: walked across from the rows beside it, never fallen through', () => {
    expect(DECKS.length).toBeGreaterThanOrEqual(TUNNELS.length);
    let crossed = 0, lowHeadRoom = 0;
    for (const d of DECKS) {
      const c: P2 = [d.ring.reduce((a, p) => a + p[0], 0) / d.ring.length, d.ring.reduce((a, p) => a + p[1], 0) / d.ring.length];
      const i = ALL.reduce((best, k) => (segmentDistance(TUNNELS[k].a, TUNNELS[k].b, c[0], c[1]) < segmentDistance(TUNNELS[best].a, TUNNELS[best].b, c[0], c[1]) ? k : best), 0);
      const [dx, dz] = tunnelDir(i), h = deckHeight(d, c[0], c[1])!;
      expect(h, 'deck height at its centre').not.toBeNull();
      expect(h).toBeGreaterThan((d.under ?? 0)); // (above the corridor's clear height)
      // the three answers at the deck's centre: no height / feet in the corridor -> the corridor; on top / at the deck -> the deck
      const low = lm.groundAt(c[0], c[1])!;
      expect(low).toBeCloseTo(manifest.frame!.ground, 2);
      expect(lm.groundAt(c[0], c[1], low)).toBe(low);
      expect(lm.groundAt(c[0], c[1], low + 1.3)).toBe(low);                  // a jump in the corridor
      expect(lm.groundAt(c[0], c[1], h - DECK_REACH - 0.05)).toBe(low);
      expect(lm.groundAt(c[0], c[1], h)).toBeCloseTo(h, 6);
      expect(lm.groundAt(c[0], c[1], h - DECK_REACH + 0.05)).toBeCloseTo(h, 6);
      expect(lm.groundAt(c[0], c[1], Infinity)).toBeCloseTo(h, 6);
      // along the row: from the seats on one side of the slot to the seats on the other
      const a: P2 = [c[0] - dz * 4, c[1] + dx * 4], b: P2 = [c[0] + dz * 4, c[1] - dx * 4];
      // (the pavilion's levels hang over the top rows of the west stand: no head room on the last few)
      if (BLOCKS.some((bl) => bl.base > 0 && bl.base < h + 2.6 && [a, b, c].some((q) => pointInRing(bl.ring, q[0], q[1])))) { lowHeadRoom++; continue; }
      for (const [from, to] of [[a, b], [b, a]] as const) {
        const t = trace(fixed, from, to, 200, Infinity);
        expect(dist(t.end, to), `deck at ${c.map((v) => v.toFixed(0)).join(',')} (tunnel ${i})`).toBeLessThan(0.5);
        expect(t.minY - g, `deck at ${c.map((v) => v.toFixed(0)).join(',')} (tunnel ${i}): fell to ${(t.minY - g).toFixed(2)}`).toBeGreaterThan(h - 1.5);
        crossed++;
      }
    }
    console.log(`[rosebowl decks] ${crossed / 2} of ${DECKS.length} crossed both ways along the row; ${lowHeadRoom} under the pavilion's overhang skipped`);
    expect(crossed).toBe((DECKS.length - lowHeadRoom) * 2);
    expect(lowHeadRoom).toBeLessThan(DECKS.length / 8);
  });
  it('up the rows over a tunnel from its head wall to the rim, where the parapet stops the walk', () => {
    for (const i of ALL) {
      const L = tunnelLength(i), first = DECKS.map((d) => deckHeight(d, ...along(i, L * 0.5))).find((h) => h !== null);
      expect(first, `tunnel ${i} has a deck at mid length`).toBeTypeOf('number');
      // from the middle of the deck (on top) down towards the field: stopped by the head wall, above the open well
      const down = trace(fixed, along(i, L * 0.5), start(i), 400, Infinity);
      expect(down.minY - g, `tunnel ${i}: head wall`).toBeGreaterThan(manifest.frame!.tunnelClear! - 0.2);
      // and up to the rim: stopped by the parapet, on the top row
      const up = trace(fixed, along(i, L * 0.5), along(i, L + 6), 400, Infinity);
      const d = (up.end[0] - TUNNELS[i].a[0]) * tunnelDir(i)[0] + (up.end[1] - TUNNELS[i].a[1]) * tunnelDir(i)[1];
      expect(d, `tunnel ${i}: parapet`).toBeLessThan(L + 0.5);
      // (under the pavilion its levels overhang the top rows: the walk ends where the head room does)
      expect(up.maxY - g, `tunnel ${i}: top row`).toBeGreaterThan(underBlock(i) ? manifest.frame!.rim! - 5 : manifest.frame!.rim! - 1.5);
      expect(up.minY - g, `tunnel ${i}: stays on the rows`).toBeGreaterThan(manifest.frame!.tunnelClear!);
    }
  });
  it('the fence blocks on every run and its gates are open', () => {
    const crossable = (grid: CollisionGrid): number => FENCE.filter((f) => {
      const mx = (f.a[0] + f.b[0]) / 2, mz = (f.a[1] + f.b[1]) / 2, len = dist(f.a, f.b);
      if (len < 3) return false; // (the short returns onto the entry tower)
      const nx = -(f.b[1] - f.a[1]) / len, nz = (f.b[0] - f.a[0]) / len;
      const side = (p: P2): number => Math.sign((p[0] - mx) * nx + (p[1] - mz) * nz);
      const a: P2 = [mx - nx * 3, mz - nz * 3], b: P2 = [mx + nx * 3, mz + nz * 3];
      return side(walk(grid, a, b, 40)) === side(b) || side(walk(grid, b, a, 40)) === side(a);
    }).length;
    const was = crossable(before), now = crossable(fixed);
    console.log(`[rosebowl fence] runs that can be walked through: with the legacy boxes ${was}/${FENCE.length}, with the oriented walls ${now}/${FENCE.length}`);
    expect(FENCE.length).toBeGreaterThan(50);
    expect(was).toBeGreaterThan(20);
    expect(now).toBe(0);
    // gates: from inside the fence line to outside it, through the middle
    expect(manifest.gates!.length).toBeGreaterThanOrEqual(1);
    for (const gate of manifest.gates!) {
      const m: P2 = [(gate.a[0] + gate.b[0]) / 2, (gate.a[1] + gate.b[1]) / 2], c: P2 = [prepared.frame.cx, prepared.frame.cz], r = dist(m, c);
      const out: P2 = [(m[0] - c[0]) / r, (m[1] - c[1]) / r], to: P2 = [m[0] + out[0] * 10, m[1] + out[1] * 10];
      expect(dist(walk(fixed, [m[0] - out[0] * 6, m[1] - out[1] * 6], to), to), `gate ${gate.name}`).toBeLessThan(0.5);
    }
  });
  it('the pavilion: piers, cores and entry tower are solid, its arcade is open underneath', () => {
    for (const b of BLOCKS) {
      const c: P2 = [b.ring.reduce((a, p) => a + p[0], 0) / b.ring.length, b.ring.reduce((a, p) => a + p[1], 0) / b.ring.length];
      expect(fixed.polyAt(c[0], c[1]), b.name).toBe(0);
      const p = { x: c[0], z: c[1] };
      if (b.base <= 0) expect(fixed.resolveCircle(p, PLAYER_RADIUS, g), `${b.name} from the ground`).toBe(true);
      else expect(fixed.resolveCircle({ x: c[0], z: c[1] }, PLAYER_RADIUS, g + (b.base + b.top) / 2), `${b.name} above its base`).toBe(true);
    }
    expect(BLOCKS.some((b) => b.base > 3)).toBe(true);
    // the entry tower stands in the fence line: straight at it from outside, and no way round between it and the fence
    const tower = BLOCKS.find((b) => /tower/.test(b.name ?? ''))!, tl = tower.ring.map((p) => toLocal(p[0], p[1]));
    const uOut = Math.min(...tl.map((p) => p[0])), vMid = (Math.min(...tl.map((p) => p[1])) + Math.max(...tl.map((p) => p[1]))) / 2;
    const end = walk(fixed, toWorld(uOut - 12, vMid), toWorld(uOut + 30, vMid), 300);
    expect(toLocal(end[0], end[1])[0]).toBeLessThan(uOut + 0.5);
  });
  it('the west stop: under the arcade to the foot of the stand; every return stop off the stand and inside the fence', () => {
    const west = STOPS.find((s) => s.id === 'return/rosebowl-west')!.pos, [uw, vw] = toLocal(west[0], west[1]);
    // straight at the bowl from the stop: under the block on its piers (it was the pavilion's back wall), as far as
    // the concourse's inner wall (the concourse under the upper rows is a walkable level at grade)
    const over = BLOCKS.find((b) => b.base > 3 && pointInRing(b.ring, ...toWorld(uw + 9, vw)));
    const end = walk(fixed, west, toWorld(uw + 60, vw), 300), ue = toLocal(end[0], end[1])[0];
    console.log(`[rosebowl west stop] local u ${uw.toFixed(1)}, v ${vw.toFixed(1)}; walking at the bowl ends at u ${ue.toFixed(1)}${over ? ` (under '${over.name}')` : ''}`);
    expect(ue).toBeGreaterThan(uw + 5);
    expect(lm.groundAt(end[0], end[1])).toBeCloseTo(0, 2); // at grade in the concourse, not on the stand
    // every return stop is on that ring: off the stand, inside the fence, clear of it
    for (const s of STOPS) {
      if (s.id === 'shuttle') continue;
      expect(lm.groundAt(s.pos[0], s.pos[1]), s.id).toBeNull();
      expect(Math.min(...FENCE.map((f) => segmentDistance(f.a, f.b, s.pos[0], s.pos[1]))), s.id).toBeGreaterThan(2);
      expect(Math.min(...APRON.map((a, k) => segmentDistance(a, APRON[(k + 1) % APRON.length], s.pos[0], s.pos[1]))), s.id).toBeGreaterThan(5);
    }
  });
  it("the players' tunnel: from the field into the cut through the front rows, between its cheeks, as far as its mouth", () => {
    const cheeks = WALLS.filter((w) => w.kind === 'fieldtunnel' && w.base <= manifest.frame!.field! + 0.01);
    const lintel = WALLS.find((w) => w.kind === 'fieldtunnel' && w.base > manifest.frame!.field! + 1)!;
    expect(cheeks.length).toBe(2); expect(lintel).toBeDefined();
    const c: P2 = [prepared.frame.cx, prepared.frame.cz];
    // each cheek runs from the field wall (the end nearer the pitch) to the lintel
    const ends = cheeks.map((w) => (dist(w.a, c) < dist(w.b, c) ? [w.a, w.b] : [w.b, w.a]));
    const p0: P2 = [(ends[0][0][0] + ends[1][0][0]) / 2, (ends[0][0][1] + ends[1][0][1]) / 2], p1: P2 = [(ends[0][1][0] + ends[1][1][0]) / 2, (ends[0][1][1] + ends[1][1][1]) / 2];
    const len = dist(p0, p1), d: P2 = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len], half = dist(ends[0][0], ends[1][0]) / 2;
    const at = (k: number, off = 0): P2 => [p0[0] + d[0] * k - d[1] * off, p0[1] + d[1] * k + d[0] * off];
    // the head room under the lintel is a standing player's (so it is the climb, not the wall, that ends the walk)
    expect(lintel.base - manifest.frame!.field!).toBeGreaterThan(1.9);
    const inn = trace(fixed, c, at(len - 0.6));
    expect(dist(inn.end, at(len - 0.6))).toBeLessThan(0.5);
    expect(inn.maxY).toBeCloseTo(seated.fieldY, 1); expect(inn.minY).toBeCloseTo(seated.fieldY, 1);
    // sideways from the middle of the cut: the cheeks (the rows beside it are over a metre up)
    for (const side of [-1, 1]) {
      const t = trace(fixed, at(len / 2), at(len / 2, side * 6), 60), off = Math.abs(-(t.end[0] - p0[0]) * d[1] + (t.end[1] - p0[1]) * d[0]);
      expect(off, `side ${side}`).toBeLessThan(half + 0.3);
      expect(t.maxY, `side ${side}`).toBeCloseTo(seated.fieldY, 1);
    }
    // on past the mouth: the model's roofed run ends at a closed door; the walk ends within a few metres, still at field level
    const on = trace(fixed, at(len / 2), at(len + 12), 200), reached = (on.end[0] - p0[0]) * d[0] + (on.end[1] - p0[1]) * d[1];
    console.log(`[rosebowl players' tunnel] cut ${len.toFixed(1)} m long, ${(half * 2).toFixed(1)} m wide; walking on past its mouth ends ${(reached - len).toFixed(1)} m beyond it at ${(on.maxY - seated.fieldY).toFixed(2)} m above the field`);
    expect(reached).toBeLessThan(len + 8);
    expect(on.maxY - seated.fieldY).toBeLessThan(1); // (not up on the rows)
    // and back out onto the pitch
    const out = trace(fixed, at(len - 0.6), c);
    expect(dist(out.end, c)).toBeLessThan(0.5);
  });
});

describe('the student section, the Field Club and the mascots\' spot (manifest `places`, rosebowl/places.ts)', () => {
  const place = (id: string): LandmarkPlace => manifest.places!.find((p) => p.id === id)!;
  const rel = (p: LandmarkPlace): number => p.y - seated.fieldRel;            // height above the field (describe())
  /** The tunnel nearest a point (by the cross-aisle end of its centre line). */
  const nearestTunnel = (q: P2): number => TUNNELS.reduce((best, t, i) => (dist(t.a, q) < dist(TUNNELS[best].a, q) ? i : best), 0);
  it('are listed: two areas with outlines and a sideline spot; both areas are in the map directory', () => {
    expect(manifest.places!.map((p) => p.id).sort()).toEqual(['field-club', 'mascot-spot', 'student-section']);
    expect(areaPlaces(lm).map((p) => p.id).sort()).toEqual(['field-club', 'student-section']);
    expect(directoryPlaces(lm).map((p) => p.kind).sort()).toEqual(['club', 'section']);
    for (const p of areaPlaces(lm)) expect(pointInRing(p.ring, ...p.pos), p.id).toBe(true);
    // the student section is on the EAST stand (local u > 0), the club behind the SOUTH end zone (local v < 0)
    const [su] = toLocal(...place('student-section').pos), [cu, cv] = toLocal(...place('field-club').pos);
    expect(su).toBeGreaterThan(40); expect(cv).toBeLessThan(-60); expect(Math.abs(cu)).toBeLessThan(30);
  });
  it('their spots are on a row at the listed height, and the HUD names the place there', () => {
    for (const p of areaPlaces(lm)) {
      expect(ground(p.pos[0], p.pos[1], g + p.y + 0.2), p.id).toBeCloseTo(g + p.y, 1);
      expect(seated.model.describe(p.pos[0], p.pos[1], rel(p)), p.id).toMatch(new RegExp(`^Section \\d+ · Row \\d+ · ${p.name}$`));
      expect(placeAt(areaPlaces(lm), ...p.pos)?.id).toBe(p.id);
    }
    // the HUD's row is the row the spot is on: the exporter's spot is on row rows[1] / 2 + 1 (rows counted from 1)
    for (const p of areaPlaces(lm)) {
      const row = Number(/Row (\d+)/.exec(seated.model.describe(p.pos[0], p.pos[1], rel(p))!)![1]);
      expect(row, p.id).toBe(Math.floor(p.rows![1] / 2) + 1);
    }
  });
  it('the student section: down from the cross-aisle of one of its tunnels, and up from the field by its access steps', () => {
    const p = place('student-section'), ti = nearestTunnel(p.pos);
    const down = trace(fixed, start(ti), p.pos);
    expect(dist(down.end, p.pos), 'from the cross-aisle').toBeLessThan(0.6);
    const acc = (manifest as unknown as { access: Array<{ kind: string; a: P2; b: P2 }> }).access.filter((a) => a.kind === 'steps' && pointInRing(p.ring, ...a.b));
    expect(acc.length).toBeGreaterThan(0);
    const a = acc[0], d: P2 = [(a.b[0] - a.a[0]) / dist(a.a, a.b), (a.b[1] - a.a[1]) / dist(a.a, a.b)], field: P2 = [a.a[0] - d[0] * 3, a.a[1] - d[1] * 3];
    const landing: P2 = [a.b[0] + d[0] * 0.6, a.b[1] + d[1] * 0.6], top = trace(fixed, field, landing);
    expect(dist(top.end, landing), 'up the flight').toBeLessThan(0.6);
    const up = trace(fixed, top.end, p.pos, 4000, top.maxY);
    expect(dist(up.end, p.pos), 'up the rows').toBeLessThan(0.6);
  });
  it('the Field Club: down the aisle from the main tunnel (Gate A), then along its row; the glass rail stops a walk up a seat slot', () => {
    const p = place('field-club'), c: P2 = [prepared.frame.cx, prepared.frame.cz];
    // down tunnel 0's aisle to the club's row (on the aisle's centre line, as far from the centre as the spot), then along it
    const ti = TUNNELS.findIndex((t) => t.gate === 1), r = dist(p.pos, c);
    let k = -1.4;
    while (dist(along(ti, k), c) > r && k > -40) k -= 0.1;
    const aisle = trace(fixed, start(ti), along(ti, k));
    expect(dist(aisle.end, along(ti, k)), 'down the aisle').toBeLessThan(0.6);
    const row = trace(fixed, aisle.end, p.pos, 4000, aisle.minY);
    expect(dist(row.end, p.pos), 'along the row').toBeLessThan(0.6);
    // the rail: walls of kind 'rail' behind the club's last row
    const rails = WALLS.filter((w) => w.kind === 'rail');
    expect(rails.length).toBeGreaterThanOrEqual(4);
    const w = rails.reduce((b, x) => (segmentDistance(x.a, x.b, ...p.pos) < segmentDistance(b.a, b.b, ...p.pos) ? x : b));
    const m: P2 = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2], out: P2 = [(m[0] - c[0]) / dist(m, c), (m[1] - c[1]) / dist(m, c)];
    const below: P2 = [m[0] - out[0] * 1.5, m[1] - out[1] * 1.5], beyond: P2 = [m[0] + out[0] * 3, m[1] + out[1] * 3];
    const stop = trace(fixed, below, beyond, 200, ground(...below, g + p.y + 0.5));
    expect(segmentDistance(w.a, w.b, ...stop.end), 'stopped at the rail').toBeLessThan(0.8);
    expect(dist(stop.end, c)).toBeLessThan(dist(m, c));
  });
  it("the mascots' spot is level field on the east apron, clear of every wall and post", () => {
    const p = place('mascot-spot');
    expect(ground(p.pos[0], p.pos[1])).toBeCloseTo(seated.fieldY, 1);
    const [u] = toLocal(...p.pos);
    expect(u).toBeGreaterThan(25);
    for (const [dx, dz] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
      const q = { x: p.pos[0] + dx, z: p.pos[1] + dz };
      fixed.resolveCircle(q, PLAYER_RADIUS, seated.fieldY);
      expect(Math.hypot(q.x - p.pos[0] - dx, q.z - p.pos[1] - dz)).toBeLessThan(0.01);
    }
  });
  it('no foundation wall down the field-wall ring: the model draws its own bowl inside it (world/landmarks.ts modelFillsHole)', () => {
    const st = prepared.stadium;
    expect(st.holes?.length ?? 0).toBeGreaterThan(0);
    for (const h of st.holes ?? []) expect(modelFillsHole(lm, h)).toBe(true);
    expect(modelFillsHole(lm, st.footprint)).toBe(false);   // the outer ring stands at grade: its foundation stays
  });
});

describe('Eight Clap at the stadium', () => {
  it('offers the cheer at real seat rows and sidelines, clear of the field goal tee and bus', () => {
    const m = seated.model;
    for (const n of [6, 18]) {
      const [x, z] = m.point(0.3, StadiumModel.centrePhi((n - 1) * 8 + 2));
      const surfaceY = ground(x, z, Infinity);
      expect(m.describe(x, z, surfaceY - seated.fieldY)).toMatch(new RegExp(`^Section ${n} · Row`));
      expect(roseBowlCheerSpot(x, z, m)?.label).toBe(`Section ${n}`);
    }
    expect(roseBowlCheerSpot(...m.toWorld(0, 26), m)?.label).toBe('East sideline');
    expect(roseBowlCheerSpot(...m.toWorld(0, -26), m)?.label).toBe('West sideline');
    expect(roseBowlCheerSpot(...m.toWorld(33, 0), m)).toBeNull();
    expect(roseBowlCheerSpot(...SHUTTLE, m)).toBeNull();
  });
  it('counts claps, holds each letter over answering claps, and clears the board on cancellation', () => {
    const g = { fillText: vi.fn(), fillRect: vi.fn() };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => g }) });
    try {
      const m = seated.model;
      const east = roseBowlCheerSpot(...m.toWorld(0, 26), m)!;
      const west = roseBowlCheerSpot(...m.toWorld(0, -26), m)!;
      const earliest = stadiumCheer(m, { nearbyEightClapTime: p => p === east ? 0.5 : p === west ? 1 : null });
      expect(earliest?.spot).toBe(west);
      const board = new StadiumCheerBoard({ model: m, baseY: seated.fieldY, groundY: seated.groundY, landmark: lm });
      expect(board.screen.position.y).toBeCloseTo(seated.groundY + 22.75);
      const atBeat = (i: number) => board.update({ spot: west, elapsed: EIGHT_CLAP_BEATS[i].ms / 1000 });
      expect(atBeat(0)).toBe(true);
      expect(atBeat(0)).toBe(false);
      expect(g.fillText.mock.calls.at(-1)?.[0]).toBe('1');
      atBeat(7); expect(g.fillText.mock.calls.at(-1)?.[0]).toBe('8');
      atBeat(10); expect(g.fillText.mock.calls.at(-1)?.[0]).toBe('U');
      expect(atBeat(EIGHT_CLAP_BEATS.length - 3)).toBe(true);
      expect(g.fillText.mock.calls.at(-1)?.[0]).toBe('FIGHT!');
      expect(atBeat(EIGHT_CLAP_BEATS.length - 2)).toBe(false);
      expect(board.screen.visible).toBe(true);
      board.update(null);
      expect(board.screen.visible).toBe(false);
      board.dispose();
    } finally { vi.unstubAllGlobals(); }
  });
});

// deterministic samples
let seed = 12345;
function rnd(): number { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
