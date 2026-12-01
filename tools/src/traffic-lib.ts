// Traffic control from OSM (pure; tools/src/traffic.ts does the I/O).
//   intersections: highway=traffic_signals nodes clustered within CLUSTER_M (US mapping puts one node per approach,
//     tagged traffic_signals:direction, a few metres before the junction); centre = the road junction nodes among /
//     near them; approaches = the vehicle roads leaving the centre, merged by bearing;
//   crossings: highway=crossing nodes, with the bearing and width of the vehicle road they lie on;
//   signs: highway=stop / give_way nodes facing the drivers they address (direction=forward|backward on the way,
//     both / all-way: every approach of the junction they stand on).
import type { SignalApproach, SignalIntersection, StreetCrossing, StreetSign, XZ, Zone, ZoneId } from '../../shared/types.ts';
import type { OsmData, OsmWay } from './osm-fetch.ts';
import { ROAD_KINDS, project, roundPt } from './osm-geo.ts';

export const CLUSTER_M = 30;
const VEHICLE = ROAD_KINDS;

export function roadWidthOf(t: Record<string, string>): number {
  const w = Number(t.width);
  if (Number.isFinite(w) && w > 2 && w < 40) return w;
  const lanes = Number(t.lanes);
  if (Number.isFinite(lanes) && lanes >= 1) return Math.min(30, lanes * 3.4 + (t.oneway === 'yes' ? 0 : 0.6));
  switch (t.highway) {
    case 'primary': case 'trunk': return 14;
    case 'secondary': return 12;
    case 'tertiary': return 10;
    case 'residential': case 'unclassified': return 8;
    case 'service': return 5;
    default: return 7;
  }
}

const unit = (a: XZ, b: XZ): XZ => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export interface RoadIndex { byNode: Map<string, OsmWay[]>; pos: (id: string) => XZ | undefined }

export function roadIndex(data: OsmData, origin: Zone['origin']): RoadIndex {
  const byNode = new Map<string, OsmWay[]>();
  for (const w of data.ways.values()) {
    if (!VEHICLE.has(w.tags.highway ?? '') || w.tags.area === 'yes') continue;
    for (const n of new Set(w.nodes)) { const l = byNode.get(n); if (l) l.push(w); else byNode.set(n, [w]); }
  }
  const cache = new Map<string, XZ>();
  return {
    byNode,
    pos: (id) => {
      let p = cache.get(id);
      if (!p) { const n = data.nodes.get(id); if (!n) return undefined; p = project(n.lat, n.lon, origin); cache.set(id, p); }
      return p;
    },
  };
}

/** Bearings of the ways leaving node `id` (one per neighbouring node, looked up 6 m along the way). */
export function legsAt(ri: RoadIndex, id: string): { dir: XZ; way: OsmWay; forward: boolean }[] {
  const p = ri.pos(id);
  if (!p) return [];
  const out: { dir: XZ; way: OsmWay; forward: boolean }[] = [];
  for (const w of ri.byNode.get(id) ?? []) {
    const i = w.nodes.indexOf(id);
    for (const step of [1, -1]) {
      let j = i + step, q: XZ | undefined;
      while (j >= 0 && j < w.nodes.length) { q = ri.pos(w.nodes[j]); if (q && Math.hypot(q[0] - p[0], q[1] - p[1]) >= 6) break; j += step; }
      if (j < 0 || j >= w.nodes.length) { j -= step; q = ri.pos(w.nodes[j]); }
      if (!q || j === i || Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.5) continue;
      out.push({ dir: unit(p, q), way: w, forward: step === 1 });
    }
  }
  return out;
}

