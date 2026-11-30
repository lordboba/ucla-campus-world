// Static (non-instanced) geometry builders: stairs, bridges, walls / fences / hedges, streams, pools, ponds,
// pitch markings, gardens, playgrounds, bleachers, shelters, fountain basins. Everything is appended to three
// GeomBuilders per chunk (structures, flat markings, water) in ZONE coordinates with absolute heights.
import * as THREE from 'three';
import type { Poi, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { GeomBuilder } from './geom.ts';
import { barrierParams, bleacherRing, type StaticJob } from './plan.ts';
import { type Corridor, type GroundFn } from './surfaces.ts';
import { cleanLine, cleanRing, densify, hash01, orientedBox, pointAt, pointInRing, ringArea, type OrientedBox } from './util.ts';

export interface StaticCtx {
  solid: GeomBuilder;
  mark: GeomBuilder;
  water: GeomBuilder;
  groundAt: GroundFn;
  quality: QualityPreset;
  /** Height of flat markings above the ground (default 0.06 m). */
  lift: number;
}

const COL = {
  concrete: 0xb9b4a8, concreteDark: 0x8f8a80, concreteLight: 0xcfcac0, wood: 0x8b5e3c, woodDark: 0x6d4529,
  steel: 0x8a9099, iron: 0x2b2f36, stone: 0x9c9689, hedge: 0x3a7032, hedgeDark: 0x2f5c2a, line: 0xf4f4ee,
  coping: 0xd8d2c4, courtBlue: 0x2f6fa8, courtGreen: 0x3f7f55, courtClay: 0xb5694a, courtGrey: 0x7c8794,
  dirt: 0xb08a5a, sand: 0xd9c690, rubber: 0xa8553f, alu: 0xb9c0c8, gold: 0xf0b323, net: 0x565c63, roof: 0x5c6670,
};
const WATER = { pool: [0.16, 0.62, 0.8], pond: [0.2, 0.42, 0.42], stream: [0.24, 0.47, 0.52], jet: [0.82, 0.93, 1] } as const;

type Frame = (u: number, v: number) => XZ;
const frameOf = (ob: OrientedBox): Frame => (u, v) => [ob.cx + ob.ux * u - ob.uz * v, ob.cz + ob.uz * u + ob.ux * v];
const tmp = { x: 0, z: 0, tx: 0, tz: 0 };

/** Flat ribbon of `width` draped on the ground along a polyline. */
function ribbon(b: GeomBuilder, line: ReadonlyArray<XZ>, width: number, g: GroundFn, lift: number, closed = false, step = 3.5): void {
  const src = closed ? [...line, line[0]] : line;
  const pts = densify(src, step);
  const n = pts.length;
  if (n < 2) return;
  let pl: number[] | null = null, pr: number[] | null = null;
  for (let i = 0; i < n; i++) {
    const a = pts[i === 0 ? (closed ? n - 2 : 0) : i - 1], c = pts[i === n - 1 ? (closed ? 1 : n - 1) : i + 1];
    let tx = c[0] - a[0], tz = c[1] - a[1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const rx = (-tz * width) / 2, rz = (tx * width) / 2;
    const lx = pts[i][0] - rx, lz = pts[i][1] - rz, qx = pts[i][0] + rx, qz = pts[i][1] + rz;
    const L = [lx, g(lx, lz) + lift, lz], R = [qx, g(qx, qz) + lift, qz];
    if (pl && pr) b.quadN(pl, pr, R, L, 0, 1, 0);
    pl = L; pr = R;
  }
}

function circlePts(f: Frame, u: number, v: number, r: number, a0 = 0, a1 = Math.PI * 2, seg = 24): XZ[] {
  const out: XZ[] = [];
  const n = Math.max(3, Math.round((seg * Math.abs(a1 - a0)) / (Math.PI * 2)));
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push(f(u + Math.cos(a) * r, v + Math.sin(a) * r)); }
  return out;
}

function rectPts(f: Frame, u0: number, u1: number, v0: number, v1: number): XZ[] { return [f(u0, v0), f(u1, v0), f(u1, v1), f(u0, v1)]; }

/** Filled rectangle in a frame, tessellated so it follows the ground. */
function drapedRect(b: GeomBuilder, f: Frame, u0: number, u1: number, v0: number, v1: number, g: GroundFn, lift: number, step = 6): void {
  const nu = Math.max(1, Math.ceil(Math.abs(u1 - u0) / step)), nv = Math.max(1, Math.ceil(Math.abs(v1 - v0) / step));
  const P = (i: number, j: number): number[] => { const p = f(u0 + ((u1 - u0) * i) / nu, v0 + ((v1 - v0) * j) / nv); return [p[0], g(p[0], p[1]) + lift, p[1]]; };
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) b.quadN(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), 0, 1, 0);
}

/** Filled polygon (ear-clipped), y from yAt per vertex, facing up. */
function polyFill(b: GeomBuilder, ring: ReadonlyArray<XZ>, yAt: (x: number, z: number) => number): void {
  if (ring.length < 3) return;
  const contour = ring.map((p) => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const t of tris) {
    const A = ring[t[0]], B = ring[t[1]], Cc = ring[t[2]];
    const a = [A[0], yAt(A[0], A[1]), A[1]], bb = [B[0], yAt(B[0], B[1]), B[1]], c = [Cc[0], yAt(Cc[0], Cc[1]), Cc[1]];
    const ny = (bb[2] - a[2]) * (c[0] - a[0]) - (bb[0] - a[0]) * (c[2] - a[2]);
    if (ny >= 0) b.tri(a[0], a[1], a[2], bb[0], bb[1], bb[2], c[0], c[1], c[2]);
    else b.tri(a[0], a[1], a[2], c[0], c[1], c[2], bb[0], bb[1], bb[2]);
  }
}

