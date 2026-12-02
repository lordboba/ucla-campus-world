// JACKIE ROBINSON STADIUM (UCLA baseball). The ballpark will live in its own small zone whose data does not
// exist yet, so this landmark is built from an explicit site description instead of OSM geometry: the
// position of home plate, the direction from home plate to centre field and (optionally) a site outline.
//
// The playing field is regulation: 90 ft base paths, pitcher's plate 60 ft 6 in from the back point of home
// plate on a 10 in mound, foul lines out to 330 ft, 365 ft power alleys and 395 ft to straightaway centre.
// Field coordinates used throughout this file: r = metres towards the first-base side ("right"),
// f = metres from home plate towards centre field ("forward").
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkFactory, LandmarkModel, LandmarkSolid } from './types.ts';
import { Frame, FT, clamp, finiteRing, pointInRing } from './_venue_math.ts';
import { assembleVenue, boxSolid, GeomBuilder, lightTower, makeBuilders, mixHex, wallSolid, type FlagSpec, type V3, type VenueStats } from './_venue_geom.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export const JACKIE_ROBINSON_ID = 'jackie-robinson-stadium';

/** Regulation and park dimensions in metres. */
export const BASEBALL = {
  basePath: 90 * FT,
  moundDistance: 60.5 * FT,       // back point of home plate -> front edge of the pitcher's plate
  moundRadius: 9 * FT,
  moundHeight: 10 * 0.0254,
  moundCentre: 59 * FT,
  infieldArc: 95 * FT,            // radius of the skinned infield, centred on the pitcher's plate
  foulLine: 330 * FT,
  powerAlley: 365 * FT,
  centreField: 395 * FT,
  fenceHeight: 8 * FT,
  warningTrack: 15 * FT,
  backstop: 16,                   // home plate -> backstop
} as const;

const SQ = Math.SQRT1_2;
const SIDE_OFF_HOME = BASEBALL.backstop, SIDE_OFF_POLE = 7;      // foul-territory width at home / at the pole
const STAND_END = 52, STAND_DEPTH = 13, STAND_WALL = 1.3, STAND_SLOPE = 0.45, STAND_RAMP = 8;
const FIELD_Y = 0.04;
// Field entrances: a 5 m gate in each low side wall just past the stand end, with a ramp running straight out of it
// (the field is levelled on the highest ground under it, so the ground outside is usually lower; the ramp simply
// runs down until the terrain takes over — the ground probe takes the higher of the two).
const GATE_S = STAND_END + 4, GATE_HALF = 2.5, RAMP_LEN = 22, RAMP_SLOPE = 0.2;

/** Distance (m) from home plate to the outfield fence at `theta` radians from the centre-field axis (|theta| <= PI/4). */
export function fenceDistance(theta: number): number {
  const k = Math.min(1, Math.abs(theta) / (Math.PI / 4));
  return BASEBALL.centreField - (BASEBALL.centreField - BASEBALL.foulLine) * Math.pow(k, 1.12);
}

export interface BaseballSite {
  quality: QualityPreset;
  /** Home plate (back point) in zone coordinates. Default [0, 0]. */
  home?: XZ;
  /** three.js yaw of the direction home plate -> centre field (0 = north, -PI/4 = north-east). Default -PI/4. */
  facing?: number;
  /** Optional site outline (zone coordinates): drawn as the paved apron instead of the generated one. */
  footprint?: XZ[];
  /** Building ids the integrator should hide (passed through to LandmarkModel.replaces). */
  replaces?: string[];
}

export interface BaseballLayout {
  /** Frame with u = r (first-base side) and v = -f, i.e. zone = frame.toZone(r, -f). */
  frame: Frame;
  facing: number;
  home: XZ; first: XZ; second: XZ; third: XZ;
  /** Centre of the front edge of the pitcher's plate, and the centre of the mound circle. */
  pitchersPlate: XZ; mound: XZ;
  foulPoleLeft: XZ; foulPoleRight: XZ;
  /** Fence line from the right-field pole to the left-field pole (zone coordinates). */
  fence: XZ[];
  /** Distance markers on the fence: label in feet and zone position. */
  markers: { feet: number; pos: XZ; theta: number }[];
  /** Outer edge of the playing surface incl. foul territory and warning track (zone coordinates). */
  fieldRing: XZ[];
  /** Generated site outline hugging the whole ballpark (zone coordinates); use it as the zone's building footprint. */
  siteRing: XZ[];
  /** Field entrances (zone coordinates): the gate in the side wall and the far foot of its ramp; [0] third-base (left) side, [1] first-base (right) side. */
  gates: { side: 'third' | 'first'; pos: XZ; foot: XZ }[];
  fieldY: number;
}

