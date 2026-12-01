// Exterior stairs: every OSM highway=steps way of a zone with the tags OSM records for it (handrails, step count,
// width, incline, ramps, surface, tactile paving, ...), verbatim. Pure (no I/O): tools/src/stairs.ts runs it over the
// cached raw OSM and writes client/public/world/stairs.json. No defaults are applied here: a key is in `tags` only
// when OSM has it. The client (client/src/stairs/spec.ts) resolves the defaults and marks them as defaulted.
import type { Building, StairWay, XZ, Zone, ZoneId } from '../../shared/types.ts';
import type { OsmData, OsmWay } from './osm-fetch.ts';
import { clipLineToRect, dedupeLine, lineLength, pointInRing, project, roundPt, type Tags } from './osm-geo.ts';

/** Tag keys kept verbatim (exact keys, plus every key starting with one of STAIR_TAG_PREFIXES). */
export const STAIR_TAG_KEYS = [
  'handrail', 'step_count', 'width', 'est_width', 'incline', 'ramp', 'surface', 'tactile_paving', 'conveying', 'covered',
  'level', 'layer', 'indoor', 'tunnel', 'bridge', 'lit', 'wheelchair', 'material', 'smoothness', 'access', 'foot',
] as const;
export const STAIR_TAG_PREFIXES = ['handrail:', 'ramp:', 'step:'] as const;

/** Keys whose coverage is reported (the ones the owner asked about, whether or not any way carries them). */
export const COVERAGE_KEYS = [
  'handrail', 'handrail:left', 'handrail:right', 'handrail:center', 'handrail:centre', 'step_count', 'width', 'incline',
  'ramp', 'ramp:wheelchair', 'ramp:bicycle', 'ramp:stroller', 'surface', 'tactile_paving', 'conveying', 'covered', 'level', 'layer',
] as const;

export function pickStairTags(tags: Tags): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(tags).sort()) {
    if ((STAIR_TAG_KEYS as readonly string[]).includes(k) || STAIR_TAG_PREFIXES.some(p => k.startsWith(p))) out[k] = tags[k];
  }
  return out;
}

/** Share of the line's length inside the ring (sampled every ~0.5 m). */
export function fractionInside(line: XZ[], ring: XZ[]): number {
  let inside = 0, total = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(l / 0.5));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      if (pointInRing([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ring)) inside += l / n;
    }
    total += l;
  }
  return total > 0 ? inside / total : 0;
}

/** Building (never a part) holding more than half of the line, inside its outer ring and outside its holes. */
export function containingBuilding(line: XZ[], buildings: Building[]): string | undefined {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of line) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  let best: string | undefined, bestF = 0.5;
  for (const b of buildings) {
    if (b.kind === 'part' || (b.minHeight ?? 0) > 1 || b.footprint.length < 3) continue;
    let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
    for (const p of b.footprint) { bx0 = Math.min(bx0, p[0]); bx1 = Math.max(bx1, p[0]); bz0 = Math.min(bz0, p[1]); bz1 = Math.max(bz1, p[1]); }
    if (maxX < bx0 || minX > bx1 || maxZ < bz0 || minZ > bz1) continue;
    let f = fractionInside(line, b.footprint);
    for (const h of b.holes ?? []) f -= fractionInside(line, h);
    if (f > bestF) { bestF = f; best = b.id; }
  }
  return best;
}

const isHighway = (w: OsmWay): boolean => !!w.tags.highway && w.tags.area !== 'yes';