/** Extruded strip (wall) along a polyline: per-vertex bottom / top heights, given thickness. */
function wallStrip(b: GeomBuilder, pts: ReadonlyArray<XZ>, closed: boolean, bottom: (i: number) => number, top: (i: number) => number, thickness: number, caps = true): void {
  const n = pts.length, segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n, a = pts[i], c = pts[j];
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l < 0.02) continue;
    const rx = (-(c[1] - a[1]) / l) * (thickness / 2), rz = ((c[0] - a[0]) / l) * (thickness / 2);
    const ya0 = bottom(i), ya1 = top(i), yc0 = bottom(j), yc1 = top(j);
    const aL0 = [a[0] - rx, ya0, a[1] - rz], aL1 = [a[0] - rx, ya1, a[1] - rz], aR0 = [a[0] + rx, ya0, a[1] + rz], aR1 = [a[0] + rx, ya1, a[1] + rz];
    const cL0 = [c[0] - rx, yc0, c[1] - rz], cL1 = [c[0] - rx, yc1, c[1] - rz], cR0 = [c[0] + rx, yc0, c[1] + rz], cR1 = [c[0] + rx, yc1, c[1] + rz];
    b.quadN(aL0, cL0, cL1, aL1, -rx, 0, -rz);
    b.quadN(aR0, cR0, cR1, aR1, rx, 0, rz);
    b.quadN(aL1, aR1, cR1, cL1, 0, 1, 0);
    if (caps && !closed) {
      if (i === 0) b.quadN(aL0, aR0, aR1, aL1, a[0] - c[0], 0, a[1] - c[1]);
      if (i === segs - 1) b.quadN(cL0, cR0, cR1, cL1, c[0] - a[0], 0, c[1] - a[1]);
    }
  }
}

// ---------------------------------------------------------------- stairs

function buildStairs(job: StaticJob, ctx: StaticCtx): void {
  const c = job.corridor!;
  const b = ctx.solid, g = job.baseY !== undefined ? () => job.baseY! : ctx.groundAt;
  const wood = job.poi.tags?.surface === 'wood';
  const treadA = wood ? COL.wood : COL.concreteLight, treadB = wood ? 0x7d5536 : COL.concrete, riser = wood ? COL.woodDark : COL.concreteDark;
  const hw = c.width / 2, n = c.heights.length;
  const minSkirt = ctx.quality === 'phone' ? 0.3 : 0.1;    // phone: only where a tread would visibly float
  let prevH = c.y0 - 0.12;
  for (let i = 0; i < n; i++) {
    const h = c.heights[i];
    pointAt(c.pts, c.cum, i * c.tread + 1e-4, tmp);
    const x0 = tmp.x, z0 = tmp.z, rx0 = -tmp.tz * hw, rz0 = tmp.tx * hw, fx = tmp.tx, fz = tmp.tz;
    pointAt(c.pts, c.cum, (i + 1) * c.tread - 1e-4, tmp);
    const x1 = tmp.x, z1 = tmp.z, rx1 = -tmp.tz * hw, rz1 = tmp.tx * hw;
    const L0 = [x0 - rx0, h, z0 - rz0], R0 = [x0 + rx0, h, z0 + rz0], L1 = [x1 - rx1, h, z1 - rz1], R1 = [x1 + rx1, h, z1 + rz1];
    b.color(i % 2 ? treadB : treadA);
    b.quadN(L0, R0, R1, L1, 0, 1, 0);
    if (h - prevH > 0.004) {
      b.color(riser);
      b.quadN([L0[0], prevH, L0[2]], [R0[0], prevH, R0[2]], R0, L0, -fx, 0, -fz);
    }
    {
      b.color(riser);
      // side skirts only where the flank is actually exposed above the ground
      const gl = Math.min(g(L0[0], L0[2]), g(L1[0], L1[2])), gr = Math.min(g(R0[0], R0[2]), g(R1[0], R1[2]));
      if (h - gl > minSkirt) b.quadN([L0[0], gl - 0.2, L0[2]], [L1[0], gl - 0.2, L1[2]], L1, L0, -rx0, 0, -rz0);
      if (h - gr > minSkirt) b.quadN([R0[0], gr - 0.2, R0[2]], [R1[0], gr - 0.2, R1[2]], R1, R0, rx0, 0, rz0);
    }
    prevH = h;
  }
  // handrails on both sides (laptop / desktop), when tagged or the flight really climbs
  if (ctx.quality !== 'phone' && (c.handrail || c.y1 - c.y0 > 1.2) && c.length > 2.5) {
    const stepsPerSpan = Math.max(1, Math.round(3.2 / c.tread));
    b.color(COL.iron);
    for (const side of [-1, 1]) {
      let px = 0, py = 0, pz = 0, has = false;
      for (let i = 0; i <= n; i += stepsPerSpan) {
        const k = Math.min(i, n - 1), s = Math.min(c.length, (i + 0.5) * c.tread);
        pointAt(c.pts, c.cum, s, tmp);
        const x = tmp.x + -tmp.tz * (hw - 0.06) * side, z = tmp.z + tmp.tx * (hw - 0.06) * side, y = c.heights[k];
        b.box(x, y + 0.47, z, 0.05, 0.94, 0.05);
        if (has) b.beam(px, py + 0.94, pz, x, y + 0.94, z, 0.05, 0.05);
        px = x; py = y; pz = z; has = true;
        if (i < n && i + stepsPerSpan > n) i = n - stepsPerSpan;   // make sure the last post sits on the top step
      }
    }
  }
}

