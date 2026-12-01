// Architectural shell of a signature interior: floors (flat and tiered), walls
// with their door / arch / window cuts, wainscot, ceilings (flat, coffered,
// beamed, painted), vaults (barrel, groin, rib), domes with drum and lantern,
// railings, stairs and ramps, opening frames, glazing and light shafts.

import * as THREE from 'three';
import { boundsOf, centroidOf, insetPoly, isSimple, signedArea, type Vec2 } from '../geom.ts';
import { spaceHeightAt } from '../nav.ts';
import type { CeilingSpec, Cut, OpeningRec, SignatureLayout, SpaceRec, StairRec } from '../types.ts';
import { bandGeo, boxGeo, clipHalf, edgeMatrix, frameGeo, holeOutline, polyGeo, roomAo, springOf, surfaceGeo, wallGeo, type Batch, type Hole } from './batch.ts';
import { PAINT, shade, type MaterialKit } from './materials.ts';

export interface SigQuality { level: 'low' | 'medium' | 'high'; lights: number; shafts: boolean }

/** A light the renderer adds by itself (window daylight, lanterns). */
export interface ImplicitLight { x: number; y: number; z: number; color: string; intensity: number; range: number; kind: 'warm' | 'cool' }

export interface ShellCtx {
  batch: Batch;
  kit: MaterialKit;
  L: SignatureLayout;
  q: SigQuality;
  lowestY: number;
  lights: ImplicitLight[];
  /** Extra (non-merged) objects: signs, glass, shafts. */
  root: THREE.Group;
}

const DEG = Math.PI / 180;
const holeOf = (c: Cut): Hole => ({ s0: c.s0, s1: c.s1, bottom: c.bottom, top: c.top, shape: c.shape });
const edgeLen = (a: Vec2, b: Vec2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

// ================================================================== spaces
export function buildSpace(ctx: ShellCtx, s: SpaceRec): void {
  const { batch } = ctx;
  batch.group = `f${s.floor}`;
  buildFloor(ctx, s);
  batch.ao = roomAo(s.y, s.height);
  buildWalls(ctx, s);
  batch.ao = null;
  buildCeiling(ctx, s, s.ceiling);
  // underside + fascia of raised floors (galleries, stages seen from below)
  if (s.y > ctx.lowestY + 0.5) {
    batch.add(ctx.kit.plain(), polyGeo(s.pts, s.y - 0.32, false), { color: '#c9c0ae', ao: null });
    for (let i = 0; i < s.pts.length; i++) {
      if (s.edges[i] === 'wall') continue;
      const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length], len = edgeLen(a, b);
      batch.add(ctx.kit.plain(), boxGeo(len, 0.34, 0.12), { m: edgeMatrix(a, b, s.y).multiply(new THREE.Matrix4().makeTranslation(len / 2, -0.16, 0.06)), color: '#b9ad94', ao: null });
    }
  }
}

