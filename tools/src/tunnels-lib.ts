// Underground level for zone 'ucla' (TunnelFile, see shared/types.ts).
//  - extractOsmTunnels: the REAL tunnel-like geometry OpenStreetMap has (road / foot tunnels, building passages, culverts)
//  - buildTunnelFile:   those + a PROCEDURAL utility-tunnel network. UCLA's real steam-tunnel layout is not published;
//                       the procedural part is an imaginative approximation: rectilinear trunks under the main campus
//                       axes, laterals into named buildings, a few chambers, spurs and dead ends.
// Everything is deterministic (no randomness): the same ucla.json + OSM cache gives the same output.
import type {
  Building, TunnelCulvert, TunnelFile, TunnelNode, TunnelPassage, TunnelSegment, TunnelStamp, XZ, Zone,
} from '../../shared/types.ts';
import type { OsmData } from './osm-fetch.ts';
import {
  clipLineToRect, dedupeLine, distPointSeg, highwayWidth, inRect, lineLength, pointInRing, project, r1, roundPt, signedArea,
  type LatLon, type Rect, type Tags,
} from './osm-geo.ts';

export const TUNNEL_DISCLAIMER =
  'UCLA\'s real steam and utility tunnel layout is not published. Every node and segment marked source "procedural" ' +
  'is an imaginative approximation generated for exploration (rectilinear trunks under the main campus axes with ' +
  'laterals to buildings) and is NOT the real UCLA tunnel layout; chamber, trunk and stamp names are descriptive or ' +
  'fictional. Only segments marked source "osm", and the "passages" and "culverts" lists, are real mapped features ' +
  'from OpenStreetMap.';
export const TUNNEL_ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';

// ---------------------------------------------------------------- OSM part

export interface OsmTunnelWay {
  osmId: string; tags: Tags; nodeIds: string[]; points: XZ[]; length: number;
}
export interface OsmTunnelReport {
  tagCounts: Record<string, number>;           // every tunnel-like tag combination seen on ways in the zone
  included: { osmId: string; name?: string; highway: string; tunnel: string; layer?: string; length: number }[];
  excluded: { osmId: string; reason: string; name?: string; length: number; tags: string }[];
  passages: number; passageLength: number;
  culverts: { osmId: string; name?: string; waterway: string; lengthInZone: number }[];
  undergroundBuildings: { osmId: string; name?: string }[];
}
export interface OsmTunnelExtract {
  tunnels: OsmTunnelWay[];
  passages: TunnelPassage[];
  culverts: TunnelCulvert[];
  report: OsmTunnelReport;
}

const FOOT_HIGHWAYS = new Set(['footway', 'path', 'steps', 'pedestrian', 'cycleway', 'corridor']);

/** Scan raw OSM for tunnel-like ways inside `bounds` (zone-local metres). */
export function extractOsmTunnels(data: OsmData, origin: LatLon, bounds: Rect): OsmTunnelExtract {
  const report: OsmTunnelReport = { tagCounts: {}, included: [], excluded: [], passages: 0, passageLength: 0, culverts: [], undergroundBuildings: [] };
  const tunnels: OsmTunnelWay[] = [];
  const passages: TunnelPassage[] = [];
  const culverts: TunnelCulvert[] = [];
  const count = (k: string) => { report.tagCounts[k] = (report.tagCounts[k] ?? 0) + 1; };
  const ids = [...data.ways.keys()].sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const w = data.ways.get(id)!;
    const t = w.tags;
    const layer = parseFloat(t.layer ?? '0');
    const level = parseFloat(t.level ?? '0');
    const isTunnel = !!t.tunnel && t.tunnel !== 'no';
    const keys: string[] = [];
    if (isTunnel) keys.push(`tunnel=${t.tunnel}`);
    if (t.highway && layer < 0 && !isTunnel) keys.push('highway + layer<0 (no tunnel tag)');
    if (t.highway && level < 0 && !isTunnel) keys.push('highway + level<0 (no tunnel tag)');
    if (t.covered && t.covered !== 'no') keys.push(`covered=${t.covered}`);
    if (t.indoor) keys.push(`indoor=${t.indoor}`);
    if (t.highway === 'corridor') keys.push('highway=corridor');
    if (t.man_made === 'tunnel') keys.push('man_made=tunnel');
    if (t.location === 'underground') keys.push('location=underground');
    if (!keys.length) continue;
    const nodes = w.nodes.map(n => data.nodes.get(n));
    if (nodes.some(n => !n)) continue; // way continues outside the cached tiles
    const raw = nodes.map(n => project(n!.lat, n!.lon, origin));
    if (!raw.some(p => inRect(p, bounds))) continue;
    for (const k of keys) count(k);
    const points = raw.map(roundPt);
    const length = r1(lineLength(points));
    const osmId = `way/${id}`;
    const brief = Object.entries(t).filter(([k]) => !k.startsWith('tiger:') && !k.includes('etymology')).map(([k, v]) => `${k}=${v}`).join(' ');
    const excl = (reason: string) => report.excluded.push({ osmId, reason, name: t.name, length, tags: brief });

    if (t.building && t.location === 'underground') { report.undergroundBuildings.push({ osmId, name: t.name }); continue; }
    if (t.waterway && isTunnel) {
      const pieces = clipLineToRect(raw, bounds).map(p => dedupeLine(p.map(roundPt))).filter(p => p.length >= 2);
      let len = 0;
      pieces.forEach((pts, i) => {
        len += lineLength(pts);
        culverts.push({ osmId: pieces.length > 1 ? `${osmId}#${i}` : osmId, name: t.name, waterway: t.waterway, y: layer <= -2 ? -9 : -7, points: pts });
      });
      report.culverts.push({ osmId, name: t.name, waterway: t.waterway, lengthInZone: r1(len) });
      continue;
    }
    if (t.railway) { excl('railway (proposed subway alignment, not built)'); continue; }
    if (!t.highway) { excl('not a highway / waterway'); continue; }
    if (t.tunnel === 'building_passage' || t.covered === 'building_passage') {
      if (!raw.every(p => inRect(p, bounds))) { excl('building passage partly outside the zone'); continue; }
      passages.push({ osmId, name: t.name, highway: t.highway, width: highwayWidth(t), points: dedupeLine(points) });
      report.passages++; report.passageLength = r1(report.passageLength + length);
      continue;
    }
    if (!isTunnel) {
      excl(t.covered ? 'covered walkway / colonnade at grade, not a tunnel' : 'layer/level<0 without tunnel tag (parking-structure aisle, sunken path or tagging quirk)');
      continue;
    }
    if (t.golf || t.access === 'private') { excl('private golf-course cart tunnel (Bel-Air Country Club), off campus'); continue; }
    if (!raw.every(p => inRect(p, bounds))) { excl('tunnel partly outside the zone'); continue; }
    const pts = dedupeLine(points);
    if (pts.length < 2) { excl('degenerate'); continue; }
    tunnels.push({ osmId, tags: t, nodeIds: w.nodes.slice(), points, length });
    report.included.push({ osmId, name: t.name, highway: t.highway, tunnel: t.tunnel, layer: t.layer, length });
  }
  return { tunnels, passages, culverts, report };
}