// ---------------------------------------------------------------- bridges

function buildBridge(job: StaticJob, ctx: StaticCtx): void {
  const c: Corridor = job.corridor!;
  const b = ctx.solid, g = job.baseY !== undefined ? () => job.baseY! : ctx.groundAt;
  const road = c.width >= 5;
  const hw = c.width / 2, n = c.profile.length - 1, depth = road ? 0.7 : 0.35;
  const sect: { L: number[]; R: number[]; x: number; z: number; rx: number; rz: number; y: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const s = Math.min(c.length, i * c.profileStep);
    pointAt(c.pts, c.cum, s, tmp);
    const rx = -tmp.tz, rz = tmp.tx, y = c.profile[i];
    sect.push({ L: [tmp.x - rx * hw, y, tmp.z - rz * hw], R: [tmp.x + rx * hw, y, tmp.z + rz * hw], x: tmp.x, z: tmp.z, rx, rz, y });
  }
  for (let i = 0; i < n; i++) {
    const a = sect[i], d = sect[i + 1];
    b.color(road ? 0x6d6f73 : COL.concreteLight);
    b.quadN(a.L, a.R, d.R, d.L, 0, 1, 0);
    b.color(COL.concreteDark);
    const aL = [a.L[0], a.y - depth, a.L[2]], aR = [a.R[0], a.y - depth, a.R[2]], dL = [d.L[0], d.y - depth, d.L[2]], dR = [d.R[0], d.y - depth, d.R[2]];
    b.quadN(aL, aR, dR, dL, 0, -1, 0);
    b.color(COL.concrete);
    b.quadN(aL, dL, d.L, a.L, -a.rx, 0, -a.rz);
    b.quadN(aR, dR, d.R, a.R, a.rx, 0, a.rz);
  }
  // railings / parapets
  for (const side of [-1, 1]) {
    const off = hw - 0.07;
    if (road) {
      b.color(COL.concrete);
      const pts: XZ[] = sect.map((q) => [q.x + q.rx * off * side, q.z + q.rz * off * side]);
      wallStrip(b, pts, false, (i) => sect[i].y, (i) => sect[i].y + 0.85, 0.24);
    } else {
      b.color(COL.iron);
      const every = Math.max(1, Math.round((ctx.quality === 'phone' ? 4.5 : 3) / c.profileStep));   // a post every ~3 m
      let prev = -1;
      for (let i = 0; i <= n; i = i === n ? n + 1 : Math.min(n, i + every)) {
        const q = sect[i], x = q.x + q.rx * off * side, z = q.z + q.rz * off * side;
        b.box(x, q.y + 0.53, z, 0.06, 1.06, 0.06, 0, true);
        if (prev >= 0) {
          const p = sect[prev], px = p.x + p.rx * off * side, pz = p.z + p.rz * off * side;
          b.beam(px, p.y + 1.06, pz, x, q.y + 1.06, z, 0.07, 0.05);
          if (ctx.quality !== 'phone') b.beam(px, p.y + 0.55, pz, x, q.y + 0.55, z, 0.04, 0.04);
        }
        prev = i;
      }
    }
  }
  // piers where the deck really spans a gap
  const every = Math.max(1, Math.round(9 / c.profileStep));
  b.color(COL.concreteDark);
  for (let i = every; i < n; i += every) {
    const q = sect[i], gy = g(q.x, q.z);
    const gap = q.y - depth - gy;
    if (gap > 1.5) b.box(q.x, gy - 0.4 + (gap + 0.4) / 2, q.z, Math.min(c.width - 0.6, 3), gap + 0.4, 0.7, Math.atan2(-q.rz, q.rx));
  }
}

function buildBridgeDeck(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = cleanRing(poi.ring!);
  let y = 0;
  for (const p of ring) y += g(p[0], p[1]);
  y = y / ring.length + 0.12;
  ctx.solid.color(COL.concreteLight);
  polyFill(ctx.solid, ring, () => y);
  ctx.solid.color(COL.concrete);
  wallStrip(ctx.solid, ring, true, () => y - 0.4, () => y, 0.05);
}

// ---------------------------------------------------------------- barriers & streams

function buildBarrier(job: StaticJob, ctx: StaticCtx, g: GroundFn): void {
  const kind = job.builder as 'wall' | 'fence' | 'hedge';
  const { height, thickness } = barrierParams(job.poi, kind);
  const b = ctx.solid;
  const pts = densify(cleanLine(job.poi.line!), kind === 'fence' ? 2.5 : 3);
  if (pts.length < 2) return;
  const ys = pts.map((p) => g(p[0], p[1]));
  if (kind === 'fence') {
    b.color(COL.iron);
    for (let i = 0; i < pts.length; i++) {
      b.box(pts[i][0], ys[i] + height / 2, pts[i][1], 0.07, height, 0.07);
      if (i > 0) {
        b.beam(pts[i - 1][0], ys[i - 1] + height - 0.08, pts[i - 1][1], pts[i][0], ys[i] + height - 0.08, pts[i][1], 0.04, 0.05);
        b.beam(pts[i - 1][0], ys[i - 1] + height * 0.45, pts[i - 1][1], pts[i][0], ys[i] + height * 0.45, pts[i][1], 0.04, 0.05);
        if (ctx.quality !== 'phone') b.beam(pts[i - 1][0], ys[i - 1] + 0.15, pts[i - 1][1], pts[i][0], ys[i] + 0.15, pts[i][1], 0.04, 0.05);
      }
    }
    return;
  }
  b.color(kind === 'hedge' ? COL.hedge : COL.stone);
  wallStrip(b, pts, false, (i) => ys[i] - 0.3, (i) => ys[i] + height, thickness);
  if (kind === 'wall') {       // coping stones
    b.color(COL.coping);
    wallStrip(b, pts, false, (i) => ys[i] + height, (i) => ys[i] + height + 0.07, thickness + 0.1);
  }
}

