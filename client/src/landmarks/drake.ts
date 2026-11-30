// DRAKE STADIUM (zone 'ucla', building way/665447306, track relation/7672317 "Betsy & Rafer Johnson Track",
// infield pitch way/232480963 "Marshall Field").
//
// The oval is recovered from the real track outline: a trimmed least-squares circle is fitted to each curve
// of the mapped ring (the sprint chutes are rejected as outliers), which gives the arc centres, the outer
// radius and the straight length. Nine lanes are then laid inside that outer edge and the lane width is
// calibrated (within sane limits) so that lane 1 measures 400 m. The track surface itself is drawn from the
// real ring, so the chutes are where OSM has them. The grandstand fills the part of the real stadium
// footprint that lies beyond the home straight and is walkable through surfaceAt().
import type { Building, Poi, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel, LandmarkSolid } from './types.ts';
import { Frame, clamp, distToRing, finiteRing, fitCircleTrimmed, pointInRing, principalAxis, ringBBox, ringCentroid } from './_venue_math.ts';
import { assembleVenue, boxSolid, GeomBuilder, lightTower, makeBuilders, mixHex, wallSolid, type FlagSpec, type V3, type VenueStats } from './_venue_geom.ts';

export const DRAKE_ID = 'drake-stadium';
export const DRAKE_BUILDING_ID = 'way/665447306';
export const DRAKE_TRACK_ID = 'relation/7672317';
export const DRAKE_LANES = 9;

// --------------------------------------------------------------------------------------------- track maths

export interface TrackGeometry {
  /** Origin at the centre of the oval; +v runs along the straights towards the south curve, +u towards the east straight. */
  frame: Frame;
  /** Length of each straight (distance between the two curve centres), metres. */
  straight: number;
  /** Radius of the inside kerb of lane 1. */
  innerRadius: number;
  /** Radius of the outside edge of the outermost lane. */
  outerRadius: number;
  laneWidth: number;
  lanes: number;
  /** 'fit' when recovered from the mapped ring, 'default' when a standard oval had to be assumed. */
  source: 'fit' | 'default';
  /** RMS distance (m) of the mapped curve vertices from the fitted arcs ('fit' only). */
  fitRms: number;
}

/** Radius of the line a runner's distance is measured on (0.30 m off the kerb in lane 1, 0.20 m off the line otherwise). */
export function laneMeasureRadius(t: TrackGeometry, lane: number): number {
  return t.innerRadius + (lane - 1) * t.laneWidth + (lane === 1 ? 0.3 : 0.2);
}
/** Length of one lap in the given lane (1 = inside), metres. */
export function laneLength(t: TrackGeometry, lane: number): number {
  return 2 * t.straight + 2 * Math.PI * laneMeasureRadius(t, lane);
}
/** How far ahead of the finish line the one-lap staggered start of a lane is. */
export function laneStagger(t: TrackGeometry, lane: number): number {
  return laneLength(t, lane) - laneLength(t, 1);
}
/** Local (u, v) of the point `s` metres past the finish line on a circuit of radius `r` (counter-clockwise, finish at the south end of the west straight). */
function ovalLocal(t: TrackGeometry, r: number, s: number, out: XZ): XZ {
  const h = t.straight / 2, arc = Math.PI * r, lap = 2 * t.straight + 2 * arc;
  s = ((s % lap) + lap) % lap;
  if (s < arc) { const a = s / r; out[0] = -r * Math.cos(a); out[1] = h + r * Math.sin(a); return out; }
  s -= arc;
  if (s < t.straight) { out[0] = r; out[1] = h - s; return out; }
  s -= t.straight;
  if (s < arc) { const a = s / r; out[0] = r * Math.cos(a); out[1] = -h - r * Math.sin(a); return out; }
  s -= arc;
  out[0] = -r; out[1] = -h + s;
  return out;
}
/**
 * Zone (x, z) of a runner `s` metres past the finish line in `lane`, running counter-clockwise (the finish
 * line is at the south end of the west straight, in front of the grandstand). Pure; pass `out` to avoid allocation.
 */
export function trackPoint(t: TrackGeometry, lane: number, s: number, out: XZ = [0, 0]): XZ {
  ovalLocal(t, laneMeasureRadius(t, lane), s === s ? s : 0, out);
  const u = out[0], v = out[1];
  out[0] = t.frame.x(u, v); out[1] = t.frame.z(u, v);
  return out;
}

