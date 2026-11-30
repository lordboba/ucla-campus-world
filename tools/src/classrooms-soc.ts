// Source 5 of the classroom pipeline: Schedule of Classes "ClassroomDetail" pages (sa.ucla.edu).
//
// The public classroom grid of a room for a term publishes, in its header, the room's capacity and - for rooms
// that are not general assignment - an owner label ("Law Room", "Mgmt Room"), plus an (almost always empty for
// departmental rooms) "Room Characteristics" list. It is the only place found on the allowed hosts that
// publishes anything about departmental classrooms; it has no photos (the only <img> is the Registrar logo).
// A room that has no class scheduled in the requested term answers "Classroom not in use this quarter", so each
// room is tried term by term until one has the header.
//
// Every response is cached gzip-compressed under data/raw/soc-detail/<term>/<room>.html.gz (a page is ~500 KB).
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Classroom } from '../../shared/types.ts';
import {
  CODE_MERGE, SKIP_CODES, SOC_DETAIL_BASE, extractOptionsJson, makeClassroomId, parseGridEntry, parseSocDetail,
  socCacheName, socDetailUrl, socTermOrder, type SocDetail,
} from './classrooms-lib.ts';

export const GA_LABEL = 'General Assignment Classroom';

export interface SocRoomReport { id: string; term: string; capacity?: number; label?: string; features?: string[]; }
export interface SocReport {
  source: string;
  termsOffered: string[];
  termsWithSchedule: string[];   // terms in which the probe room (a general assignment room) has a grid
  termOrder: string[];           // order tried per room
  probeRoom: string;
  roomsQueried: number;          // rooms with generalAssignment=false that have a grid option value
  roomsWithoutGridValue: string[];
  inUse: number;                 // rooms whose page had the header in at least one term
  withCapacity: number;          // header capacity > 0 (written to Classroom.capacity)
  zeroCapacity: string[];        // header "Capacity: 0" (not written)
  withLabel: number;
  withFeatures: number;
  labelCounts: Record<string, number>;
  labelledGeneralAssignment: string[]; // rooms outside the registrar GA inventory whose SOC label says GA
  hitsByTerm: Record<string, number>;
  headerVsScheduleCapacityMismatch: string[];
  notInUseInAnyTerm: string[];   // "not in use" in every term tried: nothing published
  incomplete: string[];          // rooms with a failed / unparseable / skipped request and no hit
  requests: { network: number; fromCache: number; failed: number; unknownPages: number };
  complete: boolean;
  rooms: SocRoomReport[];
}

export interface SocOptions {
  gridHtml: string;
  cacheDir: string;
  /** polite (rate limited) fetch of the caller; must throw on network errors */
  fetch: (url: string) => Promise<Response>;
  offline?: boolean;             // never touch the network: only cached pages are used
  maxRequests?: number;          // stop fetching after this many network requests (run again to resume)
  log?: (msg: string) => void;
}