function buildStream(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  ctx.water.rgb(WATER.stream[0], WATER.stream[1], WATER.stream[2]).setGlow(0);
  ribbon(ctx.water, cleanLine(poi.line!), 1.6, g, 0.05, false, 3);
}

// ---------------------------------------------------------------- water areas

function meanY(ring: ReadonlyArray<XZ>, g: GroundFn): number {
  let y = 0;
  for (const p of ring) y += g(p[0], p[1]);
  return y / ring.length;
}

function buildPool(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = cleanRing(poi.ring!);
  if (ring.length < 3) return;
  const yw = meanY(ring, g) + 0.07;
  ctx.water.rgb(WATER.pool[0], WATER.pool[1], WATER.pool[2]).setGlow(0);
  polyFill(ctx.water, ring, () => yw);
  // coping / deck edge: a low light-stone kerb straddling the outline
  const kerb = ctx.quality === 'phone' ? 0.7 : 1.0;
  ctx.solid.color(COL.coping);
  wallStrip(ctx.solid, ring, true, (i) => Math.min(g(ring[i][0], ring[i][1]), yw) - 0.2, () => yw + 0.09, kerb, false);
  // lane lines on lap pools
  const ob = orientedBox(ring);
  if (ctx.quality !== 'phone' && ob.halfL * 2 >= 20 && ob.halfW * 2 >= 8 && Math.abs(ringArea(ring)) > ob.halfL * ob.halfW * 4 * 0.6) {
    const f = frameOf(ob);
    ctx.mark.color(0x16375c);
    const lanes = Math.max(2, Math.round((ob.halfW * 2 - 1) / 2.5));
    for (let i = 1; i < lanes; i++) {
      const v = -ob.halfW + (i / lanes) * ob.halfW * 2;
      // only where the lane lies inside the (possibly L-shaped) outline
      let start: number | null = null;
      for (let u = -ob.halfL; u <= ob.halfL + 0.5; u += 0.5) {
        const p = f(u, v);
        const inside = u <= ob.halfL && pointInRing(p[0], p[1], ring) && pointInRing(f(u, v - 0.8)[0], f(u, v - 0.8)[1], ring) && pointInRing(f(u, v + 0.8)[0], f(u, v + 0.8)[1], ring);
        if (inside && start === null) start = u;
        if (!inside && start !== null) {
          const u0 = start + 1.5, u1 = u - 0.5 - 1.5;
          if (u1 - u0 > 4) {
            const a = f(u0, v - 0.12), c = f(u1, v - 0.12), d = f(u1, v + 0.12), e = f(u0, v + 0.12);
            ctx.mark.quadN([a[0], yw + 0.015, a[1]], [c[0], yw + 0.015, c[1]], [d[0], yw + 0.015, d[1]], [e[0], yw + 0.015, e[1]], 0, 1, 0);
          }
          start = null;
        }
      }
    }
  }
}

function buildPond(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = cleanRing(poi.ring!);
  if (ring.length < 3) return;
  const yw = meanY(ring, g) + 0.06;
  ctx.water.rgb(WATER.pond[0], WATER.pond[1], WATER.pond[2]).setGlow(0);
  polyFill(ctx.water, ring, () => yw);
  ctx.solid.color(COL.stone);
  wallStrip(ctx.solid, ring, true, (i) => Math.min(g(ring[i][0], ring[i][1]), yw) - 0.2, () => yw + 0.05, 0.4, false);
}

function buildFountainBasin(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = cleanRing(poi.ring!);
  if (ring.length < 3) return;
  const y0 = meanY(ring, g);
  ctx.solid.color(COL.stone);
  wallStrip(ctx.solid, ring, true, (i) => Math.min(g(ring[i][0], ring[i][1]), y0) - 0.2, () => y0 + 0.5, 0.4, false);
  ctx.water.rgb(WATER.pool[0], WATER.pool[1], WATER.pool[2]).setGlow(0);
  polyFill(ctx.water, ring, () => y0 + 0.38);
  const ob = orientedBox(ring);
  const r = Math.min(ob.halfW, ob.halfL);
  ctx.water.rgb(WATER.jet[0], WATER.jet[1], WATER.jet[2]);
  const jets = r > 3 ? 5 : 1;
  for (let i = 0; i < jets; i++) {
    const a = (i / Math.max(1, jets - 1)) * Math.PI * 2;
    const x = ob.cx + (i === 0 ? 0 : Math.cos(a) * r * 0.5), z = ob.cz + (i === 0 ? 0 : Math.sin(a) * r * 0.5);
    ctx.water.cyl(x, y0 + 0.38, z, 0.12, 0.03, i === 0 ? Math.min(2.4, 0.6 + r * 0.3) : 0.9, 5, false, 0, 1);
  }
}

// ---------------------------------------------------------------- pitches

