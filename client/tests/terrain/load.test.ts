import { describe, expect, it } from 'vitest';
import { TerrainMesh, buildTerrainTile, extractTileHeights, flatTerrain, loadTerrain, raycastTerrain, tileLayout, tileParams } from '../../src/terrain/index.ts';
import { allFinite, readWorld, readWorldText, syntheticHeightfield, uclaTerrain, uclaZone } from './helpers.ts';

type Reply = { status?: number; type?: string; body: Uint8Array | string };

function fakeFetch(files: Record<string, Reply>, log: string[] = []) {
  return async (url: string) => {
    log.push(url);
    const f = files[url];
    const body = f ? (typeof f.body === 'string' ? new TextEncoder().encode(f.body) : f.body) : new Uint8Array(0);
    return {
      ok: !!f && (f.status ?? 200) < 400,
      status: f ? f.status ?? 200 : 404,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? f?.type ?? 'application/octet-stream' : null) },
      json: async () => JSON.parse(new TextDecoder().decode(body)) as unknown,
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    };
  };
}

const realFiles = (): Record<string, Reply> => ({
  'base/world/terrain-ucla.json': { type: 'application/json', body: readWorld('terrain-ucla.json') },
  'base/world/terrain-ucla.bin': { body: readWorld('terrain-ucla.bin') },
});