/** Enrich the non-GA rooms in place (capacity, type, features, sourceUrl) and return the report section. */
export async function enrichFromSocDetail(classrooms: Classroom[], opts: SocOptions): Promise<SocReport> {
  const log = opts.log ?? (() => {});
  const termsOffered = extractOptionsJson(opts.gridHtml, 'term_dropdown').map((o) => o.value);
  const values = new Map<string, string[]>(); // classroom id -> grid option values (merged codes: several)
  for (const e of extractOptionsJson(opts.gridHtml, 'classroom_autocomplete')) {
    const g = parseGridEntry(e);
    if (!g || SKIP_CODES.has(g.buildingCode)) continue;
    const id = makeClassroomId(CODE_MERGE[g.buildingCode] ?? g.buildingCode, g.room);
    values.set(id, [...(values.get(id) ?? []), e.value]);
  }

  const requests = { network: 0, fromCache: 0, failed: 0, unknownPages: 0 };
  let budgetHit = false;
  /** undefined = no answer (failure, offline without cache, or request budget used up) */
  const page = async (term: string, value: string): Promise<SocDetail | undefined> => {
    const file = path.join(opts.cacheDir, term, `${socCacheName(value)}.html.gz`);
    let html: string;
    if (existsSync(file)) {
      html = gunzipSync(await readFile(file)).toString('utf8');
      requests.fromCache++;
    } else {
      if (opts.offline) return undefined;
      if (opts.maxRequests !== undefined && requests.network >= opts.maxRequests) { budgetHit = true; return undefined; }
      requests.network++;
      try {
        const res = await opts.fetch(socDetailUrl(term, value));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        html = await res.text();
      } catch (err) {
        requests.failed++;
        log(`  ! ${socDetailUrl(term, value)}: ${String(err)}`);
        return undefined;
      }
      const d = parseSocDetail(html);
      if (d.status === 'unknown') { requests.unknownPages++; return undefined; } // error page: not cached
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, gzipSync(html));
      return d;
    }
    return parseSocDetail(html);
  };

  // terms that have a published schedule: a busy GA room must have a grid in them
  const ga = classrooms.filter((c) => c.generalAssignment && values.has(c.id)).sort((a, b) => (b.capacity ?? 0) - (a.capacity ?? 0))[0];
  const termsWithSchedule: string[] = [];
  if (ga) {
    for (const term of termsOffered) {
      const d = await page(term, values.get(ga.id)![0]);
      if (d?.status === 'in-use') termsWithSchedule.push(term);
    }
  }
  const termOrder = socTermOrder(termsWithSchedule);
  log(`SOC detail: terms offered ${termsOffered.join(',')}; with a schedule (probe ${ga?.id}) ${termsWithSchedule.join(',')}; order ${termOrder.join(',')}`);

  const rep: SocReport = {
    source: `${SOC_DETAIL_BASE}?term=<term>&classroom=<ClassroomGridSearch option value>`,
    termsOffered, termsWithSchedule, termOrder, probeRoom: ga?.id ?? '',
    roomsQueried: 0, roomsWithoutGridValue: [], inUse: 0, withCapacity: 0, zeroCapacity: [], withLabel: 0, withFeatures: 0,
    labelCounts: {}, labelledGeneralAssignment: [], hitsByTerm: {}, headerVsScheduleCapacityMismatch: [],
    notInUseInAnyTerm: [], incomplete: [], requests, complete: false, rooms: [],
  };

  const targets = classrooms.filter((c) => !c.generalAssignment);
  let done = 0;
  for (const c of targets) {
    const vals = values.get(c.id);
    if (!vals) { rep.roomsWithoutGridValue.push(c.id); continue; }
    rep.roomsQueried++;
    let hit: { term: string; value: string; d: SocDetail } | undefined;
    let unanswered = false;
    search: for (const term of termOrder) {
      for (const value of vals) {
        const d = await page(term, value);
        if (!d) { unanswered = true; continue; }
        if (d.status === 'in-use') { hit = { term, value, d }; break search; }
      }
    }
    if (++done % 50 === 0) log(`  SOC detail ${done}/${targets.length} rooms, ${requests.network} requests, ${rep.inUse} in use`);
    if (!hit) { (unanswered ? rep.incomplete : rep.notInUseInAnyTerm).push(c.id); continue; }
    const { d } = hit;
    rep.inUse++;
    rep.hitsByTerm[hit.term] = (rep.hitsByTerm[hit.term] ?? 0) + 1;
    c.sourceUrl = socDetailUrl(hit.term, hit.value);
    if (d.capacity !== undefined && d.capacity > 0) { c.capacity = d.capacity; rep.withCapacity++; }
    else if (d.capacity === 0) rep.zeroCapacity.push(c.id);
    if (d.label) {
      c.type = d.label;
      rep.withLabel++;
      rep.labelCounts[d.label] = (rep.labelCounts[d.label] ?? 0) + 1;
      if (d.label === GA_LABEL) rep.labelledGeneralAssignment.push(c.id);
    }
    if (d.features.length) { c.features = d.features; rep.withFeatures++; }
    if (d.capacity !== undefined && d.scheduleCapacities.length && !(d.scheduleCapacities.length === 1 && d.scheduleCapacities[0] === d.capacity)) {
      rep.headerVsScheduleCapacityMismatch.push(`${c.id} (${hit.term}): header ${d.capacity}, schedule ${d.scheduleCapacities.join('/')}`);
    }
    rep.rooms.push({
      id: c.id, term: hit.term, ...(d.capacity !== undefined ? { capacity: d.capacity } : {}),
      ...(d.label ? { label: d.label } : {}), ...(d.features.length ? { features: d.features } : {}),
    });
  }
  rep.labelCounts = Object.fromEntries(Object.entries(rep.labelCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  rep.complete = !budgetHit && rep.incomplete.length === 0 && termOrder.length > 0;
  return rep;
}

/** Carry the SOC-derived fields of a previous run over (used when the crawl is skipped). */
export function reuseSocFields(classrooms: Classroom[], previous: Classroom[]): number {
  const prev = new Map(previous.map((c) => [c.id, c]));
  let n = 0;
  for (const c of classrooms) {
    const p = prev.get(c.id);
    if (c.generalAssignment || !p || p.generalAssignment || !p.sourceUrl?.startsWith(SOC_DETAIL_BASE)) continue;
    c.sourceUrl = p.sourceUrl;
    if (p.capacity !== undefined) c.capacity = p.capacity;
    if (p.type) c.type = p.type;
    if (p.features.length) c.features = p.features;
    n++;
  }
  return n;
}