/** Lane (1..lanes) containing zone point (x, z), or 0 when the point is not on the oval. */
export function laneAt(t: TrackGeometry, x: number, z: number): number {
  const u = t.frame.u(x, z), v = t.frame.v(x, z), h = t.straight / 2;
  const r = Math.abs(v) <= h ? Math.abs(u) : Math.hypot(u, Math.abs(v) - h);
  if (!(r >= t.innerRadius) || r >= t.outerRadius) return 0;   // also rejects NaN
  return Math.min(t.lanes, 1 + Math.floor((r - t.innerRadius) / t.laneWidth));
}

function defaultTrack(centre: XZ, lanes: number): TrackGeometry {
  return { frame: new Frame(centre[0], centre[1], 1, 0), straight: 84.39, innerRadius: 36.5, outerRadius: 36.5 + lanes * 1.22, laneWidth: 1.22, lanes, source: 'default', fitRms: 0 };
}

/** Recover the oval from the mapped outer outline of the track (pure). */
export function fitTrack(ring: readonly XZ[] | null | undefined, fallbackCentre: XZ = [0, 0], lanes = DRAKE_LANES): TrackGeometry {
  lanes = Number.isFinite(lanes) ? Math.max(1, Math.floor(lanes)) : DRAKE_LANES;
  if (!Number.isFinite(fallbackCentre[0]) || !Number.isFinite(fallbackCentre[1])) fallbackCentre = [0, 0];
  if (!ring || !finiteRing(ring, 12)) return defaultTrack(fallbackCentre, lanes);
  const ax = principalAxis(ring), c = ringCentroid(ring);
  const f0 = new Frame(c[0], c[1], ax[1], -ax[0]);
  const local = ring.map(p => f0.toLocal(p[0], p[1]));
  const bb = ringBBox(local);
  const uc = (bb.minX + bb.maxX) / 2, hw = (bb.maxX - bb.minX) / 2, len = bb.maxZ - bb.minZ;
  const pick = (north: boolean): XZ[] => {
    const out: XZ[] = [];
    ring.forEach((p, i) => {
      const [u, v] = local[i];
      const end = north ? v < bb.minZ + len * 0.34 : v > bb.maxZ - len * 0.34;
      if (end && Math.abs(u - uc) < hw * 0.9) out.push(p);
    });
    return out;
  };
  const n = fitCircleTrimmed(pick(true), 0.8), s = fitCircleTrimmed(pick(false), 0.8);
  if (!n || !s || n.used < 5 || s.used < 5 || Math.abs(n.r - s.r) > 0.15 * Math.max(n.r, s.r)) return defaultTrack(c, lanes);
  const R = (n.r + s.r) / 2;
  const dx = s.cx - n.cx, dz = s.cz - n.cz, straight = Math.hypot(dx, dz);
  if (straight < 20 || R < 25) return defaultTrack(c, lanes);
  const frame = new Frame((n.cx + s.cx) / 2, (n.cz + s.cz) / 2, dz / straight, -dx / straight);
  // Calibrate the lane width so lane 1 is a 400 m lap, as long as that keeps lanes a believable width.
  let innerRadius = (400 - 2 * straight) / (2 * Math.PI) - 0.3;
  let laneWidth = (R - innerRadius) / lanes;
  if (!(laneWidth >= 1.05 && laneWidth <= 1.3)) { laneWidth = 1.22; innerRadius = R - lanes * laneWidth; }
  return { frame, straight, innerRadius, outerRadius: R, laneWidth, lanes, source: 'fit', fitRms: Math.hypot(n.rms, s.rms) / Math.SQRT2 };
}

// -------------------------------------------------------------------------------------------------- layout

export interface DrakeLayout {
  track: TrackGeometry;
  /** Stadium outline in zone coordinates (real footprint, or a generated one when none was supplied). */
  footprint: XZ[];
  /** Mapped outer outline of the track incl. sprint chutes (zone coordinates), when supplied. */
  trackRing: XZ[] | null;
  /** +1 when the grandstand is on the +u (east) side, -1 for west. */
  standSide: 1 | -1;
  /** |u| of the grandstand's front row. */
  standFront: number;
  /** Stations along v with the stand's depth there (0 = no stand). */
  stations: { v: number; depth: number }[];
  standMaxDepth: number;
  /** Half extents (u, v) of the infield pitch. */
  pitch: { hu: number; hv: number; cu: number; cv: number };
  fieldY: number;
}

