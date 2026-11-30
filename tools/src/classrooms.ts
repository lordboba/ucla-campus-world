// Classroom pipeline: scrape (cached) -> merge -> photos -> match to OSM buildings -> world/classrooms.json
//
//   npm run classrooms           full run; every HTTP response is cached under data/raw/, so reruns are offline
//   npm run classrooms:match     only re-run the OSM building matching on the existing classrooms.json
//   flags: --refresh (ignore page cache)  --no-photos (skip photo download/conversion)
//
// Sources (public pages):
//   1. registrar general assignment classroom inventory (room, capacity, type)
//   2. registrar building list (abbreviation -> name)
//   3. Schedule of Classes ClassroomGridSearch (entity-encoded JSON list of every schedulable room)
//   4. dts.ucla.edu classroom pages (photo, capacity, equipment)
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import sharp from 'sharp';
import type { Classroom, ClassroomFile, Zone } from '../../shared/types.ts';
import {
  CODE_MERGE, EXTRA_BUILDING_NAMES, SKIP_CODES, cleanBuildingName, createBuildingMatcher, deriveFloor,
  extractOptionsJson, makeClassroomId, normalizeName, parseDtsSlug, parseGaRoomName, parseGridEntry,
  type IndexBuilding,
} from './classrooms-lib.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RAW = path.join(ROOT, 'data/raw');
const PAGES = path.join(RAW, 'pages');
const DTS_DIR = path.join(RAW, 'dts');
const PHOTO_RAW = path.join(RAW, 'photos');
const PHOTO_OUT = path.join(ROOT, 'client/public/photos');
const OUT_FILE = path.join(ROOT, 'client/public/world/classrooms.json');
const INDEX_FILE = path.join(ROOT, 'data/buildings-index.json');
const REPORT_FILE = path.join(ROOT, 'data/classrooms-report.json');
const ZONE_FILE = path.join(ROOT, 'client/public/world/ucla.json');

const UA = 'campus-map-builder/0.1';
const SRC_GA = 'https://registrar.ucla.edu/faculty-staff/classrooms-and-scheduling/general-assignment-classroom-inventory';
const SRC_BUILDINGS = 'https://registrar.ucla.edu/faculty-staff/classrooms-and-scheduling/building-list';
const SRC_GRID = 'https://sa.ucla.edu/RO/Public/SOC/Search/ClassroomGridSearch';
const SRC_DTS = 'https://dts.ucla.edu/classroom-search';
const DTS_ORIGIN = 'https://dts.ucla.edu';

const MAX_PHOTOS = 4;
const PHOTO_WIDTH = 960;
const PHOTO_QUALITY = 72;
const MIN_INTERVAL_MS = 600; // < 2 requests / second

const args = new Set(process.argv.slice(2));
const REFRESH = args.has('--refresh');
const MATCH_ONLY = args.has('--match-only');
const NO_PHOTOS = args.has('--no-photos');

let lastRequest = 0;
let networkRequests = 0;
async function politeFetch(url: string): Promise<Response> {
  const wait = lastRequest + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    lastRequest = Date.now();
    networkRequests++;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(60_000) });
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw new Error(`fetch failed for ${url}: ${String(lastErr)}`);
}

async function cachedText(url: string, file: string): Promise<string> {
  if (!REFRESH && existsSync(file)) return readFile(file, 'utf8');
  const res = await politeFetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  return text;
}

/** Download a binary once; a failed download is remembered with a ".missing" marker. */
async function cachedBinary(url: string, file: string): Promise<Buffer | null> {
  if (existsSync(file)) return readFile(file);
  if (existsSync(file + '.missing')) return null;
  await mkdir(path.dirname(file), { recursive: true });
  try {
    const res = await politeFetch(url);
    if (!res.ok) {
      await writeFile(file + '.missing', `HTTP ${res.status} ${url}\n`);
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await writeFile(file, buf);
    return buf;
  } catch (err) {
    console.warn(`  photo download failed: ${url}: ${String(err)}`);
    return null;
  }
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- source parsers

function parseBuildingList(html: string): Map<string, string> {
  const $ = cheerio.load(html);
  const out = new Map<string, string>();
  $('table tbody tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 2) return;
    const code = clean($(tds[0]).text()).toUpperCase();
    const name = clean($(tds[1]).text());
    if (code && name) out.set(code, name);
  });
  return out;
}

interface GaRow { cell: string; capacity?: number; type?: string; }
function parseGaInventory(html: string): GaRow[] {
  const $ = cheerio.load(html);
  const rows: GaRow[] = [];
  $('table tbody tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 3) return;
    const cap = parseInt(clean($(tds[1]).text()).replace(/,/g, ''), 10);
    rows.push({ cell: clean($(tds[0]).text()), capacity: Number.isFinite(cap) ? cap : undefined, type: clean($(tds[2]).text()) || undefined });
  });
  return rows;
}

