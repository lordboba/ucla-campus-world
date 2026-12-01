// Classroom pipeline: scrape (cached) -> merge -> photos -> match to OSM buildings -> world/classrooms.json
//
//   npm run classrooms           full run; every HTTP response is cached under data/raw/, so reruns are offline
//   npm run classrooms:match     only re-run the OSM building matching on the existing classrooms.json
//   npx tsx src/classrooms.ts --soc-detail-only   (with NODE_USE_ENV_PROXY=1) only (re)apply source 5 to the existing classrooms.json; placement, photos and
//                                world/ucla.json are not touched
//   flags: --refresh (ignore page cache)  --no-photos (skip photo download/conversion)
//          --prune-photos (delete client/public/photos/*.webp that no classroom references any more)
//          --no-soc-detail (skip source 5, keep its fields from the previous classrooms.json)
//          --soc-offline (source 5 from the cache only)  --soc-max-requests=N (stop after N requests; rerun resumes)
//
// Placement (the last step of both modes) - contract in shared/types.ts next to Classroom:
//   building : data/classroom-overrides.json (documented exceptions) -> generic OSM matcher (classrooms-lib.ts);
//              off-campus buildings become ClassroomFile.offCampus sites with their real OSM footprint
//   floor    : registrar room evidence raises estimated storey counts / adds basement levels on the buildings
//              of world/ucla.json (placement-lib.ts applyFloorEvidence); tagged or overridden counts are never
//              silently changed - a conflict is reported and the coverage test fails
//   door     : deterministic corridor slot per building floor (placement-lib.ts assignDoors)
// world/ucla.json is re-written with the adjusted levels / basementLevels / code fields of matched buildings.
//
// Sources (public pages):
//   1. registrar general assignment classroom inventory (room, capacity, type)
//   2. registrar building list (abbreviation -> name)
//   3. Schedule of Classes ClassroomGridSearch (entity-encoded JSON list of every schedulable room)
//   4. dts.ucla.edu classroom pages (photo, capacity, equipment) - general assignment rooms only
//   5. Schedule of Classes ClassroomDetail pages (capacity, owner label, characteristics) for the rooms that are
//      not general assignment - see classrooms-soc.ts. No photos are published for those rooms.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import sharp from 'sharp';
import type { Classroom, ClassroomFile } from '../../shared/types.ts';
import {
  CODE_MERGE, EXTRA_BUILDING_NAMES, ROOM_MERGE, SKIP_CODES, canonicalRoom, cleanBuildingName, deriveFloor,
  SOC_DETAIL_BASE, extractOptionsJson, makeClassroomId, normalizeName, parseDtsSlug, parseGaRoomName, parseGridEntry,
} from './classrooms-lib.ts';
import { enrichFromSocDetail, reuseSocFields, type SocReport } from './classrooms-soc.ts';
import { applyPlacement, orderClassroom, placePublishedClassrooms, printPlacement, writeClassroomFile } from './placement.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RAW = path.join(ROOT, 'data/raw');
const PAGES = path.join(RAW, 'pages');
const DTS_DIR = path.join(RAW, 'dts');
const SOC_DIR = path.join(RAW, 'soc-detail');
const PHOTO_RAW = path.join(RAW, 'photos');
const PHOTO_OUT = path.join(ROOT, 'client/public/photos');
const OUT_FILE = path.join(ROOT, 'client/public/world/classrooms.json');
const REPORT_FILE = path.join(ROOT, 'data/classrooms-report.json');

const UA = 'campus-map-builder/0.1';
const SRC_GA = 'https://registrar.ucla.edu/faculty-staff/classrooms-and-scheduling/general-assignment-classroom-inventory';
const SRC_BUILDINGS = 'https://registrar.ucla.edu/faculty-staff/classrooms-and-scheduling/building-list';
const SRC_GRID = 'https://sa.ucla.edu/RO/Public/SOC/Search/ClassroomGridSearch';
const SRC_DTS = 'https://dts.ucla.edu/classroom-search';
const DTS_ORIGIN = 'https://dts.ucla.edu';
const SRC_SOC_DETAIL = SOC_DETAIL_BASE;

/**
 * What UCLA publishes on the allowed hosts for rooms outside the general assignment inventory (checked live
 * 2026-11-30). Capacity / owner label come from source 5; there is no photo source, so those rooms have none.
 */
