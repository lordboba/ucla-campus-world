// Pure placement plan for one zone: classification -> caps -> instances per 256 m chunk, static jobs per chunk,
// walkable corridors (stairs / bridges) and collision prisms. No three.js / DOM: unit-tested against pois.json.
import type { Poi, PoiKind, XZ, ZoneId } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { classifyPoi, PROP_TYPES, type AreaBuilder, type Handling, type LineBuilder, type PropType } from './classify.ts';
import { buildBridgeCorridor, buildStairCorridor, corridorHeightAtS, finiteGround, type Corridor, type GroundFn } from './surfaces.ts';
import {
  chunkCoord, chunkKey, cleanLine, cleanRing, cumulative, densify, hash01, orientedBox, PathIndex, pointAt, pointInRing,
  yawToward, type PathLike,
} from './util.ts';

export interface PropBudget { phone: number; laptop: number; desktop: number; dist: number }
const INF = Infinity;
/** Per-preset caps (max POIs of that prop type per zone; 0 = not drawn in the preset) and base draw distance (m). */
export const PROP_BUDGET: Record<PropType, PropBudget> = {
  lamp: { phone: 220, laptop: 600, desktop: INF, dist: 260 },
  bench: { phone: 60, laptop: INF, desktop: INF, dist: 120 },
  bollard: { phone: 0, laptop: 120, desktop: INF, dist: 90 },
  bike_rack: { phone: 40, laptop: INF, desktop: INF, dist: 120 },
  bike: { phone: 0, laptop: 80, desktop: 400, dist: 80 },
  hydrant: { phone: 0, laptop: INF, desktop: INF, dist: 70 },
  picnic_table: { phone: 15, laptop: INF, desktop: INF, dist: 110 },
  seating_set: { phone: 12, laptop: INF, desktop: INF, dist: 110 },
  vending: { phone: 0, laptop: INF, desktop: INF, dist: 80 },
  drinking_fountain: { phone: 0, laptop: INF, desktop: INF, dist: 70 },
  post_box: { phone: 0, laptop: INF, desktop: INF, dist: 80 },
  emergency_phone: { phone: INF, laptop: INF, desktop: INF, dist: 120 },
  waste_bin: { phone: 0, laptop: INF, desktop: INF, dist: 70 },
  recycling_bins: { phone: 0, laptop: INF, desktop: INF, dist: 70 },
  mast: { phone: 60, laptop: INF, desktop: INF, dist: 500 },
  flagpole: { phone: INF, laptop: INF, desktop: INF, dist: 400 },
  info_board: { phone: 20, laptop: INF, desktop: INF, dist: 100 },
  guidepost: { phone: 0, laptop: INF, desktop: INF, dist: 80 },
  bike_dock: { phone: INF, laptop: INF, desktop: INF, dist: 110 },
  repair_stand: { phone: 0, laptop: INF, desktop: INF, dist: 70 },
  memorial_stone: { phone: INF, laptop: INF, desktop: INF, dist: 100 },
  plaque: { phone: 0, laptop: INF, desktop: INF, dist: 60 },
  gate_posts: { phone: INF, laptop: INF, desktop: INF, dist: 160 },
  atm: { phone: 0, laptop: INF, desktop: INF, dist: 80 },
  parking_sign: { phone: 40, laptop: INF, desktop: INF, dist: 130 },
  fountain: { phone: INF, laptop: INF, desktop: INF, dist: 200 },
  kiosk: { phone: INF, laptop: INF, desktop: INF, dist: 160 },
  clock: { phone: INF, laptop: INF, desktop: INF, dist: 200 },
  sculpture: { phone: INF, laptop: INF, desktop: INF, dist: 200 },
  playset: { phone: INF, laptop: INF, desktop: INF, dist: 150 },
  planter: { phone: 0, laptop: INF, desktop: INF, dist: 90 },
  flower_clump: { phone: 0, laptop: 500, desktop: 1500, dist: 80 },
};
export const DISTANCE_SCALE: Record<QualityPreset, number> = { phone: 0.6, laptop: 1, desktop: 1.5 };
/** Static builders skipped on the phone preset. */
const PHONE_SKIPPED_BUILDERS: ReadonlySet<string> = new Set<string>(['garden']);

