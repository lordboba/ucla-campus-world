// Terrain tests: pure unit tests for shared/terrain.ts + terrain-lib.ts, then checks over the PUBLISHED files
// (client/public/world/terrain-<zone>.{json,bin}) and the committed weather fixtures. No network.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { TerrainFile, TerrainMeta, Zone, ZoneId } from '../../shared/types.ts';
import { decodeTerrain, encodeTerrain, Heightfield } from '../../shared/terrain.ts';
import {
  buildingGround, footprintSamples, gridStats, localToLatLon, parseGeoTiffF32, planExport, planGrid, quantise,
  resampleToGrid, sampleGrid, sampleRaster, type GeoRaster,
} from './terrain-lib.ts';
import { project } from './osm-geo.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORLD = join(ROOT, 'client', 'public', 'world');
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b} (eps ${eps})`);

function synthMeta(cols: number, rows: number, over: Partial<TerrainMeta> = {}): TerrainMeta {
  return {
    zone: 'ucla', originX: -10, originZ: 20, cellSize: 2, cols, rows, minY: -5, maxY: 0, scale: 0.01, encoding: 'u16le',
    file: 'world/terrain-test.bin', baseElevation: 100, verticalDatum: 'NAVD 88', source: 'test', attribution: 'test', ...over,
  };
}

// ---------------------------------------------------------------- shared/terrain.ts

test('Heightfield: exact at nodes, bilinear inside cells, linear along edges', () => {
  // 3 x 3 nodes; y = minY + u * 0.01
  const data = Uint16Array.from([
    0, 100, 200,
    300, 400, 1000,
    600, 700, 800,
  ]);
  const hf = new Heightfield(synthMeta(3, 3), data);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    near(hf.heightAt(-10 + c * 2, 20 + r * 2), -5 + data[r * 3 + c] * 0.01);
    near(hf.nodeHeight(c, r), -5 + data[r * 3 + c] * 0.01);
  }
  near(hf.heightAt(-9, 20), -5 + 0.5);            // midway along the north edge of cell (0,0): (0 + 100) / 2
  near(hf.heightAt(-9.5, 20), -5 + 0.25);         // a quarter of the way
  near(hf.heightAt(-10, 21), -5 + 1.5);           // midway along the west edge: (0 + 300) / 2
  near(hf.heightAt(-9, 21), -5 + 2);              // cell centre: mean of 0, 100, 300, 400
  near(hf.heightAt(-7, 21), -5 + (100 + 200 + 400 + 1000) / 4 / 100);
  near(hf.heightAt(-6.5, 23.5), -5 + (400 * 0.25 * 0.25 + 1000 * 0.75 * 0.25 + 700 * 0.25 * 0.75 + 800 * 0.75 * 0.75) / 100);
  near(hf.elevationAt(-9, 21), 97);
  assert.deepEqual([hf.minX, hf.maxX, hf.minZ, hf.maxZ], [-10, -6, 20, 24]);
});

test('Heightfield: clamps outside the grid and never returns NaN', () => {
  const hf = new Heightfield(synthMeta(2, 2), Uint16Array.from([0, 100, 200, 300]));
  near(hf.heightAt(-1000, -1000), -5);            // beyond NW corner
  near(hf.heightAt(1000, -1000), -4);             // beyond NE corner
  near(hf.heightAt(-1000, 1000), -3);             // beyond SW corner
  near(hf.heightAt(1000, 1000), -2);              // beyond SE corner
  near(hf.heightAt(-9, -1000), -4.5);             // north of the grid: clamps z only
  near(hf.heightAt(1000, 21), -3);                // east of the grid: clamps x only
  assert.ok(Number.isFinite(hf.heightAt(NaN, NaN)));
  assert.ok(hf.contains(-9, 21) && !hf.contains(-10.01, 21) && !hf.contains(-9, 22.01));
});

test('Heightfield: gradient, normal and slope on a plane', () => {
  // plane rising 0.5 m per metre east, 0.25 m per metre south, 1 m cells
  const cols = 6, rows = 5, data = new Uint16Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) data[r * cols + c] = c * 50 + r * 25;
  const hf = new Heightfield(synthMeta(cols, rows, { originX: 0, originZ: 0, cellSize: 1, minY: 0 }), data);
  const [gx, gz] = hf.gradientAt(2.3, 1.7);
  near(gx, 0.5, 1e-9); near(gz, 0.25, 1e-9);
  near(hf.slopeAt(2.3, 1.7), Math.hypot(0.5, 0.25), 1e-9);
  const n = hf.normalAt(2.3, 1.7);
  near(Math.hypot(...n), 1, 1e-12);
  assert.ok(n[1] > 0 && n[0] < 0 && n[2] < 0, 'normal leans away from the uphill direction');
  near(n[0] / n[1], -0.5, 1e-9); near(n[2] / n[1], -0.25, 1e-9);
  const flat = new Heightfield(synthMeta(2, 2), Uint16Array.from([7, 7, 7, 7]));
  const fn = flat.normalAt(-9, 21);
  near(fn[0], 0); near(fn[1], 1); near(fn[2], 0);
  assert.equal(flat.slopeAt(-9, 21), 0);
});

test('Heightfield: sampleLine and rangeOver', () => {
  const cols = 6, rows = 5, data = new Uint16Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) data[r * cols + c] = c * 100;
  const hf = new Heightfield(synthMeta(cols, rows, { originX: 0, originZ: 0, cellSize: 1, minY: 0 }), data);
  const line = hf.sampleLine(0, 1, 5, 3, 0.5);
  assert.ok(line.length >= 2 + Math.floor(Math.hypot(5, 2) / 0.5));
  assert.deepEqual(line[0], [0, 0, 1]);
  near(line[line.length - 1][0], 5); near(line[line.length - 1][1], 5); near(line[line.length - 1][2], 3);
  for (const [x, y] of line) near(y, x, 1e-9);
  assert.equal(hf.sampleLine(1, 1, 1, 1).length, 2);
  assert.deepEqual(hf.rangeOver([[1, 1], [4, 2], [2.5, 0]]), { min: 1, max: 4 });
});

test('decodeTerrain / encodeTerrain: little-endian uint16 round trip, from ArrayBuffer and from an offset view', () => {
  const data = Uint16Array.from([0, 1, 255, 256, 0x1234, 65535]);
  const bytes = encodeTerrain(data);
  assert.deepEqual(Array.from(bytes.slice(8, 10)), [0x34, 0x12]);
  const meta = synthMeta(3, 2);
  assert.deepEqual(Array.from(decodeTerrain(meta, bytes.buffer as ArrayBuffer).data), Array.from(data));
  const padded = new Uint8Array(bytes.length + 3); // odd offset: must not rely on Uint16Array alignment
  padded.set(bytes, 3);
  assert.deepEqual(Array.from(decodeTerrain(meta, padded.subarray(3)).data), Array.from(data));
  assert.throws(() => decodeTerrain(meta, bytes.subarray(0, 10)), /expected 12 bytes/);
  assert.throws(() => new Heightfield(meta, new Uint16Array(5)), /expected 6 samples/);
});

// ---------------------------------------------------------------- terrain-lib.ts

/** Minimal float32 GeoTIFF writer (uncompressed), strips or tiles, either byte order. */
function makeTiff(w: number, h: number, value: (x: number, y: number) => number, opt: { tile?: number; le?: boolean } = {}): Uint8Array {
  const le = opt.le ?? true;
  const blocks: Float32Array[] = [];
  if (opt.tile) {
    const t = opt.tile;
    for (let ty = 0; ty < Math.ceil(h / t); ty++) for (let tx = 0; tx < Math.ceil(w / t); tx++) {
      const b = new Float32Array(t * t);
      for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
        const gx = tx * t + x, gy = ty * t + y;
        b[y * t + x] = gx < w && gy < h ? value(gx, gy) : 0;
      }
      blocks.push(b);
    }
  } else {
    const rps = 2;
    for (let y0 = 0; y0 < h; y0 += rps) {
      const n = Math.min(rps, h - y0), b = new Float32Array(w * n);
      for (let y = 0; y < n; y++) for (let x = 0; x < w; x++) b[y * w + x] = value(x, y0 + y);
      blocks.push(b);
    }
  }
  type Entry = { tag: number; type: number; values: number[] | string };
  const entries: Entry[] = [
    { tag: 256, type: 3, values: [w] }, { tag: 257, type: 3, values: [h] }, { tag: 258, type: 3, values: [32] },
    { tag: 259, type: 3, values: [1] }, { tag: 277, type: 3, values: [1] }, { tag: 339, type: 3, values: [3] },
    { tag: 33550, type: 12, values: [0.001, 0.001, 0] }, { tag: 33922, type: 12, values: [0, 0, 0, -118.5, 34.1, 0] },
    { tag: 42113, type: 2, values: '-9999\0' },
  ];
  const offTag = opt.tile ? 324 : 273, cntTag = opt.tile ? 325 : 279;
  if (opt.tile) entries.push({ tag: 322, type: 3, values: [opt.tile] }, { tag: 323, type: 3, values: [opt.tile] });
  else entries.push({ tag: 278, type: 3, values: [2] });
  entries.push({ tag: offTag, type: 4, values: blocks.map(() => 0) }, { tag: cntTag, type: 4, values: blocks.map(b => b.length * 4) });
  entries.sort((a, b) => a.tag - b.tag);
  const SIZE: Record<number, number> = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const ifdAt = 8, extraAt = ifdAt + 2 + entries.length * 12 + 4;
  let extra = 0;
  const where = entries.map(e => { const n = SIZE[e.type] * e.values.length; if (n <= 4) return -1; const at = extraAt + extra; extra += n + (n % 2); return at; });
  let dataAt = extraAt + extra;
  const blockAt = blocks.map(b => { const at = dataAt; dataAt += b.length * 4; return at; });
  entries.find(e => e.tag === offTag)!.values = blockAt;
  const out = new Uint8Array(dataAt), dv = new DataView(out.buffer);
  out[0] = out[1] = le ? 0x49 : 0x4d;
  dv.setUint16(2, 42, le); dv.setUint32(4, ifdAt, le); dv.setUint16(ifdAt, entries.length, le);
  entries.forEach((e, i) => {
    const at = ifdAt + 2 + i * 12, pos = where[i] < 0 ? at + 8 : where[i];
    dv.setUint16(at, e.tag, le); dv.setUint16(at + 2, e.type, le); dv.setUint32(at + 4, e.values.length, le);
    if (where[i] >= 0) dv.setUint32(at + 8, where[i], le);
    for (let k = 0; k < e.values.length; k++) {
      if (typeof e.values === 'string') out[pos + k] = e.values.charCodeAt(k);
      else if (e.type === 3) dv.setUint16(pos + k * 2, e.values[k], le);
      else if (e.type === 4) dv.setUint32(pos + k * 4, e.values[k], le);
      else dv.setFloat64(pos + k * 8, e.values[k], le);
    }
  });
  blocks.forEach((b, i) => b.forEach((v, k) => dv.setFloat32(blockAt[i] + k * 4, v, le)));
  return out;
}

test('parseGeoTiffF32: strips and tiles, both byte orders, geo-referencing and noData', () => {
  const f = (x: number, y: number) => 100 + x * 1.5 - y * 0.25;
  for (const opt of [{}, { tile: 4 }, { le: false }, { tile: 4, le: false }]) {
    const r = parseGeoTiffF32(makeTiff(7, 5, f, opt));
    assert.equal(r.width, 7); assert.equal(r.height, 5);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 7; x++) near(r.data[y * 7 + x], f(x, y), 1e-4);
    near(r.west, -118.5); near(r.north, 34.1); near(r.dLon, 0.001); near(r.dLat, 0.001);
    assert.equal(r.noData, -9999);
  }
  assert.throws(() => parseGeoTiffF32(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), /not a TIFF/);
});

test('sampleRaster: pixel-centre registration, bilinear, rejects noData and points outside', () => {
  const r = parseGeoTiffF32(makeTiff(7, 5, (x, y) => 100 + x * 2 + y * 10));
  near(sampleRaster(r, 34.1 - 0.0005, -118.5 + 0.0005), 100, 1e-4);           // centre of pixel (0,0)
  near(sampleRaster(r, 34.1 - 0.0025, -118.5 + 0.0035), 100 + 6 + 20, 1e-4);  // centre of pixel (3,2)
  near(sampleRaster(r, 34.1 - 0.0030, -118.5 + 0.0040), 100 + 7 + 25, 1e-4);  // corner shared by 4 pixels
  assert.throws(() => sampleRaster(r, 34.1 - 0.0001, -118.5 + 0.0035), /does not cover/);
  const hole: GeoRaster = { ...r, data: Float32Array.from(r.data) };
  hole.data[2 * 7 + 3] = -9999;
  assert.throws(() => sampleRaster(hole, 34.1 - 0.0025, -118.5 + 0.0035), /no data/);
});

test('planGrid: snapped node grid covers bounds + pad and honours the size budget', () => {
  const b = { minX: -736.9, maxX: 736.9, minZ: -884.3, maxZ: 884.3 };
  const g = planGrid(b);
  assert.equal(g.cellSize, 2);
  assert.ok(g.bytes <= 1_600_000 && g.bytes === g.cols * g.rows * 2);
  assert.ok(g.originX <= b.minX - 30 && g.originX + (g.cols - 1) * g.cellSize >= b.maxX + 30);
  assert.ok(g.originZ <= b.minZ - 30 && g.originZ + (g.rows - 1) * g.cellSize >= b.maxZ + 30);
  near(g.originX / g.cellSize, Math.round(g.originX / g.cellSize));
  const big = planGrid({ minX: -1106.5, maxX: 645.5, minZ: -884.3, maxZ: 1215.9 });
  assert.equal(big.cellSize, 2.5);
  assert.ok(big.bytes <= 1_600_000);
  assert.equal(planGrid(b, 30, [2, 3], 10).cellSize, 3, 'falls back to the coarsest candidate');
});

test('planExport + resampleToGrid: square-degree request covers the grid; a tilted plane resamples exactly', () => {
  const origin = { lat: 34.071, lon: -118.444 };
  const grid = planGrid({ minX: -50, maxX: 60, minZ: -40, maxZ: 70 }, 10, [2.5]);
  const req = planExport(grid, origin);
  near((req.bbox[2] - req.bbox[0]) / req.width, 1e-5, 1e-12);
  near((req.bbox[3] - req.bbox[1]) / req.height, 1e-5, 1e-12);
  assert.match(req.url, /imageSR=4326/); assert.match(req.url, /pixelType=F32/); assert.match(req.url, /format=tiff/);
  assert.match(decodeURIComponent(req.url), /renderingRule=\{"rasterFunction":"None"\}/);
  // raster whose value is a linear function of local x and z
  const plane = (x: number, z: number) => 120 + 0.3 * x - 0.2 * z;
  const data = new Float32Array(req.width * req.height);
  for (let j = 0; j < req.height; j++) for (let i = 0; i < req.width; i++) {
    const [x, z] = project(req.bbox[3] - (j + 0.5) * 1e-5, req.bbox[0] + (i + 0.5) * 1e-5, origin);
    data[j * req.width + i] = plane(x, z);
  }
  const raster: GeoRaster = { width: req.width, height: req.height, data, west: req.bbox[0], north: req.bbox[3], dLon: 1e-5, dLat: 1e-5, noData: -9999 };
  const elev = resampleToGrid(raster, grid, origin);
  for (let r = 0; r < grid.rows; r += 7) for (let c = 0; c < grid.cols; c += 5) {
    near(elev[r * grid.cols + c], plane(grid.originX + c * 2.5, grid.originZ + r * 2.5), 1e-3);
  }
  near(sampleGrid(elev, grid, 3.3, -7.7), plane(3.3, -7.7), 1e-3);
  const ll = localToLatLon(12.5, -30, origin), back = project(ll.lat, ll.lon, origin);
  near(back[0], 12.5, 1e-9); near(back[1], -30, 1e-9);
});

test('quantise: centimetre steps relative to the base elevation', () => {
  const q = quantise(Float32Array.from([100, 101.234, 99.5, 163.21]), 100.004);
  assert.equal(q.baseElevation, 100); assert.equal(q.scale, 0.01); assert.equal(q.minY, -0.5); near(q.maxY, 63.21, 1e-9);
  assert.equal(quantise(Float32Array.from([10.004, 12]), 0).minY, 10, 'minY is the lowest node rounded to a centimetre');
  assert.deepEqual(Array.from(q.data), [50, 173, 0, 6371]);
  const tall = quantise(Float32Array.from([0, 1000]), 0);
  assert.equal(tall.scale, 0.02); assert.equal(tall.data[1], 50000);
  assert.throws(() => quantise(Float32Array.from([1, NaN]), 0), /non-finite/);
});

test('footprintSamples / buildingGround: min and max over the densified ring + centroid', () => {
  const cols = 21, rows = 21, data = new Uint16Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) data[r * cols + c] = c * 100; // 1 m per metre east
  const hf = new Heightfield(synthMeta(cols, rows, { originX: 0, originZ: 0, cellSize: 1, minY: 0 }), data);
  const b = { id: 'way/1', footprint: [[2, 2], [8.5, 2], [8.5, 6], [2, 6]], centroid: [5.25, 4] } as any;
  const pts = footprintSamples(b, 1);
  assert.ok(pts.length >= 4 + 1 + 16);
  assert.ok(pts.some(p => p[0] === 8.5 && p[1] === 2) && pts.some(p => p[0] === 5.25 && p[1] === 4));
  assert.deepEqual(buildingGround(hf, [b]), { 'way/1': { y: 2, yMax: 8.5 } });
});

test('gridStats: finds steps and single-node spikes', () => {
  const g = [0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // 4 x 4 with one spike of 3
  const s = gridStats((c, r) => g[r * 4 + c], 4, 4);
  assert.deepEqual([s.min, s.max, s.maxStep, s.maxSpike], [0, 3, 3, 3]);
  const ramp = gridStats((c) => c * 2, 5, 5);
  assert.equal(ramp.maxStep, 2); assert.equal(ramp.maxSpike, 0);
});

// ---------------------------------------------------------------- published files

// Measured on 2026-11-30 from the published grids (see the generator log); margins allow for regeneration.
const EXPECT: Record<ZoneId, { elevation: [number, number]; maxStep: number; maxSpike: number }> = {
  ucla: { elevation: [80, 215], maxStep: 15, maxSpike: 3 },          // measured 95.05 .. 196.85 m, step 9.88, spike 1.62
  rosebowl: { elevation: [215, 400], maxStep: 15, maxSpike: 3 },     // measured 232.97 .. 378.27 m, step 7.26, spike 0.31
  jrs: { elevation: [90, 145], maxStep: 6, maxSpike: 2 },            // measured 103.94 .. 130.32 m, step 2.51, spike 0.60
};

for (const zoneId of ['ucla', 'rosebowl', 'jrs'] as ZoneId[]) {
  const jsonPath = join(WORLD, `terrain-${zoneId}.json`);
  const load = () => {
    const file = JSON.parse(readFileSync(jsonPath, 'utf8')) as TerrainFile;
    const zone = JSON.parse(readFileSync(join(WORLD, `${zoneId}.json`), 'utf8')) as Zone;
    const bin = readFileSync(join(ROOT, 'client', 'public', file.meta.file));
    return { file, zone, bin, hf: decodeTerrain(file.meta, bin) };
  };

  test(`published ${zoneId}: meta schema and binary length`, () => {
    assert.ok(existsSync(jsonPath), `${jsonPath} missing - run "npm run terrain"`);
    const { file, bin } = load();
    const m = file.meta;
    assert.deepEqual(Object.keys(file).sort(), ['buildingGround', 'generatedAt', 'meta']);
    assert.deepEqual(Object.keys(m).sort(), ['attribution', 'baseElevation', 'cellSize', 'cols', 'encoding', 'file', 'maxY', 'minY', 'originX', 'originZ', 'rows', 'scale', 'source', 'verticalDatum', 'zone'].sort());
    assert.equal(m.zone, zoneId);
    assert.equal(m.encoding, 'u16le');
    assert.equal(m.file, `world/terrain-${zoneId}.bin`);
    assert.equal(m.verticalDatum, 'NAVD 88');
    assert.equal(m.attribution, 'Elevation: USGS 3D Elevation Program (3DEP), public domain');
    assert.match(m.source, /elevation\.nationalmap\.gov.*3DEPElevation/);
    assert.ok(!Number.isNaN(Date.parse(file.generatedAt)));
    for (const k of ['originX', 'originZ', 'cellSize', 'minY', 'maxY', 'scale', 'baseElevation'] as const) assert.ok(Number.isFinite(m[k]), k);
    assert.ok(Number.isInteger(m.cols) && Number.isInteger(m.rows) && m.cols > 100 && m.rows > 100);
    assert.ok(m.cellSize >= 1 && m.cellSize <= 5, `cellSize ${m.cellSize}`);
    assert.ok(m.scale > 0 && m.scale <= 0.05, 'at least 5 cm vertical precision');
    assert.equal(bin.byteLength, m.cols * m.rows * 2);
    assert.ok(bin.byteLength <= 1_600_000, `binary is ${bin.byteLength} bytes`);
  });

  test(`published ${zoneId}: grid covers the zone bounds with a margin`, () => {
    const { zone, hf } = load();
    const b = zone.bounds;
    assert.ok(hf.minX <= b.minX - 25 && hf.maxX >= b.maxX + 25, `x ${hf.minX}..${hf.maxX} vs ${b.minX}..${b.maxX}`);
    assert.ok(hf.minZ <= b.minZ - 25 && hf.maxZ >= b.maxZ + 25, `z ${hf.minZ}..${hf.maxZ} vs ${b.minZ}..${b.maxZ}`);
    assert.ok(hf.minX >= b.minX - 60 && hf.maxZ <= b.maxZ + 60, 'no oversized margin');
  });

  test(`published ${zoneId}: plausible elevations, no holes, no spikes`, () => {
    const { file, hf } = load();
    const m = file.meta, e = EXPECT[zoneId];
    const s = gridStats((c, r) => hf.nodeHeight(c, r), hf.cols, hf.rows);
    assert.ok(Number.isFinite(s.mean));
    near(s.min, m.minY, 1e-6);            // sample value 0 is used: minY really is the lowest node
    near(s.max, m.maxY, 1e-6);
    assert.ok(s.min + m.baseElevation >= e.elevation[0] && s.max + m.baseElevation <= e.elevation[1],
      `elevation ${(s.min + m.baseElevation).toFixed(1)}..${(s.max + m.baseElevation).toFixed(1)} m outside ${e.elevation}`);
    assert.ok(s.max - s.min > 20, 'the zone is not flat');
    assert.ok(s.maxStep <= e.maxStep, `neighbour step ${s.maxStep.toFixed(2)} m`);
    assert.ok(s.maxSpike <= e.maxSpike, `single-node spike ${s.maxSpike.toFixed(2)} m`);
    let zeros = 0, sat = 0;
    for (const u of hf.data) { if (u === 0) zeros++; if (u === 65535) sat++; }
    assert.equal(sat, 0, 'no saturated samples');
    assert.ok(zeros < hf.data.length / 1000, `${zeros} samples are 0 (hole fill?)`);
  });

  test(`published ${zoneId}: spawn is at y = 0 and on walkable ground`, () => {
    const { zone, hf } = load();
    const y = hf.heightAt(zone.spawn[0], zone.spawn[1]);
    assert.ok(Math.abs(y) <= 0.5, `spawn y ${y}`);
    // the ground around the spawn is near y = 0 too (rosebowl's spawn sits beside the south tunnel cut: ~1.5 m of relief)
    let sum = 0, n = 0;
    for (let dx = -8; dx <= 8; dx += 2) for (let dz = -8; dz <= 8; dz += 2) { sum += hf.heightAt(zone.spawn[0] + dx, zone.spawn[1] + dz); n++; }
    assert.ok(Math.abs(sum / n) <= 1.5, `mean y within 8 m of the spawn is ${(sum / n).toFixed(2)}`);
    assert.ok(hf.contains(zone.spawn[0], zone.spawn[1]));
  });

  test(`published ${zoneId}: buildingGround covers every building and matches the grid`, () => {
    const { file, zone, hf } = load();
    assert.deepEqual(Object.keys(file.buildingGround).sort(), zone.buildings.map(b => b.id).sort());
    const fresh = buildingGround(hf, zone.buildings);
    for (const b of zone.buildings) {
      const g = file.buildingGround[b.id];
      assert.ok(Number.isFinite(g.y) && Number.isFinite(g.yMax) && g.yMax >= g.y, b.id);
      assert.ok(g.y >= file.meta.minY - 0.01 && g.yMax <= file.meta.maxY + 0.01, b.id);
      assert.deepEqual(g, fresh[b.id], `${b.id} is stale - re-run "npm run terrain"`);
      const yc = hf.heightAt(b.centroid[0], b.centroid[1]);
      assert.ok(yc >= g.y - 0.006 && yc <= g.yMax + 0.006, `${b.id}: centroid inside [y, yMax]`);
    }
  });
}

test('published ucla: Janss Steps climb ~13.5 m from Wilson Plaza up to the Royce quad', () => {
  const zone = JSON.parse(readFileSync(join(WORLD, 'ucla.json'), 'utf8')) as Zone;
  const file = JSON.parse(readFileSync(join(WORLD, 'terrain-ucla.json'), 'utf8')) as TerrainFile;
  const hf = decodeTerrain(file.meta, readFileSync(join(WORLD, 'terrain-ucla.bin')));
  const pts = zone.paths.filter(p => /^janss steps$/i.test(p.name ?? '')).flatMap(p => p.points).sort((a, b) => a[0] - b[0]);
  assert.ok(pts.length >= 4, 'Janss Steps ways present in ucla.json');
  const bottom = pts[0], top = pts[pts.length - 1];           // the steps run west (bottom) -> east (top)
  const rise = hf.heightAt(top[0], top[1]) - hf.heightAt(bottom[0], bottom[1]);
  assert.ok(rise >= 10 && rise <= 17, `rise ${rise.toFixed(2)} m (measured 13.49)`);
  // monotone-ish: the profile never drops more than 0.5 m on the way up
  const line = hf.sampleLine(bottom[0], bottom[1], top[0], top[1], 1);
  for (let i = 1; i < line.length; i++) assert.ok(line[i][1] >= line[i - 1][1] - 0.5, `dip at x ${line[i][0].toFixed(1)}`);
  // campus-scale relief: the Royce quad is well above Bruin Plaza, Westwood (south edge) is well below it
  const at = (lat: number, lon: number) => { const [x, z] = project(lat, lon, zone.origin); return hf.elevationAt(x, z); };
  const bruin = at(34.07098, -118.44502), royce = at(34.07225, -118.44215), south = at(34.0635, -118.447);
  assert.ok(royce - bruin > 12 && royce - bruin < 22, `Royce quad - Bruin Plaza = ${(royce - bruin).toFixed(1)} m`);
  assert.ok(bruin - south > 10 && bruin - south < 25, `Bruin Plaza - Le Conte = ${(bruin - south).toFixed(1)} m`);
  assert.ok(bruin > 112 && bruin < 125, `Bruin Plaza elevation ${bruin.toFixed(1)} m`);
});

// ---------------------------------------------------------------- weather fixtures (tools/fixtures/weather)

test('weather fixtures: NWS flow files are present and shaped as documented', () => {
  const dir = join(ROOT, 'tools', 'fixtures', 'weather');
  const read = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  for (const z of ['ucla', 'rosebowl']) {
    const p = read(`${z}-points.json`).properties;
    assert.match(p.observationStations, /^https:\/\/api\.weather\.gov\/gridpoints\/LOX\/\d+,\d+\/stations$/);
    assert.match(p.forecastHourly, /forecast\/hourly$/); assert.match(p.forecast, /forecast$/);
    assert.equal(p.timeZone, 'America/Los_Angeles');
    const st = read(`${z}-stations.json`);
    assert.equal(st.features.length, 3);
    const obs = read(`${z}-observation-latest.json`).properties;
    assert.equal(obs.stationId, st.features[0].properties.stationIdentifier);
    assert.equal(obs.temperature.unitCode, 'wmoUnit:degC');
    assert.equal(obs.windSpeed.unitCode, 'wmoUnit:km_h-1');
    assert.equal(obs.visibility.unitCode, 'wmoUnit:m');
    assert.ok(Array.isArray(obs.cloudLayers));
    const hourly = read(`${z}-forecast-hourly.json`).properties.periods;
    assert.equal(hourly.length, 12);
    assert.equal(hourly[0].temperatureUnit, 'F');
    assert.equal(typeof hourly[0].shortForecast, 'string');
    assert.equal(read(`${z}-forecast.json`).properties.periods.length, 4);
  }
  assert.equal(read('ucla-observation-latest.json').properties.textDescription, 'Light Rain');
  assert.equal(read('rosebowl-observation-latest.json').properties.visibility.value, null); // real null in the wild
  const rain = read('derived-observation-rain.json').properties, fog = read('derived-observation-fog.json').properties;
  const nul = read('derived-observation-nulls.json').properties;
  assert.ok(rain.precipitationLastHour.value > 0 && /rain/i.test(rain.textDescription));
  assert.ok(fog.visibility.value < 1000 && /fog/i.test(fog.textDescription));
  assert.equal(nul.temperature.value, null); assert.equal(nul.windSpeed.value, null); assert.equal(nul.icon, null);
  assert.deepEqual(nul.cloudLayers, []);
  assert.equal(readdirSync(dir).filter(f => f.endsWith('.json')).length, 13);
});