const STAND_SLOPE = 0.42, STAND_FRONT_H = 0.35, STAND_GAP = 7.5, FIELD_Y = 0.05;
export function standHeight(depth: number): number { return STAND_FRONT_H + depth * STAND_SLOPE; }

function ovalRing(t: TrackGeometry, r: number, seg: number): XZ[] {
  const h = t.straight / 2, pts: XZ[] = [];
  for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI; pts.push([-r * Math.cos(a), h + r * Math.sin(a)]); }
  for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI; pts.push([r * Math.cos(a), -h - r * Math.sin(a)]); }
  return pts;
}

/** Pure: everything gameplay needs to know about the stadium (independent of the quality preset). */
export function drakeLayout(input: Pick<LandmarkInput, 'buildings' | 'pois'>): DrakeLayout {
  const building: Building | undefined = input.buildings.find(b => b.id === DRAKE_BUILDING_ID) ?? input.buildings.find(b => b.kind === 'stadium') ?? input.buildings[0];
  const trackPoi = input.pois.find(p => p.id === DRAKE_TRACK_ID) ?? input.pois.filter(p => p.kind === 'track' && p.ring && p.ring.length >= 12).sort((a, b) => b.ring!.length - a.ring!.length)[0];
  const trackRing = finiteRing(trackPoi?.ring, 12);
  const centre: XZ = building && Number.isFinite(building.centroid[0]) && Number.isFinite(building.centroid[1]) ? building.centroid : [0, 0];
  const track = fitTrack(trackRing, centre);
  const f = track.frame;
  const R = track.outerRadius, h = track.straight / 2;

  let footprint: XZ[];
  if (building && finiteRing(building.footprint, 4)) footprint = building.footprint;
  else {
    // No mapped outline: an oval 6 m outside the track with a 26 m deep stand bay on the west side.
    const oval = ovalRing(track, R + 6, 12);
    for (let i = 1; i < 8; i++) oval.push([-(R + 6) - 30 * Math.sin((Math.PI * i) / 8), -h + (2 * h * i) / 8]);
    footprint = oval.map(([u, v]) => f.toZone(u, v));
  }
  const local = footprint.map(p => f.toLocal(p[0], p[1]));
  const bb = ringBBox(local);
  const standSide: 1 | -1 = bb.maxX - R >= -bb.minX - R ? 1 : -1;
  const standFront = R + STAND_GAP;

  // Stand depth at regular stations along the straight: distance from the front row to the footprint edge.
  const stations: { v: number; depth: number }[] = [];
  const step = 3;
  const v0 = Math.ceil(bb.minZ / step) * step, v1 = Math.floor(bb.maxZ / step) * step;
  let standMaxDepth = 0;
  for (let v = v0; v <= v1 + 1e-6; v += step) {
    // first footprint edge met when walking outwards from the front row (the row itself must be inside)
    let ext = Infinity, beyond = 0;
    for (let i = 0, j = local.length - 1; i < local.length; j = i++) {
      const a = local[j], b = local[i];
      if ((a[1] > v) === (b[1] > v)) continue;
      const u = (a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) * standSide;
      if (u > standFront) { beyond++; if (u < ext) ext = u; }
    }
    const depth = beyond % 2 === 1 ? Math.max(0, ext - standFront - 1) : 0;
    stations.push({ v, depth: depth < 2.5 ? 0 : depth });
    if (depth > standMaxDepth) standMaxDepth = depth;
  }

  // Infield pitch: the mapped rectangle when given (clamped inside the kerb), else a 100 x 64 m field.
  let pitch = { hu: 32, hv: 50, cu: 0, cv: 0 };
  const pp: Poi | undefined = input.pois.find(p => p.kind === 'pitch' && p.ring && p.ring.length === 4 && Math.hypot(f.u(p.pos[0], p.pos[1]), f.v(p.pos[0], p.pos[1])) < 15);
  if (pp?.ring) {
    const lb = ringBBox(pp.ring.map(q => f.toLocal(q[0], q[1])));
    pitch = { hu: (lb.maxX - lb.minX) / 2, hv: (lb.maxZ - lb.minZ) / 2, cu: (lb.maxX + lb.minX) / 2, cv: (lb.maxZ + lb.minZ) / 2 };
  }
  pitch.hu = Math.min(pitch.hu, track.innerRadius - 3);
  const maxHv = h + Math.sqrt(Math.max(1, (track.innerRadius - 1.5) ** 2 - (pitch.hu + Math.abs(pitch.cu)) ** 2));
  pitch.hv = Math.min(pitch.hv, maxHv - Math.abs(pitch.cv));
  return { track, footprint, trackRing, standSide, standFront, stations, standMaxDepth, pitch, fieldY: FIELD_Y };
}

