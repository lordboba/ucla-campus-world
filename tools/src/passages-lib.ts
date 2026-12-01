// Passages: walk-through openings cut through building masses along OSM ways, as data the client applies.
//   'passage'   highway ways tagged tunnel=building_passage / covered=building_passage;
//   'arcade'    highway ways tagged covered=arcade|colonnade|yes running inside a building outline (a covered walk
//               the outline swallowed: Royce's colonnade, Pritzker / Luskin / Math Sciences breezeways ...);
//   'underpass' street-level tunnels under a structure OSM does not map as a building over the street
//               (data/passage-overrides.json: Strathmore Place under Parking Structure 8).
// For every building a way crosses, the part of the way inside the outline (+1 m) is buffered to the opening's width
// and the building is split (polyclip.ts) into full-height pieces beside the opening and pieces from the clearance
// upwards over it (`forms`). Width: width tag > lanes x 3.3 m > default per highway; clearance: maxheight > default,
// never above the building's height - 1 m. Pure: tools/src/passages.ts does the I/O.
import type { Building, Passage, PassageForm, PassageMouth, PassagePiece, PassageStrip, Polyline, XZ, Zone, ZoneId } from '../../shared/types.ts';
import type { Lidar } from './lidar.ts';
import type { OsmData, OsmWay } from './osm-fetch.ts';
import { centroid, ensureCCW, ensureCW, pointInRing, project, r1, roundPt } from './osm-geo.ts';
import { area, bufferLine, inside, intersect, subtract, type Poly, type Ring } from '../../shared/polyclip.ts';

export interface UnderpassOverride {
  id: string; name: string; osmIds: string[]; structure: string;
  deck: { minX: number; maxX: number; minZ: number; maxZ: number };
  clearance: number; deckTop: number;
  restore: { osmId: string; target: 'roads' | 'paths'; kind: string; width: number }[];
  source: string; approximate?: boolean;
}

const FOOT = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway', 'corridor']);

export function parseLength(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const ft = /^\s*(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*")?\s*$/.exec(v);
  if (ft) return Number(ft[1]) * 0.3048 + Number(ft[2] ?? 0) * 0.0254;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(m)?\s*$/.exec(v);
  return m ? Number(m[1]) : undefined;
}

export function passageKind(t: Record<string, string>): Passage['kind'] | 'covered' | undefined {
  if (!t.highway || t.area === 'yes') return undefined;
  // only openings at street level: a covered bridge / skyway (bridge, layer > 0, level > 0) or an underground way
  // (layer < 0, tunnel=yes) is not a gap in the ground storey
  if ((t.bridge && t.bridge !== 'no') || Number(t.layer) > 0 || Number(t.layer) < 0 || Number(t.level) > 0 || t.tunnel === 'yes') return undefined;
  if (t.tunnel === 'building_passage' || t.covered === 'building_passage') return 'passage';
  if (t.covered === 'arcade' || t.covered === 'colonnade' || t.covered === 'yes' || t.arcade) return 'covered';
  return undefined;
}

export function widthOf(t: Record<string, string>, kind: Passage['kind']): { width: number; src: Passage['widthSource'] } {
  const w = parseLength(t.width) ?? parseLength(t.est_width);
  if (w !== undefined && w >= 1 && w <= 30) return { width: w, src: 'osm' };
  const lanes = Number(t.lanes);
  if (Number.isFinite(lanes) && lanes >= 1 && lanes <= 6) return { width: lanes * 3.3, src: 'lanes' };
  const hw = t.highway;
  if (FOOT.has(hw)) return { width: kind === 'arcade' ? 3 : 2.6, src: 'default' };
  if (hw === 'service') return { width: 4.5, src: 'default' };
  return { width: 7, src: 'default' };
}

export function clearanceOf(t: Record<string, string>, buildingHeight: number): { clearance: number; src: Passage['clearanceSource'] } {
  const mh = parseLength(t.maxheight);
  let c: number, src: Passage['clearanceSource'];
  if (mh !== undefined && mh >= 1.8 && mh <= 10) { c = mh + 0.3; src = 'osm'; }   // signed clearance + a margin to the soffit
  else { c = FOOT.has(t.highway) ? 3.2 : 4.6; src = 'default'; }
  return { clearance: Math.max(2.4, Math.min(c, buildingHeight - 1)), src };
}

const lineOf = (w: OsmWay, data: OsmData, origin: Zone['origin']): XZ[] | null => {
  const pts: XZ[] = [];
  for (const id of w.nodes) { const n = data.nodes.get(id); if (!n) return null; pts.push(project(n.lat, n.lon, origin)); }
  return pts.length >= 2 ? pts : null;
};

/** Runs of the line inside the ring (sampled every 0.25 m), each extended `ext` m beyond both ends along the line. */
export function runsInside(line: XZ[], ring: XZ[], holes: XZ[][] = [], ext = 1): { pts: XZ[]; enter: boolean; exit: boolean }[] {
  const s: { p: XZ; in: boolean }[] = [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const p: XZ = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      s.push({ p, in: pointInRing(p, ring) && !holes.some((h) => pointInRing(p, h)) });
    }
  }
  const out: { pts: XZ[]; enter: boolean; exit: boolean }[] = [];
  for (let i = 0; i < s.length; i++) {
    if (!s[i].in) continue;
    let j = i;
    while (j + 1 < s.length && s[j + 1].in) j++;
    if (j > i) {
      const pts = s.slice(i, j + 1).map((q) => q.p);
      const ex = (a: XZ, b: XZ): XZ => { const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return [a[0] + ((a[0] - b[0]) / l) * ext, a[1] + ((a[1] - b[1]) / l) * ext]; };
      const thin = simplify(pts);
      out.push({ pts: [ex(thin[0], thin[1]), ...thin, ex(thin[thin.length - 1], thin[thin.length - 2])], enter: i > 0, exit: j < s.length - 1 });
    }
    i = j;
  }
  return out;
}