const DEPARTMENTAL_ROOM_MEDIA = {
  published: false,
  photos: { published: false },
  capacity: { published: true, source: `${SOC_DETAIL_BASE}?term=<term>&classroom=<room>`, counts: 'see socDetail in this report' },
  checkedAt: '2026-11-30',
  checked: [
    'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=26F&classroom=LAW+++++%7C++01347++',
    'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=26F&classroom=ANDERSON%7C+G00304++',
    'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=26F&classroom=MELNITZ+%7C++01409++',
    'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=26F&classroom=MOORE+++%7C++03027++',
    'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=27W&classroom=ENGR+IV+%7C++38138++',
    'https://dts.ucla.edu/classroom-search',
    'https://dts.ucla.edu/classroom/law-1347',
    'https://dts.ucla.edu/classroom/melnitz-1409',
    'https://dts.ucla.edu/classroom/anderson-g304',
    'https://dts.ucla.edu/classroom/moore-3027',
    'https://registrar.ucla.edu/faculty-staff/classrooms-and-scheduling',
    'https://registrar.ucla.edu/faculty-staff/classrooms-and-scheduling/general-assignment-classroom-inventory',
  ],
  note: 'No photos of departmental (non general assignment) classrooms are published on the allowed hosts: '
    + 'the SOC ClassroomDetail pages carry a single <img> (the Registrar logo); dts.ucla.edu/classroom-search lists '
    + 'exactly the 190 general assignment rooms and /classroom/<slug> is HTTP 404 for the four departmental rooms tried '
    + '(control /classroom/moore-100 is 200); the registrar inventory page has 190 rows, no room images, and says '
    + 'details and photos of each classroom are maintained by IT Services. "published: false" refers to photos / media. '
    + 'Capacity and an owner label ARE published per room and term on the SOC ClassroomDetail pages, only for rooms '
    + 'with a class scheduled in that term; they are ingested as source 5 (section socDetail).',
};

const MAX_PHOTOS = 4;
const PHOTO_WIDTH = 960;
const PHOTO_QUALITY = 72;
const MIN_INTERVAL_MS = 1100; // < 1 request / second

const args = new Set(process.argv.slice(2));
const REFRESH = args.has('--refresh');
const MATCH_ONLY = args.has('--match-only');
const NO_PHOTOS = args.has('--no-photos');
const PRUNE_PHOTOS = args.has('--prune-photos');
const SOC_ONLY = args.has('--soc-detail-only');
const NO_SOC = args.has('--no-soc-detail');
const SOC_OFFLINE = args.has('--soc-offline');
const SOC_MAX = (() => {
  const a = [...args].find((x) => x.startsWith('--soc-max-requests='));
  return a ? parseInt(a.split('=')[1], 10) : undefined;
})();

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

// ---------------------------------------------------------------- source 5 + report helpers

function totalsOf(list: Classroom[]) {
  return {
    classrooms: list.length,
    buildings: new Set(list.map((c) => c.buildingCode)).size,
    generalAssignment: list.filter((c) => c.generalAssignment).length,
    withCapacity: list.filter((c) => c.capacity !== undefined).length,
    withCapacityNotGeneralAssignment: list.filter((c) => !c.generalAssignment && c.capacity !== undefined).length,
    withType: list.filter((c) => c.type).length,
    withFeatures: list.filter((c) => c.features.length).length,
    withPhotos: list.filter((c) => c.photos.length).length,
  };
}

async function runSocDetail(classrooms: Classroom[], gridHtml: string): Promise<SocReport> {
  const rep = await enrichFromSocDetail(classrooms, {
    gridHtml, cacheDir: SOC_DIR, fetch: politeFetch, offline: SOC_OFFLINE, maxRequests: SOC_MAX, log: (m) => console.log(m),
  });
  console.log(`SOC detail: ${rep.roomsQueried} rooms queried; in use ${rep.inUse} (capacity ${rep.withCapacity}, zero capacity ${rep.zeroCapacity.length}, label ${rep.withLabel}, characteristics ${rep.withFeatures}); not in use in any term ${rep.notInUseInAnyTerm.length}; incomplete ${rep.incomplete.length}; requests ${rep.requests.network} network / ${rep.requests.fromCache} cached / ${rep.requests.failed} failed`);
  return rep;
}