export interface PoiSolid { poiId: string; kind: PoiKind; ring: XZ[]; bottom: number; top: number }

/** Collision footprint (half extents, height) of solid prop types; others are walk-through. */
const PROP_SOLID: Partial<Record<PropType, { hx: number; hz: number; h: number }>> = {
  vending: { hx: 0.55, hz: 0.45, h: 1.9 },
  atm: { hx: 0.45, hz: 0.4, h: 2.0 },
  kiosk: { hx: 1.6, hz: 1.3, h: 2.7 },
  memorial_stone: { hx: 0.6, hz: 0.35, h: 1.1 },
  sculpture: { hx: 0.75, hz: 0.75, h: 2.4 },
  fountain: { hx: 1.6, hz: 1.6, h: 0.6 },
  planter: { hx: 1.1, hz: 0.7, h: 0.5 },
  picnic_table: { hx: 0.95, hz: 0.85, h: 0.78 },
  bike_dock: { hx: 1.6, hz: 0.5, h: 1.0 },
  bollard: { hx: 0.13, hz: 0.13, h: 0.9 },
};

export interface StaticJob {
  poi: Poi;
  builder: AreaBuilder | LineBuilder;
  /** Set for rooftop features: draw flat at this height instead of on the terrain. */
  baseY?: number;
  /** stairs / bridge: the walkable corridor. */
  corridor?: Corridor;
}

/** Instances are stored flat: x, y, z, yaw, scale (PROP_STRIDE numbers each). */
export const PROP_STRIDE = 5;
export interface ChunkPlan {
  key: string; cx: number; cz: number;
  props: Map<PropType, number[]>;
  jobs: StaticJob[];
}

export type Status = 'rendered' | 'place-only' | 'excluded' | 'indoor' | 'capped' | 'preset' | 'filtered' | 'no-geometry';
export interface Disposition {
  poiId: string; kind: PoiKind; status: Status;
  /** Chunk of poi.pos (every POI of the zone has one, drawn or not). */
  chunk: string;
  handling: Handling;
  reason?: string;
  /** Prop instances emitted for this POI (0 for static-only or undrawn POIs). */
  instances: number;
}
export interface KindStats { total: number; rendered: number; placeOnly: number; excluded: number; indoor: number; capped: number; preset: number; filtered: number; noGeometry: number }

export interface PoiPlanOptions {
  zone: ZoneId;
  quality: QualityPreset;
  /** POI ids and/or kinds rendered by other modules (see DEFAULT_EXCLUDE). */
  exclude?: ReadonlySet<string>;
  /** Draw only these kinds (harness kind filter). */
  only?: ReadonlySet<string>;
  /** Absolute terrain height; default flat 0. */
  groundAt?: GroundFn;
  /** Zone.paths (+ roads) for aligning benches / lamps / gates; hash-based yaw otherwise. */
  paths?: ReadonlyArray<PathLike>;
  /** Roof height (absolute y) of a building for rooftop POIs (parking-deck lamps, stadium masts); undefined = skip. */
  buildingTopAt?: (buildingId: string) => number | undefined;
  /** Override per-type caps. */
  caps?: Partial<Record<PropType, number>>;
  /** Emit collision prisms for bollards too (default false). */
  bollardSolids?: boolean;
}

export interface PoiPlan {
  zone: ZoneId;
  quality: QualityPreset;
  chunks: Map<string, ChunkPlan>;
  dispositions: Map<string, Disposition>;
  kindStats: Map<PoiKind, KindStats>;
  /** Total prop instances per type. */
  propCounts: Record<PropType, number>;
  /** Stairs + bridges with surfaces (also attached to their StaticJob). */
  corridors: Corridor[];
  solids: PoiSolid[];
}