// ---------------------------------------------------------------- procedural part

const GRID = 8;            // laterals and trunks run on an 8 m grid so parallel runs never crowd each other
const TRUNK_W = 3, LATERAL_W = 2.4, HEIGHT = 2.6;
const MAX_LATERAL = 230;   // m: buildings further than this from every trunk stay unserved

interface TrunkDef { name: string; pts: XZ[] }
/** Imagined trunk lines (zone-local metres, all on the 8 m grid). Chosen to follow real open axes of the campus. */
export const TRUNKS: TrunkDef[] = [
  { name: 'Bruin Walk Trunk', pts: [[-616, 0], [400, 0]] },                 // E-W under Bruin Walk, the Hill to the Inverted Fountain
  { name: 'Dickson Court Trunk', pts: [[-72, -136], [488, -136]] },         // E-W under Wilson Plaza / Janss Steps / Dickson Court
  { name: 'Westwood Plaza Trunk', pts: [[-72, -136], [-72, 616]] },         // N-S under Westwood Plaza to the medical centre
  { name: 'North Campus Spine', pts: [[280, 0], [280, -480]] },             // N-S between Haines / Kaplan and north campus
  { name: 'North Campus Cross Trunk', pts: [[216, -480], [416, -480]] },    // E-W north of the research library
  { name: 'Science Spine', pts: [[184, 0], [184, 440]] },                   // N-S from Powell down through the Court of Sciences
  { name: 'Court of Sciences Loop', pts: [[184, 200], [144, 200], [144, 368], [184, 368]] },
  { name: 'South Campus Trunk', pts: [[-304, 440], [344, 440]] },           // E-W under Charles E. Young Drive South
  { name: 'Hill Trunk', pts: [[-616, -232], [-616, 112]] },                 // N-S under Sproul Plaza on the Hill
];

/** Buildings the laterals try to reach, in priority order (first name match with the largest footprint wins). */
export const BUILDING_WISHLIST: RegExp[] = [
  /^royce hall/i, /^powell library/i, /^kerckhoff hall/i, /^ackerman union/i, /^boelter hall/i, /^math(ematical)? sciences/i,
  /^young hall/i, /^franz hall/i, /^bunche hall/i, /^murphy hall/i, /^haines hall/i, /^kaplan hall/i, /^moore hall/i,
  /^dodd hall/i, /^public affairs/i, /young research library/i, /^schoenberg/i, /^engineering iv\b/i, /^engineering v\b/i,
  /^engineering vi\b/i, /^geology/i, /^slichter/i, /^knudsen hall/i, /^physics (&|and) astronomy/i, /^life sciences building/i,
  /^boyer hall/i, /^center for health sciences/i, /pauley pavilion/i, /wooden center/i,
  /^campbell hall/i, /^rolfe hall/i, /^perloff hall/i, /^broad art center/i, /^macgowan hall/i, /^melnitz hall/i,
  /^school of law/i, /^fowler museum/i, /^kaufman hall/i, /^student activities center/i, /^california nanosystems/i,
  /^factor /i, /^semel institute/i, /^ronald reagan ucla medical center/i, /^luskin conference center/i,
  /^terasaki life sciences/i, /cogen/i, /^faculty center/i,
  // the Hill
  /^sproul hall/i, /^rieber hall/i, /^de neve commons/i, /^covel commons/i, /^dykstra hall/i,
];
const MAX_CODE_EXTRAS = 4;      // further buildings with a registrar `code`, largest first ...
const MAX_EXTRA_LATERAL = 60;   // ... but only when a short lateral reaches them

