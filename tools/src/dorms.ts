// Dorms pipeline: housing.ucla.edu (+ Wikipedia as a labelled secondary source) -> client/public/world/dorms.json.
//   npx tsx src/dorms.ts            fetch what is not cached yet (polite, 1 request / 1.1 s), then build
//   npx tsx src/dorms.ts --offline  build from data/raw/dorms only; fails on a cache miss
// Raw responses are cached under data/raw/dorms/ (pages), data/raw/dorms/img/ (images) and data/raw/dorms/osm/ (OSM tiles
// around the published off-campus addresses). The campus OSM tiles in data/raw/osm/ are only read, never refetched.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as cheerio from 'cheerio';
import sharp from 'sharp';
import type { Dorm, DormFile, DormRoomType, Zone } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { fetchBBox, type OsmData } from './osm-fetch.ts';
import {
  ALLOWED_HOSTS, APT_CODES, USER_AGENT, aptRoomType, cacheKeyForUrl, gradRoomType, hillRoomType, indexOsmTags, inZoneBBox, isAllowedUrl,
  norm, pageText, parseAptRateUnits, parseBuildingTable, parseGradRates, parseRatesIndex, parseUndergradApartments, rateBuildingsLine,
  toLatLon, validateDormFile, type AptUnit, type ListedBuilding, type RateGroupKind,
} from './dorms-lib.ts';
import {
  AREA_RULES, CURATED, FLOORPLAN_RULES, OMITTED, PHOTO_RULES, URLS, WIKI, WIKI_RAW,
  type CuratedDorm, type Evidence, type LocationRule, type PhotoRule,
} from './dorms-curated.ts';

const execFileP = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RAW = join(ROOT, 'data', 'raw', 'dorms');
const RAW_IMG = join(RAW, 'img');
const RAW_OSM = join(RAW, 'osm');
const CAMPUS_OSM = join(ROOT, 'data', 'raw', 'osm');
const OUT = join(ROOT, 'client', 'public', 'world', 'dorms.json');
const PHOTO_DIR = join(ROOT, 'client', 'public', 'photos', 'dorms');
const REPORT = join(ROOT, 'data', 'dorms-report.json');
const OFFLINE = process.argv.includes('--offline');
const IMG_BASE = 'https://housing.ucla.edu/sites/default/files/media/images/';
const MIN_INTERVAL_MS = 1100;

const stats = { network: 0, cached: 0 };
let lastRequest = 0;
const log = (s: string) => console.log(s);