function standDepthAt(L: DrakeLayout, v: number): number {
  const st = L.stations;
  if (st.length < 2) return 0;
  const step = st[1].v - st[0].v, fi = (v - st[0].v) / step;
  if (fi < 0 || fi > st.length - 1) return 0;
  const i = Math.min(st.length - 2, Math.floor(fi)), t = fi - i;
  // A step between "no stand" and "stand" is a wall, not a ramp.
  if (st[i].depth === 0 || st[i + 1].depth === 0) return 0;
  return st[i].depth + (st[i + 1].depth - st[i].depth) * t;
}

/** Walkable height at zone (x, z): stand rake, or track / infield level inside the stadium; undefined outside. */
export function drakeSurfaceAt(L: DrakeLayout, x: number, z: number): number | undefined {
  const f = L.track.frame;
  const u = f.u(x, z), v = f.v(x, z);
  const d = u * L.standSide - L.standFront;
  if (d >= 0) {
    const depth = standDepthAt(L, v);
    if (d <= depth) return standHeight(d);
  }
  return pointInRing(x, z, L.footprint) ? L.fieldY : undefined;
}

// --------------------------------------------------------------------------------------------------- model

export interface DrakeModel extends LandmarkModel {
  layout: DrakeLayout;
  track: TrackGeometry;
  stats: VenueStats;
}

interface Detail { arcSeg: number; tiers: number; stationStride: number; poleSeg: number; flags: number; circleSeg: number; }
const DETAIL: Record<QualityPreset, Detail> = {
  phone: { arcSeg: 10, tiers: 8, stationStride: 3, poleSeg: 5, flags: 3, circleSeg: 12 },
  laptop: { arcSeg: 16, tiers: 14, stationStride: 2, poleSeg: 6, flags: 6, circleSeg: 20 },
  desktop: { arcSeg: 24, tiers: 24, stationStride: 1, poleSeg: 8, flags: 8, circleSeg: 28 },
};
export const DRAKE_TRIANGLE_BUDGET: Record<QualityPreset, number> = { phone: 5000, laptop: 10000, desktop: 20000 };

const C = {
  track: 0x2f6fb5, trackDark: 0x2a63a3, apron: 0x9a9a92, grassA: 0x3f8f3c, grassB: 0x378236, infield: 0x347a35, white: 0xf4f4ef,
  sand: 0xd8c690, concrete: 0xa9a59b, riser: 0xb4bac0, seatA: 0x2b62a8, seatB: 0x3270b8, seatGoldA: 0xe8b923, seatGoldB: 0xd9aa1c,
  wall: 0xcfc8ba, press: 0xdcd7cb, dark: 0x4b5057, board: 0x16191e, gold: 0xf2c81e,
};