export function buildIntersections(zoneId: ZoneId, data: OsmData, ri: RoadIndex, inBounds: (p: XZ) => boolean): SignalIntersection[] {
  const sig = [...data.nodes.values()].filter((n) => n.tags?.highway === 'traffic_signals').map((n) => ({ id: n.id, p: ri.pos(n.id)! })).filter((s) => s.p && inBounds(s.p));
  // single-link clustering
  const parent = sig.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < sig.length; i++) for (let j = i + 1; j < sig.length; j++) if (Math.hypot(sig[i].p[0] - sig[j].p[0], sig[i].p[1] - sig[j].p[1]) < CLUSTER_M) parent[find(i)] = find(j);
  const groups = new Map<number, typeof sig>();
  sig.forEach((s, i) => { const r = find(i); const g = groups.get(r); if (g) g.push(s); else groups.set(r, [s]); });
  const out: SignalIntersection[] = [];
  for (const g of groups.values()) {
    const mx = g.reduce((s, q) => s + q.p[0], 0) / g.length, mz = g.reduce((s, q) => s + q.p[1], 0) / g.length;
    // junction nodes (>= 2 vehicle ways, or a way passing through with >= 3 legs) near the cluster
    const cand: { id: string; p: XZ }[] = [];
    for (const [nid, ws] of ri.byNode) {
      const p = ri.pos(nid);
      if (!p || Math.hypot(p[0] - mx, p[1] - mz) > CLUSTER_M * 0.8 + 6) continue;
      if (ws.length >= 2 || legsAt(ri, nid).length >= 3) cand.push({ id: nid, p });
    }
    const centre: XZ = cand.length ? [cand.reduce((s, c) => s + c.p[0], 0) / cand.length, cand.reduce((s, c) => s + c.p[1], 0) / cand.length] : [mx, mz];
    // approaches: legs of the junction nodes (or of the signal nodes) pointing away from the centre, merged by bearing
    const legs: { dir: XZ; way: OsmWay; forward: boolean }[] = [];
    for (const c of cand.length ? cand : g) for (const l of legsAt(ri, c.id)) {
      const p = ri.pos(c.id)!;
      // a leg pointing back into the junction (between two junction nodes of a divided road) is not an approach
      const ahead: XZ = [p[0] + l.dir[0] * 6 - centre[0], p[1] + l.dir[1] * 6 - centre[1]];
      if (Math.hypot(ahead[0], ahead[1]) < Math.hypot(p[0] - centre[0], p[1] - centre[1]) + 2) continue;
      legs.push(l);
    }
    const approaches: SignalApproach[] = [];
    for (const l of legs) {
      const t = l.way.tags;
      // vehicles drive TOWARDS the centre on this leg unless the way is oneway away from it
      const oneway = t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout', rev = t.oneway === '-1';
      const inbound = rev ? l.forward : oneway ? !l.forward : true;
      const same = approaches.find((a) => a.dir[0] * l.dir[0] + a.dir[1] * l.dir[1] > Math.cos((25 * Math.PI) / 180));
      if (same) { same.inbound ||= inbound; same.roadWidth = Math.max(same.roadWidth, roadWidthOf(t)); continue; }
      approaches.push({ dir: [r3(l.dir[0]), r3(l.dir[1])], roadWidth: roadWidthOf(t), roadId: `way/${l.way.id}`, ...(t.name ? { name: t.name } : {}), inbound });
    }
    if (approaches.length < 2) continue;
    approaches.sort((a, b) => Math.atan2(a.dir[1], a.dir[0]) - Math.atan2(b.dir[1], b.dir[0]));
    const ids = g.map((s) => s.id).sort((a, b) => Number(a) - Number(b));
    out.push({ id: `signals/${ids[0]}`, zone: zoneId, center: roundPt(centre), nodes: ids.map((i) => `node/${i}`), approaches });
  }
  // signal nodes further apart than CLUSTER_M around ONE junction give the same centre twice: merge them
  const merged: SignalIntersection[] = [];
  for (const it of out.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const m = merged.find((x) => Math.hypot(x.center[0] - it.center[0], x.center[1] - it.center[1]) < 12);
    if (!m) { merged.push(it); continue; }
    m.nodes = [...new Set([...m.nodes, ...it.nodes])].sort();
    for (const a of it.approaches) if (!m.approaches.some((b) => b.dir[0] * a.dir[0] + b.dir[1] * a.dir[1] > Math.cos((25 * Math.PI) / 180))) m.approaches.push(a);
    m.approaches.sort((a, b) => Math.atan2(a.dir[1], a.dir[0]) - Math.atan2(b.dir[1], b.dir[0]));
  }
  return merged;
}