function buildFloor(ctx: ShellCtx, s: SpaceRec): void {
  const { batch, kit } = ctx, fm = kit.floor(s.floorMat);
  const inset = insetPoly(s.pts, 0.9);
  const ok = signedArea(inset) > 1 && isSimple(inset) && signedArea(inset) < signedArea(s.pts);
  if (ok) {
    batch.add(fm.key, bandGeo(s.pts, inset, s.y, s.y, 0.72, 1), { uvScale: fm.size, ao: null });
    batch.add(fm.key, polyGeo(inset, s.y), { uvScale: fm.size, ao: null });
  } else batch.add(fm.key, polyGeo(s.pts, s.y), { uvScale: fm.size, ao: null, color: '#e8e8e8' });
  const t = s.tiers;
  if (!t) return;
  const riserMat = kit.plain();
  if (t.kind === 'linear') {
    const d0 = typeof t.dir === 'object' ? t.dir : null;
    const dv: Vec2 = d0 ?? dirFrom(t.dir as string | number);
    for (let r = 0; r < t.rows; r++) {
      const a = r * t.rowDepth, h = s.y + (r + 1) * t.rise;
      let poly = clipHalf(s.pts, t.origin[0] + dv[0] * a, t.origin[1] + dv[1] * a, dv[0], dv[1]);
      if (r < t.rows - 1) poly = clipHalf(poly, t.origin[0] + dv[0] * (a + t.rowDepth), t.origin[1] + dv[1] * (a + t.rowDepth), -dv[0], -dv[1]);
      if (poly.length < 3) continue;
      batch.add(fm.key, polyGeo(poly, h), { uvScale: fm.size, ao: null, color: r % 2 ? '#f0f0f0' : '#e2e2e2' });
      // riser: polygon edges lying on the row's front line
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        const dp = (p[0] - t.origin[0]) * dv[0] + (p[1] - t.origin[1]) * dv[1], dq = (q[0] - t.origin[0]) * dv[0] + (q[1] - t.origin[1]) * dv[1];
        if (Math.abs(dp - a) < 1e-3 && Math.abs(dq - a) < 1e-3) riser(batch, riserMat, p, q, h - t.rise, h);
      }
    }
  } else {
    const c = t.center, far = Math.max(...s.pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
    const da = 3 * DEG;
    for (let a = 0; a < Math.PI * 2 - 1e-6; a += da) {
      const ra = rayDist(s.pts, c, a + da / 2);
      for (let r = 0; r < t.rows; r++) {
        const rIn = t.r0 + r * t.rowDepth, rOut = Math.min(r === t.rows - 1 ? far : rIn + t.rowDepth, ra);
        if (rIn >= ra - 0.05) break;
        const h = s.y + (r + 1) * t.rise;
        const P = (rr: number, aa: number): Vec2 => [c[0] + rr * Math.cos(aa), c[1] + rr * Math.sin(aa)];
        batch.add(fm.key, polyGeo([P(rIn, a), P(rOut, a), P(rOut, a + da), P(rIn, a + da)], h), { uvScale: fm.size, ao: null, color: r % 2 ? '#f0f0f0' : '#e2e2e2' });
        riser(batch, riserMat, P(rIn, a + da), P(rIn, a), h - t.rise, h);
      }
    }
  }
}
function dirFrom(d: string | number): Vec2 {
  if (typeof d === 'number') return [-Math.sin(d), -Math.cos(d)];
  const s = Math.SQRT1_2;
  return ({ n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0], ne: [s, -s], nw: [-s, -s], se: [s, s], sw: [-s, s] } as Record<string, Vec2>)[d] ?? [0, -1];
}
/** Distance from c along angle a to the polygon boundary. */
function rayDist(pts: readonly Vec2[], c: Vec2, a: number): number {
  const dx = Math.cos(a), dz = Math.sin(a);
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], ex = q[0] - p[0], ez = q[1] - p[1];
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((p[0] - c[0]) * ez - (p[1] - c[1]) * ex) / den, u = ((p[0] - c[0]) * dz - (p[1] - c[1]) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}
function riser(batch: Batch, mat: string, p: Vec2, q: Vec2, y0: number, y1: number): void {
  const g = new THREE.BufferGeometry();
  const P = [p[0], y0, p[1], q[0], y0, q[1], q[0], y1, q[1], p[0], y0, p[1], q[0], y1, q[1], p[0], y1, p[1]];
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.computeVertexNormals();
  batch.add(mat, g, { color: '#8a7f6e', ao: null });
  // gold nosing strip
  batch.add(mat, boxGeo(edgeLen(p, q), 0.03, 0.05), { m: new THREE.Matrix4().makeRotationY(-Math.atan2(q[1] - p[1], q[0] - p[0])).setPosition((p[0] + q[0]) / 2, y1 - 0.01, (p[1] + q[1]) / 2), color: '#b8954a', ao: null });
}

function wallMaterial(ctx: ShellCtx, s: SpaceRec): { key: string; size: number } { return ctx.kit.wall(s.wallMat); }

function buildWalls(ctx: ShellCtx, s: SpaceRec): void {
  const { batch } = ctx, wm = wallMaterial(ctx, s), n = s.pts.length;
  for (let i = 0; i < n; i++) {
    const a = s.pts[i], b = s.pts[(i + 1) % n], len = edgeLen(a, b);
    if (len < 0.05) continue;
    const cuts = s.cuts.filter((c) => c.edge === i);
    const M = edgeMatrix(a, b, s.y);
    if (s.edges[i] === 'wall') {
      batch.add(wm.key, wallGeo(len, s.height, s.wallT, cuts.map(holeOf)), { m: M, uvScale: wm.size });
      // wainscot / skirting
      const w = s.wainscot, h = w ? w.height : 0.14;
      const doors = cuts.filter((c) => c.kind !== 'window' && c.bottom < h).map(holeOf);
      const panelKey = w ? (w.kind === 'stone' || w.kind === 'marble' ? ctx.kit.floor({ kind: 'marble', color: w.color ?? '#8b7a64' }) : w.kind === 'tile' ? ctx.kit.wall({ kind: 'tile', color: w.color }) : ctx.kit.wall({ kind: 'panel', color: w.color ?? '#7a5434' })) : null;
      const inner = M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, s.wallT));
      if (panelKey) batch.add(panelKey.key, wallGeo(len, h, 0.04, doors.map((d) => ({ ...d, top: h + 0.1, shape: 'flat' as const }))), { m: inner, uvScale: panelKey.size, ao: null, color: '#dddddd' });
      for (const [p, q] of solidRuns(len, doors)) {
        batch.add(ctx.kit.plain(), boxGeo(q - p, w ? 0.08 : h, w ? 0.09 : 0.03), { m: inner.clone().multiply(new THREE.Matrix4().makeTranslation((p + q) / 2, w ? h : h / 2, w ? 0.03 : 0.015)), color: w ? (w.rail ?? shade(w.color ?? '#7a5434', 0.8)) : '#6f6556', ao: null });
      }
      // cornice under flat ceilings
      if (s.ceiling.kind !== 'none' && s.ceiling.kind !== 'dome') batch.add(ctx.kit.plain(), boxGeo(len, 0.18, 0.16), { m: inner.clone().multiply(new THREE.Matrix4().makeTranslation(len / 2, s.height - 0.09, 0.08)), color: '#e8dfcc', ao: null });
    } else if (s.edges[i] === 'rail') {
      const holes = cuts.filter((c) => c.kind !== 'window').map(holeOf);
      for (const [p, q] of solidRuns(len, holes)) {
        const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, nx = -uz * 0.12, nz = ux * 0.12;
        balustrade(ctx, new THREE.Vector3(a[0] + ux * p + nx, s.y, a[1] + uz * p + nz), new THREE.Vector3(a[0] + ux * q + nx, s.y, a[1] + uz * q + nz), 1.0, 'balusters', '#d9cdb4');
      }
    }
  }
}