type Sport = 'soccer' | 'american_football' | 'baseball' | 'softball' | 'tennis' | 'basketball' | 'volleyball' | 'plain';
export function pitchSport(poi: Poi): Sport {
  const tokens = (poi.tags?.sport ?? '').split(';').map((s) => s.trim());
  for (const pref of ['soccer', 'american_football', 'baseball', 'softball', 'tennis', 'basketball', 'volleyball'] as const) if (tokens.includes(pref)) return pref;
  if (tokens.includes('kickball')) return 'softball';
  if (tokens.includes('beachvolleyball')) return 'volleyball';
  return 'plain';
}

const LW = 0.14;   // line width

function lines(ctx: StaticCtx, g: GroundFn, pts: XZ[], closed = false, w = LW): void {
  ribbon(ctx.mark, pts, w, g, ctx.lift + 0.05, closed, 2.5);
}

function netAcross(ctx: StaticCtx, g: GroundFn, a: XZ, c: XZ, height: number, sag: boolean): void {
  const b = ctx.solid;
  const ya = g(a[0], a[1]), yc = g(c[0], c[1]);
  b.color(COL.iron);
  b.box(a[0], ya + (height + 0.1) / 2, a[1], 0.08, height + 0.1, 0.08);
  b.box(c[0], yc + (height + 0.1) / 2, c[1], 0.08, height + 0.1, 0.08);
  const low = sag ? height - 0.9 : height - 1.0;
  b.color(COL.net);
  wallStrip(b, [a, c], false, (i) => (i ? yc : ya) + Math.max(0.05, low), (i) => (i ? yc : ya) + height - 0.05, 0.03, false);
  b.color(COL.line);
  wallStrip(b, [a, c], false, (i) => (i ? yc : ya) + height - 0.05, (i) => (i ? yc : ya) + height + 0.02, 0.05, false);
}