/** Wall / fence / hedge dimensions (shared by the solids here and the geometry in static.ts). */
export function barrierParams(poi: Poi, builder: LineBuilder): { height: number; thickness: number } {
  const h = Number(poi.tags?.height);
  const tagged = Number.isFinite(h) && h > 0.2 && h < 8 ? h : undefined;
  if (builder === 'hedge') return { height: tagged ?? 1.2, thickness: 0.8 };
  if (builder === 'fence') return { height: tagged ?? 1.4, thickness: 0.08 };
  return { height: tagged ?? (poi.sub === 'retaining_wall' ? 1.6 : 1.0), thickness: 0.35 };
}

function capFor(type: PropType, o: PoiPlanOptions): number {
  return o.caps?.[type] ?? PROP_BUDGET[type][o.quality];
}

function primaryProp(h: Handling): PropType | null {
  const r = h.render;
  if (!r) return null;
  if (r.mode === 'prop') return r.prop;
  if (r.mode === 'area') return r.builder === 'seating_area' ? 'seating_set' : r.builder === 'bike_parking_area' ? 'bike_rack' : null;
  return r.builder === 'bollard_row' ? 'bollard' : r.builder === 'bench_row' ? 'bench' : null;
}

/** Props that turn their front to the nearest path. */
const FACE_PATH: ReadonlySet<PropType> = new Set<PropType>([
  'lamp', 'bench', 'vending', 'atm', 'info_board', 'post_box', 'emergency_phone', 'drinking_fountain', 'parking_sign',
  'kiosk', 'plaque', 'memorial_stone', 'bike_rack', 'bike_dock', 'waste_bin', 'recycling_bins', 'clock', 'repair_stand',
]);

function boxRing(x: number, z: number, yaw: number, hx: number, hz: number): XZ[] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // local (lx, lz) -> world: x + lx*c + lz*s, z - lx*s + lz*c   (three.js rotation.y)
  const pt = (lx: number, lz: number): XZ => [x + lx * c + lz * s, z - lx * s + lz * c];
  return [pt(-hx, -hz), pt(-hx, hz), pt(hx, hz), pt(hx, -hz)];
}

const tmpPt = { x: 0, z: 0, tx: 0, tz: 0 };

/** Rise / run above which a mapped stairs line is not built (real flights stay under ~0.75; the terrain is sampled at both ends). */
export const MAX_STAIR_SLOPE = 1.1;