/** Intervals of [0, len] not covered by holes. */
export function solidRuns(len: number, holes: { s0: number; s1: number }[]): [number, number][] {
  let segs: [number, number][] = [[0, len]];
  for (const h of holes) {
    const next: [number, number][] = [];
    for (const [a, b] of segs) {
      if (h.s1 <= a || h.s0 >= b) { next.push([a, b]); continue; }
      if (h.s0 > a) next.push([a, h.s0]);
      if (h.s1 < b) next.push([h.s1, b]);
    }
    segs = next;
  }
  return segs.filter(([a, b]) => b - a > 0.05);
}

/** Balustrade between two points (y may differ: stairs). */
export function balustrade(ctx: ShellCtx, a: THREE.Vector3, b: THREE.Vector3, height: number, style: 'balusters' | 'solid' | 'metal', color: string): void {
  const { batch, kit } = ctx, m = kit.plain();
  const up = new THREE.Vector3(0, height, 0);
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (style === 'solid') {
    const n = Math.max(1, Math.ceil(len / 1.5));
    for (let i = 0; i < n; i++) {
      const p = a.clone().lerp(b, i / n), q = a.clone().lerp(b, (i + 1) / n), mid = p.clone().lerp(q, 0.5);
      batch.add(m, boxGeo(len / n + 0.01, height, 0.2), { m: new THREE.Matrix4().makeRotationY(-Math.atan2(b.z - a.z, b.x - a.x)).setPosition(mid.x, mid.y + height / 2 - 0.05, mid.z), color, ao: null });
    }
    batch.beam(m, a.clone().add(up), b.clone().add(up), 0.26, 0.08, shade(color, 0.85));
    return;
  }
  batch.beam(m, a.clone().add(up), b.clone().add(up), style === 'metal' ? 0.06 : 0.14, 0.08, style === 'metal' ? '#3a3632' : shade(color, 0.85));
  batch.beam(m, a.clone().add(new THREE.Vector3(0, 0.1, 0)), b.clone().add(new THREE.Vector3(0, 0.1, 0)), 0.14, 0.1, shade(color, 0.85));
  const pitch = style === 'metal' ? 0.13 : 0.18, n = Math.max(1, Math.floor(len / pitch));
  for (let i = 0; i <= n; i++) {
    const p = a.clone().lerp(b, i / n);
    const post = i === 0 || i === n;
    const w = post ? 0.18 : style === 'metal' ? 0.025 : 0.07;
    batch.add(m, boxGeo(w, height - 0.1, w), { m: new THREE.Matrix4().setPosition(p.x, p.y + 0.05 + (height - 0.1) / 2, p.z), color: style === 'metal' && !post ? '#2f2c29' : color, ao: null });
    if (!post && style === 'balusters') batch.add(m, boxGeo(0.11, 0.22, 0.11), { m: new THREE.Matrix4().setPosition(p.x, p.y + height * 0.42, p.z), color, ao: null });
  }
}

