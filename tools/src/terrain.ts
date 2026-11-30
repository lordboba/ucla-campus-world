// Terrain generator: USGS 3DEP bare-earth elevation -> client/public/world/terrain-<zone>.{json,bin}
//   NODE_USE_ENV_PROXY=1 tsx src/terrain.ts [--no-epqs] [zone ...]
// Re-reads client/public/world/<zone>.json every run (bounds, spawn, buildings), so run it again whenever the
// zone files are regenerated. Every raw response is cached under data/raw/terrain/ and reused.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { TerrainFile, Zone, ZoneId } from '../../shared/types.ts';
import { decodeTerrain, encodeTerrain } from '../../shared/terrain.ts';
import { writeFileAtomic } from './atomic.ts';
import { project } from './osm-geo.ts';
import {
  buildingGround, EPQS, gridStats, IMAGE_SERVER, localToLatLon, makeMeta, parseGeoTiffF32, planExport, planGrid,
  quantise, resampleToGrid, sampleGrid, sampleRaster,
} from './terrain-lib.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORLD_DIR = join(ROOT, 'client', 'public', 'world');
const RAW_DIR = join(ROOT, 'data', 'raw', 'terrain');
const UA = 'campus-map-builder/0.1';
const log = (s: string) => console.log(s);

const lastHit = new Map<string, number>();
async function politeFetch(url: string, accept: string): Promise<Response> {
  const host = new URL(url).host;
  for (let attempt = 1; ; attempt++) {
    const wait = (lastHit.get(host) ?? 0) + 1100 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastHit.set(host, Date.now());
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept } });
      if (res.ok) return res;
      if (attempt >= 4) throw new Error(`${res.status} ${res.statusText} for ${url}`);
    } catch (e) {
      if (attempt >= 4) throw e;
    }
    await new Promise(r => setTimeout(r, 3000 * attempt));
  }
}

async function cachedJson(file: string, url: string): Promise<any> {
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  let text = '', json: any;
  for (let attempt = 1; ; attempt++) { // epqs occasionally answers 200 with an empty body: retry
    text = await (await politeFetch(url, 'application/json')).text();
    try { json = JSON.parse(text); break; } catch (e) { if (attempt >= 5) throw new Error(`invalid JSON from ${url}: ${text.slice(0, 120)}`); }
    await new Promise(r => setTimeout(r, 2000 * attempt));
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return json;
}

async function cachedTiff(zone: ZoneId, url: string): Promise<Uint8Array> {
  const file = join(RAW_DIR, `${zone}-${createHash('sha1').update(url).digest('hex').slice(0, 12)}.tif`);
  if (existsSync(file)) { log(`[terrain] ${zone}: raster from cache ${file}`); return readFileSync(file); }
  log(`[terrain] ${zone}: GET ${url}`);
  const res = await politeFetch(url, 'image/tiff');
  const type = res.headers.get('content-type') ?? '';
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!type.includes('tiff')) throw new Error(`exportImage returned ${type}: ${Buffer.from(bytes).toString('utf8').slice(0, 300)}`);
  mkdirSync(RAW_DIR, { recursive: true });
  writeFileSync(file, bytes);
  writeFileSync(file + '.url.txt', url + '\n');
  return bytes;
}

async function epqs(lat: number, lon: number): Promise<number> {
  const file = join(RAW_DIR, 'epqs', `${lat.toFixed(6)}_${lon.toFixed(6)}.json`);
  const j = await cachedJson(file, `${EPQS}?x=${lon.toFixed(6)}&y=${lat.toFixed(6)}&units=Meters&wkid=4326&includeDate=false`);
  const v = Number(j.value);
  if (!Number.isFinite(v) || v < -1000) throw new Error(`epqs: no value at ${lat},${lon}: ${JSON.stringify(j).slice(0, 200)}`);
  return v;
}