function simplify(pts: XZ[]): XZ[] {
  if (pts.length <= 2) return pts;
  const out: XZ[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-3) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const toPoly = (b: Pick<Building, 'footprint' | 'holes'>): Poly => ({ outer: b.footprint as Ring, holes: (b.holes ?? []) as Ring[] });

/** Pieces of a building after cutting the openings `cuts` (strip rings with their clearance). */
/** `clearance`: soffit height above the building's base; `fill`: top (above the base) of the solid under a raised passage floor. */
export function cutBuilding(b: Pick<Building, 'footprint' | 'holes' | 'minHeight' | 'height'>, cuts: { strip: Ring; clearance: number; fill?: number }[]): PassagePiece[] {
  let full: Poly[] = [toPoly(b)];
  const over: PassagePiece[] = [];
  const base = b.minHeight ?? 0;
  for (const c of cuts) {
    const next: Poly[] = [];
    for (const p of full) {
      for (const q of intersect(p, c.strip)) {
        const holes = q.holes.length ? (q.holes as XZ[][]) : undefined;
        if (c.clearance < b.height - 0.3) over.push({ ring: q.outer as XZ[], holes, minHeight: Math.max(base, c.clearance) });
        if (c.fill !== undefined && c.fill > base + 0.3) over.push({ ring: q.outer as XZ[], holes, ...(base > 0 ? { minHeight: base } : {}), height: Math.min(c.fill, b.height) });
      }
      next.push(...subtract(p, c.strip));
    }
    full = next;
  }
  const pieces: PassagePiece[] = full.map((p) => ({ ring: p.outer as XZ[], holes: p.holes.length ? (p.holes as XZ[][]) : undefined, ...(base > 0 ? { minHeight: base } : {}) }));
  return [...pieces, ...over].map((p) => ({ ...p, ring: ensureCCW(p.ring.map(roundPt)), holes: p.holes?.map((h) => ensureCW(h.map(roundPt))) }))
    .filter((p) => Math.abs(area(p.ring as Ring)) >= 0.2);
}

/**
 * Floor at the two ends of a cut's centre line: at a mouth, the highest ground 1.5 .. 5 m out along the way (a plaza /
 * path beyond the lidar's sag into the outline); at a dead end inside the building, the other end's floor.
 */
export function mouthFloors(P: XZ[], outside: (q: XZ) => boolean, lidar: Pick<Lidar, 'heightAt'>): [number, number] {
  const n = P.length;
  const at = (a: XZ, b: XZ): number | undefined => {
    if (!outside(a)) return undefined;
    const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, ux = (a[0] - b[0]) / l, uz = (a[1] - b[1]) / l;
    let g = -Infinity;
    for (let d = 0.5; d <= 4; d += 0.5) g = Math.max(g, lidar.heightAt(a[0] + ux * d, a[1] + uz * d));
    return g;
  };
  const s = at(P[0], P[1]), e = at(P[n - 1], P[n - 2]);
  const inner = (q: XZ): number => lidar.heightAt(q[0], q[1]);
  return [s ?? e ?? inner(P[0]), e ?? s ?? inner(P[n - 1])];
}

export interface PassageBuild { passages: Passage[]; forms: PassageForm[]; extraBuildings: Building[]; restoredWays: { target: 'roads' | 'paths'; line: Polyline }[]; onStructure: string[] }

export function buildPassages(zoneId: ZoneId, data: OsmData, zone: Pick<Zone, 'origin' | 'buildings'>, overrides: UnderpassOverride[], modelled: ReadonlySet<string>, lidar: Lidar | null = null): PassageBuild {
  const bbox = new Map<string, [number, number, number, number]>();
  for (const b of zone.buildings) {
    let a = Infinity, c = -Infinity, d = Infinity, e = -Infinity;
    for (const p of b.footprint) { a = Math.min(a, p[0]); c = Math.max(c, p[0]); d = Math.min(d, p[1]); e = Math.max(e, p[1]); }
    bbox.set(b.id, [a, c, d, e]);
  }
  const cutsOf = new Map<string, { strip: Ring; clearance: number; fill?: number }[]>();
  const passages: Passage[] = [];
  const ways = [...data.ways.values()].filter((w) => passageKind(w.tags)).sort((a, b) => Number(a.id) - Number(b.id));
  for (const w of ways) {
    const k0 = passageKind(w.tags)!;
    const line = lineOf(w, data, zone.origin);
    if (!line) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of line) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const kind: Passage['kind'] = k0 === 'passage' ? 'passage' : 'arcade';
    const { width, src: widthSource } = widthOf(w.tags, kind);
    const hits: { b: Building; runs: ReturnType<typeof runsInside> }[] = [];
    let inLen = 0, total = 0;
    for (let i = 1; i < line.length; i++) total += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    for (const b of zone.buildings) {
      const bb = bbox.get(b.id)!;
      if (b.footprint.length < 3 || maxX < bb[0] - 1 || minX > bb[1] + 1 || maxZ < bb[2] - 1 || minZ > bb[3] + 1) continue;
      const runs = runsInside(line, b.footprint, b.holes ?? []);
      if (!runs.length) continue;
      hits.push({ b, runs });
      if (b.kind !== 'part') for (const r of runs) for (let i = 2; i < r.pts.length - 1; i++) inLen += Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]);
    }
    // a covered walk is an arcade only when the outline swallowed it (mostly inside); a free-standing canopy is not
    if (!hits.length || (kind === 'arcade' && inLen < 0.5 * total)) continue;
    const mouths: PassageMouth[] = [];
    const strips: PassageStrip[] = [];
    const ids: string[] = [];
    let clearance = Infinity, clearanceSource: Passage['clearanceSource'] = 'default';
    for (const { b, runs } of hits) {
      const cl = clearanceOf(w.tags, b.height);
      if ((b.minHeight ?? 0) >= cl.clearance) continue;      // already raised over the way (a bridge part)
      ids.push(b.id);
      if (cl.clearance < clearance) { clearance = cl.clearance; clearanceSource = cl.src; }
      for (const r of runs) {
        const strip = bufferLine(r.pts as [number, number][], width) as Ring;
        const P = r.pts;
        const outside = (q: XZ): boolean => !pointInRing(q, b.footprint) || (b.holes ?? []).some((h) => pointInRing(q, h));
        // the floor: the ground just outside each mouth (the lidar ground INSIDE an outline sags towards the base)
        const entry: PassageStrip = { ring: strip.map((q) => roundPt(q as XZ)), centre: P.map(roundPt) };
        let soffitRel = cl.clearance, fill: number | undefined;
        if (lidar) {
          const base = lidar.baseOf(b.id, b.centroid);
          const ends = mouthFloors(P, outside, lidar);
          let maxGround = -Infinity, gap = 0;
          const n = P.length;
          let L = 0; for (let i = 1; i < n; i++) L += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
          let s = 0;
          for (let i = 0; i < n; i++) {
            if (i) s += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
            const g = lidar.heightAt(P[i][0], P[i][1]), f = ends[0] + ((ends[1] - ends[0]) * s) / (L || 1);
            maxGround = Math.max(maxGround, g); gap = Math.max(gap, f - g);
          }
          // densify the gap test (the centre line is simplified to its bends)
          for (let i = 1; i < n; i++) for (let k = 1; k < 8; k++) {
            const x = P[i - 1][0] + ((P[i][0] - P[i - 1][0]) * k) / 8, z = P[i - 1][1] + ((P[i][1] - P[i - 1][1]) * k) / 8;
            const g = lidar.heightAt(x, z); maxGround = Math.max(maxGround, g);
          }
          const raised = gap > 0.5;
          const floorMax = raised ? Math.max(ends[0], ends[1]) : maxGround;
          soffitRel = Math.max(cl.clearance, floorMax - base + (cl.clearance));
          if (raised) {
            entry.floor = [Math.round(ends[0] * 100) / 100, Math.round(ends[1] * 100) / 100];
            entry.apron = [outside(P[0]) ? 4 : 0, outside(P[n - 1]) ? 4 : 0];
            fill = Math.min(ends[0], ends[1]) - base - 0.05;
          }
        }
        strips.push(entry);
        const list = cutsOf.get(b.id) ?? [];
        list.push({ strip, clearance: soffitRel, ...(fill !== undefined ? { fill } : {}) });
        cutsOf.set(b.id, list);
        if (b.kind === 'part') continue;
        const dir = (a: XZ, c: XZ): XZ => { const l = Math.hypot(a[0] - c[0], a[1] - c[1]) || 1; return [r1((a[0] - c[0]) / l * 100) / 100, r1((a[1] - c[1]) / l * 100) / 100]; };
        // a mouth wherever the opening reaches open ground: the cut's end (1 m beyond the run) is outside the outline
        // (also when the way itself ends ON the outline, as building_passage ways usually do)
        if (r.enter || outside(P[0])) mouths.push({ pos: roundPt(P[1]), out: dir(P[0], P[1]), buildingId: b.id });
        if (r.exit || outside(P[P.length - 1])) mouths.push({ pos: roundPt(P[P.length - 2]), out: dir(P[P.length - 1], P[P.length - 2]), buildingId: b.id });
      }
    }
    if (!ids.length) continue;
    passages.push({
      id: `way/${w.id}`, zone: zoneId, kind, osmIds: [`way/${w.id}`], ...(w.tags.name ? { name: w.tags.name } : {}), highway: w.tags.highway,
      buildingIds: ids, line: line.map(roundPt), width: r1(width), widthSource, clearance: r1(clearance), clearanceSource, mouths, strips,
      ...(ids.some((id) => modelled.has(id)) ? { modelled: ids.filter((id) => modelled.has(id)) } : {}),
      source: kind === 'passage' ? `OSM ${w.tags.tunnel === 'building_passage' ? 'tunnel' : 'covered'}=building_passage` : `OSM covered=${w.tags.covered ?? 'arcade'} inside the building outline`,
    });
  }

  // underpasses (overrides): a synthetic deck over the street + the street restored at grade
  const extraBuildings: Building[] = [];
  const restoredWays: PassageBuild['restoredWays'] = [];
  const onStructure: string[] = [];
  for (const o of overrides) {
    const ring: XZ[] = [[o.deck.minX, o.deck.minZ], [o.deck.maxX, o.deck.minZ], [o.deck.maxX, o.deck.maxZ], [o.deck.minX, o.deck.maxZ]];
    const deckId = `synthetic/${o.id}-deck`;
    extraBuildings.push({
      id: deckId, name: undefined, kind: 'part', footprint: ensureCCW(ring), height: o.deckTop, minHeight: o.clearance, levels: 2,
      centroid: roundPt(centroid(ring)), entrances: [], color: '#a9a49a',
    } as Building);
    const lines: XZ[][] = [];
    for (const r of o.restore) {
      const w = data.ways.get(r.osmId.replace('way/', ''));
      const l = w && lineOf(w, data, zone.origin);
      if (!l) throw new Error(`passage override ${o.id}: ${r.osmId} not in the raw OSM`);
      restoredWays.push({ target: r.target, line: { id: r.osmId, kind: r.kind, ...(w.tags.name ? { name: w.tags.name } : {}), width: r.width, points: l.map(roundPt) } });
      if (o.osmIds.includes(r.osmId)) lines.push(l);
    }
    // bridge ways (layer > 0) mostly over the deck are ON the structure, not at street level
    for (const w of data.ways.values()) {
      if (!w.tags.highway || !w.tags.bridge || w.tags.bridge === 'no' || !(Number(w.tags.layer ?? 1) > 0)) continue;
      const l = lineOf(w, data, zone.origin);
      if (!l) continue;
      const runs = runsInside(l, ring, [], 0);
      let inL = 0, tot = 0;
      for (let i = 1; i < l.length; i++) tot += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
      for (const r of runs) for (let i = 1; i < r.pts.length; i++) inL += Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]);
      if (tot > 0 && inL >= 0.3 * tot) onStructure.push(`way/${w.id}`);
    }
    const main = lines[0] ?? [];
    const mouths: PassageMouth[] = main.length ? [
      { pos: roundPt(main[0]), out: [Math.sign(main[0][0] - main[main.length - 1][0]), 0], buildingId: deckId },
      { pos: roundPt(main[main.length - 1]), out: [Math.sign(main[main.length - 1][0] - main[0][0]), 0], buildingId: deckId },
    ] : [];
    passages.push({
      id: `override/${o.id}`, zone: zoneId, kind: 'underpass', osmIds: o.osmIds, name: o.name, highway: 'unclassified',
      buildingIds: [deckId, o.structure], line: main.map(roundPt), width: r1(o.deck.maxZ - o.deck.minZ), widthSource: 'override',
      clearance: o.clearance, clearanceSource: 'override', mouths, source: o.source, ...(o.approximate ? { approximate: true } : {}),
    });
  }

  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  const forms: PassageForm[] = [...cutsOf.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([id, cuts]) => ({ buildingId: id, pieces: cutBuilding(byId.get(id)!, cuts) }));
  return { passages, forms, extraBuildings, restoredWays, onStructure: onStructure.sort() };
}