// ================================================================== ceilings
function buildCeiling(ctx: ShellCtx, s: SpaceRec, c: CeilingSpec): void {
  const { batch, kit } = ctx, top = s.y + s.height, plain = kit.plain(), plainD = kit.plain(THREE.DoubleSide);
  const inner = insetPoly(s.pts, s.wallT * 0.5);
  const b = boundsOf(inner);
  switch (c.kind) {
    case 'none': return;
    case 'flat': batch.add(plain, polyGeo(s.pts, top, false), { color: c.color ?? '#f1ece0', ao: null }); return;
    case 'painted': {
      const key = kit.painted(`ceil:${c.pattern ?? 'stencil'}:${c.color}:${c.color2}:${c.accent}`, c.pattern === 'stars' ? PAINT.dome('stars', c.color ?? '#20335a', c.accent ?? '#d9b45a') : PAINT.stencil(c.color ?? '#d9c7a1', c.color2 ?? '#7a2f28', c.accent ?? '#2f4f6a'));
      batch.add(key, polyGeo(s.pts, top, false), { uvScale: 2.4, ao: null });
      return;
    }
    case 'coffered': {
      const cell = c.cell ?? 2, depth = c.depth ?? 0.35, col = c.color ?? '#efe9dc';
      const panel = kit.painted(`coffer:${col}:${c.accent}`, PAINT.stencil(shade(col, 0.95), c.accent ?? '#c6a15b', shade(col, 0.85)));
      batch.add(panel, polyGeo(s.pts, top + depth, false), { uvScale: cell, ao: null });
      gridBeams(ctx, inner, b, cell, cell, top + depth / 2, depth, 0.28, col, true, true);
      return;
    }
    case 'beamed': {
      const sp = c.spacing ?? 2.4, depth = c.depth ?? 0.45, dir = c.dir ?? (b.maxX - b.minX < b.maxZ - b.minZ ? 'x' : 'z');
      const panelCol = c.color ?? '#d8c6a0';
      const key = c.painted ? kit.painted(`beamed:${panelCol}:${c.accent}`, PAINT.stencil(panelCol, c.accent ?? '#8a2f2a', c.beamColor ?? '#2f4f6a')) : plain;
      batch.add(key, polyGeo(s.pts, top + depth, false), { uvScale: sp, ao: null, color: c.painted ? '#ffffff' : panelCol });
      const beamKey = c.painted ? kit.painted(`beam:${c.beamColor}:${c.accent}`, PAINT.beam(c.beamColor ?? '#5a3a22', c.accent ?? '#8a2f2a', '#c9a55f')) : plain;
      gridBeams(ctx, inner, b, dir === 'x' ? sp : 0, dir === 'z' ? sp : 0, top + depth / 2, depth, 0.32, c.painted ? '#ffffff' : c.beamColor ?? '#5a3a22', dir === 'x', dir === 'z', beamKey);
      return;
    }
    case 'barrel': {
      const axis = c.axis ?? (b.maxX - b.minX >= b.maxZ - b.minZ ? 'x' : 'z');
      const span = axis === 'x' ? b.maxZ - b.minZ : b.maxX - b.minX, L = axis === 'x' ? b.maxX - b.minX : b.maxZ - b.minZ;
      const rise = c.rise ?? span / 2, col = c.color ?? '#efe7d6';
      const key = c.coffered ? kit.painted(`vaultcoffer:${col}:${c.accent}`, PAINT.dome('tiles', col, c.accent ?? '#c9b48a'), 256, { side: THREE.DoubleSide }) : plainD;
      const g = surfaceGeo(Math.max(4, Math.round(L / 1.5)), 18, (u, v, o) => {
        const along = axis === 'x' ? b.minX + u * L : b.minZ + u * L, across = (axis === 'x' ? b.minZ : b.minX) + v * span;
        const y = top + rise * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2));
        if (axis === 'x') o.set(along, y, across); else o.set(across, y, along);
      }, L, Math.PI * span / 2);
      batch.add(key, g, { uvScale: c.coffered ? 2 : 1, color: c.coffered ? '#ffffff' : col, ao: (_x, y) => 0.85 + 0.15 * (y - top) / rise });
      // lunettes on the end walls
      for (const end of [0, 1]) {
        const pts: Vec2[] = [];
        for (let i = 0; i <= 18; i++) { const v = i / 18; pts.push([v * span, rise * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2))]); }
        const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
        const lg = new THREE.ShapeGeometry(shape);
        const m = new THREE.Matrix4();
        if (axis === 'x') m.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)).setPosition(end ? b.maxX : b.minX, top, b.minZ);
        else m.makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)).setPosition(b.minX, top, end ? b.maxZ : b.minZ);
        batch.add(plainD, lg, { m, color: shade(col, 0.92), ao: null });
      }
      const ribs = c.ribs ?? 0;
      for (let k = 1; k < ribs; k++) {
        const u = k / ribs, pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 14; i++) {
          const v = i / 14, along = (axis === 'x' ? b.minX : b.minZ) + u * L, across = (axis === 'x' ? b.minZ : b.minX) + v * span, y = top + rise * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2)) - 0.08;
          pts.push(axis === 'x' ? new THREE.Vector3(along, y, across) : new THREE.Vector3(across, y, along));
        }
        for (let i = 0; i < pts.length - 1; i++) batch.beam(plain, pts[i], pts[i + 1], 0.3, 0.18, c.accent ?? shade(col, 0.85));
      }
      return;
    }
    case 'groin': case 'rib': {
      const bay = c.bay ?? 4, col = c.color ?? '#efe7d6', pointed = c.kind === 'rib';
      const nx = Math.max(1, Math.round((b.maxX - b.minX) / bay)), nz = Math.max(1, Math.round((b.maxZ - b.minZ) / bay));
      const bx = (b.maxX - b.minX) / nx, bz = (b.maxZ - b.minZ) / nz, rise = c.rise ?? Math.min(bx, bz) / 2;
      const prof = (t: number): number => { const v = Math.max(0, 1 - (2 * t - 1) ** 2); return pointed ? Math.pow(Math.sin(Math.PI * t), 0.6) : Math.sqrt(v); };
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
        const x0 = b.minX + i * bx, z0 = b.minZ + j * bz;
        const g = surfaceGeo(12, 12, (u, v, o) => o.set(x0 + u * bx, top + rise * Math.min(prof(u), prof(v)), z0 + v * bz), bx, bz);
        const flat = g.toNonIndexed(); g.dispose(); flat.computeVertexNormals();
        batch.add(plainD, flat, { color: col, ao: (_x, y) => 0.82 + 0.18 * (y - top) / rise });
        if (pointed) {
          const ribCol = c.ribColor ?? shade(col, 0.78);
          const diag = (fx: (t: number) => number, fz: (t: number) => number): void => {
            for (let k = 0; k < 12; k++) {
              const t0 = k / 12, t1 = (k + 1) / 12;
              const p = new THREE.Vector3(x0 + fx(t0) * bx, top + rise * Math.min(prof(fx(t0)), prof(fz(t0))) - 0.06, z0 + fz(t0) * bz);
              const q = new THREE.Vector3(x0 + fx(t1) * bx, top + rise * Math.min(prof(fx(t1)), prof(fz(t1))) - 0.06, z0 + fz(t1) * bz);
              batch.beam(plain, p, q, 0.2, 0.16, ribCol);
            }
          };
          diag((t) => t, (t) => t); diag((t) => t, (t) => 1 - t);
          diag((t) => t, () => 0.001); diag(() => 0.001, (t) => t);
        }
      }
      return;
    }
    case 'dome': {
      const ctr = s.round ? ([s.round.cx, s.round.cz] as Vec2) : centroidOf(s.pts);
      buildDome(ctx, insetPoly(s.pts, s.wallT), ctr, top, {
        rise: c.rise, drum: c.drum ?? 0, drumWindows: c.drumWindows ?? 0, lantern: c.lantern ?? false, oculus: c.oculus ?? 0, ribs: c.ribs ?? 0,
        coffered: c.coffered ?? false, color: c.color, accent: c.accent, pattern: c.pattern ?? 'plain',
      }, s.wallMat);
      return;
    }
  }
}

