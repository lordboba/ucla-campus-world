// Terrain pipeline helpers (no network I/O; unit-tested in terrain.test.ts).
//  - minimal GeoTIFF reader for the float32 single-band rasters returned by the USGS 3DEP ImageServer exportImage
//  - grid planning, bilinear resampling from a lat/lon raster onto a regular zone-local metre grid
//  - uint16 quantisation and per-building ground heights
import { inflateSync } from 'node:zlib';
import type { Building, BuildingGround, TerrainMeta, XZ, Zone, ZoneId } from '../../shared/types.ts';
import { Heightfield } from '../../shared/terrain.ts';
import { M_PER_DEG_LAT, M_PER_DEG_LON, type LatLon } from './osm-geo.ts';

export const IMAGE_SERVER = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';
export const EPQS = 'https://epqs.nationalmap.gov/v1/json';
export const ATTRIBUTION = 'Elevation: USGS 3D Elevation Program (3DEP), public domain';
export const VERTICAL_DATUM = 'NAVD 88';
export const NODATA = -9999;

// ---------------------------------------------------------------- GeoTIFF (float32, 1 band)

export interface GeoRaster {
  width: number; height: number;
  data: Float32Array;          // row-major, row 0 = north
  west: number; north: number; // outer edge of pixel (0, 0), degrees
  dLon: number; dLat: number;  // pixel size in degrees (both positive)
  noData: number | null;
}

/**
 * Reads a baseline little/big-endian TIFF holding ONE 32-bit IEEE float band, organised in strips or tiles,
 * uncompressed (compression 1) or deflate (8 / 32946) without predictor. That is what
 * exportImage?format=tiff&pixelType=F32 returns (uncompressed, 128 px tiles). Geo-referencing comes from the
 * ModelPixelScale (33550) + ModelTiepoint (33922) tags.
 */
