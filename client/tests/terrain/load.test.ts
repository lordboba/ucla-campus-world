import { describe, expect, it } from 'vitest';
import { buildTerrainTile, extractTileHeights, flatTerrain, loadTerrain, raycastTerrain, tileLayout, tileParams } from '../../src/terrain/index.ts';
import { readWorld, readWorldText, syntheticHeightfield, uclaTerrain, uclaZone } from './helpers.ts';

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

  it('falls back to flat ground when the files are missing (rosebowl today), without throwing', async () => {
    const t = await loadTerrain('rosebowl', '', { fetch: fakeFetch({}), warn: false, flatBounds: { minX: -500, maxX: 700, minZ: -300, maxZ: 300 } });
    expect(t.flat).toBe(true);
    expect(t.reason).toMatch(/404/);
    expect(t.zone).toBe('rosebowl');
    expect(t.buildingGround).toEqual({});
    expect(t.groundAt(0, 0)).toBe(0);
    expect(t.groundAt(123.4, -56.7)).toBe(0);
    expect(t.groundAt(1e6, 1e6)).toBe(0);
    expect(t.heightfield.contains(-500, -300)).toBe(true);
    expect(t.heightfield.contains(700, 300)).toBe(true);
    expect(t.heightfield.slopeAt(10, 10)).toBe(0);
  });

  it('falls back on the dev-server HTML fallback, bad meta, a truncated grid, a failed grid request and a throwing fetch', async () => {
    const html = { type: 'text/html', body: '<!doctype html>' };
    const meta = JSON.parse(readWorldText('terrain-ucla.json'));
    const cases: Array<[Record<string, Reply>, RegExp]> = [
      [{ 'world/terrain-ucla.json': html }, /not published/],
      [{ 'world/terrain-ucla.json': { type: 'application/json', body: '{"meta":{"cols":1}}' } }, /no valid meta/],
      [{ 'world/terrain-ucla.json': { type: 'application/json', body: 'not json' } }, /JSON/i],
      [{ 'world/terrain-ucla.json': { type: 'application/json', body: JSON.stringify(meta) }, 'world/terrain-ucla.bin': { body: new Uint8Array(100) } }, /expected \d+ bytes/],
      [{ 'world/terrain-ucla.json': { type: 'application/json', body: JSON.stringify(meta) } }, /terrain-ucla\.bin -> HTTP 404/],
      [{ 'world/terrain-ucla.json': { type: 'application/json', body: JSON.stringify(meta) }, 'world/terrain-ucla.bin': html }, /not published/],
    ];
    for (const [files, reason] of cases) {
      const t = await loadTerrain('ucla', '', { fetch: fakeFetch(files), warn: false });
      expect(t.flat).toBe(true);
      expect(t.reason).toMatch(reason);
      expect(t.groundAt(5, 5)).toBe(0);
    }
    const t = await loadTerrain('ucla', '', { fetch: async () => { throw new Error('offline'); }, warn: false });
    expect(t.flat).toBe(true);
    expect(t.reason).toBe('offline');
  });

  it('the flat fallback feeds the tile builder like real data', () => {
    const t = flatTerrain('rosebowl', { minX: -600, maxX: 600, minZ: -400, maxZ: 400 });
    const { tiles } = tileLayout(t.heightfield, 64);
    expect(tiles).toHaveLength(1);
    for (const step of [1, 2, 4]) {
      const d = buildTerrainTile(extractTileHeights(t.heightfield, tiles[0]), tileParams(t.heightfield, tiles[0], step, { lodSteps: [1, 2, 4] }));
      expect(d.surfaceVertexCount).toBe(4);
      expect(d.minY).toBe(0);
      expect(d.maxY).toBe(0);
      expect(d.skirtDepth).toEqual([0.1, 0.1, 0.1, 0.1]);
      for (let v = 0; v < 4; v++) expect(d.normals[v * 3 + 1]).toBe(1);
      expect(d.positions[0]).toBe(-600);
      expect(d.positions[3 * 3]).toBe(600);       // square grid spanning the larger side of the bounds
    }
  });
});

describe('raycastTerrain', () => {
  it('hits a ramp where the analytic ray does', () => {
    const ramp = syntheticHeightfield((x) => 0.5 * x, { cols: 81, rows: 81, originX: -100, originZ: -100 });
    // from (-20, 30, 0) heading east and down 45 degrees: y = 30 - t/√2 meets y = 0.5 (−20 + t/√2) at t/√2 = 80/3
    const hit = raycastTerrain(ramp, -20, 30, 0, 1, -1, 0, 500);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeCloseTo(-20 + 80 / 3, 1);
    expect(hit!.y).toBeCloseTo(0.5 * (-20 + 80 / 3), 1);
    expect(hit!.distance).toBeCloseTo((80 / 3) * Math.SQRT2, 1);
    expect(Math.abs(hit!.y - ramp.heightAt(hit!.x, hit!.z))).toBeLessThan(1e-9);
    // out parameter is reused; rays that miss, are too short, or start underground
    const out = { x: 0, y: 0, z: 0, distance: 0 };
    expect(raycastTerrain(ramp, -20, 30, 0, 1, -1, 0, 500, out)).toBe(out);
    expect(raycastTerrain(ramp, -20, 30, 0, 1, -1, 0, 10)).toBeNull();
    expect(raycastTerrain(ramp, 0, 80, 0, 0, 1, 0, 1000)).toBeNull();
    expect(raycastTerrain(ramp, 0, 80, 0, 0, 0, 0, 1000)).toBeNull();
    expect(raycastTerrain(ramp, 10, -50, 0, 0, 1, 0, 100)!.distance).toBe(0);
  });

  it('a grapple line fired from the foot of Janss Steps up the slope lands on the real hillside', () => {
    const { heightfield: hf, groundAt } = uclaTerrain();
    const eyeY = groundAt(42.7, -132.2) + 1.7;
    const hit = raycastTerrain(hf, 42.7, eyeY, -132.2, 1, 0.12, 0, 300);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeGreaterThan(50);
    expect(hit!.x).toBeLessThan(104.4);          // the slope is in the way before the top of the steps
    expect(Math.abs(hit!.y - (eyeY + (hit!.x - 42.7) * 0.12))).toBeLessThan(0.05);
    // looking the other way (downhill, level) there is nothing to hit nearby
    expect(raycastTerrain(hf, 42.7, eyeY, -132.2, -1, 0, 0, 30)).toBeNull();
  });
});