function sideOffset(s: number): number { return SIDE_OFF_HOME - (SIDE_OFF_HOME - SIDE_OFF_POLE) * clamp(s / BASEBALL.foulLine, 0, 1); }

/** Boundary of the playing surface in field coordinates (r, f), shrunk inwards by `inset` metres. */
function boundaryRF(inset: number, fenceSeg: number, arcSeg: number): XZ[] {
  const pts: XZ[] = [];
  const rb = BASEBALL.backstop - inset, sp = BASEBALL.foulLine;
  for (let i = 0; i <= arcSeg; i++) { const a = ((225 - (90 * i) / arcSeg) * Math.PI) / 180; pts.push([rb * Math.sin(a), rb * Math.cos(a)]); }
  const lat = SIDE_OFF_POLE - inset;
  pts.push([SQ * sp + SQ * lat, SQ * sp - SQ * lat]);
  for (let i = 0; i <= fenceSeg; i++) {
    const th = Math.PI / 4 - (i / fenceSeg) * (Math.PI / 2), d = fenceDistance(th) - inset;
    pts.push([d * Math.sin(th), d * Math.cos(th)]);
  }
  pts.push([-(SQ * sp + SQ * lat), SQ * sp - SQ * lat]);
  return pts;
}

/** Pure: regulation geometry of the ballpark for a home-plate position and facing. */
export function baseballLayout(home: XZ = [0, 0], facing = -Math.PI / 4): BaseballLayout {
  if (!Number.isFinite(home[0]) || !Number.isFinite(home[1])) home = [0, 0];
  if (!Number.isFinite(facing)) facing = -Math.PI / 4;
  const frame = Frame.fromYaw(home[0], home[1], facing);
  const Z = (r: number, f: number): XZ => frame.toZone(r, -f);
  const b = BASEBALL.basePath * SQ;
  const fence: XZ[] = [];
  const N = 36;
  for (let i = 0; i <= N; i++) { const th = Math.PI / 4 - (i / N) * (Math.PI / 2), d = fenceDistance(th); fence.push(Z(d * Math.sin(th), d * Math.cos(th))); }
  const markers = [-45, -22.5, 0, 22.5, 45].map(deg => {
    const theta = (deg * Math.PI) / 180, d = fenceDistance(theta);
    const shown = clamp(deg, -43.2, 43.2) * Math.PI / 180, ds = fenceDistance(shown);
    return { feet: Math.round(d / FT), pos: Z(ds * Math.sin(shown), ds * Math.cos(shown)), theta: shown };
  });
  const sp = BASEBALL.foulLine;
  return {
    frame, facing, home: [home[0], home[1]], first: Z(b, b), second: Z(0, 2 * b), third: Z(-b, b),
    pitchersPlate: Z(0, BASEBALL.moundDistance), mound: Z(0, BASEBALL.moundCentre),
    foulPoleRight: Z(SQ * sp, SQ * sp), foulPoleLeft: Z(-SQ * sp, SQ * sp),
    fence, markers,
    fieldRing: boundaryRF(0, 36, 10).map(p => Z(p[0], p[1])),
    siteRing: boundaryRF(-(STAND_DEPTH + 5), 18, 8).map(p => Z(p[0], p[1])),
    gates: ([-1, 1] as const).map(sd => {
      const o = sideOffset(GATE_S), at = (d: number): XZ => Z(sd * SQ * (GATE_S + o + d), SQ * (GATE_S - o - d));
      return { side: sd < 0 ? 'third' as const : 'first' as const, pos: at(0), foot: at(RAMP_LEN) };
    }),
    fieldY: FIELD_Y,
  };
}

/** Height of the grandstand at field coordinates (r, f); undefined when the point is not on the stand. */
function standHeightRF(r: number, f: number): number | undefined {
  const rho = Math.hypot(r, f);
  const ang = Math.abs(Math.atan2(r, f));
  let d: number, e = 1;
  if (ang >= (135 * Math.PI) / 180) d = rho - BASEBALL.backstop;
  else {
    const rr = Math.abs(r), s = (rr + f) * SQ, lat = (rr - f) * SQ;
    if (s > STAND_END) return undefined;
    d = lat - sideOffset(s);
    e = clamp((STAND_END - s) / STAND_RAMP, 0, 1);
  }
  if (d < 0 || d > STAND_DEPTH) return undefined;
  return e * (STAND_WALL + d * STAND_SLOPE);
}