/** --soc-detail-only: source 5 on the published file; ids, placement and photos stay as they are. */
async function socOnly() {
  const file = JSON.parse(await readFile(OUT_FILE, 'utf8')) as ClassroomFile;
  const gridHtml = await cachedText(SRC_GRID, path.join(PAGES, 'grid.html'));
  const socDetail = await runSocDetail(file.classrooms, gridHtml);
  const sources = file.sources.includes(SRC_SOC_DETAIL) ? file.sources : [...file.sources, SRC_SOC_DETAIL];
  await writeClassroomFile({ ...file, generatedAt: new Date().toISOString(), sources, classrooms: file.classrooms.map(orderClassroom) });
  const rep = existsSync(REPORT_FILE) ? JSON.parse(await readFile(REPORT_FILE, 'utf8')) : {};
  rep.generatedAt = new Date().toISOString();
  rep.totals = { ...rep.totals, ...totalsOf(file.classrooms) };
  rep.socDetail = socDetail;
  rep.departmentalRoomMedia = DEPARTMENTAL_ROOM_MEDIA;
  await writeFile(REPORT_FILE, JSON.stringify(rep, null, 2) + '\n');
  console.log(`classrooms: ${rep.totals.classrooms}; with capacity ${rep.totals.withCapacity} (${rep.totals.withCapacityNotGeneralAssignment} not GA); with photos ${rep.totals.withPhotos}`);
  console.log(`wrote ${path.relative(ROOT, OUT_FILE)} and ${path.relative(ROOT, REPORT_FILE)}`);
}

// ---------------------------------------------------------------- main