function buildPitch(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const sport = pitchSport(poi);
  let ring: XZ[] = poi.ring ? cleanRing(poi.ring) : [];
  if (ring.length < 3) {   // node-only (or degenerate) pitch: a default half court
    const [x, z] = poi.pos, yaw = Math.floor(hash01(poi.id, 3) * 4) * (Math.PI / 2), c = Math.cos(yaw), s = Math.sin(yaw);
    ring = [[-8, -7.5], [-8, 7.5], [8, 7.5], [8, -7.5]].map(([u, v]): XZ => [x + u * c + v * s, z - u * s + v * c]);
  }
  const ob = orientedBox(ring);
  const f = frameOf(ob);
  const L = ob.halfL * 2, W = ob.halfW * 2;
  const b = ctx.mark;
  b.color(COL.line);

  if (sport === 'plain') { lines(ctx, g, ring, true); return; }

  if (sport === 'soccer' || sport === 'american_football') {
    const m = Math.min(1.5, W * 0.03);
    const hl = ob.halfL - m, hw = ob.halfW - m;
    lines(ctx, g, rectPts(f, -hl, hl, -hw, hw), true);
    if (sport === 'soccer') {
      const k = Math.min(1, (hw * 2) / 60, (hl * 2) / 95);
      lines(ctx, g, [f(0, -hw), f(0, hw)]);
      lines(ctx, g, circlePts(f, 0, 0, 9.15 * k), false);
      for (const e of [-1, 1]) {
        lines(ctx, g, [f(e * hl, -20.15 * k), f(e * (hl - 16.5 * k), -20.15 * k), f(e * (hl - 16.5 * k), 20.15 * k), f(e * hl, 20.15 * k)]);
        lines(ctx, g, [f(e * hl, -9.16 * k), f(e * (hl - 5.5 * k), -9.16 * k), f(e * (hl - 5.5 * k), 9.16 * k), f(e * hl, 9.16 * k)]);
        // goal frame
        const p0 = f(e * hl, -3.66 * k), p1 = f(e * hl, 3.66 * k);
        const y0 = g(p0[0], p0[1]), y1 = g(p1[0], p1[1]);
        ctx.solid.color(COL.line);
        ctx.solid.box(p0[0], y0 + 1.22, p0[1], 0.1, 2.44, 0.1);
        ctx.solid.box(p1[0], y1 + 1.22, p1[1], 0.1, 2.44, 0.1);
        ctx.solid.beam(p0[0], y0 + 2.44, p0[1], p1[0], y1 + 2.44, p1[1], 0.1, 0.1);
      }
    } else {
      const k = (hl * 2) / 109.7;
      for (let yd = -50; yd <= 50; yd += 5) {
        const u = yd * 0.9144 * k;
        lines(ctx, g, [f(u, -hw), f(u, hw)], false, yd === -50 || yd === 50 || yd === 0 ? LW * 1.6 : LW);
      }
      for (const e of [-1, 1]) {   // uprights
        const p = f(e * hl, 0), y = g(p[0], p[1]);
        const l = f(e * hl, -2.82), r = f(e * hl, 2.82);
        ctx.solid.color(COL.gold);
        ctx.solid.box(p[0], y + 1.5, p[1], 0.14, 3, 0.14);
        ctx.solid.beam(l[0], y + 3, l[1], r[0], y + 3, r[1], 0.1, 0.1);
        ctx.solid.box(l[0], y + 6, l[1], 0.08, 6, 0.08);
        ctx.solid.box(r[0], y + 6, r[1], 0.08, 6, 0.08);
      }
    }
    return;
  }

  if (sport === 'tennis') {
    b.color(COL.courtGreen);
    polyFillDraped(b, ring, g, ctx.lift);
    // how many courts fit, and which way do they run?
    const alongL = L >= 28 ? Math.max(1, Math.floor(W / 15.2)) : 0;   // court length along the long side, stacked across the width
    const alongW = W >= 28 ? Math.max(1, Math.floor(L / 15.2)) : 0;   // court length along the short side, stacked along the length
    const rot = alongW > alongL;
    const count = Math.max(1, rot ? alongW : alongL);
    const fr: Frame = rot ? (u, v) => f(v, u) : f;
    const span = rot ? L : W, runLen = rot ? W : L;
    const k = Math.min(1, runLen / 23.9, span / count / 11.1);   // rings that ARE the court (24 x 11 m) keep full size
    for (let i = 0; i < count; i++) {
      const v0 = -span / 2 + ((i + 0.5) * span) / count;
      const hl = 11.885 * k, hw = 5.485 * k, sw = 4.115 * k, sl = 6.4 * k;
      const ff: Frame = (u, v) => fr(u, v + v0);
      b.color(COL.courtBlue);
      drapedRect(b, ff, -hl, hl, -hw, hw, g, ctx.lift + 0.03, DRAPE_EDGE);
      b.color(COL.line);
      lines(ctx, g, rectPts(ff, -hl, hl, -hw, hw), true, 0.1);
      lines(ctx, g, [ff(-hl, -sw), ff(hl, -sw)], false, 0.08);
      lines(ctx, g, [ff(-hl, sw), ff(hl, sw)], false, 0.08);
      lines(ctx, g, [ff(-sl, -sw), ff(-sl, sw)], false, 0.08);
      lines(ctx, g, [ff(sl, -sw), ff(sl, sw)], false, 0.08);
      lines(ctx, g, [ff(-sl, 0), ff(sl, 0)], false, 0.08);
      netAcross(ctx, g, ff(0, -hw - 0.6 * k), ff(0, hw + 0.6 * k), 1.0, true);
    }
    return;
  }

  if (sport === 'basketball' || sport === 'volleyball') {
    const full = sport === 'basketball' ? [28, 15] : [18, 9];
    const k = Math.min(1, (L - 0.6) / full[0], (W - 0.6) / full[1]);
    const hl = (full[0] / 2) * k, hw = (full[1] / 2) * k;
    b.color(sport === 'basketball' ? COL.courtGrey : COL.sand);
    polyFillDraped(b, ring, g, ctx.lift);
    b.color(sport === 'basketball' ? COL.courtClay : COL.courtGreen);
    drapedRect(b, f, -hl, hl, -hw, hw, g, ctx.lift + 0.03, DRAPE_EDGE);
    b.color(COL.line);
    lines(ctx, g, rectPts(f, -hl, hl, -hw, hw), true, 0.1);
    lines(ctx, g, [f(0, -hw), f(0, hw)], false, 0.1);
    if (sport === 'volleyball') {
      lines(ctx, g, [f(-3 * k, -hw), f(-3 * k, hw)], false, 0.08);
      lines(ctx, g, [f(3 * k, -hw), f(3 * k, hw)], false, 0.08);
      netAcross(ctx, g, f(0, -hw - 0.8 * k), f(0, hw + 0.8 * k), 2.43, false);
      return;
    }
    lines(ctx, g, circlePts(f, 0, 0, 1.8 * k, 0, Math.PI * 2, 16), false, 0.1);
    for (const e of [-1, 1]) {
      lines(ctx, g, [f(e * hl, -2.45 * k), f(e * (hl - 5.8 * k), -2.45 * k), f(e * (hl - 5.8 * k), 2.45 * k), f(e * hl, 2.45 * k)], false, 0.1);
      lines(ctx, g, circlePts(f, e * (hl - 5.8 * k), 0, 1.8 * k, e > 0 ? Math.PI / 2 : -Math.PI / 2, e > 0 ? Math.PI * 1.5 : Math.PI / 2, 16), false, 0.1);
      const arc = circlePts(f, e * (hl - 1.575 * k), 0, 6.75 * k, e > 0 ? Math.PI / 2 + 0.22 : -Math.PI / 2 + 0.22, e > 0 ? Math.PI * 1.5 - 0.22 : Math.PI / 2 - 0.22, 28);
      lines(ctx, g, [f(e * hl, (e > 0 ? 1 : -1) * 6.6 * k), ...arc, f(e * hl, (e > 0 ? -1 : 1) * 6.6 * k)], false, 0.1);
      // hoop: post behind the baseline, arm, backboard, rim
      const post = f(e * (hl + 0.9 * k), 0), board = f(e * (hl - 1.2 * k), 0), rim = f(e * (hl - 1.575 * k), 0);
      const y = g(post[0], post[1]);
      const s = ctx.solid;
      s.color(COL.iron);
      s.box(post[0], y + 1.6, post[1], 0.16, 3.2, 0.16);
      s.beam(post[0], y + 3.15, post[1], board[0], y + 3.4, board[1], 0.12, 0.12);
      s.color(COL.line);
      const bl = f(e * (hl - 1.2 * k), -0.9), br = f(e * (hl - 1.2 * k), 0.9);
      wallStrip(s, [bl, br], false, () => y + 2.9, () => y + 3.95, 0.05);
      s.color(0xd9692a);
      for (let i = 0; i < 6; i++) {
        const a0 = (i / 6) * Math.PI * 2, a1 = ((i + 1) / 6) * Math.PI * 2;
        s.beam(rim[0] + Math.cos(a0) * 0.23, y + 3.05, rim[1] + Math.sin(a0) * 0.23, rim[0] + Math.cos(a1) * 0.23, y + 3.05, rim[1] + Math.sin(a1) * 0.23, 0.03, 0.03);
      }
    }
    return;
  }

  // baseball / softball: home plate where the two longest straight edges (the foul lines) meet
  const n = ring.length;
  let home = 0, bestScore = -1;
  for (let i = 0; i < n; i++) {
    const p = ring[(i + n - 1) % n], q = ring[i], r = ring[(i + 1) % n];
    const score = Math.min(Math.hypot(q[0] - p[0], q[1] - p[1]), Math.hypot(r[0] - q[0], r[1] - q[1]));
    if (score > bestScore) { bestScore = score; home = i; }
  }
  const H = ring[home], A = ring[(home + n - 1) % n], Bp = ring[(home + 1) % n];
  const la = Math.hypot(A[0] - H[0], A[1] - H[1]), lb = Math.hypot(Bp[0] - H[0], Bp[1] - H[1]);
  const ax = (A[0] - H[0]) / la, az = (A[1] - H[1]) / la, bx = (Bp[0] - H[0]) / lb, bz = (Bp[1] - H[1]) / lb;
  const base = Math.min(sport === 'baseball' ? 27.4 : 18.3, Math.min(la, lb) * 0.45);
  const df: Frame = (u, v) => [H[0] + ax * u + bx * v, H[1] + az * u + bz * v];   // u along one foul line, v along the other
  const inset = 1.2;
  b.color(COL.dirt);
  const infield: XZ[] = [];
  const reach = base * 1.55;
  infield.push(df(inset, inset));
  for (let i = 0; i <= 10; i++) { const a = (i / 10) * (Math.PI / 2); infield.push(df(inset + Math.cos(a) * reach, inset + Math.sin(a) * reach)); }
  polyFillDraped(b, infield, g, ctx.lift);
  b.color(sport === 'baseball' ? COL.courtGreen : COL.dirt);
  if (sport === 'baseball') polyFillDraped(b, [df(inset + base * 0.12, inset + base * 0.12), df(inset + base * 0.88, inset + base * 0.12), df(inset + base * 0.88, inset + base * 0.88), df(inset + base * 0.12, inset + base * 0.88)], g, ctx.lift + 0.03);
  b.color(COL.line);
  lines(ctx, g, [df(inset, inset), df(Math.min(la, lb) - 1, inset)], false, 0.1);
  lines(ctx, g, [df(inset, inset), df(inset, Math.min(la, lb) - 1)], false, 0.1);
  for (const [u, v] of [[0, 0], [base, 0], [base, base], [0, base]] as const) {
    const p = df(inset + u, inset + v);
    drapedRect(b, (uu, vv) => [p[0] + uu, p[1] + vv], -0.3, 0.3, -0.3, 0.3, g, ctx.lift + 0.06);
  }
  b.color(COL.dirt);
  lines(ctx, g, circlePts(df, inset + base / 2, inset + base / 2, 1.4, 0, Math.PI * 2, 10), true, 1.6);
}