/** Walkable height at zone (x, z): grandstand rake, mound or field level; undefined off the playing surface. */
export function baseballSurfaceAt(L: BaseballLayout, x: number, z: number): number | undefined {
  const r = L.frame.u(x, z), f = -L.frame.v(x, z);
  if (!(r === r && f === f)) return undefined;                // NaN input
  const s = standHeightRF(r, f);
  if (s !== undefined) return Math.max(s, 0);
  if (!pointInRing(x, z, L.fieldRing)) {
    // gate ramp: level with the field at the gate, falling away outwards (relative to the field, so it may be negative)
    const rr = Math.abs(r), sg = (rr + f) * SQ, d = (rr - f) * SQ - sideOffset(sg);
    if (Math.abs(sg - GATE_S) <= GATE_HALF && d > -0.6 && d <= RAMP_LEN) return L.fieldY - Math.max(0, d) * RAMP_SLOPE;
    return undefined;
  }
  const dm = Math.hypot(r, f - BASEBALL.moundCentre);
  if (dm < BASEBALL.moundRadius) return L.fieldY + BASEBALL.moundHeight * clamp((BASEBALL.moundRadius - dm) / (BASEBALL.moundRadius - 0.9), 0, 1);
  return L.fieldY;
}

// --------------------------------------------------------------------------------------------------- model

export interface JackieRobinsonModel extends LandmarkModel {
  layout: BaseballLayout;
  stats: VenueStats;
}

interface Detail { fenceSeg: number; arcSeg: number; sideSeg: number; tiers: number; poleSeg: number; tex: number; moundSeg: number; }
const DETAIL: Record<QualityPreset, Detail> = {
  phone: { fenceSeg: 16, arcSeg: 5, sideSeg: 4, tiers: 5, poleSeg: 5, tex: 1024, moundSeg: 10 },
  laptop: { fenceSeg: 24, arcSeg: 8, sideSeg: 6, tiers: 8, poleSeg: 6, tex: 1024, moundSeg: 14 },
  desktop: { fenceSeg: 36, arcSeg: 12, sideSeg: 9, tiers: 12, poleSeg: 8, tex: 2048, moundSeg: 20 },
};

const C = {
  apron: 0x9c9a92, grassA: 0x3f8f3c, grassB: 0x378236, dirt: 0xb07a4f, track: 0xa66f47, white: 0xf6f6f0, fence: 0x1f4d36, pad: 0x24573d,
  yellow: 0xf2c81e, concrete: 0xaaa69c, riser: 0xb4bac0, seatA: 0x2b62a8, seatB: 0x3270b8, wall: 0xcfc8ba, roof: 0xc9cdd2, dark: 0x4b5057,
  board: 0x16191e, eye: 0x173326, net: 0x9aa3ad, dugout: 0x35517a,
};
const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;

/** Paint the whole playing surface (grass stripes, skinned infield, warning track) into a canvas. */
function paintField(ctx: CanvasRenderingContext2D, size: number, rMin: number, fMax: number, span: number): void {
  const S = size / span;
  const X = (r: number): number => (r - rMin) * S, Y = (f: number): number => (fMax - f) * S;
  const path = (ring: XZ[]): void => { ctx.beginPath(); ring.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])))); ctx.closePath(); };
  ctx.clearRect(0, 0, size, size);
  path(boundaryRF(-0.4, 48, 16)); ctx.fillStyle = css(C.track); ctx.fill();
  // grass with diagonal mowing stripes
  ctx.save();
  path(boundaryRF(BASEBALL.warningTrack, 48, 16)); ctx.clip();
  ctx.fillStyle = css(C.grassB); ctx.fillRect(0, 0, size, size);
  ctx.translate(X(0), Y(0)); ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = css(C.grassA);
  const bw = 5.2 * S;
  for (let k = -40; k < 40; k += 2) ctx.fillRect(-size * 2, k * bw, size * 4, bw);
  ctx.restore();
  // skinned infield: 95 ft arc about the pitcher's plate, limited to a wedge slightly wider than fair territory
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(X(0), Y(-4.2)); ctx.lineTo(X(90), Y(85.8)); ctx.lineTo(X(90), Y(160)); ctx.lineTo(X(-90), Y(160)); ctx.lineTo(X(-90), Y(85.8));
  ctx.closePath(); ctx.clip();
  ctx.fillStyle = css(C.dirt);
  ctx.beginPath(); ctx.arc(X(0), Y(BASEBALL.moundDistance), BASEBALL.infieldArc * S, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // infield grass diamond
  const b = BASEBALL.basePath * SQ, half = b - 2.3;
  ctx.save();
  path([[0, b - half], [half, b], [0, b + half], [-half, b]]); ctx.clip();
  ctx.fillStyle = css(C.grassB); ctx.fillRect(0, 0, size, size);
  ctx.translate(X(0), Y(0)); ctx.rotate(Math.PI / 4);
  ctx.fillStyle = css(C.grassA);
  for (let k = -40; k < 40; k += 2) ctx.fillRect(-size * 2, k * bw * 0.6, size * 4, bw * 0.6);
  ctx.restore();
  ctx.fillStyle = css(C.dirt);
  for (const [r, f, rad] of [[0, 0, 13 * FT], [0, BASEBALL.moundCentre, BASEBALL.moundRadius], [b, b, 3.2], [-b, b, 3.2], [0, 2 * b, 3.2]]) {
    ctx.beginPath(); ctx.arc(X(r), Y(f), rad * S, 0, Math.PI * 2); ctx.fill();
  }
  // subtle dirt texture so close-ups are not flat
  ctx.globalAlpha = 0.05; ctx.fillStyle = '#000000';
  for (let i = 0; i < 900; i++) {
    const px = ((i * 7919) % size), py = ((i * 104729) % size);
    ctx.fillRect(px, py, 3, 3);
  }
  ctx.globalAlpha = 1;
}

