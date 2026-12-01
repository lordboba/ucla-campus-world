// Courtyards: one record per courtyard of a zone, whatever OSM makes of it —
//   'hole'     an inner ring of an OSM building (Building.holes in world/<zone>.json), >= MIN_AREA m2;
//   'enclosed' open ground between separate building outlines (data/courtyard-overrides.json, traced from OSM);
//   'cut'      a court inside a single outline that OSM maps without an inner ring (override, may be approximate).
// For each: the OSM features inside it (lawn / paving / planters / fountains / water / seating), sourced plants from
// the UCLA campus-plants database, building passages leading into it, open footways reaching it, and — when it can
// only be reached through the building — a synthesized door on its edge (appended to the building's entrances by the
// client loader, so the interior gets an exit into the court). Pure: tools/src/courtyards.ts does the I/O.
import type { Building, Courtyard, CourtyardFeature, CourtyardPlant, XZ, Zone, ZoneId } from '../../shared/types.ts';
import type { OsmData, OsmWay } from './osm-fetch.ts';
import { centroid, ensureCCW, nearestOnRing, pointInRing, project, r1, roundPt, signedArea, type Tags } from './osm-geo.ts';

export const MIN_AREA = 40;
/** Kinds whose inner rings are not courtyards (a stadium's hole is its field; gaps between stands are not courts). */
export const NOT_COURTS = new Set(['stadium', 'grandstand', 'roof', 'parking', 'carport']);
/** A court narrower than this (2 * area / perimeter) is a light well / gap, not a place to step out into: no door. */
export const MIN_DOOR_WIDTH = 4;

export interface CourtyardOverride {
  id: string; name?: string; kind: 'enclosed' | 'cut';
  between?: string[]; building?: string;
  ring: XZ[]; source: string; approximate?: boolean;
  groundTreatment?: { ground: 'paving' | 'lawn'; note: string };
}
export interface PlantRow { species: string; family: string; common: string; lat: number; lon: number; location: string }

const area = (r: XZ[]): number => Math.abs(signedArea(r));

export function featureKind(t: Tags): CourtyardFeature['kind'] | undefined {
  if (t.amenity === 'fountain') return 'fountain';
  if (t.man_made === 'planter' || t.barrier === 'planter' || t.landuse === 'flowerbed') return 'planter';
  if (t.natural === 'water' || t.water || t.leisure === 'swimming_pool') return 'water';
  if (t.leisure === 'outdoor_seating') return 'seating';
  if (['garden', 'park'].includes(t.leisure ?? '') || ['grass', 'meadow', 'village_green'].includes(t.landuse ?? '') || t.natural === 'grass' || t.natural === 'scrub') return 'lawn';
  if (t.man_made === 'courtyard' || t.place === 'square' || (t.highway === 'pedestrian' && t.area === 'yes') || t['area:highway']) return 'paving';
  return undefined;
}

function wayRing(w: OsmWay, data: OsmData, origin: Zone['origin']): XZ[] | null {
  if (w.nodes.length < 4 || w.nodes[0] !== w.nodes[w.nodes.length - 1]) return null;
  const pts: XZ[] = [];
  for (const id of w.nodes.slice(0, -1)) { const n = data.nodes.get(id); if (!n) return null; pts.push(roundPt(project(n.lat, n.lon, origin))); }
  return pts;
}
function wayLine(w: OsmWay, data: OsmData, origin: Zone['origin']): XZ[] | null {
  const pts: XZ[] = [];
  for (const id of w.nodes) { const n = data.nodes.get(id); if (!n) return null; pts.push(project(n.lat, n.lon, origin)); }
  return pts.length >= 2 ? pts : null;
}

/** Points every `step` m along a polyline (both ends included), optionally extended `ext` m beyond each end. */
export function samples(line: XZ[], step = 0.5, ext = 0): XZ[] {
  const out: XZ[] = [];
  const a = line[0], b = line[1], y = line[line.length - 1], z = line[line.length - 2];
  if (ext > 0) { const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; out.push([a[0] + ((a[0] - b[0]) / l) * ext, a[1] + ((a[1] - b[1]) / l) * ext]); }
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i], l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.ceil(l / step));
    for (let k = 0; k < n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  out.push(y);
  if (ext > 0) { const l = Math.hypot(y[0] - z[0], y[1] - z[1]) || 1; out.push([y[0] + ((y[0] - z[0]) / l) * ext, y[1] + ((y[1] - z[1]) / l) * ext]); }
  return out;
}