/** Steps ways of one zone, with tags, containing building, end connections and chains of flights. */
export function buildStairs(zoneId: ZoneId, data: OsmData, zone: Pick<Zone, 'origin' | 'bounds' | 'buildings'>): StairWay[] {
  const ways = [...data.ways.values()];
  const steps = ways.filter(w => w.tags.highway === 'steps' && w.tags.area !== 'yes');
  // node -> highway ways using it (for connections and chains)
  const byNode = new Map<string, OsmWay[]>();
  for (const w of ways) {
    if (!isHighway(w)) continue;
    for (const n of new Set(w.nodes)) { const l = byNode.get(n); if (l) l.push(w); else byNode.set(n, [w]); }
  }
  // chains: steps ways sharing an END node with another steps way (a flight continuing after a landing)
  const parent = new Map<string, string>();
  const find = (id: string): string => { let r = id; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(id, r); return r; };
  for (const w of steps) parent.set(w.id, w.id);
  for (const w of steps) {
    for (const end of [w.nodes[0], w.nodes[w.nodes.length - 1]]) {
      for (const o of byNode.get(end) ?? []) {
        if (o === w || o.tags.highway !== 'steps') continue;
        const ra = find(w.id), rb = find(o.id);
        if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
      }
    }
  }
  const members = new Map<string, string[]>();
  for (const w of steps) { const r = find(w.id); const l = members.get(r); if (l) l.push(w.id); else members.set(r, [w.id]); }
  const byNum = (a: string, b: string): number => Number(a) - Number(b);

  const out: StairWay[] = [];
  for (const w of steps) {
    const raw: XZ[] = [];
    for (const id of w.nodes) { const n = data.nodes.get(id); if (n) raw.push(project(n.lat, n.lon, zone.origin)); }
    if (raw.length < 2 || raw.length !== w.nodes.length) continue; // incomplete geometry (way leaves the cached tiles)
    const pieces = clipLineToRect(dedupeLine(raw), zone.bounds);
    if (pieces.length !== 1) continue;                               // outside (or crossing out of) the zone
    const line = dedupeLine(pieces[0].map(roundPt));
    if (line.length < 2) continue;
    const length = Math.round(lineLength(line) * 10) / 10;
    if (length < 0.2) continue;
    const s: StairWay = { id: `way/${w.id}`, zone: zoneId, line, length, tags: pickStairTags(w.tags), connects: [0, 0] };
    if (w.tags.name) s.name = w.tags.name;
    const bid = containingBuilding(line, zone.buildings);
    if (bid) s.buildingId = bid;
    const first = w.nodes[0], last = w.nodes[w.nodes.length - 1];
    s.connects = [(byNode.get(first) ?? []).filter(o => o !== w).length, (byNode.get(last) ?? []).filter(o => o !== w).length];
    const group = members.get(find(w.id))!;
    if (group.length > 1) s.chain = `way/${group.sort(byNum)[0]}`;
    out.push(s);
  }
  out.sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4)));
  return out;
}

/** How many ways carry each key (COVERAGE_KEYS always listed, then every other key present), plus "total". */
export function stairCoverage(stairs: StairWay[]): Record<string, number> {
  const c: Record<string, number> = { total: stairs.length };
  for (const k of COVERAGE_KEYS) c[k] = 0;
  for (const s of stairs) for (const k of Object.keys(s.tags)) c[k] = (c[k] ?? 0) + 1;
  return c;
}

export function validateStairs(stairs: StairWay[], zone: Pick<Zone, 'bounds' | 'buildings'>): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const bids = new Set(zone.buildings.map(b => b.id));
  for (const s of stairs) {
    if (ids.has(s.id)) problems.push(`${s.id}: duplicate`);
    ids.add(s.id);
    if (s.line.length < 2) problems.push(`${s.id}: line has < 2 points`);
    for (const p of s.line) if (p[0] < zone.bounds.minX - 0.1 || p[0] > zone.bounds.maxX + 0.1 || p[1] < zone.bounds.minZ - 0.1 || p[1] > zone.bounds.maxZ + 0.1) { problems.push(`${s.id}: point outside bounds`); break; }
    if (s.buildingId && !bids.has(s.buildingId)) problems.push(`${s.id}: unknown building ${s.buildingId}`);
  }
  return problems;
}