export function createJackieRobinsonStadium(site: BaseballSite): JackieRobinsonModel {
  const L = baseballLayout(site.home ?? [0, 0], site.facing ?? -Math.PI / 4);
  const D = DETAIL[site.quality];
  const frame = L.frame;
  const B = makeBuilders(frame, 512);
  const sb = B.solid, db = B.decal, lb = B.line, mb = B.mark, tb = B.sign, atlas = B.atlas;
  const solids: LandmarkSolid[] = [];
  const grapple: [number, number, number][] = [];
  /** field (r, f) -> builder coordinates */
  const p = (r: number, y: number, f: number): V3 => [r, y, -f];
  const zone = (r: number, f: number): XZ => frame.toZone(r, -f);
  const G = (r: number, y: number, f: number): void => { const q = zone(r, f); grapple.push([q[0], y, q[1]]); };
  const fy = L.fieldY;
  const b = BASEBALL.basePath * SQ, sp = BASEBALL.foulLine;

  // ---- apron + playing surface ---------------------------------------------------------------------------
  const apron = (finiteRing(site.footprint) ?? L.siteRing).map(q => frame.toLocal(q[0], q[1]));
  db.poly(apron, 0.02, C.apron);
  const extra: THREE.Object3D[] = [];
  const extraDisposables: { dispose(): void }[] = [];
  const outline = boundaryRF(0, D.fenceSeg, D.arcSeg);
  if (atlas.available) {
    const rMin = -84, span = 168, fMax = 140;                          // square covering the whole field
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = D.tex;
    paintField(canvas.getContext('2d')!, D.tex, rMin, fMax, span);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const fg = new GeomBuilder(true); fg.frame = frame;
    fg.quad(p(rMin, fy, fMax - span), p(rMin + span, fy, fMax - span), p(rMin + span, fy, fMax), p(rMin, fy, fMax), 0xffffff);
    const geo = fg.build();
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, map: tex, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `${JACKIE_ROBINSON_ID}-field`; mesh.matrixAutoUpdate = false;
    extra.push(mesh); extraDisposables.push(geo, mat, tex);
  } else {
    // No canvas (unit tests / headless): flat colours with the same footprint.
    lb.poly(outline.map(q => [q[0], -q[1]] as XZ), fy, C.track);
    mb.poly(boundaryRF(BASEBALL.warningTrack, D.fenceSeg, D.arcSeg).map(q => [q[0], -q[1]] as XZ), fy + 0.01, C.grassA);
  }

  // ---- diamond furniture: mound, bases, plate, lines ----------------------------------------------------
  const ly = fy + 0.03;
  sb.cyl(0, -BASEBALL.moundCentre, fy, fy + BASEBALL.moundHeight, BASEBALL.moundRadius, 0.9, D.moundSeg, C.dirt);
  sb.box(0, fy + BASEBALL.moundHeight, -(BASEBALL.moundDistance + 0.076), 0.61, 0.04, 0.152, C.white);
  for (const [r, f] of [[b, b], [0, 2 * b], [-b, b]] as const) sb.box(r, fy, -f, 0.38, 0.09, 0.38, C.white, Math.PI / 4);
  mb.poly([[0, 0], [0.216, -0.216], [0.216, -0.432], [-0.216, -0.432], [-0.216, -0.216]], ly, C.white);
  for (const s of [-1, 1]) {
    mb.strip([[s * 0.35, -0.35], [s * SQ * sp, -SQ * sp]], ly, 0.11, C.white);
    mb.strip([[s * 0.46, -1.13], [s * 1.68, -1.13], [s * 1.68, 0.7], [s * 0.46, 0.7]], ly, 0.07, C.white, true);
    // foul pole with its screen
    const pr = s * SQ * sp, pf = SQ * sp;
    sb.cyl(pr, -pf, 0, 13, 0.16, 0.12, 6, C.yellow);
    sb.quad(p(pr, 3.2, pf), p(pr + s * SQ * 0.9, 3.2, pf + SQ * 0.9), p(pr + s * SQ * 0.9, 12.6, pf + SQ * 0.9), p(pr, 12.6, pf), C.yellow);
    G(pr, 13, pf);
  }

  // ---- outfield fence with distance markers ---------------------------------------------------------------
  const fh = BASEBALL.fenceHeight;
  const fencePts: XZ[] = [];
  for (let i = 0; i <= D.fenceSeg; i++) { const th = Math.PI / 4 - (i / D.fenceSeg) * (Math.PI / 2), d = fenceDistance(th); fencePts.push([d * Math.sin(th), d * Math.cos(th)]); }
  for (let i = 0; i < fencePts.length - 1; i++) {
    const a = fencePts[i], c = fencePts[i + 1];
    sb.quad(p(a[0], 0, a[1]), p(c[0], 0, c[1]), p(c[0], fh, c[1]), p(a[0], fh, a[1]), i & 1 ? C.fence : C.pad);
    mb.quad(p(a[0] * 0.9995, fh - 0.16, a[1] * 0.9995), p(c[0] * 0.9995, fh - 0.16, c[1] * 0.9995), p(c[0] * 0.9995, fh, c[1] * 0.9995), p(a[0] * 0.9995, fh, a[1] * 0.9995), C.yellow);
  }
  for (let i = 0; i < L.fence.length - 1; i++) solids.push(wallSolid(L.fence[i], L.fence[i + 1], 0.5, 0, fh));   // preset independent
  for (const m of L.markers) {
    const d = fenceDistance(m.theta) - 0.12, r = d * Math.sin(m.theta), f = d * Math.cos(m.theta);
    tb.panel(r, -f, 0.55, 1.95, 3.1, -Math.sin(m.theta), Math.cos(m.theta), 0xffffff, atlas.text(String(m.feet), 112, 52, { color: '#f6f6f0' }));
  }
  // low side walls from the stand ends to the poles, with a gate in each so nobody is fenced in
  for (const s of [-1, 1]) {
    const W = (dist: number): XZ => [s * (SQ * dist + SQ * sideOffset(dist)), SQ * dist - SQ * sideOffset(dist)];
    const runs: [number, number][] = [[STAND_END, GATE_S - GATE_HALF], [GATE_S + GATE_HALF, sp]];
    for (const [s0, s1] of runs) {
      const a = W(s0), c = W(s1);
      sb.quad(p(a[0], 0, a[1]), p(c[0], 0, c[1]), p(c[0], 1.25, c[1]), p(a[0], 1.25, a[1]), C.fence);
      solids.push(wallSolid(zone(a[0], a[1]), zone(c[0], c[1]), 0.4, 0, 1.25));
    }
    const e = W(sp), pole: XZ = [s * SQ * sp, SQ * sp];
    sb.quad(p(e[0], 0, e[1]), p(pole[0], 0, pole[1]), p(pole[0], fh, pole[1]), p(e[0], 1.25, e[1]), C.fence);
    solids.push(wallSolid(zone(e[0], e[1]), zone(pole[0], pole[1]), 0.4, 0, 1.25));
  }

  // ---- field entrances: ramp out of each gate, a gantry sign over it and a gold light pillar ------------------
  for (const s of [-1, 1]) {
    const o = sideOffset(GATE_S);
    /** along the wall `a` metres from the gate centre, `d` metres out of the gate */
    const R = (a: number, d: number, y: number): V3 => p(s * SQ * (GATE_S + a + o + d), y, SQ * (GATE_S + a - o - d));
    const h = GATE_HALF, y1 = fy - RAMP_LEN * RAMP_SLOPE, deck = fy + 0.02;
    for (const flip of [false, true]) {      // deck seen from above whichever side it is on
      const q: [V3, V3, V3, V3] = [R(-h, 0, deck), R(h, 0, deck), R(h, RAMP_LEN, y1), R(-h, RAMP_LEN, y1)];
      if (flip) q.reverse();
      sb.quad(q[0], q[1], q[2], q[3], C.apron);
    }
    for (const a of [-h, h]) {               // side skirts down to the ground, kerbs on top
      sb.quad(R(a, 0, deck), R(a, RAMP_LEN, y1), R(a, RAMP_LEN, y1 - 1), R(a, 0, y1 - 1), C.wall);
      sb.quad(R(a, RAMP_LEN, y1), R(a, 0, deck), R(a, 0, y1 - 1), R(a, RAMP_LEN, y1 - 1), C.wall);
      sb.beam(R(a, 0, deck + 0.12), R(a, RAMP_LEN, y1 + 0.12), 0.24, C.white);
      sb.beam(R(a, 0.1, 0), R(a, 0.1, 5.2), 0.3, C.dark);      // gantry posts
    }
    for (const dir of [1, -1]) {
      const c = R(0, 0.1, 0);
      tb.panel(c[0], c[2], 3.9, 5.2, 2 * h + 0.3, dir * s * SQ, dir * SQ, 0xffffff, atlas.text('FIELD ENTRANCE', 360, 60, { color: '#f6f6f0', bg: '#1f4f8a' }), 0.16);
    }
    sb.beam(R(-h, 0.1, 5.2), R(h, 0.1, 5.2), 0.3, C.dark);
  }

  // ---- grandstand wrapping the backstop and both baselines ---------------------------------------------
  interface Station { r: number; f: number; nr: number; nf: number; e: number; arc: boolean; }
  const stations = (sideSeg: number, arcSeg: number): Station[] => {
    const out: Station[] = [];
    for (let i = 0; i < sideSeg; i++) {
      const s = STAND_END - (STAND_END * i) / sideSeg, o = sideOffset(s);
      out.push({ r: SQ * s + SQ * o, f: SQ * s - SQ * o, nr: SQ, nf: -SQ, e: clamp((STAND_END - s) / STAND_RAMP, 0, 1), arc: false });
    }
    for (let i = 0; i <= arcSeg; i++) {
      const a = ((135 + (90 * i) / arcSeg) * Math.PI) / 180;
      out.push({ r: BASEBALL.backstop * Math.sin(a), f: BASEBALL.backstop * Math.cos(a), nr: Math.sin(a), nf: Math.cos(a), e: 1, arc: true });
    }
    for (let i = sideSeg - 1; i >= 0; i--) { const q = out[i]; out.push({ r: -q.r, f: q.f, nr: -q.nr, nf: q.nf, e: q.e, arc: false }); }
    return out;
  };
  const stn = stations(D.sideSeg, D.arcSeg);
  const td = STAND_DEPTH / D.tiers;
  const SP = (q: Station, d: number, y: number): V3 => p(q.r + q.nr * d, y * q.e, q.f + q.nf * d);
  const topH = STAND_WALL + STAND_DEPTH * STAND_SLOPE;
  for (let i = 0; i < stn.length - 1; i++) {
    const a = stn[i], c = stn[i + 1];
    for (let j = 0; j < D.tiers; j++) {
      const y = STAND_WALL + (j + 0.5) * td * STAND_SLOPE, yPrev = j === 0 ? 0 : STAND_WALL + (j - 0.5) * td * STAND_SLOPE;
      const seat = (j + (i >> 1)) & 1 ? C.seatA : C.seatB;
      sb.quad(SP(a, j * td, yPrev), SP(c, j * td, yPrev), SP(c, j * td, y), SP(a, j * td, y), j === 0 ? C.pad : mixHex(seat, C.riser, 0.35));
      sb.quad(SP(a, j * td, y), SP(c, j * td, y), SP(c, (j + 1) * td, y), SP(a, (j + 1) * td, y), seat);
    }
    sb.quad(SP(a, STAND_DEPTH, 0), SP(c, STAND_DEPTH, 0), SP(c, STAND_DEPTH, topH + 1.1), SP(a, STAND_DEPTH, topH + 1.1), C.wall);
    if (a.arc && c.arc) {
      // backstop: net on tall posts, roof canopy over the upper rows
      for (const ny of [3.4, 5.4, 7.4, 9.4]) sb.beam(SP(a, 0.05, ny), SP(c, 0.05, ny), 0.05, C.net);
      sb.beam(SP(a, 0.05, 0), SP(a, 0.05, 9.5), 0.16, C.dark);
      sb.quad(SP(a, 4.5, 12.4), SP(c, 4.5, 12.4), SP(c, STAND_DEPTH + 1.2, 11.2), SP(a, STAND_DEPTH + 1.2, 11.2), C.roof);
      sb.beam(SP(a, STAND_DEPTH - 0.4, topH), SP(a, STAND_DEPTH - 0.4, 11.3), 0.22, C.dark);
      if (i % 2 === 0) G(a.r + a.nr * 4.5, 12.4, a.f + a.nf * 4.5);
    }
  }
  {
    const last = stn[D.sideSeg + D.arcSeg];
    sb.beam(SP(last, 0.05, 0), SP(last, 0.05, 9.5), 0.16, C.dark);
    sb.beam(SP(last, STAND_DEPTH - 0.4, topH), SP(last, STAND_DEPTH - 0.4, 11.3), 0.22, C.dark);
  }
  // collision for the stand's back wall and the backstop: fixed resolution, identical for every preset
  {
    const cs = stations(9, 12);
    for (let i = 0; i < cs.length - 1; i++) {
      const a = cs[i], c = cs[i + 1];
      const za = zone(a.r + a.nr * STAND_DEPTH, a.f + a.nf * STAND_DEPTH), zc = zone(c.r + c.nr * STAND_DEPTH, c.f + c.nf * STAND_DEPTH);
      if (a.e > 0.3 || c.e > 0.3) solids.push(wallSolid(za, zc, 0.5, 0, (topH + 1.1) * Math.max(a.e, c.e)));
      if (a.arc && c.arc) solids.push(wallSolid(zone(a.r, a.f), zone(c.r, c.f), 0.3, 0, 9.5));
    }
  }
  // press box behind home plate, under the canopy
  sb.box(0, topH - 0.6, BASEBALL.backstop + STAND_DEPTH - 2.6, 18, 3.4, 4.4, C.wall, 0, true);
  mb.panel(0, BASEBALL.backstop + STAND_DEPTH - 4.8, topH + 0.5, topH + 2.2, 17, 0, -1, 0x23364a, undefined, 0.03);
  tb.panel(0, BASEBALL.backstop + STAND_DEPTH + 0.3, topH - 1.4, topH + 0.6, 22, 0, 1, 0xffffff, atlas.text('JACKIE ROBINSON STADIUM', 500, 46, { color: '#f6f6f0', bg: '#1f4f8a' }), 0.06);

  // ---- dugouts ----------------------------------------------------------------------------------------------
  for (const s of [-1, 1]) {
    const sm = 19, o = sideOffset(sm) - 1.7;
    const r = s * (SQ * sm + SQ * o), f = SQ * sm - SQ * o;
    const rot = s === 1 ? -Math.PI / 4 : Math.PI / 4;
    sb.box(r, 0, -f, 18, 2.3, 3.2, C.dugout, rot, false, C.dark);
    mb.panel(r, -f, 0.25, 1.9, 17, -s * SQ, -SQ, 0x121820, undefined, 1.63);
    solids.push(boxSolid(frame, r, -f, 18, 3.2, 0, 2.3, rot));
  }

  // ---- beyond the fence: batter's eye, scoreboard, flag ---------------------------------------------------
  const cf = BASEBALL.centreField;
  sb.box(0, 0, -(cf + 3.4), 26, 10, 1.2, C.eye);
  solids.push(boxSolid(frame, 0, -(cf + 3.4), 26, 1.2, 0, 10));
  G(-13, 10, cf + 3.4); G(13, 10, cf + 3.4);
  {
    const th = (-27 * Math.PI) / 180, d = fenceDistance(th) + 8.5;
    const r = d * Math.sin(th), f = d * Math.cos(th);
    const nu = -Math.sin(th), nv = Math.cos(th);                         // towards home plate, builder coordinates
    const rot = Math.atan2(nv, nu) + Math.PI / 2;
    sb.box(r, 4.6, -f, 19, 7.6, 1.1, C.board, rot, true);
    for (const o of [-6.5, 6.5]) sb.box(r + Math.cos(rot) * o, 0, -f + Math.sin(rot) * o, 0.8, 4.6, 0.8, C.dark);
    const cell = atlas.paint(500, 200, (ctx, x, y, w, h) => {
      ctx.fillStyle = '#0d1512'; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#1f4f8a'; ctx.fillRect(x, y, w, h * 0.2);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2c81e'; ctx.font = `700 ${h * 0.13}px Arial, sans-serif`;
      ctx.fillText('JACKIE ROBINSON STADIUM', x + w / 2, y + h * 0.11);
      ctx.font = `700 ${h * 0.1}px Arial, sans-serif`;
      const cols = ['', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'R', 'H', 'E'];
      const rows = [cols, ['BRUINS', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0'], ['GUEST', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0']];
      rows.forEach((row, ri) => row.forEach((txt, ci) => {
        ctx.fillStyle = ri === 0 ? '#c9d2dc' : ci === 0 ? '#ffffff' : '#ffb52e';
        const cx = ci === 0 ? x + w * 0.11 : x + w * (0.22 + ci * 0.062);
        ctx.fillText(txt, cx, y + h * (0.34 + ri * 0.19));
      }));
      ctx.fillStyle = '#c9d2dc'; ctx.fillText('BALL 0    STRIKE 0    OUT 0', x + w / 2, y + h * 0.9);
    });
    tb.panel(r, -f, 5, 11.8, 18, nu, nv, 0xffffff, cell, 0.6);
    for (const o of [-6.5, 6.5]) solids.push(boxSolid(frame, r + Math.cos(rot) * o, -f + Math.sin(rot) * o, 1, 1, 0, 4.6));
    G(r + Math.cos(rot) * 9.5, 12.2, f - Math.sin(rot) * 9.5); G(r - Math.cos(rot) * 9.5, 12.2, f + Math.sin(rot) * 9.5);
  }
  const flags: FlagSpec[] = [];
  {
    const th = (9 * Math.PI) / 180, d = fenceDistance(th) + 5, r = d * Math.sin(th), f = d * Math.cos(th);
    sb.cyl(r, -f, 0, 15, 0.14, 0.08, 6, 0xd8dade);
    const q = zone(r, f);
    flags.push({ x: q[0], y: 15, z: q[1], w: 3.2, h: 2, color: 0x2b62a8 });
    flags.push({ x: q[0], y: 12.6, z: q[1], w: 2.4, h: 1.5, color: C.yellow });
    G(r, 15, f);
  }

  // ---- light towers --------------------------------------------------------------------------------------
  const towers: XZ[] = [];
  for (const s of [-1, 1]) {
    const rb = BASEBALL.backstop + STAND_DEPTH + 2.5, a = (152 * Math.PI) / 180;
    towers.push([s * rb * Math.sin(a), rb * Math.cos(a)]);
    const sm = 66, o = sideOffset(sm) + 6;
    towers.push([s * (SQ * sm + SQ * o), SQ * sm - SQ * o]);
    const th = (31 * Math.PI) / 180, d = fenceDistance(th) + 5;
    towers.push([s * d * Math.sin(th), d * Math.cos(th)]);
  }
  for (const [r, f] of towers) {
    const top = lightTower(sb, r, -f, 0, 30, -r, f - 45, D.poleSeg);
    G(top[0], top[1], -top[2]);
    solids.push(boxSolid(frame, r, -f, 1.2, 1.2, 0, 30));
  }

  // ---- low LOD ---------------------------------------------------------------------------------------------
  const low = new GeomBuilder(); low.frame = frame;
  low.poly(boundaryRF(0, 8, 3).map(q => [q[0], -q[1]] as XZ), fy + 0.25, C.grassA);
  low.poly([[0, 3], [30, -27], [0, -57], [-30, -27]], fy + 0.4, C.dirt);
  {
    const ls = stn.filter((q, i) => i % 3 === 0 || i === stn.length - 1);
    for (let i = 0; i < ls.length - 1; i++) {
      const a = ls[i], c = ls[i + 1];
      low.quad(SP(a, 0, STAND_WALL), SP(c, 0, STAND_WALL), SP(c, STAND_DEPTH, topH), SP(a, STAND_DEPTH, topH), C.seatA);
      low.quad(SP(a, STAND_DEPTH, 0), SP(c, STAND_DEPTH, 0), SP(c, STAND_DEPTH, topH), SP(a, STAND_DEPTH, topH), C.wall);
    }
    const lf = boundaryRF(0, 8, 1).slice(3, -1);
    for (let i = 0; i < lf.length - 1; i++) low.quad(p(lf[i][0], 0, lf[i][1]), p(lf[i + 1][0], 0, lf[i + 1][1]), p(lf[i + 1][0], fh, lf[i + 1][1]), p(lf[i][0], fh, lf[i][1]), C.fence);
  }

  const plq = zone(4, -(BASEBALL.backstop + STAND_DEPTH + 4));
  const model = assembleVenue({
    id: JACKIE_ROBINSON_ID, name: 'Jackie Robinson Stadium', builders: B, low, lodDistance: 420, solids,
    surfaceAt: (x, z) => baseballSurfaceAt(L, x, z),
    grapplePoints: grapple,
    plaque: { pos: [plq[0], 0, plq[1]], facing: L.facing + Math.PI },
    replaces: site.replaces ?? [],
    flags, extra,
    extraDispose: () => { for (const d of extraDisposables) d.dispose(); },
  });
  return Object.assign(model, { layout: L });
}