/** Longest edge of a draped fill triangle (m): matches drapedRect so stacked decals follow the same ground samples. */
const DRAPE_EDGE = 5;

/** Emit triangle a-b-c (XZ, facing up), splitting its longest edge until every edge is <= DRAPE_EDGE. */
function drapeTri(b: GeomBuilder, a: XZ, c1: XZ, c2: XZ, yAt: (x: number, z: number) => number, depth: number): void {
  const d01 = Math.hypot(c1[0] - a[0], c1[1] - a[1]), d12 = Math.hypot(c2[0] - c1[0], c2[1] - c1[1]), d20 = Math.hypot(a[0] - c2[0], a[1] - c2[1]);
  const longest = Math.max(d01, d12, d20);
  if (longest <= DRAPE_EDGE || depth >= 9) {
    const ny = (c1[1] - a[1]) * (c2[0] - a[0]) - (c1[0] - a[0]) * (c2[1] - a[1]);
    const p = ny >= 0 ? c1 : c2, q = ny >= 0 ? c2 : c1;
    b.tri(a[0], yAt(a[0], a[1]), a[1], p[0], yAt(p[0], p[1]), p[1], q[0], yAt(q[0], q[1]), q[1]);
    return;
  }
  if (longest === d01) { const m: XZ = [(a[0] + c1[0]) / 2, (a[1] + c1[1]) / 2]; drapeTri(b, a, m, c2, yAt, depth + 1); drapeTri(b, m, c1, c2, yAt, depth + 1); }
  else if (longest === d12) { const m: XZ = [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2]; drapeTri(b, a, c1, m, yAt, depth + 1); drapeTri(b, a, m, c2, yAt, depth + 1); }
  else { const m: XZ = [(c2[0] + a[0]) / 2, (c2[1] + a[1]) / 2]; drapeTri(b, a, c1, m, yAt, depth + 1); drapeTri(b, m, c1, c2, yAt, depth + 1); }
}

/**
 * Polygon fill following the ground: ear-clipped, then every triangle is split until its edges are <= 5 m so the
 * INTERIOR follows the terrain too (a coarse fill cuts through anything draped on top of it on uneven ground).
 */
function polyFillDraped(b: GeomBuilder, ring: ReadonlyArray<XZ>, g: GroundFn, lift: number): void {
  if (ring.length < 3) return;
  const tris = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p[0], p[1])), []);
  const yAt = (x: number, z: number): number => g(x, z) + lift;
  for (const t of tris) drapeTri(b, ring[t[0]], ring[t[1]], ring[t[2]], yAt, 0);
}