export function parseGeoTiffF32(buf: Uint8Array): GeoRaster {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const bom = String.fromCharCode(buf[0], buf[1]);
  if (bom !== 'II' && bom !== 'MM') throw new Error('not a TIFF (bad byte order mark)');
  const le = bom === 'II';
  if (dv.getUint16(2, le) !== 42) throw new Error('not a classic TIFF (magic != 42; BigTIFF is not supported)');
  const ifd = dv.getUint32(4, le);
  const n = dv.getUint16(ifd, le);
  const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 11: 4, 12: 8 };
  const tags = new Map<number, { type: number; count: number; at: number }>();
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    const type = dv.getUint16(e + 2, le), count = dv.getUint32(e + 4, le);
    const size = (TYPE_SIZE[type] ?? 1) * count;
    tags.set(dv.getUint16(e, le), { type, count, at: size <= 4 ? e + 8 : dv.getUint32(e + 8, le) });
  }
  const nums = (tag: number): number[] => {
    const t = tags.get(tag);
    if (!t) return [];
    const out: number[] = [];
    for (let i = 0; i < t.count; i++) {
      switch (t.type) {
        case 1: case 7: out.push(dv.getUint8(t.at + i)); break;
        case 3: out.push(dv.getUint16(t.at + i * 2, le)); break;
        case 4: out.push(dv.getUint32(t.at + i * 4, le)); break;
        case 11: out.push(dv.getFloat32(t.at + i * 4, le)); break;
        case 12: out.push(dv.getFloat64(t.at + i * 8, le)); break;
        default: throw new Error(`TIFF tag ${tag}: unsupported field type ${t.type}`);
      }
    }
    return out;
  };
  const ascii = (tag: number): string | null => {
    const t = tags.get(tag);
    if (!t || t.type !== 2) return null;
    let s = '';
    for (let i = 0; i < t.count; i++) { const c = buf[t.at + i]; if (c) s += String.fromCharCode(c); }
    return s.trim();
  };
  const one = (tag: number, dflt?: number): number => {
    const v = nums(tag);
    if (v.length) return v[0];
    if (dflt === undefined) throw new Error(`TIFF tag ${tag} missing`);
    return dflt;
  };

  const width = one(256), height = one(257);
  const bits = one(258), fmt = one(339, 1), spp = one(277, 1), compression = one(259, 1), predictor = one(317, 1);
  if (bits !== 32 || fmt !== 3 || spp !== 1) {
    throw new Error(`expected one float32 band, got bits=${bits} sampleFormat=${fmt} samplesPerPixel=${spp}`);
  }
  if (compression !== 1 && compression !== 8 && compression !== 32946) throw new Error(`unsupported TIFF compression ${compression}`);
  if (predictor !== 1) throw new Error(`unsupported TIFF predictor ${predictor}`);

  const data = new Float32Array(width * height);
  const block = (offset: number, byteCount: number, expectBytes: number): DataView => {
    let bytes = buf.subarray(offset, offset + byteCount);
    if (compression !== 1) bytes = inflateSync(bytes);
    if (bytes.byteLength < expectBytes) throw new Error(`TIFF block too short: ${bytes.byteLength} < ${expectBytes}`);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  };
  if (tags.has(322)) { // tiled
    const tw = one(322), th = one(323), offs = nums(324), counts = nums(325);
    const across = Math.ceil(width / tw), down = Math.ceil(height / th);
    if (offs.length !== across * down) throw new Error(`TIFF: expected ${across * down} tiles, got ${offs.length}`);
    for (let t = 0; t < offs.length; t++) {
      const b = block(offs[t], counts[t], tw * th * 4);
      const x0 = (t % across) * tw, y0 = Math.floor(t / across) * th;
      const w = Math.min(tw, width - x0), h = Math.min(th, height - y0);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) data[(y0 + y) * width + x0 + x] = b.getFloat32((y * tw + x) * 4, le);
      }
    }
  } else {
    const rps = Math.min(one(278, height), height), offs = nums(273), counts = nums(279);
    if (offs.length !== Math.ceil(height / rps)) throw new Error(`TIFF: unexpected strip count ${offs.length}`);
    for (let s = 0; s < offs.length; s++) {
      const y0 = s * rps, h = Math.min(rps, height - y0);
      const b = block(offs[s], counts[s], width * h * 4);
      for (let i = 0; i < width * h; i++) data[y0 * width + i] = b.getFloat32(i * 4, le);
    }
  }

  const scale = nums(33550), tie = nums(33922);
  if (scale.length < 2 || tie.length < 6) throw new Error('TIFF has no ModelPixelScale / ModelTiepoint geo-referencing');
  const nd = ascii(42113);
  return {
    width, height, data,
    west: tie[3] - tie[0] * scale[0], north: tie[4] + tie[1] * scale[1],
    dLon: scale[0], dLat: scale[1],
    noData: nd !== null && nd !== '' && Number.isFinite(Number(nd)) ? Number(nd) : null,
  };
}

/** Bilinear sample at a lat/lon (pixel values live at pixel CENTRES). Throws outside the raster or on noData. */
export function sampleRaster(r: GeoRaster, lat: number, lon: number): number {
  const fx = (lon - r.west) / r.dLon - 0.5, fy = (r.north - lat) / r.dLat - 0.5;
  if (fx < 0 || fy < 0 || fx > r.width - 1 || fy > r.height - 1) {
    throw new Error(`raster does not cover lat ${lat}, lon ${lon}`);
  }
  const x0 = Math.min(Math.floor(fx), r.width - 2), y0 = Math.min(Math.floor(fy), r.height - 2);
  const tx = fx - x0, ty = fy - y0, i = y0 * r.width + x0;
  const a = r.data[i], b = r.data[i + 1], c = r.data[i + r.width], d = r.data[i + r.width + 1];
  for (const v of [a, b, c, d]) {
    if (!Number.isFinite(v) || v === r.noData || v < -1000) throw new Error(`raster has no data at lat ${lat}, lon ${lon}`);
  }
  const top = a + (b - a) * tx, bot = c + (d - c) * tx;
  return top + (bot - top) * ty;
}

// ---------------------------------------------------------------- grid planning

export interface GridPlan { originX: number; originZ: number; cellSize: number; cols: number; rows: number; bytes: number }

/**
 * Regular node grid covering `bounds` padded by `pad` metres, snapped outward to multiples of the cell size.
 * Picks the first cell size in `cellSizes` (ascending) whose uint16 grid fits in `maxBytes`; the last one otherwise.
 */
