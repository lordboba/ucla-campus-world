// Polite, cached, tiled downloader for the public OSM API + XML parser.
import { XMLParser } from 'fast-xml-parser';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Tags } from './osm-geo.ts';

const execFileP = promisify(execFile);
export const USER_AGENT = 'campus-map-builder/0.1';
const API = 'https://api.openstreetmap.org/api/0.6';
const MIN_INTERVAL_MS = 1100; // < 1 request / second

export interface OsmNode { id: string; lat: number; lon: number; tags?: Tags }
export interface OsmWay { id: string; nodes: string[]; tags: Tags }
export interface OsmMember { type: 'node' | 'way' | 'relation'; ref: string; role: string }
export interface OsmRelation { id: string; members: OsmMember[]; tags: Tags }
export interface OsmData { nodes: Map<string, OsmNode>; ways: Map<string, OsmWay>; relations: Map<string, OsmRelation> }
export interface BBox { minLon: number; minLat: number; maxLon: number; maxLat: number }

export const emptyData = (): OsmData => ({ nodes: new Map(), ways: new Map(), relations: new Map() });

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: true,
  isArray: name => ['node', 'way', 'relation', 'tag', 'nd', 'member'].includes(name),
});

function tagsOf(el: any): Tags | undefined {
  if (!el.tag) return undefined;
  const t: Tags = {};
  for (const kv of el.tag) t[kv.k] = String(kv.v);
  return t;
}

/** Parse OSM XML and merge into `into` by element id. */
export function parseOsmXml(xml: string, into: OsmData = emptyData()): OsmData {
  const doc = parser.parse(xml);
  const osm = doc.osm ?? {};
  for (const n of osm.node ?? []) {
    if (n.visible === 'false' || n.lat == null) continue;
    const node: OsmNode = { id: String(n.id), lat: parseFloat(n.lat), lon: parseFloat(n.lon) };
    const t = tagsOf(n);
    if (t) node.tags = t;
    into.nodes.set(node.id, node);
  }
  for (const w of osm.way ?? []) {
    if (w.visible === 'false') continue;
    into.ways.set(String(w.id), { id: String(w.id), nodes: (w.nd ?? []).map((d: any) => String(d.ref)), tags: tagsOf(w) ?? {} });
  }
  for (const r of osm.relation ?? []) {
    if (r.visible === 'false') continue;
    into.relations.set(String(r.id), {
      id: String(r.id),
      members: (r.member ?? []).map((m: any) => ({ type: m.type, ref: String(m.ref), role: m.role ?? '' })),
      tags: tagsOf(r) ?? {},
    });
  }
  return into;
}

let lastRequest = 0;
export const fetchStats = { network: 0, cached: 0 };

async function httpGet(url: string): Promise<{ status: number; body: string }> {
  const wait = lastRequest + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastRequest = Date.now();
  fetchStats.network++;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/xml' }, signal: AbortSignal.timeout(120_000) });
    return { status: res.status, body: await res.text() };
  } catch (err) {
    // Fallback for Node builds without NODE_USE_ENV_PROXY support: curl honours the proxy env by itself.
    const { stdout } = await execFileP('curl', ['-sS', '--max-time', '120', '-A', USER_AGENT, '-w', '\n%{http_code}', url], { maxBuffer: 256 * 1024 * 1024 });
    const i = stdout.lastIndexOf('\n');
    return { status: parseInt(stdout.slice(i + 1), 10), body: stdout.slice(0, i) };
  }
}

async function getWithRetry(url: string): Promise<{ status: number; body: string }> {
  let last: { status: number; body: string } = { status: 0, body: '' };
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      last = await httpGet(url);
      if (last.status === 200 || last.status === 400 || last.status === 404 || last.status === 410) return last;
    } catch (err) {
      last = { status: 0, body: String(err) };
    }
    await new Promise(r => setTimeout(r, 3000 * (attempt + 1)));
  }
  return last;
}

function writeAtomic(file: string, body: string) {
  writeFileSync(file + '.tmp', body);
  renameSync(file + '.tmp', file);
}

const f4 = (v: number) => v.toFixed(4);