const KEEP = ['crossing', 'crossing:markings', 'crossing:signals', 'crossing_ref', 'tactile_paving', 'button_operated', 'traffic_signals:sound', 'traffic_signals:vibration', 'kerb', 'direction', 'stop', 'traffic_signals:direction'];
const keep = (t: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(t).filter(([k]) => KEEP.includes(k)).sort());

export function buildCrossings(zoneId: ZoneId, data: OsmData, ri: RoadIndex, inBounds: (p: XZ) => boolean, ints: SignalIntersection[]): StreetCrossing[] {
  const out: StreetCrossing[] = [];
  for (const n of data.nodes.values()) {
    if (n.tags?.highway !== 'crossing') continue;
    const p = ri.pos(n.id);
    if (!p || !inBounds(p)) continue;
    const legs = legsAt(ri, n.id);
    if (!legs.length) continue;                       // on a footway only (no vehicle road through it): nothing to paint
    const l = legs[0];
    const near = ints.find((i) => Math.hypot(i.center[0] - p[0], i.center[1] - p[1]) < 45);
    out.push({ id: `node/${n.id}`, zone: zoneId, pos: roundPt(p), roadDir: [r3(l.dir[0]), r3(l.dir[1])], roadWidth: roadWidthOf(l.way.tags), roadId: `way/${l.way.id}`, tags: keep(n.tags), ...(near ? { intersectionId: near.id } : {}) });
  }
  return out.sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5)));
}

export function buildSigns(zoneId: ZoneId, data: OsmData, ri: RoadIndex, inBounds: (p: XZ) => boolean): StreetSign[] {
  const out: StreetSign[] = [];
  for (const n of data.nodes.values()) {
    const kind = n.tags?.highway === 'stop' ? 'stop' : n.tags?.highway === 'give_way' ? 'give_way' : null;
    if (!kind) continue;
    const p = ri.pos(n.id);
    if (!p || !inBounds(p)) continue;
    const legs = legsAt(ri, n.id);
    if (!legs.length) continue;
    const d = n.tags!.direction;
    let faces: XZ[];
    if (legs.length >= 3 || n.tags!.stop === 'all') faces = legs.map((l) => l.dir);            // at the junction: one per approach
    else if (d === 'forward' || d === 'backward') {
      // traffic travelling along the way (forward) arrives from the previous node: the sign faces back along the way
      const back = legs.find((l) => l.forward === (d === 'backward'));
      faces = back ? [back.dir] : [legs[0].dir];
    } else faces = legs.map((l) => l.dir);
    out.push({ id: `node/${n.id}`, zone: zoneId, kind, pos: roundPt(p), faces: faces.map((f) => [r3(f[0]), r3(f[1])] as XZ), roadWidth: roadWidthOf(legs[0].way.tags), tags: keep(n.tags!) });
  }
  return out.sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5)));
}

export function trafficCoverage(data: OsmData): Record<string, number> {
  const c: Record<string, number> = {};
  const inc = (k: string): void => { c[k] = (c[k] ?? 0) + 1; };
  for (const n of data.nodes.values()) {
    const t = n.tags; if (!t) continue;
    if (t.highway === 'traffic_signals') { inc('highway=traffic_signals'); if (t['traffic_signals:direction']) inc(`traffic_signals:direction=${t['traffic_signals:direction']}`); }
    if (t.highway === 'crossing') { inc('highway=crossing'); inc(`crossing=${t.crossing ?? '(untagged)'}`); if (t['crossing:markings']) inc(`crossing:markings=${t['crossing:markings']}`); if (t.tactile_paving) inc(`crossing tactile_paving=${t.tactile_paving}`); if (t.button_operated) inc(`button_operated=${t.button_operated}`); if (t['crossing:signals']) inc(`crossing:signals=${t['crossing:signals']}`); }
    if (t.highway === 'stop') { inc('highway=stop'); if (t.direction) inc(`stop direction=${t.direction}`); if (t.stop) inc(`stop=${t.stop}`); }
    if (t.highway === 'give_way') inc('highway=give_way');
    if (t.highway === 'street_lamp') inc('highway=street_lamp');
  }
  for (const w of data.ways.values()) if (w.tags.footway === 'crossing') inc('footway=crossing (ways)');
  return Object.fromEntries(Object.entries(c).sort());
}