// Report-only spot heights (lat, lon), printed after generation.
const SPOTS: Record<ZoneId, Array<[string, number, number]>> = {
  ucla: [
    ['Bruin Plaza / Bruin Bear', 34.07098, -118.44502],
    ['Royce quad (Dickson Court north, between Royce and Powell)', 34.07225, -118.44215],
    ['Wilson Plaza (below Janss Steps)', 34.0722, -118.4441],
    ['Court of Sciences', 34.06885, -118.4427],
    ['Sunset Village / Covel Commons (the Hill)', 34.0731, -118.4500],
    ['De Neve Plaza (the Hill)', 34.0706, -118.4502],
    ['Drake Stadium track', 34.0719, -118.4483],
    ['Pauley Pavilion south side', 34.0700, -118.4468],
    ['Sculpture Garden', 34.0750, -118.4401],
    ['Ronald Reagan Medical Center', 34.0664, -118.4459],
    ['South edge near Westwood (Le Conte Ave)', 34.0635, -118.4470],
  ],
  rosebowl: [
    ['Rose Bowl field centre', 34.1613, -118.1676],
    ['South plaza (spawn area)', 34.15985, -118.1676],
    ['Brookside golf course, north', 34.1680, -118.1670],
    ['Arroyo east rim (Rosemont Ave side)', 34.1613, -118.1610],
    ['Arroyo west rim', 34.1613, -118.1745],
  ],
  jrs: [
    ['Steele Field infield (zone origin)', 34.0592, -118.4593],
    ['Home plate area', 34.05883, -118.45942],
    ['Centre-field fence', 34.05990, -118.45918],
    ['Lot 15 (spawn / shuttle stop side)', 34.05857, -118.45867],
    ['Constitution Avenue south of the grandstand', 34.05825, -118.45925],
    ['Brentwood houses north of the outfield', 34.0610, -118.4598],
  ],
};