/** Split a bbox into tiles no larger than `step` degrees. */
export function tileBBox(b: BBox, step: number): BBox[] {
  const nx = Math.max(1, Math.ceil((b.maxLon - b.minLon) / step - 1e-9));
  const ny = Math.max(1, Math.ceil((b.maxLat - b.minLat) / step - 1e-9));
  const out: BBox[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    out.push({
      minLon: +f4(b.minLon + ((b.maxLon - b.minLon) * i) / nx), maxLon: +f4(b.minLon + ((b.maxLon - b.minLon) * (i + 1)) / nx),
      minLat: +f4(b.minLat + ((b.maxLat - b.minLat) * j) / ny), maxLat: +f4(b.minLat + ((b.maxLat - b.minLat) * (j + 1)) / ny),
    });
  }
  return out;
}

/** Fetch one tile (cached); on "too many nodes" (HTTP 400) split it into four. */
async function fetchTile(b: BBox, cacheDir: string, into: OsmData, depth = 0): Promise<void> {
  const key = `map_${f4(b.minLon)}_${f4(b.minLat)}_${f4(b.maxLon)}_${f4(b.maxLat)}`;
  const file = join(cacheDir, key + '.osm');
  const splitMarker = join(cacheDir, key + '.split');
  if (existsSync(file)) { fetchStats.cached++; parseOsmXml(readFileSync(file, 'utf8'), into); return; }
  if (!existsSync(splitMarker)) {
    const url = `${API}/map?bbox=${f4(b.minLon)},${f4(b.minLat)},${f4(b.maxLon)},${f4(b.maxLat)}`;
    const res = await getWithRetry(url);
    if (res.status === 200 && res.body.includes('<osm')) {
      writeAtomic(file, res.body);
      parseOsmXml(res.body, into);
      return;
    }
    if (res.status !== 400 || depth >= 3) throw new Error(`OSM map request failed (${res.status}) for ${url}: ${res.body.slice(0, 200)}`);
    writeFileSync(splitMarker, res.body.slice(0, 500));
  }
  const midLon = +f4((b.minLon + b.maxLon) / 2), midLat = +f4((b.minLat + b.maxLat) / 2);
  for (const sub of [
    { ...b, maxLon: midLon, maxLat: midLat }, { ...b, minLon: midLon, maxLat: midLat },
    { ...b, maxLon: midLon, minLat: midLat }, { ...b, minLon: midLon, minLat: midLat },
  ]) await fetchTile(sub, cacheDir, into, depth + 1);
}

export async function fetchBBox(b: BBox, cacheDir: string, step = 0.006, log: (s: string) => void = () => {}): Promise<OsmData> {
  mkdirSync(cacheDir, { recursive: true });
  const data = emptyData();
  const tiles = tileBBox(b, step);
  let i = 0;
  for (const t of tiles) {
    await fetchTile(t, cacheDir, data);
    log(`  tile ${++i}/${tiles.length} -> ${data.nodes.size} nodes, ${data.ways.size} ways, ${data.relations.size} relations`);
  }
  return data;
}

/** Fetch relation/<id>/full (cached) to complete multipolygons whose member ways lie outside the tiles. */
export async function fetchRelationFull(id: string, cacheDir: string, into: OsmData): Promise<boolean> {
  const file = join(cacheDir, `relation_${id}_full.osm`);
  const missing = join(cacheDir, `relation_${id}_full.missing`);
  if (existsSync(missing)) return false;
  if (existsSync(file)) { fetchStats.cached++; mergeKeepingExisting(parseOsmXml(readFileSync(file, 'utf8')), into); return true; }
  const res = await getWithRetry(`${API}/relation/${id}/full`);
  if (res.status === 200 && res.body.includes('<osm')) {
    writeAtomic(file, res.body);
    mergeKeepingExisting(parseOsmXml(res.body), into);
    return true;
  }
  writeFileSync(missing, `${res.status}\n${res.body.slice(0, 300)}`);
  return false;
}

function mergeKeepingExisting(src: OsmData, into: OsmData) {
  for (const [k, v] of src.nodes) if (!into.nodes.has(k)) into.nodes.set(k, v);
  for (const [k, v] of src.ways) if (!into.ways.has(k)) into.ways.set(k, v);
  for (const [k, v] of src.relations) if (!into.relations.has(k)) into.relations.set(k, v);
}