export function validatePassages(pb: PassageBuild, zone: Pick<Zone, 'buildings'>): string[] {
  const ids = new Set([...zone.buildings.map((b) => b.id), ...pb.extraBuildings.map((b) => b.id)]);
  const out: string[] = [];
  for (const p of pb.passages) {
    for (const id of p.buildingIds) if (!ids.has(id)) out.push(`${p.id}: unknown building ${id}`);
    if (!(p.width > 0.5) || !(p.clearance >= 2.3)) out.push(`${p.id}: width ${p.width} / clearance ${p.clearance}`);
  }
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  for (const f of pb.forms) {
    const b = byId.get(f.buildingId);
    if (!b) { out.push(`form for unknown ${f.buildingId}`); continue; }
    // the pieces never add mass: every piece vertex lies inside (or on) the original outline
    for (const p of f.pieces) for (const q of p.ring) if (!pointInRing(q, b.footprint) && !b.footprint.some((r) => Math.hypot(r[0] - q[0], r[1] - q[1]) < 0.3) && !onEdge(q, b.footprint)) { out.push(`${f.buildingId}: piece vertex ${q} outside the outline`); break; }
  }
  return out;
}

function onEdge(p: XZ, ring: XZ[]): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
    if (Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1]) < 0.15) return true;
  }
  return false;
}

export { inside };