export function planGrid(bounds: Zone['bounds'], pad = 30, cellSizes: number[] = [2, 2.5, 3, 4, 5], maxBytes = 1_600_000): GridPlan {
  let plan: GridPlan | null = null;
  for (const cellSize of cellSizes) {
    const c0 = Math.floor((bounds.minX - pad) / cellSize), c1 = Math.ceil((bounds.maxX + pad) / cellSize);
    const r0 = Math.floor((bounds.minZ - pad) / cellSize), r1 = Math.ceil((bounds.maxZ + pad) / cellSize);
    const cols = c1 - c0 + 1, rows = r1 - r0 + 1;
    plan = { originX: c0 * cellSize, originZ: r0 * cellSize, cellSize, cols, rows, bytes: cols * rows * 2 };
    if (plan.bytes <= maxBytes) break;
  }
  return plan!;
}

export function localToLatLon(x: number, z: number, origin: LatLon): LatLon {
  return {
    lat: origin.lat - z / M_PER_DEG_LAT,
    lon: origin.lon + x / (Math.cos((origin.lat * Math.PI) / 180) * M_PER_DEG_LON),
  };
}

export interface ExportRequest { bbox: [number, number, number, number]; width: number; height: number; pxDeg: number; url: string }

/**
 * exportImage request covering the grid. The service keeps pixels square in the image spatial reference, so we ask
 * for WGS 84 (EPSG:4326) with square `pxDeg`-degree pixels (1e-5 deg = 1.11 m north-south, 0.92 m east-west at
 * 34 N, i.e. about the 1 m native resolution) and a bbox whose aspect ratio matches width:height exactly; the
 * metre grid is then resampled bilinearly from it by resampleToGrid.
 */
export function planExport(grid: GridPlan, origin: LatLon, pxDeg = 1e-5, marginPx = 4): ExportRequest {
  const nw = localToLatLon(grid.originX, grid.originZ, origin);
  const se = localToLatLon(grid.originX + (grid.cols - 1) * grid.cellSize, grid.originZ + (grid.rows - 1) * grid.cellSize, origin);
  const k = 1 / pxDeg;
  const w = Math.floor(nw.lon * k) - marginPx, e = Math.ceil(se.lon * k) + marginPx;
  const s = Math.floor(se.lat * k) - marginPx, n = Math.ceil(nw.lat * k) + marginPx;
  const width = e - w, height = n - s;
  const f = (v: number) => (v / k).toFixed(7);
  const bbox: [number, number, number, number] = [w / k, s / k, e / k, n / k];
  const q = new URLSearchParams({
    bbox: `${f(w)},${f(s)},${f(e)},${f(n)}`, bboxSR: '4326', imageSR: '4326', size: `${width},${height}`,
    format: 'tiff', pixelType: 'F32', noData: String(NODATA), interpolation: 'RSP_BilinearInterpolation',
    compression: 'None', renderingRule: JSON.stringify({ rasterFunction: 'None' }), f: 'image',
  });
  return { bbox, width, height, pxDeg, url: `${IMAGE_SERVER}/exportImage?${q}` };
}

/** Elevation (metres) at every grid node, bilinearly resampled from the lat/lon raster. Row-major, north -> south. */
export function resampleToGrid(r: GeoRaster, grid: GridPlan, origin: LatLon): Float32Array {
  const out = new Float32Array(grid.cols * grid.rows);
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const ll = localToLatLon(grid.originX + col * grid.cellSize, grid.originZ + row * grid.cellSize, origin);
      out[row * grid.cols + col] = sampleRaster(r, ll.lat, ll.lon);
    }
  }
  return out;
}

/** Bilinear sample of a float node grid (same convention as Heightfield.heightAt, clamped). */
export function sampleGrid(elev: Float32Array, g: GridPlan, x: number, z: number): number {
  const fx = Math.min(Math.max((x - g.originX) / g.cellSize, 0), g.cols - 1);
  const fz = Math.min(Math.max((z - g.originZ) / g.cellSize, 0), g.rows - 1);
  const c0 = Math.min(Math.floor(fx), g.cols - 2), r0 = Math.min(Math.floor(fz), g.rows - 2);
  const tx = fx - c0, tz = fz - r0, i = r0 * g.cols + c0;
  const top = elev[i] + (elev[i + 1] - elev[i]) * tx;
  const bot = elev[i + g.cols] + (elev[i + g.cols + 1] - elev[i + g.cols]) * tx;
  return top + (bot - top) * tz;
}