describe('loadTerrain', () => {
  it('loads the published UCLA terrain through fetch', async () => {
    const log: string[] = [];
    const t = await loadTerrain('ucla', 'base/', { fetch: fakeFetch(realFiles(), log) });
    expect(log).toEqual(['base/world/terrain-ucla.json', 'base/world/terrain-ucla.bin']);
    expect(t.flat).toBe(false);
    expect(t.zone).toBe('ucla');
    expect(t.meta.cellSize).toBe(2.5);
    expect(t.heightfield.cols * t.heightfield.rows).toBe(t.meta.cols * t.meta.rows);
    expect(Object.keys(t.buildingGround).length).toBeGreaterThan(1000);
    // groundAt is the bilinear heightfield sample, usable detached from the object
    const { groundAt } = t;
    expect(groundAt(42.7, -132.2)).toBe(t.heightfield.heightAt(42.7, -132.2));
    expect(groundAt(-99999, 0)).toBe(t.heightfield.heightAt(t.heightfield.minX, 0));   // clamped outside the grid
    // spawn is the vertical origin
    const spawn = uclaZone().spawn;
    expect(Math.abs(groundAt(spawn[0], spawn[1]))).toBeLessThan(0.05);
    // a base URL without a trailing slash works too
    const again = await loadTerrain('ucla', 'base', { fetch: fakeFetch(realFiles()) });
    expect(again.flat).toBe(false);
  });

  it('falls back to flat ground, without throwing, on missing files, HTML fallbacks, bad or hostile meta, truncated grids and a throwing fetch', async () => {
    // missing files (rosebowl today): flat everywhere inside the requested bounds
    const t = await loadTerrain('rosebowl', '', { fetch: fakeFetch({}), warn: false, flatBounds: { minX: -500, maxX: 700, minZ: -300, maxZ: 300 } });
    expect(t.flat).toBe(true);
    expect(t.reason).toMatch(/404/);
    expect(t.zone).toBe('rosebowl');
    expect(t.buildingGround).toEqual({});
    expect(t.groundAt(123.4, -56.7)).toBe(0);
    expect(t.groundAt(1e6, 1e6)).toBe(0);
    expect(t.heightfield.contains(-500, -300)).toBe(true);
    expect(t.heightfield.contains(700, 300)).toBe(true);
    expect(t.heightfield.slopeAt(10, 10)).toBe(0);

    const html = { type: 'text/html', body: '<!doctype html>' };
    const meta = JSON.parse(readWorldText('terrain-ucla.json'));
    const json = (body: unknown): Reply => ({ type: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });
    const cases: Array<[Record<string, Reply>, RegExp]> = [
      [{ 'world/terrain-ucla.json': html }, /not published/],
      [{ 'world/terrain-ucla.json': json('{"meta":{"cols":1}}') }, /no valid meta/],
      [{ 'world/terrain-ucla.json': json('not json') }, /JSON/i],
      [{ 'world/terrain-ucla.json': json(meta), 'world/terrain-ucla.bin': { body: new Uint8Array(100) } }, /expected \d+ bytes/],
      [{ 'world/terrain-ucla.json': json(meta) }, /terrain-ucla\.bin -> HTTP 404/],
      [{ 'world/terrain-ucla.json': json(meta), 'world/terrain-ucla.bin': html }, /not published/],
    ];
    // hostile meta: fractional / huge dimensions, a wrong-typed field; a non-object body
    const base = { zone: 'ucla', originX: 0, originZ: 0, cellSize: 1, cols: 2, rows: 2, minY: 0, maxY: 1, scale: 0.01, encoding: 'u16le', file: 'world/t.bin', baseElevation: 0 };
    for (const patch of [{ cols: 2.5 }, { cols: 1e9, rows: 1e9 }, { file: 7 }]) {
      cases.push([{ 'world/terrain-ucla.json': json({ meta: { ...base, ...patch } }) }, /no valid meta/]);
    }
    cases.push([{ 'world/terrain-ucla.json': json(null) }, /no valid meta/]);
    for (const [files, reason] of cases) {
      const f = await loadTerrain('ucla', '', { fetch: fakeFetch(files), warn: false });
      expect(f.flat).toBe(true);
      expect(f.reason).toMatch(reason);
      expect(f.groundAt(5, 5)).toBe(0);
    }
    const thrown = await loadTerrain('ucla', '', { fetch: async () => { throw new Error('offline'); }, warn: false });
    expect(thrown.flat).toBe(true);
    expect(thrown.reason).toBe('offline');
    // the valid base meta itself is accepted (it is the patches that make the cases above fail)
    const good = await loadTerrain('ucla', '', { warn: false, fetch: fakeFetch({ 'world/terrain-ucla.json': json({ meta: base }), 'world/t.bin': { body: new Uint8Array(8) } }) });
    expect(good.flat).toBe(false);
    expect(good.buildingGround).toEqual({});
  });

  it('the flat fallback is a level square grid over the larger side of the bounds, even from inverted / non-finite bounds', () => {
    const t = flatTerrain('rosebowl', { minX: -600, maxX: 600, minZ: -400, maxZ: 400 });
    const { tiles } = tileLayout(t.heightfield, 64);
    expect(tiles).toHaveLength(1);
    const d = buildTerrainTile(extractTileHeights(t.heightfield, tiles[0]), tileParams(t.heightfield, tiles[0], 4, { lodSteps: [1, 2, 4] }));
    expect([d.surfaceVertexCount, d.minY, d.maxY, d.positions[0], d.positions[3 * 3]]).toEqual([4, 0, 0, -600, 600]);
    expect(d.skirtDepth).toEqual([0.1, 0.1, 0.1, 0.1]);
    for (const b of [{ minX: 5, maxX: -5, minZ: 5, maxZ: -5 }, { minX: NaN, maxX: 1, minZ: 0, maxZ: 1 }]) {
      const f = flatTerrain('ucla', b);
      expect(f.flat).toBe(true);
      expect(f.heightfield.contains(-0.5, 0.5) && f.heightfield.contains(b.maxX, b.maxZ)).toBe(true);   // inverted bounds are swapped, NaN ones defaulted
      expect(f.groundAt(0, 0)).toBe(0);
      const mesh = new TerrainMesh(f.heightfield, { useWorker: false });
      const pos = (mesh.group.children[0] as unknown as { geometry: { getAttribute(n: string): { array: Float32Array } } }).geometry.getAttribute('position').array;
      expect(allFinite(pos)).toBe(true);
      mesh.dispose();
    }
  });
});