interface DtsListing { slug: string; title: string; capacity?: number; thumb?: string; features: Map<string, string>; flags: string[]; }
function parseDtsListing(html: string): DtsListing[] {
  const $ = cheerio.load(html);
  const out: DtsListing[] = [];
  const seen = new Set<string>();
  $('.views-row').each((_, row) => {
    const a = $(row).find('a[href^="/classroom/"]').first();
    const href = a.attr('href');
    if (!href) return;
    const slug = href.replace(/^\/classroom\//, '').replace(/[/?#].*$/, '');
    if (!slug || seen.has(slug)) return;
    seen.add(slug);
    const features = new Map<string, string>();
    const cap = parseInt(clean($(row).find('.views-field-field-capacity .field-content').text()), 10);
    const seating = clean($(row).find('.views-field-field-room-type .field-content').text()).replace(/^Room Type:\s*/i, '');
    if (seating) features.set('Seating', seating);
    const av = clean($(row).find('.views-field-field-av-display .field-content').text());
    if (av) features.set('AV Display', av);
    const src = clean($(row).find('.views-field-field-av-source-options .field-content').text());
    if (src) features.set('Source Options', src);
    const flags = $(row).find('p.fa-check-mark').map((__, p) => clean($(p).text())).get().filter(Boolean);
    out.push({
      slug, title: clean(a.text()), capacity: Number.isFinite(cap) ? cap : undefined,
      thumb: $(row).find('.views-field-field-classroom-photo img').attr('src'), features, flags,
    });
  });
  // links that are not inside a views-row (defensive)
  $('a[href^="/classroom/"]').each((_, a) => {
    const slug = ($(a).attr('href') ?? '').replace(/^\/classroom\//, '').replace(/[/?#].*$/, '');
    if (slug && !seen.has(slug)) { seen.add(slug); out.push({ slug, title: clean($(a).text()), features: new Map(), flags: [] }); }
  });
  return out;
}

interface DtsDetail { capacity?: number; rows: [string, string][]; photos: string[]; }
function isRoomPhoto(src: string): boolean {
  const p = src.split('?')[0].toLowerCase();
  if (!/\.(jpe?g|png|webp|gif)$/.test(p)) return false;       // drops svg logos / icons
  if (/\/(themes|modules|profiles|core)\//.test(p)) return false; // site chrome
  if (/logo|icon|favicon|sprite/.test(path.basename(p))) return false;
  return true;
}
function parseDtsDetail(html: string): DtsDetail {
  const $ = cheerio.load(html);
  const art = $('article.node--type-classroom').first();
  const scope = art.length ? art : $('main');
  const rows: [string, string][] = [];
  let capacity: number | undefined;
  scope.find('table tr').each((_, tr) => {
    const k = clean($(tr).find('th').first().text()).replace(/:$/, '');
    const v = clean($(tr).find('td').first().text());
    if (!k || !v) return;
    if (/^capacity$/i.test(k)) { const n = parseInt(v.replace(/,/g, ''), 10); if (Number.isFinite(n)) capacity = n; return; }
    rows.push([k, v]);
  });
  const photos: string[] = [];
  scope.find('img').each((_, img) => {
    const src = $(img).attr('src') ?? $(img).attr('data-src');
    if (!src || !isRoomPhoto(src)) return;
    const abs = new URL(src, DTS_ORIGIN).toString();
    if (!photos.includes(abs)) photos.push(abs);
  });
  return { capacity, rows, photos };
}

/** Drupal image-style thumbnail -> original upload. */
function originalFromThumb(src: string): string {
  return new URL(src.replace(/\/styles\/[^/]+\/public\//, '/').split('?')[0], DTS_ORIGIN).toString();
}

function buildFeatures(listing: DtsListing | undefined, detail: DtsDetail | undefined): string[] {
  const out: string[] = [];
  const keys = new Set<string>();
  const push = (s: string) => { if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s); };
  for (const [k, v] of detail?.rows ?? []) {
    keys.add(normalizeName(k));
    if (/^no$/i.test(v) || /^n\/a$/i.test(v)) continue;
    push(/^yes$/i.test(v) ? k : `${k}: ${v}`);
  }
  for (const [k, v] of listing?.features ?? []) {
    if (!keys.has(normalizeName(k))) push(`${k}: ${v}`);
  }
  for (const f of listing?.flags ?? []) push(f);
  return out;
}

// ---------------------------------------------------------------- matching step

interface MatchStats { indexPresent: boolean; indexBuildings: number; matchedRooms: number; unmatchedRooms: number; matchedCodes: Record<string, string>; unmatchedCodes: string[]; buildingCodesWritten?: number; /** matched by name, but the outline has no usable door (elevated / enclosed): left without osmBuildingId */ notEnterable: string[]; }

async function applyMatching(classrooms: Classroom[]): Promise<MatchStats> {
  const stats: MatchStats = { indexPresent: false, indexBuildings: 0, matchedRooms: 0, unmatchedRooms: 0, matchedCodes: {}, unmatchedCodes: [], notEnterable: [] };
  if (!existsSync(INDEX_FILE)) {
    for (const c of classrooms) delete c.osmBuildingId;
    stats.unmatchedRooms = classrooms.length;
    stats.unmatchedCodes = [...new Set(classrooms.map((c) => c.buildingCode))].sort();
    return stats;
  }
  const raw: unknown = JSON.parse(await readFile(INDEX_FILE, 'utf8'));
  const list = (Array.isArray(raw) ? raw : (raw as { buildings?: unknown }).buildings ?? []) as IndexBuilding[];
  const index = list.filter((b) => b && typeof b.id === 'string' && typeof b.name === 'string');
  stats.indexPresent = true;
  stats.indexBuildings = index.length;
  const byId = new Map(index.map((b) => [b.id, b.name]));
  const matcher = createBuildingMatcher(index);
  const unmatched = new Set<string>();
  // osmBuildingId is only set for buildings the game can host rooms in (same rule as the client's
  // isEnterable): the server picks Class Rush targets among rooms that have one and checks claims against it.
  const zone = existsSync(ZONE_FILE) ? JSON.parse(await readFile(ZONE_FILE, 'utf8')) as Zone : null;
  const enterable = zone ? new Set(zone.buildings.filter((b) => b.kind !== 'part' && b.entrances.length > 0 && (b.minHeight ?? 0) <= 1).map((b) => b.id)) : null;
  for (const c of classrooms) {
    let id = matcher.match(c.buildingCode, c.buildingName, c.id);
    if (id && enterable && !enterable.has(id)) {
      const label = `${c.buildingCode} -> ${id} ${byId.get(id) ?? ''}`.trim();
      if (!stats.notEnterable.includes(label)) stats.notEnterable.push(label);
      id = undefined;
    }
    if (id) {
      c.osmBuildingId = id;
      stats.matchedRooms++;
      const label = `${id} ${byId.get(id) ?? ''}`.trim();
      const prev = stats.matchedCodes[c.buildingCode];
      if (!prev) stats.matchedCodes[c.buildingCode] = label;
      else if (!prev.includes(label)) stats.matchedCodes[c.buildingCode] = `${prev} | ${label}`;
    } else {
      delete c.osmBuildingId;
      stats.unmatchedRooms++;
      unmatched.add(c.buildingCode);
    }
  }
  stats.unmatchedCodes = [...unmatched].sort();
  stats.buildingCodesWritten = await writeBuildingCodes(classrooms);
  return stats;
}

/**
 * Building.code in world/ucla.json = the registrar code with the most rooms matched to that building
 * (ties: alphabetical). Codes of buildings that no longer host a room are removed. Returns the number set.
 */
async function writeBuildingCodes(classrooms: Classroom[]): Promise<number> {
  if (!existsSync(ZONE_FILE)) return 0;
  const zone = JSON.parse(await readFile(ZONE_FILE, 'utf8')) as Zone;
  const counts = new Map<string, Map<string, number>>();
  for (const c of classrooms) {
    if (!c.osmBuildingId) continue;
    const m = counts.get(c.osmBuildingId) ?? counts.set(c.osmBuildingId, new Map()).get(c.osmBuildingId)!;
    m.set(c.buildingCode, (m.get(c.buildingCode) ?? 0) + 1);
  }
  let n = 0;
  for (const b of zone.buildings) {
    const m = counts.get(b.id);
    if (!m) { delete b.code; continue; }
    b.code = [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0];
    n++;
  }
  const unknown = [...counts.keys()].filter((id) => !zone.buildings.some((b) => b.id === id));
  if (unknown.length) throw new Error(`classrooms matched to buildings that are not in ucla.json: ${unknown.join(', ')} (re-run "npm run osm")`);
  await writeFile(ZONE_FILE, JSON.stringify(zone));
  return n;
}

function printMatch(stats: MatchStats) {
  if (!stats.indexPresent) {
    console.log(`match: ${path.relative(ROOT, INDEX_FILE)} not found - osmBuildingId left unset (re-run "npm run classrooms:match" later)`);
    return;
  }
  console.log(`match: index has ${stats.indexBuildings} buildings; rooms matched ${stats.matchedRooms}, unmatched ${stats.unmatchedRooms}`);
  console.log(`match: codes matched ${Object.keys(stats.matchedCodes).length}, unmatched ${stats.unmatchedCodes.length}: ${stats.unmatchedCodes.join(', ') || '-'}`);
  if (stats.notEnterable.length) console.log(`match: matched by name but not enterable (left unmatched): ${stats.notEnterable.join('; ')}`);
  console.log(`match: Building.code written for ${stats.buildingCodesWritten ?? 0} buildings in world/ucla.json`);
}

async function writeOutput(file: ClassroomFile) {
  await mkdir(path.dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(file, null, 1) + '\n');
}

// ---------------------------------------------------------------- main

async function matchOnly() {
  const file = JSON.parse(await readFile(OUT_FILE, 'utf8')) as ClassroomFile;
  const stats = await applyMatching(file.classrooms);
  await writeOutput(file);
  printMatch(stats);
  if (existsSync(REPORT_FILE)) {
    const rep = JSON.parse(await readFile(REPORT_FILE, 'utf8'));
    rep.match = stats;
    await writeFile(REPORT_FILE, JSON.stringify(rep, null, 2) + '\n');
  }
}

async function main() {
  if (MATCH_ONLY) return matchOnly();
  await mkdir(PAGES, { recursive: true });

  // -- sources 1-3
  const buildingHtml = await cachedText(SRC_BUILDINGS, path.join(PAGES, 'buildings.html'));
  const gaHtml = await cachedText(SRC_GA, path.join(PAGES, 'ga.html'));
  const gridHtml = await cachedText(SRC_GRID, path.join(PAGES, 'grid.html'));
  const dtsHtml = await cachedText(SRC_DTS, path.join(PAGES, 'dts-search.html'));

  const codeToName = parseBuildingList(buildingHtml);
  const nameToCode = new Map<string, string>();
  for (const [code, name] of codeToName) {
    nameToCode.set(normalizeName(name), code);
    nameToCode.set(normalizeName(cleanBuildingName(name)), code);
  }
  const buildingName = (code: string) => EXTRA_BUILDING_NAMES[code] ?? (codeToName.has(code) ? cleanBuildingName(codeToName.get(code)!) : code);

  const rooms = new Map<string, Classroom>();
  const warnings: string[] = [];
  const upsert = (codeIn: string, room: string): Classroom => {
    const code = CODE_MERGE[codeIn] ?? codeIn;
    const id = makeClassroomId(code, room);
    let c = rooms.get(id);
    if (!c) {
      c = { id, buildingCode: code, buildingName: buildingName(code), room, floor: deriveFloor(room, code), features: [], photos: [], generalAssignment: false };
      rooms.set(id, c);
    }
    return c;
  };

  // source 3: master list
  const gridEntries = extractOptionsJson(gridHtml, 'classroom_autocomplete');
  let gridKept = 0; let gridSkipped = 0; let gridMerged = 0;
  const skippedGrid: string[] = [];
  for (const e of gridEntries) {
    const g = parseGridEntry(e);
    if (!g || SKIP_CODES.has(g.buildingCode) || /^0+$/.test(g.room)) { gridSkipped++; skippedGrid.push(clean(e.text)); continue; }
    const before = rooms.size;
    const c = upsert(g.buildingCode, g.room);
    if (rooms.size === before) gridMerged++; else gridKept++;
    c.sourceUrl = SRC_GRID;
  }

  // source 1: general assignment inventory
  const gaRows = parseGaInventory(gaHtml);
  let gaNew = 0;
  for (const r of gaRows) {
    const g = parseGaRoomName(r.cell, nameToCode);
    if (!g) { warnings.push(`GA row not resolved to a building: "${r.cell}"`); continue; }
    const before = rooms.size;
    const c = upsert(g.buildingCode, g.room);
    if (rooms.size !== before) { gaNew++; c.sourceUrl = SRC_GA; }
    c.generalAssignment = true;
    if (r.capacity !== undefined) c.capacity = r.capacity;
    if (r.type) c.type = r.type;
  }

  // source 4: DTS classroom pages
  const listing = parseDtsListing(dtsHtml);
  let dtsNew = 0; let dtsPages = 0; let capacityConflicts = 0;
  const photoJobs: { room: Classroom; urls: string[] }[] = [];
  for (const l of listing) {
    const g = parseDtsSlug(l.slug);
    if (!g) { warnings.push(`DTS slug not resolved to a building: ${l.slug}`); continue; }
    const url = `${DTS_ORIGIN}/classroom/${l.slug}`;
    let detail: DtsDetail | undefined;
    try {
      detail = parseDtsDetail(await cachedText(url, path.join(DTS_DIR, `${l.slug}.html`)));
      dtsPages++;
    } catch (err) {
      warnings.push(`DTS page failed: ${url}: ${String(err)}`);
    }
    const before = rooms.size;
    const c = upsert(g.buildingCode, g.room);
    if (rooms.size !== before) dtsNew++;
    c.sourceUrl = url;
    const dtsCap = detail?.capacity ?? l.capacity;
    if (c.capacity === undefined) c.capacity = dtsCap;
    else if (dtsCap !== undefined && dtsCap !== c.capacity) capacityConflicts++; // registrar inventory wins
    c.features = buildFeatures(l, detail);
    if (!c.type && l.features.get('Seating')) c.type = 'Classroom';
    const urls = [...(detail?.photos ?? [])];
    if (!urls.length && l.thumb && isRoomPhoto(l.thumb)) urls.push(originalFromThumb(l.thumb), new URL(l.thumb, DTS_ORIGIN).toString());
    photoJobs.push({ room: c, urls });
  }

  // -- photos
  let photoCount = 0; let photoBytes = 0; let roomsWithPhotos = 0; let photoFailures = 0;
  if (!NO_PHOTOS) {
    await mkdir(PHOTO_OUT, { recursive: true });
    await mkdir(PHOTO_RAW, { recursive: true });
    const produced = new Set<string>();
    for (const job of photoJobs) {
      const hadDetailPhotos = job.urls.length > 0;
      let n = 0;
      for (const url of job.urls) {
        if (n >= MAX_PHOTOS) break;
        const ext = (path.extname(new URL(url).pathname) || '.img').toLowerCase();
        const rawFile = path.join(PHOTO_RAW, `${createHash('sha1').update(url).digest('hex').slice(0, 16)}${ext}`);
        const buf = await cachedBinary(url, rawFile);
        if (!buf) { photoFailures++; continue; }
        const name = `${job.room.id}-${n + 1}.webp`;
        const outFile = path.join(PHOTO_OUT, name);
        try {
          if (!existsSync(outFile) || (await stat(outFile)).mtimeMs < (await stat(rawFile)).mtimeMs) {
            await sharp(buf).rotate().resize({ width: PHOTO_WIDTH, withoutEnlargement: true }).webp({ quality: PHOTO_QUALITY }).toFile(outFile);
          }
        } catch (err) {
          photoFailures++;
          warnings.push(`photo not decodable: ${url}: ${String(err)}`);
          continue;
        }
        n++;
        produced.add(name);
        job.room.photos.push(`photos/${name}`);
        photoBytes += (await stat(outFile)).size;
        // the thumbnail fallback list holds two URLs for the same picture: stop after the first success
        if (!hadDetailPhotos) break;
      }
      if (n) { roomsWithPhotos++; photoCount += n; }
    }
    for (const f of await readdir(PHOTO_OUT)) {
      if (f.endsWith('.webp') && !produced.has(f)) await rm(path.join(PHOTO_OUT, f));
    }
  } else if (existsSync(OUT_FILE)) {
    // keep photo references from the previous run
    const prev = JSON.parse(await readFile(OUT_FILE, 'utf8')) as ClassroomFile;
    const prevPhotos = new Map(prev.classrooms.map((c) => [c.id, c.photos]));
    for (const c of rooms.values()) c.photos = prevPhotos.get(c.id) ?? [];
  }

  // -- output
  const classrooms = [...rooms.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const match = await applyMatching(classrooms);
  // stable key order
  const ordered: Classroom[] = classrooms.map((c) => ({
    id: c.id, buildingCode: c.buildingCode, buildingName: c.buildingName, room: c.room, floor: c.floor,
    ...(c.capacity !== undefined ? { capacity: c.capacity } : {}),
    ...(c.type ? { type: c.type } : {}),
    features: c.features, photos: c.photos,
    ...(c.sourceUrl ? { sourceUrl: c.sourceUrl } : {}),
    generalAssignment: c.generalAssignment,
    ...(c.osmBuildingId ? { osmBuildingId: c.osmBuildingId } : {}),
  }));
  await writeOutput({ generatedAt: new Date().toISOString(), sources: [SRC_GA, SRC_BUILDINGS, SRC_GRID, SRC_DTS], classrooms: ordered });

  const report = {
    generatedAt: new Date().toISOString(),
    sources: {
      generalAssignmentRows: gaRows.length,
      buildingListCodes: codeToName.size,
      gridEntries: gridEntries.length, gridKept, gridSkipped, gridMergedDuplicates: gridMerged, skippedGrid,
      dtsListed: listing.length, dtsPagesParsed: dtsPages,
      gaNotInGrid: gaNew, dtsNotInGridOrGa: dtsNew,
    },
    totals: {
      classrooms: ordered.length,
      buildings: new Set(ordered.map((c) => c.buildingCode)).size,
      generalAssignment: ordered.filter((c) => c.generalAssignment).length,
      withCapacity: ordered.filter((c) => c.capacity !== undefined).length,
      withFeatures: ordered.filter((c) => c.features.length).length,
      capacityConflictsRegistrarVsDts: capacityConflicts,
    },
    photos: { rooms: roomsWithPhotos, count: photoCount, bytes: photoBytes, failures: photoFailures, skipped: NO_PHOTOS },
    networkRequests,
    match,
    warnings,
  };
  await writeFile(REPORT_FILE, JSON.stringify(report, null, 2) + '\n');

  console.log(`sources: GA rows ${gaRows.length}, building codes ${codeToName.size}, SOC grid ${gridEntries.length} (kept ${gridKept}, skipped ${gridSkipped}, merged dup ${gridMerged}), DTS pages ${dtsPages}/${listing.length}`);
  console.log(`classrooms: ${report.totals.classrooms} in ${report.totals.buildings} buildings; GA ${report.totals.generalAssignment}; with capacity ${report.totals.withCapacity}`);
  console.log(`photos: ${photoCount} files for ${roomsWithPhotos} rooms, ${photoBytes} bytes (${(photoBytes / 1048576).toFixed(2)} MB), failures ${photoFailures}`);
  printMatch(match);
  console.log(`network requests this run: ${networkRequests}; warnings: ${warnings.length}`);
  for (const w of warnings.slice(0, 20)) console.log(`  ! ${w}`);
  console.log(`wrote ${path.relative(ROOT, OUT_FILE)} and ${path.relative(ROOT, REPORT_FILE)}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