/** Building (never a part) whose solid area (outer minus holes) holds the point. */
type Box = [number, number, number, number];
const boxOf = (pts: readonly XZ[]): Box => {
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
  for (const p of pts) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); }
  return [a, b, c, d];
};
const overlaps = (x: Box, y: Box, m = 0): boolean => x[0] - m <= y[1] && y[0] - m <= x[1] && x[2] - m <= y[3] && y[2] - m <= x[3];
const boxes = new WeakMap<Building, Box>();
function solidAt(p: XZ, buildings: Building[]): Building | undefined {
  for (const b of buildings) {
    let bb = boxes.get(b);
    if (!bb) boxes.set(b, bb = boxOf(b.footprint));
    if (p[0] < bb[0] || p[0] > bb[1] || p[1] < bb[2] || p[1] > bb[3]) continue;
    if (b.kind === 'part' || (b.minHeight ?? 0) > 1 || b.footprint.length < 3) continue;
    if (!pointInRing(p, b.footprint)) continue;
    if ((b.holes ?? []).some((h) => pointInRing(p, h))) continue;
    return b;
  }
  return undefined;
}

/** Point of `ring` nearest to `ref`, kept >= 1.5 m (or half the edge) away from the edge's corners: a door on a corner has no clear wall normal. */
export function doorOnRing(ring: XZ[], ref: XZ, ok: (door: XZ, inward: XZ) => boolean = () => true): XZ | null {
  const cands: { p: XZ; d: number; n: XZ }[] = [];
  const ccw = signedArea(ring) > 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    if (l < 1.2) continue;
    const m = Math.min(1.5, l / 2) / l;
    let t = ((ref[0] - a[0]) * dx + (ref[1] - a[1]) * dz) / (l * l);
    t = Math.max(m, Math.min(1 - m, t));
    const p: XZ = [a[0] + dx * t, a[1] + dz * t];
    // normal pointing into the ring (left of the edge for a counter-clockwise ring in x/z shoelace sense)
    const n: XZ = ccw ? [-dz / l, dx / l] : [dz / l, -dx / l];
    cands.push({ p, d: Math.hypot(p[0] - ref[0], p[1] - ref[1]), n });
  }
  cands.sort((x, y) => x.d - y.d);
  for (const c of cands) if (ok(c.p, c.n)) return c.p;
  return null;
}

const enterable = (b: Building): boolean => b.kind !== 'part' && !!(b.name || b.code);

export interface CourtyardInput {
  zoneId: ZoneId;
  zone: Pick<Zone, 'origin' | 'buildings'>;
  data: OsmData;
  overrides: CourtyardOverride[];
  plants: PlantRow[];
}