interface PointDef { at: XZ; kind: TunnelNode['kind']; accessKind?: TunnelNode['accessKind']; name: string; key: string; size?: [number, number, number]; near?: RegExp }
/** Outdoor accesses and chambers that sit directly on a trunk line. */
const TRUNK_POINTS: PointDef[] = [
  { at: [-72, 16], kind: 'access', accessKind: 'stair', name: 'Bruin Plaza', key: 'bruin-plaza' },
  { at: [144, 280], kind: 'access', accessKind: 'stair', name: 'Court of Sciences', key: 'court-of-sciences' },
  { at: [344, -136], kind: 'access', accessKind: 'hatch', name: 'Dickson Court', key: 'dickson-court' },
  { at: [-72, 616], kind: 'access', accessKind: 'stair', name: 'Westwood Plaza South', key: 'westwood-plaza-south' },
  { at: [184, 0], kind: 'chamber', name: 'Steam Junction', key: 'steam-junction', size: [10, 10, 4.5] },
  { at: [280, -480], kind: 'chamber', name: 'North Vault', key: 'north-vault', size: [9, 12, 4] },
  { at: [-216, 440], kind: 'chamber', name: 'Cogeneration Valve Hall', key: 'cogen-hall', size: [14, 10, 5], near: /cogen|steam plant|central plant|energy systems/i },
];
interface SpurDef { name: string; pts: XZ[]; end?: PointDef }
/** Spurs off the trunks: outdoor hatches, a chamber and plain dead ends for exploration. */
const SPURS: SpurDef[] = [
  { name: 'Fountain Drain Gallery', pts: [[296, 0], [296, 88]], end: { at: [296, 88], kind: 'access', accessKind: 'hatch', name: 'Inverted Fountain', key: 'inverted-fountain' } },
  { name: 'Sculpture Garden Spur', pts: [[368, -480], [368, -456]], end: { at: [368, -456], kind: 'access', accessKind: 'hatch', name: 'Murphy Sculpture Garden', key: 'sculpture-garden' } },
  { name: 'De Neve Plaza Spur', pts: [[-568, 0], [-568, 24]], end: { at: [-568, 24], kind: 'access', accessKind: 'stair', name: 'De Neve Plaza', key: 'de-neve-plaza' } },
  { name: 'Pump Room Spur', pts: [[184, 280], [164, 280]], end: { at: [164, 280], kind: 'chamber', name: 'Court of Sciences Pump Room', key: 'pump-room', size: [8, 8, 4] } },
  { name: 'Track Stub', pts: [[-456, 0], [-456, -56]], end: { at: [-456, -56], kind: 'deadend', name: 'Sealed bulkhead', key: 'track-stub' } },
  { name: 'Canyon Stub', pts: [[-616, -232], [-616, -296]], end: { at: [-616, -296], kind: 'deadend', name: 'Sealed bulkhead', key: 'canyon-stub' } },
  { name: 'Strathmore Stub', pts: [[-72, 304], [-112, 304]], end: { at: [-112, 304], kind: 'deadend', name: 'Flooded sump', key: 'strathmore-stub' } },
  { name: 'Hilgard Stub', pts: [[416, -480], [416, -528]], end: { at: [416, -528], kind: 'deadend', name: 'Bricked-up arch', key: 'hilgard-stub' } },
  { name: 'Botanical Stub', pts: [[344, 440], [344, 504]], end: { at: [344, 504], kind: 'deadend', name: 'Collapsed section', key: 'botanical-stub' } },
  { name: 'Gayley Stub', pts: [[-304, 440], [-304, 392]], end: { at: [-304, 392], kind: 'deadend', name: 'Sealed bulkhead', key: 'gayley-stub' } },
  { name: 'Janss Stub', pts: [[72, -136], [72, -168]], end: { at: [72, -168], kind: 'deadend', name: 'Old coal chute', key: 'janss-stub' } },
];

type Role = NonNullable<TunnelSegment['role']>;
interface Wire { pts: XZ[]; name: string; role: Role; prio: number }
interface Special { kind: TunnelNode['kind']; accessKind?: TunnelNode['accessKind']; buildingId?: string; label?: string; surfacePos?: XZ; size?: [number, number, number]; key?: string; osmNodeId?: string; y?: number }

const ROLE_PRIO: Record<Role, number> = { trunk: 3, lateral: 2, spur: 1, link: 0 };
const dm = (v: number) => Math.round(v * 10);              // metres -> integer decimetres
const keyOf = (p: XZ) => `${dm(p[0])},${dm(p[1])}`;
const ringArea = (b: Building) => Math.abs(signedArea(b.footprint));

/** Smooth, deterministic floor level: about -4 to -6 m. */
export function depthAt(p: XZ): number {
  return r1(-5 + 0.7 * Math.sin(p[0] / 160) + 0.5 * Math.cos(p[1] / 130));
}

interface AxisSeg { horizontal: boolean; c: number; lo: number; hi: number } // horizontal: z = c, x in [lo, hi]
function axisSegs(pts: XZ[]): AxisSeg[] {
  const out: AxisSeg[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (Math.abs(a[1] - b[1]) < 1e-6) out.push({ horizontal: true, c: a[1], lo: Math.min(a[0], b[0]), hi: Math.max(a[0], b[0]) });
    else if (Math.abs(a[0] - b[0]) < 1e-6) out.push({ horizontal: false, c: a[0], lo: Math.min(a[1], b[1]), hi: Math.max(a[1], b[1]) });
    else throw new Error(`wire is not axis-aligned: ${JSON.stringify(pts)}`);
  }
  return out;
}

/** Where the line (running coordinate = v, perpendicular to the trunk) crosses the footprint: perpendicular coordinates. */
function crossings(ring: XZ[], horizontalTrunk: boolean, v: number): number[] {
  const out: number[] = [];
  const ai = horizontalTrunk ? 0 : 1, pi = 1 - ai;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if ((a[ai] > v) === (b[ai] > v)) continue;
    out.push(a[pi] + ((v - a[ai]) / (b[ai] - a[ai])) * (b[pi] - a[pi]));
  }
  return out;
}