/**
 * LandmarkFactory adapter. Site resolution, in order: a POI named like "home plate" gives the position (and a
 * POI named like "center field" the direction); otherwise the first building's centroid is taken as the middle
 * of the park; otherwise home plate is the origin facing north-east.
 */
export const jackieRobinsonStadium: LandmarkFactory = input => {
  const hp = input.pois.find(q => /home\s*plate/i.test(q.name ?? ''));
  const cfp = input.pois.find(q => /cent(er|re)\s*field/i.test(q.name ?? ''));
  const bld = input.buildings[0];
  let facing = -Math.PI / 4;
  let home: XZ = [0, 0];
  if (hp && Number.isFinite(hp.pos[0]) && Number.isFinite(hp.pos[1])) {
    home = hp.pos;
    if (cfp) facing = Math.atan2(-(cfp.pos[0] - hp.pos[0]), -(cfp.pos[1] - hp.pos[1]));
  } else if (bld && Number.isFinite(bld.centroid[0]) && Number.isFinite(bld.centroid[1])) {
    // put the centre of the park (about 52 m in front of home plate) on the building centroid
    home = [bld.centroid[0] + Math.sin(facing) * 52, bld.centroid[1] + Math.cos(facing) * 52];
  }
  return createJackieRobinsonStadium({ quality: input.quality, home, facing, footprint: bld?.footprint ?? undefined, replaces: input.buildings.map(x => x.id) });
};