export function buildCourtyards({ zoneId, zone, data, overrides, plants }: CourtyardInput): Courtyard[] {
  // buildings with cut rings already applied (so solids / doors see the courts the client will have)
  const buildings: Building[] = zone.buildings.map((b) => ({ ...b, holes: b.holes ? [...b.holes] : undefined }));
  const byId = new Map(buildings.map((b) => [b.id, b]));
  const courts: (Omit<Courtyard, 'ground' | 'groundDefaulted' | 'features' | 'plants' | 'passages' | 'openPaths' | 'doors'> & { treat?: CourtyardOverride['groundTreatment'] })[] = [];
  for (const b of buildings) {
    if (b.kind === 'part' || NOT_COURTS.has(b.kind)) continue;
    (b.holes ?? []).forEach((h, i) => {
      if (h.length < 3 || area(h) < MIN_AREA) return;
      courts.push({ id: `${b.id}#hole${i}`, zone: zoneId, name: b.name ? `${b.name} courtyard` : undefined, kind: 'hole', buildingIds: [b.id], ring: ensureCCW(h), area: r1(area(h)), source: `OSM inner ring of ${b.id}` });
    });
  }
  for (const o of overrides) {
    const ring = ensureCCW(o.ring);
    if (o.kind === 'cut') {
      const b = byId.get(o.building!);
      if (!b) throw new Error(`courtyard override ${o.id}: unknown building ${o.building}`);
      (b.holes ??= []).push(ring);
    } else for (const id of o.between ?? []) if (!byId.has(id)) throw new Error(`courtyard override ${o.id}: unknown building ${id}`);
    courts.push({ id: o.id, zone: zoneId, name: o.name, kind: o.kind, buildingIds: o.kind === 'cut' ? [o.building!] : [...(o.between ?? [])], ring, area: r1(area(ring)), source: o.source, ...(o.approximate ? { approximate: true } : {}), ...(o.groundTreatment ? { treat: o.groundTreatment } : {}) });
  }

  // OSM features (areas + points) once
  const areas: { id: string; kind: CourtyardFeature['kind']; ring: XZ[] }[] = [];
  const points: { id: string; kind: CourtyardFeature['kind']; pos: XZ }[] = [];
  for (const w of data.ways.values()) {
    const k = featureKind(w.tags);
    if (!k) continue;
    const r = wayRing(w, data, zone.origin);
    if (r) areas.push({ id: `way/${w.id}`, kind: k, ring: r });
  }
  for (const rel of data.relations.values()) {
    const k = rel.tags.type === 'multipolygon' ? featureKind(rel.tags) : undefined;
    if (!k) continue;
    for (const m of rel.members) {
      if (m.type !== 'way' || m.role !== 'outer') continue;
      const w = data.ways.get(m.ref);
      const r = w && wayRing(w, data, zone.origin);
      if (r) areas.push({ id: `relation/${rel.id}`, kind: k, ring: r });
    }
  }
  for (const n of data.nodes.values()) {
    const k = n.tags ? featureKind(n.tags) : undefined;
    if (k && k !== 'lawn' && k !== 'paving') points.push({ id: `node/${n.id}`, kind: k, pos: roundPt(project(n.lat, n.lon, zone.origin)) });
  }
  const highways = [...data.ways.values()].filter((w) => w.tags.highway && w.tags.area !== 'yes')
    .map((w) => ({ w, line: wayLine(w, data, zone.origin) })).filter((h): h is { w: OsmWay; line: XZ[] } => !!h.line).map((h) => ({ ...h, box: boxOf(h.line) }));
  const projPlants = plants.map((p) => ({ ...p, pos: roundPt(project(p.lat, p.lon, zone.origin)) }));

  const out: Courtyard[] = [];
  for (const c of courts) {
    const ring = c.ring, cen = centroid(ring);
    // features: area whose centroid is in the court, or which contains the court's centroid; points inside
    const features: CourtyardFeature[] = [];
    let lawn = 0, paved = false;
    for (const a of areas) {
      const inside = pointInRing(centroid(a.ring), ring), around = pointInRing(cen, a.ring);
      if (!inside && !around) continue;
      features.push({ osmId: a.id, kind: a.kind, ring: a.ring });
      if (a.kind === 'lawn') lawn += around && !inside ? c.area : Math.min(area(a.ring), c.area);
      if (a.kind === 'paving' || a.kind === 'seating') paved = true;
    }
    for (const p of points) if (pointInRing(p.pos, ring)) features.push({ osmId: p.id, kind: p.kind, pos: p.pos });
    features.sort((a, b) => (a.osmId < b.osmId ? -1 : 1));
    const ground = lawn > 0.5 * c.area ? 'lawn' : 'paving';
    const plantsIn: CourtyardPlant[] = projPlants.filter((p) => pointInRing(p.pos, ring)).map((p) => ({
      pos: p.pos, species: p.species, common: p.common,
      tree: p.family === 'Arecaceae' || /\btrees?\b|\bpalms?\b/i.test(`${p.common} ${p.location}`), note: p.location,
    }));

    // building passages into the court, and footways reaching it in the open
    const passages: Courtyard['passages'] = [];
    const openPaths: string[] = [];
    const cbox = boxOf(ring);
    const near = buildings.filter((b) => b.footprint.length >= 3 && overlaps(boxOf(b.footprint), cbox, 60));
    for (const { w, line, box } of highways) {
      if (!overlaps(box, cbox, 3)) continue;
      const passage = w.tags.tunnel === 'building_passage' || w.tags.covered === 'building_passage';
      const pts = samples(line, 0.5, passage ? 2 : 0);
      const cls = pts.map((p) => (pointInRing(p, ring) ? 'C' : solidAt(p, near) ? 'B' : 'O'));
      if (!cls.includes('C')) continue;
      if (passage) {
        // a C..B..O run (either direction): inner = last C before the building, outer = first O after it
        for (const dir of [1, -1]) {
          const seq = dir === 1 ? cls : [...cls].reverse(), sp = dir === 1 ? pts : [...pts].reverse();
          const ci = seq.lastIndexOf('C');
          let j = ci + 1;
          while (j < seq.length && seq[j] === 'B') j++;
          if (ci >= 0 && j > ci + 1 && j < seq.length && seq[j] === 'O') {
            const bid = solidAt(sp[ci + 1], near)?.id ?? '';
            passages.push({ osmId: `way/${w.id}`, inner: roundPt(sp[ci]), outer: roundPt(sp[j]), buildingId: bid });
            break;
          }
        }
      } else if (w.tags.tunnel !== 'yes' && !(Number(w.tags.layer) < 0)) {
        for (let i = 1; i < cls.length; i++) if ((cls[i - 1] === 'C' && cls[i] === 'O') || (cls[i - 1] === 'O' && cls[i] === 'C')) { openPaths.push(`way/${w.id}`); break; }
      }
    }
    passages.sort((a, b) => (a.osmId < b.osmId ? -1 : 1));
    openPaths.sort();

    // no way in at grade: a door from the building (appended entrance on the court's edge)
    const doors: Courtyard['doors'] = [];
    let perim = 0;
    for (let i = 0; i < ring.length; i++) perim += Math.hypot(ring[(i + 1) % ring.length][0] - ring[i][0], ring[(i + 1) % ring.length][1] - ring[i][1]);
    if (!passages.length && !openPaths.length && (2 * c.area) / perim >= MIN_DOOR_WIDTH) {
      if (c.kind !== 'enclosed') {
        const b = byId.get(c.buildingIds[0])!;
        const onRing = b.entrances.some((e) => nearestOnRing(ring, e).dist < 1);
        if (enterable(b) && !onRing) {
          const ref: XZ = b.entrances[0] ?? b.centroid;
          // the spot a player steps out to (1.2 .. 2.6 m into the court) must be open ground, not another outline in the court
          const free = (p: XZ, n: XZ): boolean => [0.6, 1.2, 2.6].every((d) => { const q: XZ = [p[0] + n[0] * d, p[1] + n[1] * d]; return pointInRing(q, ring) && !solidAt(q, buildings); });
          const at = doorOnRing(ring, ref, free);
          if (at) doors.push({ buildingId: b.id, pos: roundPt(at) });
        }
      } else {
        // the enterable bordering outline with the longest edge along the court; the door goes on ITS wall
        let best: { b: Building; n: number } | null = null;
        for (const id of c.buildingIds) {
          const b = byId.get(id)!;
          if (!enterable(b)) continue;
          const n = b.footprint.filter((p) => nearestOnRing(ring, p).dist < 2.5).length + ring.filter((p) => nearestOnRing(b.footprint, p).dist < 2.5).length;
          if (n && (!best || n > best.n)) best = { b, n };
        }
        if (best) {
          // the point of the court's edge hugging that building, moved onto the building's wall
          let pick: XZ | null = null, pd = Infinity;
          for (const p of ring) { const q = nearestOnRing(best.b.footprint, p); if (q.dist < pd) { pd = q.dist; pick = q.point; } }
          if (pick && pd < 2.5) {
            // on the building's wall, stepping out (away from the building) into the court
            const free = (p: XZ, n: XZ): boolean => [0.6, 1.2, 2.6].every((d) => { const q: XZ = [p[0] - n[0] * d, p[1] - n[1] * d]; return pointInRing(q, ring) && !solidAt(q, buildings); });
            const at = doorOnRing(best.b.footprint, pick, free);
            if (at && !best.b.entrances.some((e) => Math.hypot(e[0] - at[0], e[1] - at[1]) < 1)) doors.push({ buildingId: best.b.id, pos: roundPt(at) });
          }
        }
      }
    }
    const { treat, ...rest } = c;
    out.push({ ...rest, ground: treat?.ground ?? ground, groundDefaulted: !treat && lawn === 0 && !paved, ...(treat ? { groundApproximate: treat.note } : {}), features, plants: plantsIn, passages, openPaths, doors });
  }
  out.sort((a, b) => (a.id < b.id ? -1 : 1));
  return out;
}