function gridBeams(ctx: ShellCtx, inner: Vec2[], b: { minX: number; maxX: number; minZ: number; maxZ: number }, cx: number, cz: number, y: number, depth: number, w: number, color: string, alongX: boolean, alongZ: boolean, mat?: string): void {
  const { batch, kit } = ctx, m = mat ?? kit.plain();
  const inside = (x: number, z: number): boolean => pointIn(inner, x, z);
  if (alongX && cz >= 0) {
    const step = cz || cx;
    for (let z = b.minZ + step; z < b.maxZ - 0.2; z += step) runs(b.minX, b.maxX, (x) => inside(x, z), (x0, x1) => batch.add(m, boxGeo(x1 - x0, depth, w), { m: new THREE.Matrix4().setPosition((x0 + x1) / 2, y, z), color, ao: null, uvScale: 1 }));
  }
  if (alongZ) {
    const step = cx || cz;
    for (let x = b.minX + step; x < b.maxX - 0.2; x += step) runs(b.minZ, b.maxZ, (z) => inside(x, z), (z0, z1) => batch.add(m, boxGeo(w, depth, z1 - z0), { m: new THREE.Matrix4().setPosition(x, y, (z0 + z1) / 2), color, ao: null, uvScale: 1 }));
  }
}
function pointIn(pts: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function runs(a: number, b: number, test: (t: number) => boolean, emit: (t0: number, t1: number) => void): void {
  const step = 0.25;
  let start: number | null = null;
  for (let t = a; t <= b + 1e-6; t += step) {
    const ok = test(t);
    if (ok && start === null) start = t;
    if ((!ok || t + step > b) && start !== null) { const end = ok ? t : t - step; if (end - start > 0.3) emit(start, end); start = null; }
  }
}

// ================================================================== domes
export interface DomeOpts { rise?: number; drum: number; drumWindows: number; lantern: boolean; oculus: number; ribs: number; coffered: boolean; color?: string; accent?: string; pattern: 'plain' | 'tiles' | 'stars' | 'rays' }

/** Dome over any star-shaped outline (octagon → cloister vault, circle → spherical dome), with drum and lantern. */
export function buildDome(ctx: ShellCtx, outline: Vec2[], c: Vec2, springY: number, o: DomeOpts, wallMat?: SpaceRec['wallMat']): void {
  const { batch, kit } = ctx, col = o.color ?? '#efe6d2', accent = o.accent ?? '#2f5f8a';
  const n = outline.length, per: number[] = [0];
  for (let i = 0; i < n; i++) per.push(per[i] + edgeLen(outline[i], outline[(i + 1) % n]));
  const P = per[n], R = P / (2 * Math.PI), rise = o.rise ?? R;
  const at = (u: number): Vec2 => {
    const d = (((u % 1) + 1) % 1) * P;
    let i = 0;
    while (i < n - 1 && per[i + 1] < d) i++;
    const t = (d - per[i]) / Math.max(1e-6, per[i + 1] - per[i]), a = outline[i], b = outline[(i + 1) % n];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  // drum
  const y0 = springY + o.drum;
  if (o.drum > 0) {
    const wm = kit.wall(wallMat ?? 'plaster');
    const holes = new Map<number, Hole[]>();
    for (let k = 0; k < o.drumWindows; k++) {
      const d = ((k + 0.5) / o.drumWindows) * P;
      let i = 0; while (i < n - 1 && per[i + 1] < d) i++;
      const len = per[i + 1] - per[i], s = d - per[i], w = Math.min(1.3, len * 0.6, (P / o.drumWindows) * 0.5);
      const h: Hole = { s0: Math.max(0.05, Math.min(len - w - 0.05, s - w / 2)), s1: 0, bottom: o.drum * 0.18, top: o.drum * 0.88, shape: 'round' };
      h.s1 = h.s0 + w;
      (holes.get(i) ?? holes.set(i, []).get(i)!).push(h);
    }
    for (let i = 0; i < n; i++) {
      const a = outline[i], b = outline[(i + 1) % n], len = edgeLen(a, b), M = edgeMatrix(a, b, springY);
      const hs = holes.get(i) ?? [];
      batch.add(wm.key, wallGeo(len, o.drum, 0.3, hs), { m: M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.3)), uvScale: wm.size, ao: null, color: '#f4f0e6' });
      for (const h of hs) glassPane(ctx, h, M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.15)), 'clear', undefined);
    }
    // springing cornice
    for (let i = 0; i < n; i++) {
      const a = outline[i], b = outline[(i + 1) % n], len = edgeLen(a, b);
      batch.add(kit.plain(), boxGeo(len + 0.05, 0.25, 0.3), { m: edgeMatrix(a, b, springY).multiply(new THREE.Matrix4().makeTranslation(len / 2, 0, 0.1)), color: shade(col, 0.9), ao: null });
    }
  }
  const vmax = o.oculus > 0 ? Math.acos(Math.min(0.95, o.oculus / R)) / (Math.PI / 2) : 1;
  const nu = Math.max(48, n * 3), nv = 18;
  const key = o.pattern === 'plain' && !o.coffered ? kit.plain(THREE.DoubleSide) : kit.painted(`dome:${o.pattern}:${o.coffered}:${col}:${accent}`, PAINT.dome(o.coffered ? 'tiles' : o.pattern, col, accent), 512, { side: THREE.DoubleSide });
  const g = surfaceGeo(nu, nv, (u, v, out) => {
    const p = at(u), k = Math.cos(v * vmax * Math.PI / 2);
    out.set(c[0] + (p[0] - c[0]) * k, y0 + rise * Math.sin(v * vmax * Math.PI / 2), c[1] + (p[1] - c[1]) * k);
  }, Math.max(4, Math.round(P / 6)), Math.max(2, Math.round(rise / 4)));
  batch.add(key, g, { color: key.startsWith('plain') ? col : '#ffffff', ao: (_x, y) => 0.8 + 0.2 * Math.min(1, (y - y0) / rise) });
  for (let k = 0; k < o.ribs; k++) {
    const u = k / o.ribs;
    for (let i = 0; i < 12; i++) {
      const f = (t: number): THREE.Vector3 => { const p = at(u), kk = Math.cos(t * vmax * Math.PI / 2) * 0.985; return new THREE.Vector3(c[0] + (p[0] - c[0]) * kk, y0 + rise * Math.sin(t * vmax * Math.PI / 2) * 0.985, c[1] + (p[1] - c[1]) * kk); };
      batch.beam(kit.plain(), f(i / 12), f((i + 1) / 12), 0.22, 0.14, shade(col, 0.82));
    }
  }
  const apexY = y0 + rise * Math.sin(vmax * Math.PI / 2);
  if (o.oculus > 0) {
    const ring = new THREE.TorusGeometry(o.oculus, 0.12, 6, 32).rotateX(Math.PI / 2);
    batch.add(kit.plain(), ring, { m: new THREE.Matrix4().setPosition(c[0], apexY, c[1]), color: shade(col, 0.8), ao: null });
    if (o.lantern) {
      const cyl = new THREE.CylinderGeometry(o.oculus, o.oculus, o.oculus * 1.5, 16, 1, true);
      batch.add(kit.glow(), cyl, { m: new THREE.Matrix4().setPosition(c[0], apexY + o.oculus * 0.75, c[1]), color: '#e9f2ff', ao: null });
    }
    batch.add(kit.glow(), polyGeo(circlePts(c, o.oculus, 16), apexY + (o.lantern ? o.oculus * 1.5 : 0.3), false), { color: '#f4f8ff', ao: null });
    ctx.lights.push({ x: c[0], y: apexY - 1, z: c[1], color: '#dfe9ff', intensity: 30, range: rise * 3, kind: 'cool' });
  } else if (o.lantern) {
    batch.add(kit.glow(), polyGeo(circlePts(c, Math.max(0.5, R * 0.08), 16), apexY - 0.02, false), { color: '#f4f0e0', ao: null });
  }
}
const circlePts = (c: Vec2, r: number, n: number): Vec2[] => Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos((i / n) * Math.PI * 2), c[1] + r * Math.sin((i / n) * Math.PI * 2)] as Vec2);