describe('raycastTerrain', () => {
  it('hits a ramp where the analytic ray does; misses, invalid and unbounded rays return null (and terminate)', () => {
    const ramp = syntheticHeightfield((x) => 0.5 * x, { cols: 81, rows: 81, originX: -100, originZ: -100 });
    // from (-20, 30, 0) heading east and down 45 degrees: y = 30 - t/√2 meets y = 0.5 (−20 + t/√2) at t/√2 = 80/3
    const out = { x: 0, y: 0, z: 0, distance: 0 };
    const hit = raycastTerrain(ramp, -20, 30, 0, 1, -1, 0, 500, out);
    expect(hit).toBe(out);
    expect(hit!.x).toBeCloseTo(-20 + 80 / 3, 1);
    expect(hit!.y).toBeCloseTo(0.5 * (-20 + 80 / 3), 1);
    expect(hit!.distance).toBeCloseTo((80 / 3) * Math.SQRT2, 1);
    expect(Math.abs(hit!.y - ramp.heightAt(hit!.x, hit!.z))).toBeLessThan(1e-9);
    expect(raycastTerrain(ramp, 10, -50, 0, 0, 1, 0, 100)!.distance).toBe(0);   // starts underground
    const top = ramp.meta.maxY + 5;
    const lowEdge = syntheticHeightfield((x) => (x < 0 ? 10 : 0));
    const misses: Array<[typeof ramp, number[]]> = [
      [ramp, [-20, 30, 0, 1, -1, 0, 10]],          // too short
      [ramp, [0, 80, 0, 0, 1, 0, 1000]],           // pointing up
      [ramp, [0, 80, 0, 0, 0, 0, 1000]],           // zero direction
      [ramp, [NaN, 5, 0, 1, 0, 0, 100]],           // non-finite origin
      [ramp, [0, top, 0, 0, -1, 0, -5]],           // negative range
      // level rays with infinite range used to march forever: above everything, and below the highest ground leaving over a low edge
      [ramp, [0, top, 0, 1, 0, 0, Infinity]],
      [lowEdge, [20, 5, 0, 1, 0, 0, Infinity]],
    ];
    for (const [hf, [ox, oy, oz, dx, dy, dz, range]] of misses) expect(raycastTerrain(hf, ox, oy, oz, dx, dy, dz, range)).toBeNull();
    // downward with infinite range does hit
    const down = raycastTerrain(ramp, 0, top, 0, 0.3, -1, 0.1, Infinity);
    expect(Math.abs(down!.y - ramp.heightAt(down!.x, down!.z))).toBeLessThan(1e-9);
  });

  it('a grapple line fired from the foot of Janss Steps up the slope lands on the real hillside', () => {
    const { heightfield: hf, groundAt } = uclaTerrain();
    const eyeY = groundAt(42.7, -132.2) + 1.7;
    const hit = raycastTerrain(hf, 42.7, eyeY, -132.2, 1, 0.12, 0, 300);   // climbing ray: must not be cut off early
    expect(hit!.x).toBeGreaterThan(50);
    expect(hit!.x).toBeLessThan(104.4);          // the slope is in the way before the top of the steps
    expect(Math.abs(hit!.y - (eyeY + (hit!.x - 42.7) * 0.12))).toBeLessThan(0.05);
    // looking the other way (downhill, level) there is nothing to hit nearby
    expect(raycastTerrain(hf, 42.7, eyeY, -132.2, -1, 0, 0, 30)).toBeNull();
  });

  it('on the real terrain hit points lie on the ray and on the ground with nothing underground before them; a zero / negative step falls back to the default', () => {
    const hf = uclaTerrain().heightfield;
    let hits = 0;
    for (let k = 0; k < 200; k++) {
      const ox = -600 + (k * 37) % 1100, oz = -700 + (k * 91) % 1500;
      const oy = hf.heightAt(ox, oz) + 1.7;
      const a = k * 0.7, dx = Math.cos(a), dz = Math.sin(a), dy = -0.05 - (k % 5) * 0.05;
      const hit = raycastTerrain(hf, ox, oy, oz, dx, dy, dz, 300, undefined, k % 2 ? 0 : -1);
      if (!hit) continue;
      hits++;
      const len = Math.hypot(dx, dy, dz);
      expect(hit.distance).toBeGreaterThan(0);
      expect(hit.distance).toBeLessThanOrEqual(300);
      expect(Math.abs(ox + (dx / len) * hit.distance - hit.x)).toBeLessThan(1e-6);
      // on the ray within the bisection tolerance
      expect(Math.abs(oy + (dy / len) * hit.distance - hit.y)).toBeLessThan(0.01);
      // nothing along the way was underground (sampled finer than the march)
      for (let t = 0.3; t < hit.distance - 0.3; t += 0.3) {
        expect(oy + (dy / len) * t - hf.heightAt(ox + (dx / len) * t, oz + (dz / len) * t)).toBeGreaterThan(-0.35);
      }
    }
    expect(hits).toBeGreaterThan(150);
  });
});