async function main() {
  if (MATCH_ONLY) { printPlacement(await placePublishedClassrooms()); return; }
  if (SOC_ONLY) { await socOnly(); return; }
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
  const mergedListings: Record<string, string[]> = {}; // kept classroom id -> the duplicate listings folded into it
  const upsert = (codeIn: string, roomIn: string): Classroom => {
    // duplicate registrar listings of one physical room (CODE_MERGE, ROOM_MERGE) are stored once
    const { code, room, id } = canonicalRoom(codeIn, roomIn);
    const listed = makeClassroomId(codeIn, roomIn);
    if (listed !== id && !(mergedListings[id] ??= []).includes(listed)) mergedListings[id].push(listed);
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

  // source 5: Schedule of Classes ClassroomDetail (rooms that are not general assignment)
  let socDetail: SocReport | { skipped: true; reusedFromPreviousRun: number };
  if (NO_SOC) {
    const prev = existsSync(OUT_FILE) ? (JSON.parse(await readFile(OUT_FILE, 'utf8')) as ClassroomFile).classrooms : [];
    socDetail = { skipped: true, reusedFromPreviousRun: reuseSocFields([...rooms.values()], prev) };
  } else {
    socDetail = await runSocDetail([...rooms.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })), gridHtml);
  }

  // -- photos
  let photoCount = 0; let photoBytes = 0; let roomsWithPhotos = 0; let photoFailures = 0; let photosReused = 0;
  if (!NO_PHOTOS) {
    await mkdir(PHOTO_OUT, { recursive: true });
    await mkdir(PHOTO_RAW, { recursive: true });
    const produced = new Set<string>();
    for (const job of photoJobs) {
      const hadDetailPhotos = job.urls.length > 0;
      let n = 0;
      // Already converted photos are final when the raw downloads are no longer cached (data/raw is
      // disposable): the room keeps its existing files - no re-download, no re-encode.
      const first = job.urls[0];
      const firstRaw = first ? path.join(PHOTO_RAW, `${createHash('sha1').update(first).digest('hex').slice(0, 16)}${(path.extname(new URL(first).pathname) || '.img').toLowerCase()}`) : '';
      if (!REFRESH && first && !existsSync(firstRaw) && existsSync(path.join(PHOTO_OUT, `${job.room.id}-1.webp`))) {
        while (n < MAX_PHOTOS && existsSync(path.join(PHOTO_OUT, `${job.room.id}-${n + 1}.webp`))) {
          const name = `${job.room.id}-${n + 1}.webp`;
          produced.add(name);
          job.room.photos.push(`photos/${name}`);
          photoBytes += (await stat(path.join(PHOTO_OUT, name))).size;
          n++; photosReused++;
        }
        roomsWithPhotos++; photoCount += n;
        continue;
      }
      for (const url of job.urls) {
        if (n >= MAX_PHOTOS) break;
        const ext = (path.extname(new URL(url).pathname) || '.img').toLowerCase();
        const rawFile = path.join(PHOTO_RAW, `${createHash('sha1').update(url).digest('hex').slice(0, 16)}${ext}`);
        const name = `${job.room.id}-${n + 1}.webp`;
        const outFile = path.join(PHOTO_OUT, name);
        const buf = await cachedBinary(url, rawFile);
        if (!buf) { photoFailures++; continue; }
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
    // other pipelines keep photos here too: nothing is deleted unless explicitly asked for
    if (PRUNE_PHOTOS) {
      for (const f of await readdir(PHOTO_OUT)) {
        if (f.endsWith('.webp') && !produced.has(f)) await rm(path.join(PHOTO_OUT, f));
      }
    }
  } else if (existsSync(OUT_FILE)) {
    // keep photo references from the previous run
    const prev = JSON.parse(await readFile(OUT_FILE, 'utf8')) as ClassroomFile;
    const prevPhotos = new Map(prev.classrooms.map((c) => [c.id, c.photos]));
    for (const c of rooms.values()) c.photos = prevPhotos.get(c.id) ?? [];
  }

  // -- output
  const classrooms = [...rooms.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const { stats: match, offCampus } = await applyPlacement(classrooms);
  const ordered: Classroom[] = classrooms.map(orderClassroom);
  await writeClassroomFile({
    generatedAt: new Date().toISOString(), sources: [SRC_GA, SRC_BUILDINGS, SRC_GRID, SRC_DTS, SRC_SOC_DETAIL], classrooms: ordered,
    ...(offCampus.length ? { offCampus } : {}),
  });

  const report = {
    generatedAt: new Date().toISOString(),
    sources: {
      generalAssignmentRows: gaRows.length,
      buildingListCodes: codeToName.size,
      gridEntries: gridEntries.length, gridKept, gridSkipped, gridMergedDuplicates: gridMerged, skippedGrid,
      dtsListed: listing.length, dtsPagesParsed: dtsPages,
      gaNotInGrid: gaNew, dtsNotInGridOrGa: dtsNew,
    },
    duplicateListings: {
      rule: 'registrar listings of one physical room under two codes are published once (classrooms-lib.ts CODE_MERGE / ROOM_MERGE)',
      codeMerge: CODE_MERGE, roomMerge: ROOM_MERGE,
      merged: Object.fromEntries(Object.entries(mergedListings).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))),
      /** listings whose target did not exist separately (the duplicate code simply renamed the room's code) */
      foldedListings: Object.values(mergedListings).reduce((n, l) => n + l.length, 0),
    },
    totals: {
      ...totalsOf(ordered),
      capacityConflictsRegistrarVsDts: capacityConflicts,
    },
    photos: { rooms: roomsWithPhotos, count: photoCount, bytes: photoBytes, failures: photoFailures, reusedWithoutDownload: photosReused, skipped: NO_PHOTOS },
    socDetail,
    departmentalRoomMedia: DEPARTMENTAL_ROOM_MEDIA,
    networkRequests,
    coverage: match.coverage,
    match,
    warnings,
  };
  await writeFile(REPORT_FILE, JSON.stringify(report, null, 2) + '\n');

  console.log(`sources: GA rows ${gaRows.length}, building codes ${codeToName.size}, SOC grid ${gridEntries.length} (kept ${gridKept}, skipped ${gridSkipped}, merged dup ${gridMerged}), DTS pages ${dtsPages}/${listing.length}`);
  console.log(`classrooms: ${report.totals.classrooms} in ${report.totals.buildings} buildings; GA ${report.totals.generalAssignment}; with capacity ${report.totals.withCapacity}`);
  console.log(`photos: ${photoCount} files for ${roomsWithPhotos} rooms, ${photoBytes} bytes (${(photoBytes / 1048576).toFixed(2)} MB), failures ${photoFailures}`);
  printPlacement(match);
  console.log(`network requests this run: ${networkRequests}; warnings: ${warnings.length}`);
  for (const w of warnings.slice(0, 20)) console.log(`  ! ${w}`);
  console.log(`wrote ${path.relative(ROOT, OUT_FILE)} and ${path.relative(ROOT, REPORT_FILE)}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