// ================================================================== stairs
export function buildStair(ctx: ShellCtx, st: StairRec, floor: number): void {
  const { batch, kit } = ctx;
  batch.group = `f${floor}`;
  const mat = kit.floor(st.style === 'marble' ? { kind: 'marble', color: st.color } : st.style === 'wood' ? { kind: 'wood', color: st.color } : st.style === 'concrete' ? { kind: 'concrete', color: st.color } : { kind: 'stone', color: st.color });
  const yaw = Math.atan2(st.dir[0], st.dir[1]);
  const lo = Math.min(st.baseY, st.topY);
  if (st.kind === 'ramp') {
    const a = new THREE.Vector3(st.start[0], st.baseY - 0.1, st.start[1]), b = new THREE.Vector3(st.start[0] + st.dir[0] * st.length, st.topY - 0.1, st.start[1] + st.dir[1] * st.length);
    const d = b.clone().sub(a), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().normalize());
    batch.add(mat.key, boxGeo(st.width, 0.2, d.length()), { m: new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), uvScale: mat.size, ao: null });
  } else {
    const run = st.length / st.steps;
    for (let i = 0; i < st.steps; i++) {
      const h = st.baseY + ((st.topY - st.baseY) * (i + 1)) / st.steps, u = (i + 0.5) * run;
      const y0 = Math.max(lo, h - 0.6), sy = h - y0;
      batch.add(mat.key, boxGeo(st.width, sy, run + 0.02), { m: new THREE.Matrix4().makeRotationY(yaw).setPosition(st.start[0] + st.dir[0] * u, y0 + sy / 2, st.start[1] + st.dir[1] * u), uvScale: mat.size, ao: null, color: i % 2 ? '#f2f2f2' : '#e6e6e6' });
      batch.add(kit.plain(), boxGeo(st.width, 0.025, 0.05), { m: new THREE.Matrix4().makeRotationY(yaw).setPosition(st.start[0] + st.dir[0] * (u - run / 2 + 0.02), h - 0.01, st.start[1] + st.dir[1] * (u - run / 2 + 0.02)), color: '#6d6252', ao: null });
    }
    // soffit under the flight
    const a = new THREE.Vector3(st.start[0], st.baseY - 0.55, st.start[1]), b = new THREE.Vector3(st.start[0] + st.dir[0] * st.length, st.topY - 0.55, st.start[1] + st.dir[1] * st.length);
    if (Math.abs(st.topY - st.baseY) > 1.2) batch.beam(kit.plain(), a, b, st.width, 0.12, '#cfc5b2');
  }
  const nx = -st.dir[1], nz = st.dir[0], hw = st.width / 2 + 0.1;
  const sides = st.rails === 'both' ? [1, -1] : st.rails === 'left' ? [1] : st.rails === 'right' ? [-1] : [];
  for (const sg of sides) {
    const a = new THREE.Vector3(st.start[0] + nx * hw * sg, st.baseY, st.start[1] + nz * hw * sg);
    const b = new THREE.Vector3(st.start[0] + st.dir[0] * st.length + nx * hw * sg, st.topY, st.start[1] + st.dir[1] * st.length + nz * hw * sg);
    balustrade(ctx, a, b, 1.0, st.balustrade, st.style === 'wood' ? '#6b4528' : '#d9cdb4');
    // stringer
    batch.beam(kit.plain(), a.clone().add(new THREE.Vector3(0, -0.25, 0)), b.clone().add(new THREE.Vector3(0, -0.25, 0)), 0.2, 0.55, st.style === 'wood' ? '#5b3a22' : '#c9bda4');
  }
}