interface LateralPlan { cost: number; wire: XZ[]; access: XZ; entry: XZ }
/** Best straight lateral from any trunk into the building: perpendicular to the trunk on a grid line, ending just inside the footprint. */
function planLateral(b: Building, trunkSegs: AxisSeg[]): LateralPlan | undefined {
  const xs = b.footprint.map(p => p[0]), zs = b.footprint.map(p => p[1]);
  let best: LateralPlan | undefined;
  for (const s of trunkSegs) {
    const ai = s.horizontal ? 0 : 1;
    const lo = Math.min(...(s.horizontal ? xs : zs)), hi = Math.max(...(s.horizontal ? xs : zs));
    const cands: number[] = [];
    for (let v = Math.ceil((lo + 3) / GRID) * GRID; v <= hi - 3; v += GRID) cands.push(v);
    for (const v of cands) {
      const mk = (along: number, perp: number): XZ => (s.horizontal ? [along, perp] : [perp, along]);
      const onTrunk = mk(v, s.c);
      if (pointInRing(onTrunk, b.footprint)) continue; // trunk runs under this building here: use another line
      const hits = crossings(b.footprint, s.horizontal, v).sort((p, q) => Math.abs(p - s.c) - Math.abs(q - s.c));
      if (!hits.length) continue;
      const dir = Math.sign(hits[0] - s.c) || 1;
      let access: XZ | undefined;
      for (const inset of [2.5, 1.2]) {
        const a = roundPt(mk(v, hits[0] + dir * inset));
        if (pointInRing(a, b.footprint) && !(b.holes ?? []).some(h => pointInRing(a, h))) { access = a; break; }
      }
      if (!access) continue;
      const ext = v < s.lo ? s.lo - v : v > s.hi ? v - s.hi : 0;
      const run = Math.abs(hits[0] - s.c);
      const cost = run + 1.3 * ext + 0.02 * Math.abs(v - b.centroid[ai]);
      if (run + ext > MAX_LATERAL) continue;
      if (best && cost >= best.cost - 1e-9) continue;
      const wire: XZ[] = ext > 0 ? [mk(v < s.lo ? s.lo : s.hi, s.c), onTrunk, access] : [onTrunk, access];
      best = { cost, wire, access, entry: roundPt(mk(v, hits[0])) };
    }
  }
  return best;
}

/** Axis-aligned link from an arbitrary point to the trunk network (first leg snaps onto the grid). */
function planLink(p: XZ, trunkSegs: AxisSeg[]): { cost: number; wire: XZ[] } {
  let best: { cost: number; wire: XZ[] } | undefined;
  for (const s of trunkSegs) {
    const along = s.horizontal ? p[0] : p[1], perp = s.horizontal ? p[1] : p[0];
    const mk = (a: number, q: number): XZ => (s.horizontal ? [a, q] : [q, a]);
    for (const v of [Math.floor(along / GRID) * GRID, Math.ceil(along / GRID) * GRID]) {
      const ext = v < s.lo ? s.lo - v : v > s.hi ? v - s.hi : 0;
      const cost = Math.abs(perp - s.c) + Math.abs(v - along) + 1.3 * ext;
      if (best && cost >= best.cost - 1e-9) continue;
      const wire = dedupeLine([p, mk(v, perp), mk(v, s.c), ...(ext > 0 ? [mk(v < s.lo ? s.lo : s.hi, s.c)] : [])]);
      best = { cost, wire };
    }
  }
  return best!;
}

export interface ProceduralStats {
  served: { id: string; name: string; lateral: number }[];
  unmatched: string[];                    // wishlist patterns with no building in ucla.json
  unreachable: string[];                  // matched but further than MAX_LATERAL from every trunk
  warnings: string[];
}