async function run(zoneId: ZoneId, withEpqs: boolean) {
  const zone = JSON.parse(readFileSync(join(WORLD_DIR, `${zoneId}.json`), 'utf8')) as Zone;
  const grid = planGrid(zone.bounds);
  const req = planExport(grid, zone.origin);
  log(`[terrain] ${zoneId}: bounds x ${zone.bounds.minX}..${zone.bounds.maxX}, z ${zone.bounds.minZ}..${zone.bounds.maxZ}; grid ${grid.cols} x ${grid.rows} @ ${grid.cellSize} m, origin (${grid.originX}, ${grid.originZ}); request ${req.width} x ${req.height} px of ${req.pxDeg} deg`);
  const raster = parseGeoTiffF32(await cachedTiff(zoneId, req.url));
  const off = Math.max(Math.abs(raster.west - req.bbox[0]), Math.abs(raster.north - req.bbox[3])) / req.pxDeg;
  log(`[terrain] ${zoneId}: decoded ${raster.width} x ${raster.height} float32, pixel ${raster.dLon} x ${raster.dLat} deg, NW corner ${raster.west}, ${raster.north} (${off.toFixed(4)} px from the requested bbox), noData ${raster.noData}`);
  if (raster.width !== req.width || raster.height !== req.height) throw new Error('raster size differs from the request');
  if (off > 0.01 || Math.abs(raster.dLon - req.pxDeg) > 1e-9 || Math.abs(raster.dLat - req.pxDeg) > 1e-9) {
    throw new Error('the server changed the requested extent / pixel size');
  }

  const elev = resampleToGrid(raster, grid, zone.origin);
  const base = sampleGrid(elev, grid, zone.spawn[0], zone.spawn[1]);
  const q = quantise(elev, base);
  const meta = makeMeta(zoneId, grid, q, `${IMAGE_SERVER} (USGS 3DEP bare-earth DEM, 1 m lidar-derived, exportImage, bilinear)`);
  const bin = encodeTerrain(q.data);
  const hf = decodeTerrain(meta, bin);
  const file: TerrainFile = { generatedAt: new Date().toISOString(), meta, buildingGround: buildingGround(hf, zone.buildings) };
  const binPath = join(WORLD_DIR, `terrain-${zoneId}.bin`), jsonPath = join(WORLD_DIR, `terrain-${zoneId}.json`);
  writeFileAtomic(binPath, bin);
  writeFileAtomic(jsonPath, JSON.stringify(file));

  const st = gridStats((c, r) => hf.nodeHeight(c, r) + meta.baseElevation, grid.cols, grid.rows);
  log(`[terrain] ${zoneId}: elevation min ${st.min.toFixed(2)} max ${st.max.toFixed(2)} mean ${st.mean.toFixed(2)} m ${meta.verticalDatum}; baseElevation ${meta.baseElevation} (spawn ${zone.spawn}); game y ${meta.minY}..${meta.maxY}; scale ${meta.scale}`);
  log(`[terrain] ${zoneId}: max neighbour step ${st.maxStep.toFixed(2)} m, max single-node spike ${st.maxSpike.toFixed(2)} m; spawn y ${hf.heightAt(zone.spawn[0], zone.spawn[1]).toFixed(3)}`);
  log(`[terrain] ${zoneId}: wrote ${binPath} (${statSync(binPath).size} B, gzip ${gzipSync(bin, { level: 9 }).length} B) and ${jsonPath} (${statSync(jsonPath).size} B, gzip ${gzipSync(readFileSync(jsonPath)).length} B)`);
  const g = Object.values(file.buildingGround);
  const drops = g.map(v => v.yMax - v.y).sort((a, b) => a - b);
  log(`[terrain] ${zoneId}: buildingGround for ${g.length} buildings; footprint relief median ${drops[drops.length >> 1]?.toFixed(2)} m, p90 ${drops[Math.floor(drops.length * 0.9)]?.toFixed(2)} m, max ${drops[drops.length - 1]?.toFixed(2)} m`);

  for (const [name, lat, lon] of SPOTS[zoneId]) {
    const [x, z] = project(lat, lon, zone.origin);
    const inside = hf.contains(x, z) ? '' : '  (OUTSIDE GRID, clamped)';
    log(`   spot ${name}: lat ${lat}, lon ${lon} -> x ${x.toFixed(1)}, z ${z.toFixed(1)}: elevation ${hf.elevationAt(x, z).toFixed(2)} m, game y ${hf.heightAt(x, z).toFixed(2)}${inside}`);
  }
  if (zoneId === 'ucla') {
    const steps = zone.paths.filter(p => /^janss steps$/i.test(p.name ?? ''));
    if (steps.length) {
      const pts = steps.flatMap(p => p.points).sort((a, b) => a[0] - b[0]);
      const lo = pts[0], hi = pts[pts.length - 1];
      const yl = hf.heightAt(lo[0], lo[1]), yh = hf.heightAt(hi[0], hi[1]);
      log(`   Janss Steps (OSM ways ${steps.map(s => s.id).join(', ')}): west end (${lo}) elevation ${(yl + meta.baseElevation).toFixed(2)} m, game y ${yl.toFixed(2)}; east end (${hi}) elevation ${(yh + meta.baseElevation).toFixed(2)} m, game y ${yh.toFixed(2)}; rise ${(yh - yl).toFixed(2)} m over ${(hi[0] - lo[0]).toFixed(1)} m`);
    }
  }

  if (withEpqs) {
    // 5 x 5 points spread over the zone bounds, compared with the USGS point service (same 3DEP data).
    let maxRaw = 0, sumRaw = 0, maxPub = 0, sumPub = 0, n = 0, worst = '';
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const x = zone.bounds.minX + (zone.bounds.maxX - zone.bounds.minX) * (0.08 + 0.21 * i);
      const z = zone.bounds.minZ + (zone.bounds.maxZ - zone.bounds.minZ) * (0.08 + 0.21 * j);
      const ll = localToLatLon(x, z, zone.origin);
      const lat = Number(ll.lat.toFixed(6)), lon = Number(ll.lon.toFixed(6));
      const [px, pz] = project(lat, lon, zone.origin);
      const ref = await epqs(lat, lon);
      const dRaw = Math.abs(sampleRaster(raster, lat, lon) - ref), dPub = Math.abs(hf.elevationAt(px, pz) - ref);
      if (dPub > maxPub) worst = `lat ${lat}, lon ${lon}: epqs ${ref.toFixed(2)}, raster ${sampleRaster(raster, lat, lon).toFixed(2)}, published ${hf.elevationAt(px, pz).toFixed(2)}`;
      maxRaw = Math.max(maxRaw, dRaw); sumRaw += dRaw; maxPub = Math.max(maxPub, dPub); sumPub += dPub; n++;
    }
    log(`[terrain] ${zoneId}: epqs cross-check over ${n} points: decoded raster max |diff| ${maxRaw.toFixed(3)} m, mean ${(sumRaw / n).toFixed(3)} m; published grid max ${maxPub.toFixed(3)} m, mean ${(sumPub / n).toFixed(3)} m; worst: ${worst}`);
    if (maxRaw > 1.5) { console.error(`[terrain] ${zoneId}: raster disagrees with epqs by more than 1.5 m`); process.exitCode = 1; }
  }
}

const args = process.argv.slice(2);
const zones = args.filter(a => !a.startsWith('--')) as ZoneId[];
for (const z of zones.length ? zones : (['ucla', 'rosebowl', 'jrs'] as ZoneId[])) await run(z, !args.includes('--no-epqs'));