async function cachedGet(url: string, dir = RAW): Promise<string> {
  if (!isAllowedUrl(url)) throw new Error(`host not allow-listed: ${url}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, cacheKeyForUrl(url));
  if (existsSync(file) && statSync(file).size > 0) { stats.cached++; return file; }
  if (OFFLINE) throw new Error(`--offline and not cached: ${url}`);
  const wait = lastRequest + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastRequest = Date.now();
  stats.network++;
  // curl honours the session proxy by itself; -L only ever lands on portal.housing.ucla.edu <-> housing.ucla.edu.
  const { stdout } = await execFileP('curl', ['-sS', '-L', '--max-time', '90', '-A', USER_AGENT, '-o', file + '.tmp', '-w', '%{http_code} %{url_effective}', url]);
  const [code, effective] = stdout.trim().split(' ');
  if (code !== '200' || !ALLOWED_HOSTS.includes(new URL(effective).hostname)) { rmSync(file + '.tmp', { force: true }); throw new Error(`GET ${url} -> HTTP ${code} (${effective})`); }
  renameSync(file + '.tmp', file);
  return file;
}
const pages = new Map<string, { html: string; text: string }>();
async function page(url: string): Promise<{ html: string; text: string }> {
  let p = pages.get(url);
  if (!p) {
    const html = readFileSync(await cachedGet(url), 'utf8');
    const text = url === WIKI_RAW ? norm(html.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '')) : pageText(html);
    pages.set(url, p = { html, text });
  }
  return p;
}
const publicUrl = (u: string) => (u === WIKI_RAW ? WIKI : u);

let evidenceChecks = 0;
async function check(e: Evidence, what: string): Promise<RegExpMatchArray> {
  const p = await page(e.url);
  const m = p.text.match(e.pattern) ?? p.html.match(e.pattern);
  if (!m) throw new Error(`evidence no longer found for ${what}: ${e.pattern} at ${e.url}`);
  evidenceChecks++;
  return m;
}

// ---------------------------------------------------------------- small parsers bound to page layout
function typePageAmenities(html: string): string[] {
  const $ = cheerio.load(html);
  const out: string[] = [];
  let on = false;
  $('main').find('h2, a').each((_, el) => {
    const t = norm($(el).text());
    if (el.tagName === 'h2') { on = !on && /^Building Amenities$/i.test(t) && out.length === 0; return; }
    if (on && t && !$(el).attr('href')) out.push(t);
  });
  return out;
}
function amenityMatrix(html: string): Map<string, string[]> {
  const $ = cheerio.load(html);
  const rows = $('main table').first().find('tr').map((_, tr) => [$(tr).find('td,th').map((_, c) => norm($(c).text())).get()]).get() as string[][];
  const out = new Map<string, string[]>();
  const head = rows[0] ?? [];
  const pretty = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/H ?& ?A/g, 'H&A').replace(/Central ?H&A/, 'Central heat & air').trim();
  for (const r of rows.slice(1)) {
    const label = pretty(r[0] ?? '');
    if (!label) continue;
    head.forEach((h, i) => {
      if (i === 0 || !h) return;
      const v = (r[i] ?? '').replace(/\*/g, '').trim();
      if (!v) return;
      const list = out.get(h) ?? [];
      list.push(/^x$/i.test(v) ? label : `${label}: ${pretty(v)}`);
      out.set(h, list);
    });
  }
  return out;
}
const sentenceAmenities = (text: string): string[] => {
  const out: string[] = [];
  for (const m of text.matchAll(/(?:Amenities|Common space|Community spaces) includes? ([^.]+)\./g))
    for (const part of m[1].split(/,\s*(?:and\s+)?|\s+and\s+(?=a\s)/)) { const t = norm(part.replace(/^and\s+/, '')); if (t) out.push(t[0].toUpperCase() + t.slice(1)); }
  return out;
};

// ---------------------------------------------------------------- OSM helpers
function osmCentroid(data: OsmData, ref: { type: 'node' | 'way'; id: string }): [number, number] | null {
  if (ref.type === 'node') { const n = data.nodes.get(ref.id); return n ? [n.lat, n.lon] : null; }
  const pts = (data.ways.get(ref.id)?.nodes ?? []).map(i => data.nodes.get(i)).filter(Boolean) as { lat: number; lon: number }[];
  if (!pts.length) return null;
  return [pts.reduce((s, n) => s + n.lat, 0) / pts.length, pts.reduce((s, n) => s + n.lon, 0) / pts.length];
}
function findAddressed(data: OsmData, street: RegExp, housenumber: RegExp): { ref: string; pos: [number, number] }[] {
  const out: { ref: string; pos: [number, number] }[] = [];
  const ok = (t?: Record<string, string>) => !!t && street.test(t['addr:street'] ?? '') && housenumber.test(t['addr:housenumber'] ?? '');
  for (const w of data.ways.values()) if (ok(w.tags)) { const pos = osmCentroid(data, { type: 'way', id: w.id }); if (pos) out.push({ ref: `way/${w.id}`, pos }); }
  for (const n of data.nodes.values()) if (ok(n.tags)) out.push({ ref: `node/${n.id}`, pos: [n.lat, n.lon] });
  return out.sort((a, b) => a.ref.localeCompare(b.ref));
}
async function resolveLocation(rule: LocationRule): Promise<{ lat: number; lon: number; approximate: boolean; note: string }> {
  const [minLon, minLat, maxLon, maxLat] = rule.bbox;
  const data = await fetchBBox({ minLon, minLat, maxLon, maxLat }, RAW_OSM, 0.01);
  const r6 = (v: number) => +v.toFixed(6);
  if (rule.kind === 'osm-addr') {
    const hit = findAddressed(data, rule.street, rule.housenumber)[0];
    if (!hit) throw new Error(`no OSM feature for ${rule.housenumber} ${rule.street}`);
    return { lat: r6(hit.pos[0]), lon: r6(hit.pos[1]), approximate: false, note: `${rule.note} (${hit.ref})` };
  }
  if (rule.kind === 'osm-named') {
    const w = [...data.ways.values()].find(w => w.tags.name === rule.name);
    const pos = w && osmCentroid(data, { type: 'way', id: w.id });
    if (!pos) throw new Error(`no OSM way named ${rule.name}`);
    return { lat: r6(pos[0]), lon: r6(pos[1]), approximate: false, note: `${rule.note} (way/${w!.id})` };
  }
  if (rule.kind === 'interpolate') {
    const a = findAddressed(data, rule.street, new RegExp(`^${rule.a}$`))[0], b = findAddressed(data, rule.street, new RegExp(`^${rule.b}$`))[0];
    if (!a || !b) throw new Error(`interpolation anchors ${rule.a}/${rule.b} ${rule.street} not found`);
    const t = (rule.target - rule.a) / (rule.b - rule.a);
    return { lat: r6(a.pos[0] + t * (b.pos[0] - a.pos[0])), lon: r6(a.pos[1] + t * (b.pos[1] - a.pos[1])), approximate: true, note: `${rule.note} (anchors ${a.ref}, ${b.ref})` };
  }
  const area = [...data.ways.values()].find(w => w.tags.name === rule.nearName);
  const c = area && osmCentroid(data, { type: 'way', id: area.id });
  if (!c) throw new Error(`no OSM way named ${rule.nearName}`);
  let best: [number, number] | null = null, bd = Infinity;
  for (const w of data.ways.values()) {
    if (!w.tags.highway || w.tags.name !== rule.street) continue;
    for (const id of w.nodes) { const n = data.nodes.get(id); if (!n) continue; const d = Math.hypot((n.lat - c[0]) * 110540, (n.lon - c[1]) * 92200); if (d < bd) { bd = d; best = [n.lat, n.lon]; } }
  }
  if (!best) throw new Error(`no highway named ${rule.street} in the tile`);
  return { lat: r6(best[0]), lon: r6(best[1]), approximate: true, note: rule.note };
}

// ---------------------------------------------------------------- images
async function convertImage(rule: PhotoRule, outName: string): Promise<{ rel: string; bytes: number } | null> {
  const p = await page(rule.page);
  const file = decodeURIComponent(rule.img);
  if (!(p.html.includes(rule.img) || p.html.includes(file)) || !p.html.includes(`alt="${rule.alt}"`)) throw new Error(`image ${rule.img} / alt "${rule.alt}" no longer on ${rule.page}`);
  let src: string;
  try { src = await cachedGet(IMG_BASE + rule.img, RAW_IMG); } catch (err) { log(`  ! image not downloadable: ${rule.img} (${(err as Error).message})`); return null; }
  const meta = await sharp(src).metadata();
  if ((meta.width ?? 0) < 400) { log(`  ! image too small, skipped: ${rule.img} (${meta.width}px)`); return null; }
  mkdirSync(PHOTO_DIR, { recursive: true });
  const buf = await sharp(src, { animated: false }).rotate().resize({ width: 1280, withoutEnlargement: true }).webp({ quality: 70 }).toBuffer();
  writeFileSync(join(PHOTO_DIR, outName), buf);
  return { rel: `photos/dorms/${outName}`, bytes: buf.length };
}

// ---------------------------------------------------------------- main
async function main() {
  log(`dorms: ${OFFLINE ? 'offline build' : 'build (cached, polite)'}`);
  const warnings: string[] = [];

  // 1. authoritative lists ------------------------------------------------------------------
  const och = parseBuildingTable((await page(URLS.och)).html);
  const owned = parseBuildingTable((await page(URLS.owned)).html);
  const ugApts = parseUndergradApartments((await page(URLS.ugApts)).html);
  const gradListNames = (() => {
    const $ = cheerio.load(pages.get(URLS.gradList)?.html ?? '');
    return $('main a').map((_, a) => norm($(a).text())).get().filter(t => /apartment|avenue|mentone|boulevard|barry|hilgard/i.test(t) && !/single graduate|students/i.test(t));
  });
  await page(URLS.gradList);
  const gradList = [...new Set(gradListNames())];
  const cb = (await page(URLS.campusBuildings)).text.match(/Classic Halls\s*-\s*(.*?)\s*Deluxe Halls\s*-\s*(.*?)\s*Plazas\s*-\s*(.*?)\s*Suites\s*-\s*(.*)$/);
  if (!cb) throw new Error(`${URLS.campusBuildings}: building-type list not found`);
  const campusTypes = { 'classic-hall': cb[1], 'deluxe-hall': cb[2], plaza: cb[3], suite: cb[4] };
  const TYPE_KEYS = { 'classic-hall': /Dykstra|Hedrick|Rieber|Sproul/, 'deluxe-hall': /Gardenia|Holly|Cove|Landing|Olympic|Centennial/,
    plaza: /De Neve|Sunset Village|Rieber Terrace|Rieber Vista|Hedrick Summit/, suite: /Hitch|Saxon/ } as const;
  log(`  lists: OCH-Buildings ${och.length} rows, university-owned-housing ${owned.length} rows, undergraduate apartments ${ugApts.length}, single-graduate complexes ${gradList.length}`);
  if (och.some(r => !/on campus/i.test(r.category))) throw new Error('OCH-Buildings contains a row that is not "on campus"');

  const rowsFor = (c: CuratedDorm) => [...och, ...owned].filter(r => c.listNames.test(r.building));
  for (const r of [...och, ...owned]) if (!CURATED.some(c => c.listNames.test(r.building))) throw new Error(`listed building has no curated entry: "${r.building}" (${r.address})`);
  for (const a of ugApts) if (!CURATED.some(c => c.aptName?.test(a.name))) throw new Error(`undergraduate apartment has no curated entry: "${a.name}"`);
  for (const g of gradList) if (!CURATED.some(c => c.gradListName?.test(g)) && !OMITTED.some(o => o.listName.test(g))) throw new Error(`graduate complex has no curated entry: "${g}"`);

  // 2. room types ---------------------------------------------------------------------------
  const idx = parseRatesIndex((await page(URLS.ratesIndex)).html);
  if (idx.groups.length !== 5 || idx.apartmentRateLinks.length < 5) throw new Error(`rates index layout changed: ${idx.groups.length} groups, ${idx.apartmentRateLinks.length} apartment links`);
  const rateLines = new Map<string, string>();
  for (const g of idx.groups) for (const r of g.rooms) rateLines.set(r.url, rateBuildingsLine((await page(r.url)).text));
  const aptUnits: { unit: AptUnit; url: string }[] = [];
  for (const l of idx.apartmentRateLinks) for (const unit of parseAptRateUnits((await page(l.url)).html)) aptUnits.push({ unit, url: l.url });
  for (const { unit, url } of aptUnits) if (!unit.codes.length) warnings.push(`apartment rate column without a building code: "${unit.label}" (${url})`);
  const gradTables = parseGradRates((await page(URLS.gradRates)).html);
  for (const t of gradTables) if (!CURATED.some(c => c.gradTable?.test(t.title)) && !OMITTED.some(o => o.listName.test(t.title))) throw new Error(`graduate rate table has no curated entry: "${t.title}"`);
  const discrepancies: string[] = [];

  const kindsFor = (c: CuratedDorm): RateGroupKind[] =>
    c.housingType === 'classic-hall' ? ['classic'] : c.housingType === 'deluxe-hall' ? ['deluxe'] : c.housingType === 'suite' ? ['shared-bath']
      : c.onlyBath === 'shared' ? ['shared-bath'] : c.onlyBath === 'private' ? ['private-bath'] : ['shared-bath', 'private-bath', 'single-pod'];

  async function roomTypesFor(c: CuratedDorm, sources: Set<string>): Promise<DormRoomType[]> {
    const out: DormRoomType[] = [];
    const push = (rt: DormRoomType) => { if (!out.some(o => o.id === rt.id)) out.push(rt); };
    if (c.rateKey) {
      for (const g of idx.groups.filter(g => kindsFor(c).includes(g.kind))) {
        const named = g.rooms.filter(r => c.rateKey!.test(rateLines.get(r.url) ?? ''));
        if (named.length) for (const r of named) { push(hillRoomType(g.kind, r.occupancy, c.housingType, g.heading, r.url)); sources.add(r.url); }
        else if (c.rateKey.test(g.buildings)) {
          discrepancies.push(`${c.name}: the rates index lists it under "${g.heading}" (${g.buildings}) but none of that group's individual rate pages name it (${g.rooms.map(r => rateLines.get(r.url)).join(' | ')})`);
          for (const r of g.rooms) {
            const rt = hillRoomType(g.kind, r.occupancy, c.housingType, g.heading, URLS.ratesIndex);
            rt.notes = `${rt.notes ?? ''} Listed for this building on the 2026-27 rates index; the individual rate page does not name it.`.trim();
            push(rt);
          }
        }
        if (c.onlyBath) await check(c.onlyBathEvidence!, `${c.id} bath split`);
      }
      sources.add(URLS.ratesIndex);
    }
    if (c.aptCode) {
      for (const { unit, url } of aptUnits.filter(u => u.unit.codes.includes(c.aptCode!))) { push(aptRoomType(unit, url)); sources.add(url); }
      sources.add(URLS.ratesIndex);
    }
    if (c.gradTable) {
      const multi = gradTables.filter(t => c.gradTable!.test(t.title));
      for (const t of multi) for (const u of t.units) push(gradRoomType(u, URLS.gradRates, multi.length > 1 ? t.title.split(' ')[0] : ''));
      sources.add(URLS.gradRates);
    }
    if (c.id === 'weyburn-terrace-paseo') {
      await check({ url: URLS.gradTours, pattern: /Paseo, built in Phase II, consist of studio apartments only[\s\S]*Studio - One Person \(Paseo\)/ }, 'paseo studios');
      push({ id: 'studio', label: 'Studio - One Person (Paseo)', occupancy: 1, occupancyScope: 'unit', bath: 'private', layout: 'apartment', kitchen: true, livingRoom: false,
        floorPlans: [], photos: [], sourceUrl: URLS.gradTours, notes: 'Furnished studio apartment with full kitchen; from the single-graduate virtual tour list.' });
      sources.add(URLS.gradTours);
    }
    if (c.id === 'university-village') {
      await check({ url: URLS.universityVillage, pattern: /Units consist of unfurnished one-, two- and three-bedrooms/ }, 'university village unit mix');
      for (const [id, label, bedrooms] of [['one-bedroom', 'One-bedroom (family housing)', 1], ['three-bedroom-two-bath', 'Three-bedroom/two bath (family housing)', 3]] as const)
        push({ id, label, occupancy: bedrooms, occupancyScope: 'unit', bath: 'private', layout: 'apartment', bedrooms, kitchen: true, livingRoom: true, floorPlans: [], photos: [],
          sourceUrl: URLS.universityVillage, unverified: true, notes: 'Unfurnished family apartment. Occupancy is not published (family housing); the occupancy value is a placeholder of one resident per bedroom.' });
    }
    if (!out.length && c.housingType === 'apartment' && c.aptName) {
      await check({ url: URLS.ugApts, pattern: /All undergraduate apartments come fully furnished and have a shared kitchen and living room/ }, 'undergraduate apartment layout');
      out.push({ id: 'apartment', label: 'Furnished apartment (unit mix not published)', occupancy: 2, occupancyScope: 'bedroom', bath: 'shared', layout: 'apartment', kitchen: true, livingRoom: true,
        floorPlans: [], photos: [], sourceUrl: URLS.ugApts, unverified: true,
        notes: 'UCLA Housing publishes no bedroom/occupancy mix for this building in the 2026-27 rates; only "fully furnished ... shared kitchen and living room" is stated. Occupancy 2 per bedroom is a placeholder.' });
    }
    for (const rt of out) for (const rule of AREA_RULES) {
      if (!rule.dorm.test(c.id) || !rule.roomType.test(rt.id)) continue;
      const m = await check(rule.evidence, `${c.id}/${rt.id} area`);
      const n = (s: string) => parseInt(s.replace(/,/g, ''), 10);
      if (m[2]) rt.areaSqFtRange = [n(m[1]), n(m[2])]; else rt.areaSqFt = n(m[1]);
      sources.add(rule.evidence.url);
    }
    return out;
  }

  // 3. zone + raw OSM ------------------------------------------------------------------------
  const zone = JSON.parse(readFileSync(join(ROOT, 'client', 'public', 'world', 'ucla.json'), 'utf8')) as Zone;
  const zoneById = new Map(zone.buildings.map(b => [b.id, b]));
  const rawTags = new Map<string, Record<string, string>>();
  if (existsSync(CAMPUS_OSM)) for (const f of readdirSync(CAMPUS_OSM).filter(f => /^map_-118\.4.*\.osm$/.test(f))) indexOsmTags(readFileSync(join(CAMPUS_OSM, f), 'utf8'), rawTags);
  if (!rawTags.size) warnings.push('data/raw/osm is empty: OSM tag evidence (addr/parcel tags) was NOT re-verified in this run');

  // 4. amenities -------------------------------------------------------------------------------
  const typeUrl = { 'classic-hall': URLS.classic, 'deluxe-hall': URLS.deluxe, plaza: URLS.plaza, suite: URLS.suites } as const;
  const typeAmenities = new Map<string, string[]>();
  for (const [k, u] of Object.entries(typeUrl)) typeAmenities.set(k, typePageAmenities((await page(u)).html));
  const ugMatrix = amenityMatrix((await page(URLS.ugAptAmenities)).html);
  const gradMatrix = amenityMatrix((await page(URLS.gradAmenities)).html);

  // 5. assemble --------------------------------------------------------------------------------
  const dorms: Dorm[] = [];
  const osmReport: Record<string, unknown>[] = [];
  for (const c of CURATED) {
    const sources = new Set<string>();
    const rows: ListedBuilding[] = rowsFor(c);
    if (och.some(r => c.listNames.test(r.building))) sources.add(URLS.och);
    if (owned.some(r => c.listNames.test(r.building))) sources.add(URLS.owned);
    const apt = c.aptName ? ugApts.find(a => c.aptName!.test(a.name)) : undefined;
    if (apt) sources.add(URLS.ugApts);
    const inGradList = c.gradListName ? gradList.some(g => c.gradListName!.test(g)) : false;
    if (inGradList) sources.add(URLS.gradList);
    if (!rows.length && !apt && !inGradList) throw new Error(`${c.id}: no longer listed on any UCLA Housing list page`);
    if (c.onHill !== och.some(r => c.listNames.test(r.building))) throw new Error(`${c.id}: onHill disagrees with the OCH-Buildings table`);
    if (c.housingType !== 'apartment') {
      sources.add(typeUrl[c.housingType]); sources.add(URLS.campusBuildings);
      // housingType must be exactly how UCLA Housing classifies the building on /campus-buildings
      const key = `${c.complex ?? ''} ${c.name}`.match(TYPE_KEYS[c.housingType])?.[0];
      if (!key || !campusTypes[c.housingType].includes(key)) throw new Error(`${c.id}: "${key}" is not listed under ${c.housingType} on ${URLS.campusBuildings} (${campusTypes[c.housingType]})`);
    }

    const roomTypes = await roomTypesFor(c, sources);
    if (!roomTypes.length) throw new Error(`${c.id}: no room types could be derived`);

    // amenities
    let amenities: string[] = [];
    if (c.housingType !== 'apartment') amenities = [...(typeAmenities.get(c.housingType) ?? [])];
    else if (c.aptCode && ugMatrix.has(c.aptCode)) { amenities = [...ugMatrix.get(c.aptCode)!]; sources.add(URLS.ugAptAmenities); }
    if (c.gradAmenityCol) { const col = [...gradMatrix.keys()].find(k => c.gradAmenityCol!.test(k)); if (col) { amenities.push(...gradMatrix.get(col)!.filter(a => !amenities.includes(a))); sources.add(URLS.gradAmenities); } }
    if (apt) for (const a of sentenceAmenities(apt.text)) if (!amenities.some(x => x.toLowerCase() === a.toLowerCase())) amenities.push(a);

    // OSM match / location
    let osmBuildingIds: string[] = [], primary: string | undefined, location: { lat: number; lon: number };
    let locationApproximate: boolean | undefined, locationNote: string | undefined, height: number | undefined;
    if (c.osm) {
      for (const part of c.osm.parts) {
        const b = zoneById.get(part.id);
        if (!b) throw new Error(`${c.id}: OSM building ${part.id} is not in ucla.json`);
        if (part.name && b.name !== part.name) throw new Error(`${c.id}: ${part.id} is named "${b.name}" in ucla.json, expected "${part.name}"`);
        if (part.tag && rawTags.size) {
          const v = rawTags.get(part.id.replace(/#\d+$/, ''))?.[part.tag[0]];
          if (v == null || !part.tag[1].test(v)) throw new Error(`${c.id}: raw OSM tag ${part.tag[0]}=${v} on ${part.id} does not match ${part.tag[1]}`);
        }
      }
      osmBuildingIds = c.osm.parts.map(p => p.id);
      primary = c.osm.primary ?? osmBuildingIds[0];
      const names = new Set(c.osm.parts.map(p => p.name).filter(Boolean) as string[]);
      // same-named footprints that are not claimed by anybody would be a silent miss
      for (const n of names) for (const b of zone.buildings) if (b.name === n && !CURATED.some(o => o.osm?.parts.some(p => p.id === b.id)))
        warnings.push(`${c.id}: zone building ${b.id} is also named "${n}" but is not claimed by any dorm`);
      const pb = zoneById.get(primary)!;
      height = pb.height;
      location = toLatLon(pb.centroid[0], pb.centroid[1]);
      osmReport.push({ dorm: c.id, osmBuildingIds, primary, confidence: c.osm.confidence, method: c.osm.method, tagEvidenceVerified: rawTags.size > 0 });
    } else {
      const loc = await resolveLocation(c.locationRule!);
      location = { lat: loc.lat, lon: loc.lon }; locationApproximate = loc.approximate || undefined; locationNote = loc.note;
      osmReport.push({ dorm: c.id, osmBuildingIds: [], offZone: true, location, approximate: loc.approximate, method: loc.note });
    }
    const inZone = inZoneBBox(location.lat, location.lon);
    if (inZone !== !!c.osm) throw new Error(`${c.id}: zone membership (${inZone}) contradicts the curated OSM rule`);

    // floors
    let floors: number, floorsSource: Dorm['floorsSource'], floorsNote: string | undefined;
    if (c.floors && c.floors.value > 0) {
      ({ value: floors, source: floorsSource, note: floorsNote } = c.floors);
      if (c.floors.evidence) { await check(c.floors.evidence, `${c.id} floors`); sources.add(publicUrl(c.floors.evidence.url)); }
      if (c.floors.osmTag && rawTags.size && rawTags.get(c.floors.osmTag[0])?.[c.floors.osmTag[1]] !== String(floors)) throw new Error(`${c.id}: OSM ${c.floors.osmTag.join(' ')} is no longer ${floors}`);
    } else if (apt?.stories) { floors = apt.stories; floorsSource = 'ucla-housing'; floorsNote = `"${apt.stories} story" on the undergraduate apartments page.`; }
    else if (height != null) { floors = Math.max(1, Math.round(height / 3.8)); floorsSource = 'estimate'; floorsNote = `${c.floors?.note ?? 'Not published.'} Height used: ${height} m.`; }
    else { floors = 1; floorsSource = 'estimate'; floorsNote = 'Floor count is not published on any allowed source and the building is outside the zone; 1 is a placeholder, not an estimate of the real building.'; }

    // dining / facts
    for (const d of [...(c.dining ?? []), ...(c.diningNearby ?? [])]) { await check(d.evidence, `${c.id} dining ${d.name}`); sources.add(publicUrl(d.evidence.url)); }
    if (c.yearOpened) { await check(c.yearOpened.evidence, `${c.id} yearOpened`); sources.add(publicUrl(c.yearOpened.evidence.url)); }
    if (c.capacity) { await check(c.capacity.evidence, `${c.id} capacity`); sources.add(publicUrl(c.capacity.evidence.url)); }
    if (c.addressEvidence) { await check(c.addressEvidence, `${c.id} address`); sources.add(c.addressEvidence.url); }
    for (const u of c.extraSources ?? []) { await page(u === WIKI ? WIKI_RAW : u); sources.add(u); }

    const address = c.address ?? (rows.length ? [...new Set(rows.map(r => r.address))].join('; ') : apt?.address ? `${apt.address}, Los Angeles 90024` : undefined);
    if (apt?.address && rows.length && !rows.some(r => r.address.startsWith(apt.address!))) warnings.push(`${c.id}: address differs between pages: "${apt.address}" vs "${rows[0].address}"`);
    const notes = [c.notes, c.capacity?.note].filter(Boolean).join(' ') || undefined;
    const dorm: Dorm = {
      id: c.id, name: c.name, ...(c.shortName ? { shortName: c.shortName } : {}), ...(c.complex ? { complex: c.complex } : {}),
      housingType: c.housingType, population: c.population, onHill: c.onHill, roomTypes,
      floors, floorsSource, ...(floorsNote ? { floorsNote } : {}),
      dining: (c.dining ?? []).map(d => d.name), ...(c.diningNearby?.length ? { diningNearby: c.diningNearby.map(d => d.name) } : {}),
      amenities,
      ...(c.capacity ? { capacity: c.capacity.value } : {}), ...(c.yearOpened ? { yearOpened: c.yearOpened.value } : {}),
      ...(address ? { address } : {}), ...(apt ? { description: apt.text } : {}),
      photos: [], sourceUrls: [...sources].map(publicUrl).filter((u, i, a) => a.indexOf(u) === i),
      inZone, osmBuildingIds, ...(primary ? { primaryOsmBuildingId: primary } : {}), location,
      ...(locationApproximate ? { locationApproximate } : {}), ...(locationNote ? { locationNote } : {}),
      ...(c.osm ? { osmMatch: { method: c.osm.method, confidence: c.osm.confidence } } : {}),
      ...(notes ? { notes } : {}),
    };
    dorms.push(dorm);
  }

  // 6. photos + floor plans ----------------------------------------------------------------------
  const produced = new Set<string>();
  let photoBytes = 0;
  const byId = new Map(dorms.map(d => [d.id, d]));
  for (const rule of PHOTO_RULES) for (const id of rule.dorms) {
    const d = byId.get(id); if (!d) throw new Error(`photo rule for unknown dorm ${id}`);
    if (d.photos.length >= 3) continue;
    const name = `${id}-building-${d.photos.length + 1}.webp`;
    const r = await convertImage(rule, name);
    if (r) { d.photos.push(r.rel); produced.add(name); photoBytes += r.bytes; if (!d.sourceUrls.includes(rule.page)) d.sourceUrls.push(rule.page); }
  }
  for (const rule of FLOORPLAN_RULES) for (const id of rule.dorms) {
    const d = byId.get(id)!;
    const name = `${id}-floorplan-${(d.floorPlans?.length ?? 0) + 1}.webp`;
    const r = await convertImage(rule, name);
    if (r) { (d.floorPlans ??= []).push(r.rel); produced.add(name); photoBytes += r.bytes; if (!d.sourceUrls.includes(rule.page)) d.sourceUrls.push(rule.page); }
  }
  if (existsSync(PHOTO_DIR)) for (const f of readdirSync(PHOTO_DIR)) if (f.endsWith('.webp') && !produced.has(f)) rmSync(join(PHOTO_DIR, f));

  // 7. write ---------------------------------------------------------------------------------------
  const file: DormFile = {
    generatedAt: new Date().toISOString(),
    sources: [URLS.och, URLS.owned, URLS.campusBuildings, URLS.classic, URLS.deluxe, URLS.plaza, URLS.suites, URLS.ratesIndex, URLS.ugApts, URLS.ugAptAmenities,
      URLS.gradList, URLS.gradRates, URLS.gradAmenities, WIKI, 'https://api.openstreetmap.org/api/0.6/map'],
    dorms,
  };
  const problems = validateDormFile(file, { zoneBuildingIds: new Set(zoneById.keys()) });
  if (problems.length) throw new Error(`dorms.json failed validation:\n  ${problems.join('\n  ')}`);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileAtomic(OUT, JSON.stringify(file, null, 1) + '\n');

  const count = <T extends string>(xs: T[]) => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {} as Record<string, number>);
  const report = {
    generatedAt: file.generatedAt,
    lists: { ochBuildings: och.map(r => r.building), universityOwnedHousingRows: owned.length, undergraduateApartments: ugApts.map(a => a.name), singleGraduateComplexes: gradList },
    totals: {
      dorms: dorms.length, onHill: dorms.filter(d => d.onHill).length, inZone: dorms.filter(d => d.inZone).length, offZone: dorms.filter(d => !d.inZone).length,
      byHousingType: count(dorms.map(d => d.housingType)), byPopulation: count(dorms.map(d => d.population)),
      floorsSource: count(dorms.map(d => d.floorsSource)), floorsPlaceholder: dorms.filter(d => !d.inZone && d.floorsSource === 'estimate').map(d => d.id),
      roomTypes: dorms.reduce((s, d) => s + d.roomTypes.length, 0), unverifiedRoomTypes: dorms.flatMap(d => d.roomTypes.filter(r => r.unverified).map(r => `${d.id}/${r.id}`)),
      osmBuildingsClaimed: dorms.reduce((s, d) => s + d.osmBuildingIds.length, 0), osmConfidence: count(dorms.filter(d => d.osmMatch).map(d => d.osmMatch!.confidence)),
      withDining: dorms.filter(d => d.dining.length).map(d => `${d.id}: ${d.dining.join(', ')}`),
      withYearOpened: dorms.filter(d => d.yearOpened).length, withCapacity: dorms.filter(d => d.capacity).length,
      locationApproximate: dorms.filter(d => d.locationApproximate).map(d => d.id),
    },
    published: {
      dormsWithFloorPlans: dorms.filter(d => d.floorPlans?.length || d.roomTypes.some(r => r.floorPlans.length)).map(d => d.id),
      roomTypesWithDimensionsFt: dorms.flatMap(d => d.roomTypes.filter(r => r.dimensionsFt).map(r => `${d.id}/${r.id}`)),
      roomTypesWithArea: dorms.flatMap(d => d.roomTypes.filter(r => r.areaSqFt || r.areaSqFtRange).map(r => `${d.id}/${r.id}`)),
      dormsWithBuildingPhotos: dorms.filter(d => d.photos.length).map(d => `${d.id} (${d.photos.length})`),
      roomTypesWithPhotos: dorms.flatMap(d => d.roomTypes.filter(r => r.photos.length).map(r => `${d.id}/${r.id}`)),
      photoFiles: produced.size, photoBytes,
      notes: [
        'UCLA Housing publishes room interiors of the on-campus halls only as embedded Matterport 3D tours (my.matterport.com) and floor plans only via box.com / seetheproperty.com / www.housing.ucla.edu/maps, none of which is an allowed host: no per-room photos, floor plans or room dimensions could be captured for on-campus rooms.',
        'Room dimensions (width x length) are not stated on any fetched UCLA Housing page; only unit areas for some graduate/family apartments are.',
      ],
    },
    omitted: OMITTED.map(o => ({ name: o.name, url: o.url, reason: o.reason })),
    discrepancies, warnings, osm: osmReport,
    evidenceChecks, requests: { ...stats },
  };
  writeFileSync(REPORT, JSON.stringify(report, null, 1) + '\n');
  log(`  ${dorms.length} dorms (${JSON.stringify(report.totals.byHousingType)}), ${report.totals.roomTypes} room types, ${produced.size} images (${(photoBytes / 1024).toFixed(0)} KB)`);
  log(`  evidence checks ${evidenceChecks}, network ${stats.network}, cached ${stats.cached}, warnings ${warnings.length}, discrepancies ${discrepancies.length}`);
  for (const w of warnings) log(`  ! ${w}`);
  log(`  wrote ${OUT}\n  wrote ${REPORT}`);
}

main().catch(err => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