/** Pick the buildings to serve: wishlist first, then a few more with a registrar code. */
export function pickBuildings(zone: Zone): { picked: Building[]; extras: Building[]; unmatched: string[] } {
  const named = zone.buildings.filter(b => b.name && b.kind !== 'part' && b.footprint.length >= 3);
  const picked: Building[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();
  for (const re of BUILDING_WISHLIST) {
    const m = named.filter(b => re.test(b.name!) && !seen.has(b.id)).sort((a, b) => ringArea(b) - ringArea(a) || (a.id < b.id ? -1 : 1));
    if (!m.length) { unmatched.push(re.source); continue; }
    picked.push(m[0]); seen.add(m[0].id);
  }
  const extras = named.filter(b => b.code && !seen.has(b.id)).sort((a, b) => ringArea(b) - ringArea(a) || (a.id < b.id ? -1 : 1));
  return { picked, extras, unmatched };
}

interface Unit { a: string; b: string; pa: XZ; pb: XZ; wire: Wire }

/** Split axis-aligned wires at every endpoint / crossing / special point and merge duplicates into a planar graph. */
function planarize(wires: Wire[], specials: Map<string, Special>): { units: Unit[]; points: Map<string, XZ> } {
  const segs: { a: XZ; b: XZ; wire: Wire }[] = [];
  for (const w of wires) for (let i = 1; i < w.pts.length; i++) {
    const a = w.pts[i - 1], b = w.pts[i];
    if (keyOf(a) === keyOf(b)) continue;
    if (dm(a[0]) !== dm(b[0]) && dm(a[1]) !== dm(b[1])) throw new Error(`wire "${w.name}" is not axis-aligned`);
    segs.push({ a, b, wire: w });
  }
  const cand = new Map<string, [number, number]>(); // decimetre points
  const add = (x: number, z: number) => cand.set(`${x},${z}`, [x, z]);
  for (const s of segs) { add(dm(s.a[0]), dm(s.a[1])); add(dm(s.b[0]), dm(s.b[1])); }
  for (const k of specials.keys()) { const [x, z] = k.split(',').map(Number); add(x, z); }
  const H = segs.filter(s => dm(s.a[1]) === dm(s.b[1])), V = segs.filter(s => dm(s.a[0]) === dm(s.b[0]));
  for (const h of H) for (const v of V) {
    const x = dm(v.a[0]), z = dm(h.a[1]);
    if (x >= Math.min(dm(h.a[0]), dm(h.b[0])) && x <= Math.max(dm(h.a[0]), dm(h.b[0])) &&
        z >= Math.min(dm(v.a[1]), dm(v.b[1])) && z <= Math.max(dm(v.a[1]), dm(v.b[1]))) add(x, z);
  }
  const all = [...cand.values()];
  const units = new Map<string, Unit>();
  const points = new Map<string, XZ>();
  for (const s of segs) {
    const horiz = dm(s.a[1]) === dm(s.b[1]);
    const fi = horiz ? 1 : 0, ri = 1 - fi;
    const fixed = dm(s.a[fi]), lo = Math.min(dm(s.a[ri]), dm(s.b[ri])), hi = Math.max(dm(s.a[ri]), dm(s.b[ri]));
    const on = all.filter(p => p[fi] === fixed && p[ri] >= lo && p[ri] <= hi).sort((p, q) => p[ri] - q[ri]);
    for (let i = 1; i < on.length; i++) {
      const ka = `${on[i - 1][0]},${on[i - 1][1]}`, kb = `${on[i][0]},${on[i][1]}`;
      const pa: XZ = [on[i - 1][0] / 10, on[i - 1][1] / 10], pb: XZ = [on[i][0] / 10, on[i][1] / 10];
      points.set(ka, pa); points.set(kb, pb);
      const k = `${ka}|${kb}`;
      const old = units.get(k);
      if (!old || s.wire.prio > old.wire.prio) units.set(k, { a: ka, b: kb, pa, pb, wire: s.wire });
    }
  }
  return { units: [...units.values()], points };
}

export interface BuildResult { file: TunnelFile; stats: ProceduralStats }

export function buildTunnelFile(zone: Zone, osm: OsmTunnelExtract, generatedAt: string): BuildResult {
  const stats: ProceduralStats = { served: [], unmatched: [], unreachable: [], warnings: [] };
  const wires: Wire[] = [];
  const specials = new Map<string, Special>();
  const inAnyBuilding = (p: XZ) => zone.buildings.find(b => b.kind !== 'part' && pointInRing(p, b.footprint) && !(b.holes ?? []).some(h => pointInRing(p, h)));
  const setSpecial = (p: XZ, s: Special) => {
    const k = keyOf(p);
    if (specials.has(k)) stats.warnings.push(`two special nodes at ${k}: keeping "${specials.get(k)!.label}"`);
    else specials.set(k, s);
  };

  // trunks, their on-line points, spurs
  for (const t of TRUNKS) wires.push({ pts: t.pts, name: t.name, role: 'trunk', prio: ROLE_PRIO.trunk });
  const trunkSegs = TRUNKS.flatMap(t => axisSegs(t.pts));
  const addPoint = (d: PointDef) => {
    const s: Special = { kind: d.kind, key: d.key };
    if (d.kind === 'access') {
      s.accessKind = d.accessKind; s.surfacePos = d.at; s.label = `↑ ${d.name} (${d.accessKind})`;
      const b = inAnyBuilding(d.at);
      if (b) stats.warnings.push(`outdoor access "${d.name}" comes up inside ${b.name ?? b.id}`);
    } else if (d.kind === 'chamber') {
      s.label = d.name; s.size = d.size;
      if (d.near) {
        const near = zone.buildings.filter(b => b.name && d.near!.test(b.name))
          .map(b => ({ b, d: Math.hypot(b.centroid[0] - d.at[0], b.centroid[1] - d.at[1]) })).sort((p, q) => p.d - q.d)[0];
        if (near && near.d < 150) s.buildingId = near.b.id;
      }
    } else s.label = d.name;
    setSpecial(d.at, s);
  };
  TRUNK_POINTS.forEach(addPoint);
  for (const sp of SPURS) {
    wires.push({ pts: sp.pts, name: sp.name, role: 'spur', prio: ROLE_PRIO.spur });
    if (sp.end) addPoint(sp.end);
  }

  // laterals into buildings
  const { picked, extras, unmatched } = pickBuildings(zone);
  stats.unmatched = unmatched;
  let extraCount = 0;
  for (const b of [...picked, ...extras]) {
    const isExtra = !picked.includes(b);
    if (isExtra && extraCount >= MAX_CODE_EXTRAS) break;
    const plan = planLateral(b, trunkSegs);
    if (isExtra && (!plan || lineLength(plan.wire) > MAX_EXTRA_LATERAL)) continue;
    if (!plan) { stats.unreachable.push(b.name!); continue; }
    if (isExtra) extraCount++;
    wires.push({ pts: plan.wire, name: `${b.name} lateral`, role: 'lateral', prio: ROLE_PRIO.lateral });
    setSpecial(plan.access, { kind: 'access', accessKind: 'basement-door', buildingId: b.id, label: `↑ ${b.name}`, surfacePos: plan.entry });
    stats.served.push({ id: b.id, name: b.name!, lateral: r1(lineLength(plan.wire)) });
  }

  // real OSM tunnels: nodes at way ends and at nodes shared between ways
  const use = new Map<string, number>();
  for (const w of osm.tunnels) w.nodeIds.forEach((n, i) => use.set(n, (use.get(n) ?? 0) + (i === 0 || i === w.nodeIds.length - 1 ? 2 : 1)));
  interface OsmPiece { way: OsmTunnelWay; pts: XZ[]; na: string; nb: string; idx: number }
  const pieces: OsmPiece[] = [];
  const osmNodePos = new Map<string, XZ>();
  for (const w of osm.tunnels) {
    let start = 0, idx = 0;
    for (let i = 1; i < w.nodeIds.length; i++) {
      if (i < w.nodeIds.length - 1 && (use.get(w.nodeIds[i]) ?? 0) < 2) continue;
      const pts = dedupeLine(w.points.slice(start, i + 1));
      if (pts.length >= 2 && lineLength(pts) >= 0.5) {
        pieces.push({ way: w, pts, na: w.nodeIds[start], nb: w.nodeIds[i], idx: idx++ });
        osmNodePos.set(w.nodeIds[start], pts[0]); osmNodePos.set(w.nodeIds[i], pts[pts.length - 1]);
      }
      start = i;
    }
  }
  // union-find over OSM nodes; nearby components are tied together with short cross-passages, then one link per cluster
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(x, r); return r; };
  for (const n of osmNodePos.keys()) parent.set(n, n);
  for (const p of pieces) parent.set(find(p.na), find(p.nb));
  const osmNodeIds = [...osmNodePos.keys()].sort((a, b) => Number(a) - Number(b));
  const crossPassages: { na: string; nb: string }[] = [];
  for (;;) {
    let best: { d: number; a: string; b: string } | undefined;
    for (const a of osmNodeIds) for (const b of osmNodeIds) {
      if (a >= b || find(a) === find(b)) continue;
      const pa = osmNodePos.get(a)!, pb = osmNodePos.get(b)!;
      const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (d >= 0.5 && d <= 20 && (!best || d < best.d - 1e-9)) best = { d, a, b };
    }
    if (!best) break;
    crossPassages.push({ na: best.a, nb: best.b });
    parent.set(find(best.a), find(best.b));
  }
  const clusters = new Map<string, string[]>();
  for (const n of osmNodeIds) { const r = find(n); clusters.set(r, [...(clusters.get(r) ?? []), n]); }
  const linkedOsmNodes = new Set<string>();
  for (const members of clusters.values()) {
    let best: { cost: number; wire: XZ[]; n: string } | undefined;
    for (const n of members) {
      const l = planLink(osmNodePos.get(n)!, trunkSegs);
      if (!best || l.cost < best.cost - 1e-9) best = { ...l, n };
    }
    const way = pieces.find(p => p.na === best!.n || p.nb === best!.n)!.way;
    wires.push({ pts: best!.wire, name: `Service link to ${way.tags.name ?? 'underpass'} (${way.osmId})`, role: 'link', prio: ROLE_PRIO.link });
    linkedOsmNodes.add(best!.n);
  }

  // planar graph of all procedural wires
  for (const n of linkedOsmNodes) {
    const k = keyOf(osmNodePos.get(n)!);
    if (specials.has(k)) stats.warnings.push(`OSM node ${n} coincides with a special node`);
  }
  const osmKeys = new Map<string, string>(); // point key -> osm node id
  for (const n of osmNodeIds) osmKeys.set(keyOf(osmNodePos.get(n)!), n);
  const planarSpecials = new Map(specials);
  for (const n of linkedOsmNodes) planarSpecials.set(keyOf(osmNodePos.get(n)!), { kind: 'access' });
  const { units, points } = planarize(wires, planarSpecials);
  for (const [k, n] of osmKeys) points.set(k, osmNodePos.get(n)!);

  const adj = new Map<string, Unit[]>();
  for (const u of units) { adj.set(u.a, [...(adj.get(u.a) ?? []), u]); adj.set(u.b, [...(adj.get(u.b) ?? []), u]); }
  const isNode = (k: string) => {
    const us = adj.get(k) ?? [];
    return us.length !== 2 || specials.has(k) || osmKeys.has(k) || us[0].wire.name !== us[1].wire.name;
  };
  const nodeKeys = new Set<string>([...adj.keys()].filter(isNode));
  for (const k of osmKeys.keys()) nodeKeys.add(k);
  for (const k of specials.keys()) if (!adj.has(k)) stats.warnings.push(`special node at ${k} is not on any wire`);

  // chains between nodes -> segments
  interface Chain { ka: string; kb: string; pts: XZ[]; wire: Wire }
  const chains: Chain[] = [];
  const done = new Set<Unit>();
  const sortedNodeKeys = [...nodeKeys].sort((p, q) => { const a = points.get(p)!, b = points.get(q)!; return a[1] - b[1] || a[0] - b[0]; });
  for (const start of sortedNodeKeys) {
    const us = (adj.get(start) ?? []).slice().sort((p, q) => (p.a + p.b < q.a + q.b ? -1 : 1));
    for (const first of us) {
      if (done.has(first)) continue;
      const pts: XZ[] = [points.get(start)!];
      let cur = start, u: Unit = first;
      for (;;) {
        done.add(u);
        cur = u.a === cur ? u.b : u.a;
        pts.push(points.get(cur)!);
        if (nodeKeys.has(cur)) break;
        u = adj.get(cur)!.find(x => !done.has(x))!;
      }
      // drop collinear interior points
      const simple = pts.filter((p, i) => i === 0 || i === pts.length - 1 ||
        !((dm(pts[i - 1][0]) === dm(p[0]) && dm(p[0]) === dm(pts[i + 1][0])) || (dm(pts[i - 1][1]) === dm(p[1]) && dm(p[1]) === dm(pts[i + 1][1]))));
      chains.push({ ka: start, kb: cur, pts: simple, wire: first.wire });
    }
  }
  if (done.size !== units.length) stats.warnings.push(`${units.length - done.size} wire pieces form a loop without any node`);

  // nodes
  const nodes: TunnelNode[] = [];
  const idOf = new Map<string, string>();
  sortedNodeKeys.forEach((k, i) => idOf.set(k, `tn${String(i + 1).padStart(3, '0')}`));
  const degree = new Map<string, number>();
  const bump = (k: string) => degree.set(k, (degree.get(k) ?? 0) + 1);
  for (const c of chains) { bump(c.ka); bump(c.kb); }
  for (const p of pieces) { bump(keyOf(osmNodePos.get(p.na)!)); bump(keyOf(osmNodePos.get(p.nb)!)); }
  for (const c of crossPassages) { bump(keyOf(osmNodePos.get(c.na)!)); bump(keyOf(osmNodePos.get(c.nb)!)); }
  const osmDegree = new Map<string, number>();
  for (const p of pieces) for (const n of [p.na, p.nb]) osmDegree.set(n, (osmDegree.get(n) ?? 0) + 1);
  const namesAt = new Map<string, string[]>();
  for (const c of chains) for (const k of [c.ka, c.kb]) if (!(namesAt.get(k) ?? []).includes(c.wire.name)) namesAt.set(k, [...(namesAt.get(k) ?? []), c.wire.name]);
  const osmNameAt = new Map<string, string>();
  for (const p of pieces) for (const n of [p.na, p.nb]) if (!osmNameAt.has(n)) osmNameAt.set(n, p.way.tags.name ?? (FOOT_HIGHWAYS.has(p.way.tags.highway) ? 'pedestrian tunnel' : 'service tunnel'));
  for (const k of sortedNodeKeys) {
    const pos = points.get(k)!;
    const sp = specials.get(k);
    const osmNode = osmKeys.get(k);
    const node: TunnelNode = { id: idOf.get(k)!, pos, y: depthAt(pos), kind: 'junction' };
    if (osmNode) {
      node.y = 0; node.osmNodeId = `node/${osmNode}`;
      if ((osmDegree.get(osmNode) ?? 0) <= 1) { // open end of a real tunnel
        node.kind = 'access'; node.accessKind = 'portal'; node.surfacePos = pos; node.label = `↑ ${osmNameAt.get(osmNode)} portal (daylight)`;
      }
    } else if (sp) {
      node.kind = sp.kind;
      if (sp.accessKind) node.accessKind = sp.accessKind;
      if (sp.buildingId) node.buildingId = sp.buildingId;
      if (sp.label) node.label = sp.label;
      if (sp.surfacePos) node.surfacePos = sp.surfacePos;
      if (sp.size) { node.size = sp.size; node.y = r1(node.y - 0.8); }
      if (sp.kind === 'deadend' && (degree.get(k) ?? 0) !== 1) { node.kind = 'junction'; }
    } else if ((degree.get(k) ?? 0) === 1) {
      node.kind = 'deadend'; node.label = 'Dead end';
    }
    if (node.kind === 'junction') node.label = [...(namesAt.get(k) ?? []), ...(osmNode ? [osmNameAt.get(osmNode)!] : [])].sort().join(' / ');
    nodes.push(node);
  }

  // segments
  const segments: TunnelSegment[] = [];
  chains.forEach((c, i) => {
    const w = c.wire;
    segments.push({
      id: `ts${String(i + 1).padStart(3, '0')}`, a: idOf.get(c.ka)!, b: idOf.get(c.kb)!, points: c.pts, length: r1(lineLength(c.pts)),
      width: w.role === 'trunk' ? TRUNK_W : LATERAL_W, height: HEIGHT, source: 'procedural',
      kind: w.role === 'trunk' || w.role === 'lateral' ? 'utility' : 'service', role: w.role, name: w.name,
    });
  });
  crossPassages.forEach((c, i) => {
    const pa = osmNodePos.get(c.na)!, pb = osmNodePos.get(c.nb)!;
    segments.push({
      id: `ts/x${i + 1}`, a: idOf.get(keyOf(pa))!, b: idOf.get(keyOf(pb))!, points: [pa, pb], length: r1(lineLength([pa, pb])),
      width: LATERAL_W, height: HEIGHT, source: 'procedural', kind: 'service', role: 'link', name: 'Cross-passage',
    });
  });
  const pieceCount = new Map<string, number>();
  for (const p of pieces) pieceCount.set(p.way.osmId, (pieceCount.get(p.way.osmId) ?? 0) + 1);
  for (const p of pieces) {
    const t = p.way.tags;
    const layer = parseFloat(t.layer ?? '');
    const seg: TunnelSegment = {
      id: `ts/osm/${p.way.osmId}${pieceCount.get(p.way.osmId)! > 1 ? `#${p.idx}` : ''}`,
      a: idOf.get(keyOf(osmNodePos.get(p.na)!))!, b: idOf.get(keyOf(osmNodePos.get(p.nb)!))!, points: p.pts, length: r1(lineLength(p.pts)),
      width: highwayWidth(t), height: 3, source: 'osm', osmId: p.way.osmId,
      kind: FOOT_HIGHWAYS.has(t.highway) ? 'pedestrian' : t.highway === 'service' ? 'service' : 'underpass',
    };
    if (Number.isFinite(layer)) seg.layer = layer;
    if (t.name) seg.name = t.name;
    segments.push(seg);
  }

  // stamps
  const byKey = new Map<string, TunnelNode>();
  for (const [k, sp] of specials) if (sp.key && idOf.has(k)) byKey.set(sp.key, nodes.find(n => n.id === idOf.get(k))!);
  const underBuilding = (re: RegExp) => nodes.find(n => n.accessKind === 'basement-door' && re.test(zone.buildings.find(b => b.id === n.buildingId)?.name ?? ''));
  const stamps: TunnelStamp[] = [];
  const stamp = (slug: string, node: TunnelNode | undefined, name: string, note: string) => {
    if (node && !stamps.some(s => s.nodeId === node.id)) stamps.push({ id: `stamp/${slug}`, nodeId: node.id, name, note });
  };
  stamp('steam-junction', byKey.get('steam-junction'), 'Steam Junction', 'Imagined hub chamber where the Bruin Walk Trunk meets the Science Spine.');
  stamp('cogen-hall', byKey.get('cogen-hall'), 'Cogeneration Valve Hall', 'Imagined valve chamber beside the real cogeneration plant building.');
  stamp('pump-room', byKey.get('pump-room'), 'Pump Room under the Court', 'Imagined pump room below the Court of Sciences.');
  stamp('north-vault', byKey.get('north-vault'), 'North Vault', 'Imagined vault at the top of the North Campus Spine.');
  stamp('beneath-royce', underBuilding(/^royce hall/i), 'Beneath Royce', 'Basement door of the lateral under Royce Hall (procedural).');
  stamp('under-the-stacks', underBuilding(/^powell library/i), 'Under the Stacks', 'Basement door of the lateral under Powell Library (procedural).');
  stamp('below-the-hardwood', underBuilding(/pauley pavilion/i), 'Below the Hardwood', 'Basement door of the lateral under Pauley Pavilion (procedural).');
  stamp('fountain-drain', byKey.get('inverted-fountain'), 'Fountain Drain Gallery', 'Hatch at the end of the spur beside the Inverted Fountain (procedural).');
  stamp('garden-hatch', byKey.get('sculpture-garden'), 'Garden Hatch', 'Hatch that comes up in the Murphy Sculpture Garden (procedural).');
  stamp('canyon-stub', byKey.get('canyon-stub'), 'End of the Line', 'The far dead end of the Hill Trunk (procedural).');
  stamp('hilgard-stub', byKey.get('hilgard-stub'), 'Bricked-up Arch', 'Dead end at the north-east corner of the network (procedural).');
  stamp('botanical-stub', byKey.get('botanical-stub'), 'Root Cellar', 'Dead end below the edge of the botanical garden (procedural).');
  stamp('hill-lateral', underBuilding(/^(rieber hall|covel commons|sproul hall)/i), 'Hilltop Lateral', 'Farthest basement door on the Hill (procedural).');
  // a real feature: the junction closest to the Stone Canyon Creek culvert
  const creek = osm.culverts.filter(c => /stone canyon creek/i.test(c.name ?? ''));
  if (creek.length) {
    let best: { n: TunnelNode; d: number } | undefined;
    for (const n of nodes) {
      if (n.kind !== 'junction') continue;
      for (const c of creek) for (let i = 1; i < c.points.length; i++) {
        const d = distPointSeg(n.pos, c.points[i - 1], c.points[i]);
        if (!best || d < best.d - 1e-9) best = { n, d };
      }
    }
    if (best && best.d < 30) stamp('creek-crossing', best.n, 'Creek Crossing', `Junction about ${Math.round(best.d)} m from the real Stone Canyon Creek culvert (OpenStreetMap ${creek[0].osmId.split('#')[0]}), which runs buried under campus.`);
  }

  for (const s of segments) for (const p of s.points) if (!inRect(p, zone.bounds)) stats.warnings.push(`segment ${s.id} leaves the zone bounds`);
  const file: TunnelFile = {
    generatedAt, zone: 'ucla', disclaimer: TUNNEL_DISCLAIMER, attribution: TUNNEL_ATTRIBUTION,
    nodes, segments, passages: osm.passages, culverts: osm.culverts, stamps,
  };
  return { file, stats };
}