// ================================================================== openings
/** Glass pane filling a hole (wall-local matrix M, pane at its z = 0). */
function glassPane(ctx: ShellCtx, h: Hole, M: THREE.Matrix4, glass: 'clear' | 'leaded' | 'stained', palette: string[] | undefined): void {
  const pal = palette ?? ['#8a2a2a', '#2a4f8a', '#c9a640', '#2f6b3f', '#6b3f7a', '#d9d4c4'];
  const key = ctx.kit.painted(`glass:${glass}:${pal.join(',')}`, PAINT.glass(glass, pal), 256, { unlit: true, side: THREE.DoubleSide });
  const shape = new THREE.Shape(holeOutline(h));
  const g = new THREE.ShapeGeometry(shape, 6);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute, w = h.s1 - h.s0, hh = h.top - h.bottom;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - h.s0) / w, (uv.getY(i) - h.bottom) / hh);
  ctx.batch.add(key, g, { m: M, color: glass === 'stained' ? '#ffffff' : '#e8eef2', ao: null });
}

export function buildOpenings(ctx: ShellCtx): void {
  const { L, batch, kit } = ctx;
  const ops = new Map<string, OpeningRec>(L.openings.map((o) => [o.id, o]));
  const shaftKey = ctx.q.shafts ? kit.additive(kit.tex('shaft', () => { const c = document.createElement('canvas'); c.width = c.height = 128; PAINT.shaft(c.getContext('2d')!, 128, () => 0.5); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }), 'shaft') : null;
  for (const s of L.spaces) {
    batch.group = `f${s.floor}`;
    for (const c of s.cuts) {
      if (s.edges[c.edge] !== 'wall') continue;
      const a = s.pts[c.edge], b = s.pts[(c.edge + 1) % s.pts.length], M = edgeMatrix(a, b, s.y);
      const h = holeOf(c), op = ops.get(c.opening);
      const len = edgeLen(a, b);
      h.s0 = Math.max(0.02, h.s0); h.s1 = Math.min(len - 0.02, h.s1);
      if (h.top > s.height - 0.08) { h.top = s.height - 0.08; h.shape = 'flat'; }
      if (h.s1 - h.s0 < 0.1) continue;
      if (c.kind === 'window') {
        glassPane(ctx, h, M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, s.wallT * 0.4)), op?.glass ?? 'clear', op?.palette);
        batch.add(kit.plain(), boxGeo(h.s1 - h.s0 + 0.2, 0.08, 0.22), { m: M.clone().multiply(new THREE.Matrix4().makeTranslation((h.s0 + h.s1) / 2, h.bottom - 0.04, s.wallT + 0.06)), color: '#d9cfbb', ao: null });
        const w = h.s1 - h.s0, hh = h.top - h.bottom;
        const mid = new THREE.Vector3((h.s0 + h.s1) / 2, (h.bottom + h.top) / 2, s.wallT).applyMatrix4(M);
        const nrm = new THREE.Vector3(0, 0, 1).transformDirection(M);
        ctx.lights.push({ x: mid.x + nrm.x * 1.5, y: mid.y - 0.5, z: mid.z + nrm.z * 1.5, color: '#dfe8ff', intensity: 6 + w * hh * 1.5, range: 7 + hh, kind: 'cool' });
        if (shaftKey && op?.shaft) lightShaft(ctx, shaftKey, M, h, s.wallT, Math.min(9, s.height * 1.1 + 2));
        continue;
      }
      if (c.opening.startsWith('stair') || c.opening.startsWith('ramp')) continue;
      const frameCol = op?.frame ?? shade(typeof s.wallMat === 'string' ? '#d8ccb4' : s.wallMat.color ?? '#d8ccb4', 0.82);
      const inner = M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, s.wallT));
      batch.add(kit.plain(), frameGeo(h, 0.14, 0.05), { m: inner, color: frameCol, ao: null });
      if (c.opening.startsWith('entrance')) {
        // closed street doors with glazing, set in the middle of the wall
        const w = h.s1 - h.s0, sp = Math.min(springOf(h), h.top), mid = M.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, s.wallT / 2));
        for (const k of [0, 1]) {
          const x0 = h.s0 + (k * w) / 2;
          batch.add(kit.plain(), boxGeo(w / 2 - 0.03, sp - 0.02, 0.07), { m: mid.clone().multiply(new THREE.Matrix4().makeTranslation(x0 + w / 4, sp / 2, 0)), color: '#4a3220', ao: null });
          batch.add(kit.glow(), boxGeo(w / 2 - 0.4, sp * 0.55, 0.08), { m: mid.clone().multiply(new THREE.Matrix4().makeTranslation(x0 + w / 4, sp * 0.6, 0)), color: '#cfe0ea', ao: null });
        }
        if (h.top > sp + 0.05) glassPane(ctx, { ...h, bottom: sp }, mid, 'leaded', undefined);
      } else if (op?.leaves && s.id === op.spaces[0]) {
        const w = h.s1 - h.s0, sp = Math.min(springOf(h), h.top) - 0.05, col = typeof op.leaves === 'string' ? op.leaves : '#5a3a22';
        for (const [x, sg] of [[h.s0, 1], [h.s1, -1]] as const) batch.add(kit.plain(), boxGeo(0.06, sp, w / 2), { m: inner.clone().multiply(new THREE.Matrix4().makeTranslation(x + sg * 0.05, sp / 2, w / 4 + 0.02)), color: col, ao: null });
      }
    }
  }
}

function lightShaft(ctx: ShellCtx, key: string, M: THREE.Matrix4, h: Hole, wallT: number, len: number): void {
  // prism from the window opening, inwards and down (sun from the window side)
  const d = new THREE.Vector3(0.25, -0.75, 1).normalize().multiplyScalar(len);
  const c = [[h.s0, h.bottom], [h.s1, h.bottom], [h.s1, springOf(h)], [h.s0, springOf(h)]].map(([x, y]) => new THREE.Vector3(x, y, wallT));
  const P: number[] = [], U: number[] = [];
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4], a2 = a.clone().add(d), b2 = b.clone().add(d);
    for (const [p, uv] of [[a, [0, 0]], [b, [1, 0]], [b2, [1, 1]], [a, [0, 0]], [b2, [1, 1]], [a2, [0, 1]]] as [THREE.Vector3, number[]][]) { P.push(p.x, p.y, p.z); U.push(uv[0], 1 - uv[1]); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.computeVertexNormals();
  ctx.batch.add(key, g, { m: M, color: '#5a5548', ao: null });
}

/** Floor of a space at (x, z) — for parts that sit on tiers. */
export const floorAt = (s: SpaceRec, x: number, z: number): number => spaceHeightAt(s, x, z);