// ---------------------------------------------------------------- misc areas

function buildGarden(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = cleanRing(poi.ring!);
  if (ring.length < 3 || Math.abs(ringArea(ring)) > 3000) return;   // big gardens: flower clumps only
  const pts = densify([...ring, ring[0]], 3);
  pts.pop();
  ctx.solid.color(COL.hedgeDark);
  wallStrip(ctx.solid, pts, true, (i) => g(pts[i][0], pts[i][1]) - 0.15, (i) => g(pts[i][0], pts[i][1]) + 0.28, 0.35, false);
}

function buildPlayground(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = cleanRing(poi.ring!);
  ctx.mark.color(COL.rubber);
  polyFillDraped(ctx.mark, ring, g, ctx.lift);
  ctx.mark.color(COL.gold);
  ribbon(ctx.mark, ring, 0.25, g, ctx.lift + 0.05, true, 2.5);
  // one play tower in the middle (static: playgrounds are rare)
  const ob = orientedBox(ring), y = g(ob.cx, ob.cz), s = ctx.solid, yaw = Math.atan2(-ob.uz, ob.ux);
  s.color(0x2d68b2);
  for (const [u, v] of [[-0.7, -0.7], [0.7, -0.7], [0.7, 0.7], [-0.7, 0.7]]) { const p = frameOf(ob)(u, v); s.box(p[0], y + 1.4, p[1], 0.1, 2.8, 0.1, yaw); }
  s.color(COL.wood);
  s.box(ob.cx, y + 1.25, ob.cz, 1.6, 0.08, 1.6, yaw);
  s.color(0xb93a2e);
  s.box(ob.cx, y + 2.85, ob.cz, 1.9, 0.12, 1.9, yaw);
  const top = frameOf(ob)(0.8, 0), end = frameOf(ob)(3.0, 0);
  s.color(0xf2d13d);
  s.beam(top[0], y + 1.25, top[1], end[0], g(end[0], end[1]) + 0.1, end[1], 0.6, 0.06);
}

function buildBleachers(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = bleacherRing(poi);
  const ob = orientedBox(ring), f = frameOf(ob), yaw = Math.atan2(-ob.uz, ob.ux);
  const W = ob.halfW * 2, rows = Math.max(2, Math.min(10, Math.round(W / 0.8)));
  const depth = W / rows, y = g(ob.cx, ob.cz);
  const dir = hash01(poi.id, 2) < 0.5 ? 1 : -1;
  for (let i = 0; i < rows; i++) {
    const v = dir * (-ob.halfW + (i + 0.5) * depth), h = 0.4 * (i + 1), p = f(0, v);
    ctx.solid.color(i % 2 ? COL.alu : COL.steel);
    ctx.solid.box(p[0], y + h / 2 - 0.1, p[1], ob.halfL * 2, h + 0.2, depth, yaw);
  }
}

function buildShelter(poi: Poi, ctx: StaticCtx, g: GroundFn): void {
  const ring = cleanRing(poi.ring!);
  const ob = orientedBox(ring), f = frameOf(ob), yaw = Math.atan2(-ob.uz, ob.ux);
  const hgt = Math.min(4, Math.max(2.4, Number(poi.tags?.height) || 2.7));
  let y = -Infinity;
  for (const p of ring) y = Math.max(y, g(p[0], p[1]));
  const s = ctx.solid;
  s.color(COL.steel);
  const nu = Math.max(1, Math.round((ob.halfL * 2) / 4.5));
  for (let i = 0; i <= nu; i++) for (const v of [-ob.halfW + 0.2, ob.halfW - 0.2]) {
    const p = f(-ob.halfL + 0.2 + (i / nu) * (ob.halfL * 2 - 0.4), v), gy = g(p[0], p[1]);
    s.box(p[0], (gy + y + hgt) / 2, p[1], 0.14, y + hgt - gy, 0.14, yaw);
  }
  s.color(COL.roof);
  s.box(ob.cx, y + hgt + 0.08, ob.cz, ob.halfL * 2 + 0.6, 0.16, ob.halfW * 2 + 0.6, yaw);
}

// ---------------------------------------------------------------- dispatch

/** Append the geometry of one static job to the chunk builders. Prop-emitting builders are handled by the plan. */
export function buildStaticJob(job: StaticJob, ctx: StaticCtx): void {
  const g: GroundFn = job.baseY !== undefined ? () => job.baseY! : ctx.groundAt;
  switch (job.builder) {
    case 'stairs': buildStairs(job, ctx); break;
    case 'bridge': buildBridge(job, ctx); break;
    case 'bridge_deck': buildBridgeDeck(job.poi, ctx, g); break;
    case 'wall': case 'fence': case 'hedge': buildBarrier(job, ctx, g); break;
    case 'stream': buildStream(job.poi, ctx, g); break;
    case 'pool': buildPool(job.poi, ctx, g); break;
    case 'pond': buildPond(job.poi, ctx, g); break;
    case 'fountain_basin': buildFountainBasin(job.poi, ctx, g); break;
    case 'pitch': buildPitch(job.poi, ctx, g); break;
    case 'garden': buildGarden(job.poi, ctx, g); break;
    case 'playground': buildPlayground(job.poi, ctx, g); break;
    case 'bleachers': buildBleachers(job.poi, ctx, g); break;
    case 'shelter': buildShelter(job.poi, ctx, g); break;
    case 'seating_area': case 'bike_parking_area': case 'bollard_row': case 'bench_row': break;   // instanced props (plan.ts)
  }
}