export function createDrakeStadium(input: LandmarkInput): DrakeModel {
  const L = drakeLayout(input);
  const D = DETAIL[input.quality];
  const T = L.track, f = T.frame, sd = L.standSide, h = T.straight / 2, R = T.outerRadius, Ri = T.innerRadius;
  const B = makeBuilders(f, 512);
  const sb = B.solid, db = B.decal, lb = B.line, mb = B.mark, tb = B.sign, atlas = B.atlas;
  const solids: LandmarkSolid[] = [];
  const grapple: [number, number, number][] = [];
  const G = (p: V3): void => { grapple.push([f.x(p[0], p[2]), p[1], f.z(p[0], p[2])]); };
  const toLocal = (ring: readonly XZ[]): XZ[] => ring.map(p => f.toLocal(p[0], p[1]));
  const fy = L.fieldY;

  // ---- ground: apron, track surface (real ring incl. chutes), infield --------------------------------
  const fpLocal = toLocal(L.footprint);
  db.poly(fpLocal, 0.02, C.apron);
  const inner = ovalRing(T, Ri, D.arcSeg);
  const trackLocal = L.trackRing ? toLocal(L.trackRing) : ovalRing(T, R, D.arcSeg);
  lb.poly(trackLocal, fy, C.track, [inner]);
  const P = L.pitch;
  const pitchRing: XZ[] = [[P.cu - P.hu, P.cv - P.hv], [P.cu + P.hu, P.cv - P.hv], [P.cu + P.hu, P.cv + P.hv], [P.cu - P.hu, P.cv + P.hv]];
  lb.poly(inner, fy, C.infield, [pitchRing]);
  const bands = 18;
  for (let i = 0; i < bands; i++) {
    const bv = (2 * P.hv) / bands;
    lb.rect(P.cu, P.cv - P.hv + (i + 0.5) * bv, fy, P.hu * 2, bv, i & 1 ? C.grassA : C.grassB);
  }
  // field-event runways and pits mapped inside the stadium
  for (const p of input.pois) {
    if (!p.ring || p.ring.length < 4 || p.ring.length > 10 || p.id === DRAKE_TRACK_ID) continue;
    if (p.kind !== 'track' && !(p.kind === 'pitch' && (p.tags?.sport ?? '').includes('athletics') && !(p.tags?.sport ?? '').includes('soccer'))) continue;
    if (!pointInRing(p.pos[0], p.pos[1], L.footprint)) continue;
    mb.poly(toLocal(p.ring), fy + 0.02, p.kind === 'track' ? C.trackDark : C.sand);
  }

  // ---- lane lines, chutes, start / finish ---------------------------------------------------------------
  const ly = fy + 0.03, lw = 0.09;
  // chute extents per side, measured on the mapped ring
  const chute = { n: [0, 0], s: [0, 0] }; // index 0: u < 0 side, 1: u > 0 side; value = |v| reach beyond the straight
  for (const [u, v] of trackLocal) {
    if (Math.abs(u) < Ri - 0.6 || Math.abs(u) > R + 0.6) continue;
    const side = u > 0 ? 1 : 0;
    if (v > h + R * 0.55 && v - h > chute.s[side]) chute.s[side] = v - h;
    if (v < -h - R * 0.55 && -v - h > chute.n[side]) chute.n[side] = -v - h;
  }
  for (let i = 0; i <= T.lanes; i++) {
    const r = Ri + i * T.laneWidth;
    mb.strip(ovalRing(T, r, D.arcSeg), ly, lw, C.white, true);
    for (const side of [0, 1]) {
      const u = side ? r : -r;
      if (chute.s[side] > 3) mb.strip([[u, h], [u, h + chute.s[side] - 0.2]], ly, lw, C.white);
      if (chute.n[side] > 3) mb.strip([[u, -h], [u, -h - chute.n[side] + 0.2]], ly, lw, C.white);
    }
  }
  // finish line across the home straight (stand side), one-lap staggered starts and lane numbers
  const fin = sd === -1 ? h : -h;        // running counter-clockwise the home straight ends here
  mb.rect(sd * (Ri + R) / 2, fin, ly + 0.005, R - Ri, 0.14, C.white);
  for (let lane = 1; lane <= T.lanes; lane++) {
    const r0 = Ri + (lane - 1) * T.laneWidth, r1 = r0 + T.laneWidth;
    // the staggered start sits on the curve right after the finish line
    const a = laneStagger(T, lane) / laneMeasureRadius(T, lane);
    const on = (r: number): XZ => (sd === -1 ? [-r * Math.cos(a), h + r * Math.sin(a)] : [r * Math.cos(a), -h - r * Math.sin(a)]);
    if (lane > 1) mb.strip([on(r0), on(r1)], ly + 0.005, 0.1, C.white);
    const cell = atlas.text(String(lane), 48, 48, { color: '#f4f4ef' });
    tb.rect(sd * (r0 + T.laneWidth / 2), fin + (sd === -1 ? -1.6 : 1.6), ly, 0.95, 0.95, 0xffffff, sd === -1 ? Math.PI : 0, cell);
  }

  // ---- infield pitch markings (football / soccer) -------------------------------------------------------
  {
    mb.strip(pitchRing, ly, 0.12, C.white, true);
    mb.rect(P.cu, P.cv, ly, P.hu * 2, 0.12, C.white);
    const circ: XZ[] = [];
    for (let i = 0; i < D.circleSeg; i++) { const a = (i / D.circleSeg) * Math.PI * 2; circ.push([P.cu + 9.15 * Math.cos(a), P.cv + 9.15 * Math.sin(a)]); }
    mb.strip(circ, ly, 0.12, C.white, true);
    for (const s of [-1, 1]) {
      const end = P.cv + s * P.hv;
      for (const [hwid, dep] of [[20.16, 16.5], [9.16, 5.5]] as const) {
        const w = Math.min(hwid, P.hu - 1);
        mb.strip([[P.cu - w, end], [P.cu - w, end - s * dep], [P.cu + w, end - s * dep], [P.cu + w, end]], ly, 0.12, C.white);
      }
      // goal frame
      const gy = fy + 2.44;
      sb.beam([P.cu - 3.66, fy, end], [P.cu - 3.66, gy, end], 0.12, C.white);
      sb.beam([P.cu + 3.66, fy, end], [P.cu + 3.66, gy, end], 0.12, C.white);
      sb.beam([P.cu - 3.66, gy, end], [P.cu + 3.66, gy, end], 0.12, C.white);
    }
  }

  // ---- grandstand -----------------------------------------------------------------------------------------
  const st = L.stations.filter((_, i) => i % D.stationStride === 0);
  const tierD = L.standMaxDepth / D.tiers;
  const U = (d: number): number => sd * (L.standFront + d);
  // the press box sits on the deepest bay (taken from the layout so it is the same for every preset)
  const deepest = L.stations.reduce((m, q) => (q.depth > m.depth ? q : m), L.stations[0] ?? { v: 0, depth: 0 });
  const midV = deepest.v, midDepth = deepest.depth;
  let backTop = 0;
  if (L.standMaxDepth > 3) {
    const count = (i: number): number => {
      const dmin = Math.min(st[i].depth, st[i + 1].depth);
      return dmin <= 0 ? 0 : Math.max(1, Math.round(dmin / tierD));
    };
    const vsWithStand = st.filter(s => s.depth > 0).map(s => s.v);
    const vLo = Math.min(...vsWithStand), vHi = Math.max(...vsWithStand);
    for (let i = 0; i < st.length - 1; i++) {
      const n = count(i), va = st[i].v, vb = st[i + 1].v;
      if (n === 0) continue;
      const rel = (0.5 * (va + vb) - vLo) / Math.max(1, vHi - vLo);
      for (let j = 0; j < n; j++) {
        const d0 = j * tierD, d1 = (j + 1) * tierD, y = standHeight((j + 0.5) * tierD), yPrev = j === 0 ? 0 : standHeight((j - 0.5) * tierD);
        const gold = rel > 0.38 && rel < 0.62 && j / D.tiers > 0.25 && j / D.tiers < 0.7;
        const col = gold ? (j & 1 ? C.seatGoldA : C.seatGoldB) : (j & 1 ? C.seatA : C.seatB);
        sb.quad([U(d0), yPrev, va], [U(d0), yPrev, vb], [U(d0), y, vb], [U(d0), y, va], mixHex(col, C.riser, 0.35));
        sb.quad([U(d0), y, va], [U(d0), y, vb], [U(d1), y, vb], [U(d1), y, va], col);
      }
      const dBack = n * tierD, yTop = standHeight((n - 0.5) * tierD) + 1.1;
      sb.quad([U(dBack), 0, va], [U(dBack), 0, vb], [U(dBack), yTop, vb], [U(dBack), yTop, va], C.wall);
      if (yTop > backTop) backTop = yTop;
      // end walls where the neighbouring bay is shorter
      for (const [k, vv] of [[i - 1, va], [i + 1, vb]] as const) {
        const m = k >= 0 && k < st.length - 1 ? count(k) : 0;
        for (let j = m; j < n; j++) {
          const y = standHeight((j + 0.5) * tierD);
          sb.quad([U(j * tierD), 0, vv], [U((j + 1) * tierD), 0, vv], [U((j + 1) * tierD), y, vv], [U(j * tierD), y, vv], C.concrete);
        }
      }
      // aisle stairs every few bays
      if (i % Math.max(1, Math.round(12 / (vb - va))) === 0) {
        lb.quad([U(0), standHeight(0) + 0.3, va - 0.6], [U(0), standHeight(0) + 0.3, va + 0.6], [U(dBack), standHeight(dBack) + 0.3, va + 0.6], [U(dBack), standHeight(dBack) + 0.3, va - 0.6], C.concrete);
      }
    }
    // press box on the top rows at the deepest bay
    const pd = Math.max(2, midDepth - 6), py = standHeight(pd + 2);
    sb.box(U(pd + 2.5), py, midV, 5, 3.6, 30, C.press, 0, true);
    sb.box(U(pd + 2.2), py + 3.6, midV, 6.4, 0.35, 31, C.dark, 0, true);
    lb.quad([U(pd) - sd * 0.03, py + 1.1, midV - 14], [U(pd) - sd * 0.03, py + 1.1, midV + 14], [U(pd) - sd * 0.03, py + 2.9, midV + 14], [U(pd) - sd * 0.03, py + 2.9, midV - 14], 0x23364a);
    solids.push(boxSolid(f, U(pd + 2.5), midV, 5, 30, py, py + 4));
    G([U(pd + 2.5), py + 3.95, midV - 15]); G([U(pd + 2.5), py + 3.95, midV + 15]);
  }

  // collision for the stand's back and end walls: from the full-resolution stations, identical for every preset
  for (let i = 0; i < L.stations.length - 1; i++) {
    const a = L.stations[i], b = L.stations[i + 1];
    if (a.depth > 0 && b.depth > 0) {
      const d = Math.min(a.depth, b.depth);
      solids.push(wallSolid(f.toZone(U(d + 0.3), a.v), f.toZone(U(d + 0.3), b.v), 0.6, 0, standHeight(d) + 1.1));
    }
    // a bay that starts or stops abruptly gets a solid end wall
    for (const [here, there] of [[a, b], [b, a]] as const) {
      if (there.depth === 0 && here.depth > 6) solids.push(wallSolid(f.toZone(U(1.5), here.v), f.toZone(U(here.depth), here.v), 0.4, 0, standHeight(here.depth)));
    }
  }

  // ---- scoreboard beyond the curve farthest from the finish ----------------------------------------------
  {
    // pick the end with more room inside the footprint
    const room = (s: number): number => { let m = 0; for (const [u, v] of fpLocal) if (Math.abs(u) < R * 0.5 && v * s > m) m = v * s; return m - (h + R); };
    const s = room(1) >= room(-1) ? 1 : -1;
    const v = s * (h + R + clamp(room(s) * 0.5, 5, 12));
    const face = v - s * 0.5;
    sb.box(0, 4.2, v, 15, 6.2, 0.9, C.board, 0, true);
    for (const u of [-5.5, 5.5]) sb.box(u, 0, v, 0.7, 4.2, 0.7, C.dark);
    const cell = atlas.paint(500, 200, (ctx, x, y, w, hh) => {
      ctx.fillStyle = '#0c1016'; ctx.fillRect(x, y, w, hh);
      ctx.fillStyle = '#1f4f8a'; ctx.fillRect(x, y, w, hh * 0.24);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2c81e'; ctx.font = `700 ${hh * 0.16}px Arial, sans-serif`;
      ctx.fillText('DRAKE STADIUM', x + w / 2, y + hh * 0.13);
      ctx.fillStyle = '#ffffff'; ctx.font = `700 ${hh * 0.13}px Arial, sans-serif`;
      ctx.fillText('BRUINS', x + w * 0.2, y + hh * 0.4); ctx.fillText('GUEST', x + w * 0.8, y + hh * 0.4);
      ctx.fillText('LAP', x + w * 0.5, y + hh * 0.4);
      ctx.fillStyle = '#ffb52e'; ctx.font = `700 ${hh * 0.3}px "Courier New", monospace`;
      ctx.fillText('0', x + w * 0.2, y + hh * 0.72); ctx.fillText('0', x + w * 0.8, y + hh * 0.72);
      ctx.fillStyle = '#ff5a4a'; ctx.fillText('0:00.0', x + w * 0.5, y + hh * 0.72);
    });
    tb.quad([s * 7.2, 4.5, face], [-s * 7.2, 4.5, face], [-s * 7.2, 10.1, face], [s * 7.2, 10.1, face], 0xffffff, cell);
    for (const u of [-5.5, 5.5]) solids.push(boxSolid(f, u, v, 0.9, 0.9, 0, 4.2));
    G([-7.5, 10.4, v]); G([7.5, 10.4, v]);
  }

  // ---- light masts (real OSM mast nodes when supplied) ---------------------------------------------------
  const masts: XZ[] = [];
  for (const p of input.pois) {
    if (p.kind !== 'mast') continue;
    if (pointInRing(p.pos[0], p.pos[1], L.footprint) || distToRing(p.pos[0], p.pos[1], L.footprint) < 6) masts.push(f.toLocal(p.pos[0], p.pos[1]));
  }
  if (masts.length < 3) {
    masts.length = 0;
    for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) masts.push([su * (R + 3), sv * (h + R * 0.45)]);
  }
  for (const [u, v] of masts) {
    const y0 = drakeSurfaceAt(L, f.x(u, v), f.z(u, v)) ?? 0;
    G(lightTower(sb, u, v, y0, 30, -u, -v * 0.3, D.poleSeg));
    solids.push(boxSolid(f, u, v, 1.2, 1.2, 0, y0 + 30));
  }

  // ---- flags along the top of the stand ------------------------------------------------------------------
  const flags: FlagSpec[] = [];
  if (backTop > 0) {
    const withStand = L.stations.filter(s => s.depth > L.standMaxDepth * 0.5);
    for (let i = 0; i < D.flags; i++) {
      const s = withStand[Math.floor(((i + 0.5) / D.flags) * withStand.length)];
      if (!s) continue;
      const u = U(s.depth - 0.4), y0 = standHeight(s.depth);
      sb.beam([u, y0, s.v], [u, y0 + 6.5, s.v], 0.12, 0xd8dade);
      flags.push({ x: f.x(u, s.v), y: y0 + 6.5, z: f.z(u, s.v), w: 2.4, h: 1.5, color: i & 1 ? C.gold : C.seatB });
      G([u, y0 + 1.1, s.v]);
    }
  }

  // ---- low LOD ---------------------------------------------------------------------------------------------
  const low = new GeomBuilder(); low.frame = f;
  low.poly(ovalRing(T, R, 6), fy + 0.2, C.track, [ovalRing(T, Ri, 6)]);
  low.poly(ovalRing(T, Ri, 6), fy + 0.2, C.grassA);
  {
    const ls = L.stations.filter((_, i) => i % 6 === 0);
    for (let i = 0; i < ls.length - 1; i++) {
      const a = ls[i], b = ls[i + 1];
      if (a.depth <= 0 && b.depth <= 0) continue;
      low.quad([U(0), standHeight(0), a.v], [U(0), standHeight(0), b.v], [U(b.depth), standHeight(b.depth), b.v], [U(a.depth), standHeight(a.depth), a.v], C.seatA);
      low.quad([U(a.depth), 0, a.v], [U(b.depth), 0, b.v], [U(b.depth), standHeight(b.depth), b.v], [U(a.depth), standHeight(a.depth), a.v], C.wall);
    }
  }

  // plaque at the mapped entrance (or by the scoreboard end)
  const building = input.buildings.find(b => b.id === DRAKE_BUILDING_ID) ?? input.buildings[0];
  const e0 = building?.entrances?.[0];
  const ent: XZ = e0 && Number.isFinite(e0[0]) && Number.isFinite(e0[1]) ? e0 : f.toZone(0, h + R + 4);
  const away = Math.atan2(-(ent[0] - f.ox), -(ent[1] - f.oz));
  const model = assembleVenue({
    id: DRAKE_ID, name: 'Drake Stadium', builders: B, low, lodDistance: 450, solids,
    surfaceAt: (x, z) => drakeSurfaceAt(L, x, z),
    grapplePoints: grapple,
    plaque: { pos: [ent[0], 0, ent[1]], facing: away },
    replaces: input.buildings.map(b => b.id),
    flags,
  });
  return Object.assign(model, { layout: L, track: T });
}

export const drakeStadium: LandmarkFactory = input => createDrakeStadium(input);

/** Pick the inputs the factory needs out of the full zone data (convenience for the integrator / harness). */
export function drakeInputFrom(buildings: Building[], pois: Poi[], quality: QualityPreset): LandmarkInput {
  const b = buildings.filter(x => x.id === DRAKE_BUILDING_ID);
  const ring = b[0]?.footprint;
  const near = pois.filter(p => p.zone === 'ucla' && (p.id === DRAKE_TRACK_ID
    || (ring !== undefined && (p.kind === 'pitch' || p.kind === 'track') && pointInRing(p.pos[0], p.pos[1], ring))
    || (ring !== undefined && p.kind === 'mast' && (pointInRing(p.pos[0], p.pos[1], ring) || distToRing(p.pos[0], p.pos[1], ring) < 6))));
  return { quality, buildings: b, pois: near };
}