export function buildPoiPlan(allPois: ReadonlyArray<Poi>, o: PoiPlanOptions): PoiPlan {
  const groundAt: GroundFn = finiteGround(o.groundAt);
  const pathIndex = o.paths && o.paths.length ? new PathIndex(o.paths) : null;
  const seen = new Set<string>();     // a duplicated id is drawn once (first occurrence wins)
  const pois = allPois.filter((p) => p.zone === o.zone && !seen.has(p.id) && !!seen.add(p.id));
  const plan: PoiPlan = {
    zone: o.zone, quality: o.quality, chunks: new Map(), dispositions: new Map(), kindStats: new Map(),
    propCounts: Object.fromEntries(PROP_TYPES.map((t) => [t, 0])) as Record<PropType, number>,
    corridors: [], solids: [],
  };

  const chunkAt = (x: number, z: number): ChunkPlan => {
    const key = chunkKey(x, z);
    let c = plan.chunks.get(key);
    if (!c) { c = { key, cx: chunkCoord(x), cz: chunkCoord(z), props: new Map(), jobs: [] }; plan.chunks.set(key, c); }
    return c;
  };
  const stat = (kind: PoiKind): KindStats => {
    let s = plan.kindStats.get(kind);
    if (!s) { s = { total: 0, rendered: 0, placeOnly: 0, excluded: 0, indoor: 0, capped: 0, preset: 0, filtered: 0, noGeometry: 0 }; plan.kindStats.set(kind, s); }
    return s;
  };
  const secondaryBudget: Partial<Record<PropType, number>> = {};
  const emit = (type: PropType, x: number, y: number, z: number, yaw: number, scale = 1): void => {
    const c = chunkAt(x, z);
    let list = c.props.get(type);
    if (!list) { list = []; c.props.set(type, list); }
    list.push(x, y, z, yaw, scale);
    plan.propCounts[type]++;
  };
  /** Secondary instances (bikes, flower clumps) draw on a per-zone budget. */
  const emitSecondary = (type: PropType, x: number, y: number, z: number, yaw: number, scale = 1): boolean => {
    const left = secondaryBudget[type] ?? capFor(type, o);
    if (left <= 0) return false;
    secondaryBudget[type] = left - 1;
    emit(type, x, y, z, yaw, scale);
    return true;
  };

  const yawFor = (type: PropType, id: string, x: number, z: number): number => {
    if (pathIndex) {
      const near = pathIndex.nearest(x, z, type === 'gate_posts' ? 6 : 14);
      if (near) {
        if (type === 'gate_posts') return yawToward(near.tx, near.tz);      // posts either side of the path
        if (FACE_PATH.has(type)) {
          if (near.dist > 0.4) return yawToward(near.px - x, near.pz - z);
          const side = hash01(id, 7) < 0.5 ? 1 : -1;                         // standing on the path: face across it
          return yawToward(-near.tz * side, near.tx * side);
        }
      }
    }
    // Hash-based: quarter turns for boxy furniture read tidier than arbitrary angles.
    const h = hash01(id, 3);
    return type === 'flower_clump' || type === 'sculpture' || type === 'bike' ? h * Math.PI * 2 : Math.floor(h * 8) * (Math.PI / 4);
  };

  // ---- pass 1: classify, filter, collect cap candidates ----
  interface Cand { poi: Poi; h: Handling; baseY?: number }
  const byProp = new Map<PropType, Cand[]>();
  const statics: Cand[] = [];
  for (const poi of pois) {
    const h = classifyPoi(poi, o.exclude);
    const s = stat(poi.kind);
    s.total++;
    const d: Disposition = { poiId: poi.id, kind: poi.kind, status: 'rendered', chunk: chunkKey(poi.pos[0], poi.pos[1]), handling: h, instances: 0 };
    plan.dispositions.set(poi.id, d);
    chunkAt(poi.pos[0], poi.pos[1]);       // every POI's chunk exists, drawn or not
    const skip = (status: Status, reason?: string): void => {
      d.status = status;
      if (reason !== undefined) d.reason = reason;
      if (status === 'place-only') s.placeOnly++;
      else if (status === 'excluded') s.excluded++;
      else if (status === 'indoor') s.indoor++;
      else if (status === 'filtered') s.filtered++;
      else if (status === 'preset') s.preset++;
      else if (status === 'no-geometry') s.noGeometry++;
    };
    if (!h.render) {
      if (h.reason && h.reason.startsWith('excluded')) skip('excluded', h.reason);
      else if (h.place) skip('place-only', h.reason);
      else skip('no-geometry', h.reason);
      continue;
    }
    if (o.only && !o.only.has(poi.kind)) { skip('filtered', 'kind filter'); continue; }
    let baseY: number | undefined;
    if (h.indoor) {
      baseY = h.rooftop && poi.buildingId && o.buildingTopAt ? o.buildingTopAt(poi.buildingId) : undefined;
      if (baseY === undefined || !Number.isFinite(baseY)) { skip('indoor', h.reason); continue; }
    }
    const pt = primaryProp(h);
    if (pt) {
      if (capFor(pt, o) <= 0) { skip('preset', `${pt} is not drawn on the ${o.quality} preset`); continue; }
      let list = byProp.get(pt);
      if (!list) { list = []; byProp.set(pt, list); }
      list.push({ poi, h, baseY });
    } else {
      const b = h.render.mode === 'prop' ? '' : h.render.builder;
      if (o.quality === 'phone' && PHONE_SKIPPED_BUILDERS.has(b)) { skip('preset', `${b} is not drawn on the phone preset`); continue; }
      statics.push({ poi, h, baseY });
    }
  }

  // ---- pass 2: caps (keep the lowest id-hashes: deterministic and spatially even) ----
  const kept: Cand[] = [];
  for (const type of PROP_TYPES) {
    const list = byProp.get(type);
    if (!list) continue;
    const cap = capFor(type, o);
    if (list.length > cap) {
      const ranked = list.map((c) => ({ c, k: hash01(c.poi.id, 11) })).sort((a, b) => a.k - b.k || (a.c.poi.id < b.c.poi.id ? -1 : 1));
      for (let i = 0; i < ranked.length; i++) {
        if (i < cap) kept.push(ranked[i].c);
        else {
          const d = plan.dispositions.get(ranked[i].c.poi.id)!;
          d.status = 'capped'; d.reason = `over the ${o.quality} cap of ${cap} ${type}`;
          stat(d.kind).capped++;
        }
      }
    } else kept.push(...list);
  }
  kept.sort((a, b) => (a.poi.id < b.poi.id ? -1 : a.poi.id > b.poi.id ? 1 : 0));

  // ---- pass 3: emit instances ----
  const addPropSolid = (poi: Poi, type: PropType, x: number, y: number, z: number, yaw: number): void => {
    const sd = PROP_SOLID[type];
    if (!sd || (type === 'bollard' && !o.bollardSolids)) return;
    plan.solids.push({ poiId: poi.id, kind: poi.kind, ring: boxRing(x, z, yaw, sd.hx, sd.hz), bottom: y - 0.3, top: y + sd.h });
  };
  for (const { poi, h, baseY } of kept) {
    const d = plan.dispositions.get(poi.id)!;
    stat(poi.kind).rendered++;
    const r = h.render!;
    const [px, pz] = poi.pos;
    const yAt = (x: number, z: number): number => baseY ?? groundAt(x, z);
    const before = PROP_TYPES.reduce((n, t) => n + plan.propCounts[t], 0);

    if (r.mode === 'line' && r.builder === 'bollard_row') {
      const pts = cleanLine(poi.line!);
      const cum = cumulative(pts);
      const len = cum[cum.length - 1];
      const n = Math.max(1, Math.round(len / 1.5));
      for (let i = 0; i <= n; i++) {
        pointAt(pts, cum, (i / n) * len, tmpPt);
        emit('bollard', tmpPt.x, yAt(tmpPt.x, tmpPt.z), tmpPt.z, 0);
        addPropSolid(poi, 'bollard', tmpPt.x, yAt(tmpPt.x, tmpPt.z), tmpPt.z, 0);
      }
    } else if (r.mode === 'line' && r.builder === 'bench_row') {
      const pts = cleanLine(poi.line!);
      const a = pts[0], b = pts[pts.length - 1];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const side = hash01(poi.id, 5) < 0.5 ? 1 : -1;
      emit('bench', px, yAt(px, pz), pz, yawToward((-(b[1] - a[1]) / l) * side, ((b[0] - a[0]) / l) * side));
    } else if (r.mode === 'area' && r.builder === 'seating_area') {
      const ring = cleanRing(poi.ring!);
      const ob = orientedBox(ring);
      const step = 3.4, maxSets = o.quality === 'phone' ? 2 : o.quality === 'laptop' ? 5 : 8;
      let placed = 0;
      for (let u = -ob.halfL + step / 2; u < ob.halfL && placed < maxSets; u += step) {
        for (let v = -ob.halfW + step / 2; v < ob.halfW && placed < maxSets; v += step) {
          const x = ob.cx + ob.ux * u - ob.uz * v, z = ob.cz + ob.uz * u + ob.ux * v;
          if (!pointInRing(x, z, ring)) continue;
          emit('seating_set', x, yAt(x, z), z, yawToward(ob.ux, ob.uz) + Math.floor(hash01(poi.id, placed) * 4) * (Math.PI / 2));
          placed++;
        }
      }
      if (!placed) emit('seating_set', px, yAt(px, pz), pz, yawFor('seating_set', poi.id, px, pz));
    } else if ((r.mode === 'area' && r.builder === 'bike_parking_area') || (r.mode === 'prop' && r.prop === 'bike_rack')) {
      let yaw: number, n: number, cx = px, cz = pz;
      if (r.mode === 'area') {
        const ob = orientedBox(cleanRing(poi.ring!));
        yaw = Math.atan2(-ob.uz, ob.ux);              // rack row (local +x) along the long side
        n = Math.max(1, Math.min(4, Math.floor((ob.halfL * 2) / 2.3)));
        cx = ob.cx; cz = ob.cz;
      } else {
        yaw = yawFor('bike_rack', poi.id, px, pz);
        const cap = Number(poi.tags?.capacity);
        n = Number.isFinite(cap) && cap > 0 ? Math.max(1, Math.min(3, Math.round(cap / 10))) : 1;
      }
      const ax = Math.cos(yaw), az = -Math.sin(yaw);  // world direction of local +x
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * 2.3;
        const x = cx + ax * off, z = cz + az * off;
        emit('bike_rack', x, yAt(x, z), z, yaw);
        const hb = hash01(poi.id, 20 + i);
        const bikes = hb < 0.25 ? 2 : hb < 0.7 ? 1 : 0;
        for (let k = 0; k < bikes; k++) {
          const bo = (k === 0 ? -0.45 : 0.5) + (hash01(poi.id, 40 + i * 2 + k) - 0.5) * 0.2;
          const bx = x + ax * bo, bz = z + az * bo;
          emitSecondary('bike', bx, yAt(bx, bz), bz, yaw + (hash01(poi.id, 60 + i * 2 + k) < 0.5 ? 0 : Math.PI));
        }
      }
    } else if (r.mode === 'prop') {
      const yaw = yawFor(r.prop, poi.id, px, pz);
      const y = yAt(px, pz);
      emit(r.prop, px, y, pz, yaw, r.prop === 'sculpture' ? 0.85 + hash01(poi.id, 9) * 0.4 : 1);
      addPropSolid(poi, r.prop, px, y, pz, yaw);
    }
    d.instances = PROP_TYPES.reduce((n, t) => n + plan.propCounts[t], 0) - before;
  }

  // ---- pass 4: static jobs (areas, lines), corridors, their solids, garden clumps ----
  statics.sort((a, b) => (a.poi.id < b.poi.id ? -1 : a.poi.id > b.poi.id ? 1 : 0));
  for (const { poi, h, baseY } of statics) {
    const r = h.render!;
    if (r.mode === 'prop') continue;
    const d = plan.dispositions.get(poi.id)!;
    const job: StaticJob = { poi, builder: r.builder };
    if (baseY !== undefined) job.baseY = baseY;
    const g: GroundFn = baseY !== undefined ? () => baseY : groundAt;
    if (r.builder === 'stairs') {
      const c = buildStairCorridor(poi, g);
      if (!c) { d.status = 'no-geometry'; d.reason = 'degenerate stairs line'; stat(poi.kind).noGeometry++; continue; }
      // a "flight" steeper than any real stair is a terrain step at a building edge / retaining wall crossing a short
      // mapped line: as a walkable wedge it would only catch players placed at the door beside it (no stairs drawn)
      if (Math.abs(c.y1 - c.y0) > MAX_STAIR_SLOPE * c.length) { d.status = 'no-geometry'; d.reason = 'steeper than a real flight (terrain step)'; stat(poi.kind).noGeometry++; continue; }
      job.corridor = c; plan.corridors.push(c);
    } else if (r.builder === 'bridge') {
      const c = buildBridgeCorridor(poi, g);
      if (!c) { d.status = 'no-geometry'; d.reason = 'degenerate bridge line'; stat(poi.kind).noGeometry++; continue; }
      job.corridor = c; plan.corridors.push(c);
      if (c.length > 4) {                      // railings stop players walking off the side
        const pts = densify(c.pts, 6);
        let sAlong = 0;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i];
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const da = corridorHeightAtS(c, sAlong), db = corridorHeightAtS(c, sAlong + l);
          sAlong += l;
          if (l < 0.05) continue;
          const nx = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l;
          // from just under the deck to the top of the rail: the space below a span stays walkable
          const lo = Math.min(da, db) - 0.8, hi = Math.max(da, db) + 1.2;
          for (const side of [-1, 1]) {
            const o0 = side * (c.width / 2 - 0.08), o1 = side * (c.width / 2 + 0.08);
            plan.solids.push({ poiId: poi.id, kind: poi.kind, bottom: lo, top: hi, ring: [
              [a[0] + nx * o0, a[1] + nz * o0], [b[0] + nx * o0, b[1] + nz * o0], [b[0] + nx * o1, b[1] + nz * o1], [a[0] + nx * o1, a[1] + nz * o1],
            ] });
          }
        }
      }
    } else if (r.builder === 'wall' || r.builder === 'fence' || r.builder === 'hedge') {
      const { height, thickness } = barrierParams(poi, r.builder);
      const pts = densify(cleanLine(poi.line!), 4);
      const t = Math.max(thickness, 0.2) / 2;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 0.05) continue;
        const nx = ((b[1] - a[1]) / l) * t, nz = (-(b[0] - a[0]) / l) * t;
        const ya = g(a[0], a[1]), yb = g(b[0], b[1]);
        plan.solids.push({ poiId: poi.id, kind: poi.kind, bottom: Math.min(ya, yb) - 0.5, top: Math.max(ya, yb) + height, ring: [
          [a[0] - nx, a[1] - nz], [b[0] - nx, b[1] - nz], [b[0] + nx, b[1] + nz], [a[0] + nx, a[1] + nz],
        ] });
      }
    } else if (r.builder === 'fountain_basin') {
      const ring = cleanRing(poi.ring!);
      const y = g(poi.pos[0], poi.pos[1]);
      plan.solids.push({ poiId: poi.id, kind: poi.kind, ring, bottom: y - 0.5, top: y + 0.55 });
    } else if (r.builder === 'bleachers') {
      const ring = bleacherRing(poi);
      const y = g(poi.pos[0], poi.pos[1]);
      plan.solids.push({ poiId: poi.id, kind: poi.kind, ring, bottom: y - 0.5, top: y + 0.45 });
    } else if (r.builder === 'garden' && o.quality !== 'phone') {
      const ring = cleanRing(poi.ring!);
      const ob = orientedBox(ring);
      const perGarden = o.quality === 'desktop' ? 70 : 28;
      const area = Math.max(1, ob.halfL * ob.halfW * 4);
      const step = Math.max(2.6, Math.sqrt(area / perGarden));
      let placed = 0;
      for (let u = -ob.halfL + step / 2; u < ob.halfL && placed < perGarden; u += step) {
        for (let v = -ob.halfW + step / 2; v < ob.halfW && placed < perGarden; v += step) {
          const k = Math.round(u * 7 + v * 131);
          const ju = u + (hash01(poi.id, k) - 0.5) * step * 0.7, jv = v + (hash01(poi.id, k + 1) - 0.5) * step * 0.7;
          const x = ob.cx + ob.ux * ju - ob.uz * jv, z = ob.cz + ob.uz * ju + ob.ux * jv;
          if (!pointInRing(x, z, ring)) continue;
          if (!emitSecondary('flower_clump', x, g(x, z), z, hash01(poi.id, k + 2) * Math.PI * 2, 0.8 + hash01(poi.id, k + 3) * 0.7)) { placed = perGarden; break; }
          placed++; d.instances++;
        }
      }
    }
    stat(poi.kind).rendered++;
    chunkAt(poi.pos[0], poi.pos[1]).jobs.push(job);
  }
  return plan;
}

/** Outline used for bleachers: the ring, or a default 8 x 3.2 m stand for node-only bleachers. */
export function bleacherRing(poi: Poi): XZ[] {
  if (poi.ring && poi.ring.length >= 3) { const r = cleanRing(poi.ring); if (r.length >= 3) return r; }
  const yaw = Math.floor(hash01(poi.id, 3) * 4) * (Math.PI / 2);
  return boxRing(poi.pos[0], poi.pos[1], yaw, 4, 1.6);
}