// ---------------------------------------------------------------- quantisation

export interface Quantised { data: Uint16Array; minY: number; maxY: number; scale: number; baseElevation: number }

/**
 * game y = elevation - baseElevation, stored as uint16 steps of `scale` metres above minY.
 * scale is 0.01 m unless the zone's relief exceeds 655 m (then the next whole centimetre that fits).
 * minY is the lowest node rounded to a centimetre (so it is stored as sample value 0 and published numbers are short).
 */
export function quantise(elev: Float32Array, baseElevation: number): Quantised {
  let lo = Infinity, hi = -Infinity;
  for (const v of elev) {
    if (!Number.isFinite(v)) throw new Error('terrain grid contains a non-finite elevation');
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const base = Math.round(baseElevation * 100) / 100;
  const minY = Math.round((lo - base) * 100) / 100;
  const scale = Math.max(1, Math.ceil(((hi - base - minY) / 65535) * 100)) / 100;
  const data = new Uint16Array(elev.length);
  let top = 0;
  for (let i = 0; i < elev.length; i++) {
    const u = Math.max(0, Math.round((elev[i] - base - minY) / scale));
    data[i] = u;
    if (u > top) top = u;
  }
  return { data, minY, maxY: Math.round((minY + top * scale) * 100) / 100, scale, baseElevation: base };
}

export function makeMeta(zone: ZoneId, g: GridPlan, q: Quantised, source: string): TerrainMeta {
  return {
    zone, originX: g.originX, originZ: g.originZ, cellSize: g.cellSize, cols: g.cols, rows: g.rows,
    minY: q.minY, maxY: q.maxY, scale: q.scale, encoding: 'u16le', file: `world/terrain-${zone}.bin`,
    baseElevation: q.baseElevation, verticalDatum: VERTICAL_DATUM, source, attribution: ATTRIBUTION,
  };
}

// ---------------------------------------------------------------- buildings

/** Outer-ring vertices, points every <= `step` metres along each edge, and the centroid. */
export function footprintSamples(b: Pick<Building, 'footprint' | 'centroid'>, step: number): XZ[] {
  const pts: XZ[] = [b.centroid];
  const ring = b.footprint;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
    for (let k = 0; k < n; k++) pts.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  return pts;
}

const r2 = (v: number) => { const r = Math.round(v * 100) / 100; return r === 0 ? 0 : r; };

export function buildingGround(hf: Heightfield, buildings: Building[]): Record<string, BuildingGround> {
  const out: Record<string, BuildingGround> = {};
  for (const b of buildings) {
    const { min, max } = hf.rangeOver(footprintSamples(b, hf.cellSize));
    out[b.id] = { y: r2(min), yMax: r2(max) };
  }
  return out;
}

// ---------------------------------------------------------------- diagnostics

export interface GridStats { min: number; max: number; mean: number; maxStep: number; maxSpike: number }

/**
 * min / max / mean of the node values, the largest height difference between 4-neighbours (`maxStep`) and the
 * largest single-node spike (`maxSpike`): how far a node sticks out above the max, or below the min, of its
 * 8 neighbours. Real terrain has steps (retaining walls) but essentially no one-node spikes.
 */
export function gridStats(at: (col: number, row: number) => number, cols: number, rows: number): GridStats {
  let min = Infinity, max = -Infinity, sum = 0, maxStep = 0, maxSpike = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = at(c, r);
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      if (c + 1 < cols) maxStep = Math.max(maxStep, Math.abs(at(c + 1, r) - v));
      if (r + 1 < rows) maxStep = Math.max(maxStep, Math.abs(at(c, r + 1) - v));
      if (c > 0 && r > 0 && c + 1 < cols && r + 1 < rows) {
        let lo = Infinity, hi = -Infinity;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const w = at(c + dc, r + dr);
          if (w < lo) lo = w;
          if (w > hi) hi = w;
        }
        maxSpike = Math.max(maxSpike, v - hi, lo - v);
      }
    }
  }
  return { min, max, mean: sum / (cols * rows), maxStep, maxSpike };
}