export function parsePlantsCsv(text: string): PlantRow[] {
  const rows: PlantRow[] = [];
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (const line of lines.slice(1)) {
    const f: string[] = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { f.push(cur); cur = ''; } else cur += ch;
    }
    f.push(cur);
    const lat = Number(f[3]), lon = Number(f[4]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) rows.push({ species: f[0], family: f[1], common: f[2], lat, lon, location: f[5] ?? '' });
  }
  return rows;
}

export function validateCourtyards(cs: Courtyard[], zone: Pick<Zone, 'buildings'>): string[] {
  const ids = new Set(zone.buildings.map((b) => b.id)), seen = new Set<string>(), problems: string[] = [];
  for (const c of cs) {
    if (seen.has(c.id)) problems.push(`${c.id}: duplicate`);
    seen.add(c.id);
    if (c.ring.length < 3 || c.area < MIN_AREA) problems.push(`${c.id}: degenerate ring`);
    if (signedArea(c.ring) <= 0) problems.push(`${c.id}: ring not counter-clockwise`);
    for (const id of c.buildingIds) if (!ids.has(id)) problems.push(`${c.id}: unknown building ${id}`);
    for (const d of c.doors) if (!ids.has(d.buildingId)) problems.push(`${c.id}: door on unknown building`);
    if (c.kind === 'cut' && !c.approximate && !/OSM/.test(c.source)) problems.push(`${c.id}: cut ring without OSM source must be marked approximate`);
  }
  return problems;
}