/** Problems in a TunnelFile (empty when valid). Used by the generator and the tests. */
export function validateTunnels(f: TunnelFile, zone: Zone): string[] {
  const out: string[] = [];
  const nodes = new Map(f.nodes.map(n => [n.id, n]));
  if (nodes.size !== f.nodes.length) out.push('duplicate node ids');
  if (new Set(f.segments.map(s => s.id)).size !== f.segments.length) out.push('duplicate segment ids');
  const adj = new Map<string, string[]>();
  for (const s of f.segments) {
    const a = nodes.get(s.a), b = nodes.get(s.b);
    if (!a || !b) { out.push(`${s.id}: unknown end node`); continue; }
    const p0 = s.points[0], p1 = s.points[s.points.length - 1];
    if (Math.hypot(p0[0] - a.pos[0], p0[1] - a.pos[1]) > 0.05 || Math.hypot(p1[0] - b.pos[0], p1[1] - b.pos[1]) > 0.05) out.push(`${s.id}: polyline ends do not match its nodes`);
    if (lineLength(s.points) < 0.5) out.push(`${s.id}: zero length`);
    for (const p of s.points) if (!inRect(p, zone.bounds)) { out.push(`${s.id}: outside zone bounds`); break; }
    adj.set(s.a, [...(adj.get(s.a) ?? []), s.b]); adj.set(s.b, [...(adj.get(s.b) ?? []), s.a]);
  }
  if (f.nodes.length) {
    const seen = new Set([f.nodes[0].id]);
    const queue = [f.nodes[0].id];
    while (queue.length) for (const n of adj.get(queue.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    if (seen.size !== f.nodes.length) out.push(`graph is not connected: ${f.nodes.length - seen.size} nodes unreachable`);
  }
  // procedural segments may only touch at shared end nodes
  const edges: { s: TunnelSegment; a: XZ; b: XZ; first: boolean; last: boolean }[] = [];
  for (const s of f.segments) if (s.source === 'procedural') for (let i = 1; i < s.points.length; i++) edges.push({ s, a: s.points[i - 1], b: s.points[i], first: i === 1, last: i === s.points.length - 1 });
  const orient = (p: XZ, q: XZ, r: XZ) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
    const e = edges[i], g = edges[j];
    if (e.s === g.s) continue;
    const d1 = orient(e.a, e.b, g.a), d2 = orient(e.a, e.b, g.b), d3 = orient(g.a, g.b, e.a), d4 = orient(g.a, g.b, e.b);
    const eps = 1e-6;
    const proper = d1 * d2 < -eps && d3 * d4 < -eps;
    // T-touch or collinear overlap: an endpoint of one lies strictly inside the other
    const inside = (p: XZ, a: XZ, b: XZ) => distPointSeg(p, a, b) < 0.01 && Math.hypot(p[0] - a[0], p[1] - a[1]) > 0.05 && Math.hypot(p[0] - b[0], p[1] - b[1]) > 0.05;
    if (proper || inside(g.a, e.a, e.b) || inside(g.b, e.a, e.b) || inside(e.a, g.a, g.b) || inside(e.b, g.a, g.b)) out.push(`${e.s.id} and ${g.s.id} overlap away from a node`);
  }
  return out;
}
