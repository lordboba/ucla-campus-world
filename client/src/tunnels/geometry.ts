// Pure mesh builders (plain arrays, no three.js): tunnel shells swept through the layout's stations, node boxes,
// chamber rooms, end-cap features (doors, stair wells, hatches, daylight portals, dead-end decorations), pipes,
// pedestals and small floor details. Lighting from the static lamps is baked per vertex (`bake` attribute).
//
// Four buffers per cluster:
//   walls  - walls + ceilings      (textured, uv in metres / TILE)
//   floor  - floors + stair treads (textured, planar uv)
//   detail - untextured vertex-coloured props
//   glow   - unlit emissive surfaces (daylight, hatch slits, door windows); colour = emitted light
//   water  - puddles (unlit, transparent); colour already includes the reflected lamp light

import { hashString } from '../core/math.ts';
import type { XZ } from '../../../shared/types.ts';
import { bakeLight, DAYLIGHT, denseStations, PIPE_COLORS, type ChamberProp, type Lamp, type PipeRun, type RGB, type TunnelDecor } from './decor.ts';
import type { LaidNode, LaidSegment, TunnelLayout, Wall } from './layout.ts';
import { profileWalls } from './profile.ts';

export const TILE = 2.4;
const SHELL_STEP = 2.0;

export class MeshBuf {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; col: number[] = []; bake: number[] = []; idx: number[] = [];
  get count(): number { return this.pos.length / 3; }

  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, v = 0, r = 1, g = 1, b = 1): number {
    this.pos.push(x, y, z); this.nrm.push(nx, ny, nz); this.uv.push(u, v); this.col.push(r, g, b); this.bake.push(0, 0, 0);
    return this.pos.length / 3 - 1;
  }

  /** Triangle wound so that its face normal agrees with vertex a's normal. */
  tri(a: number, b: number, c: number): void {
    const p = this.pos, n = this.nrm;
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * fx + fy * fy + fz * fz < 1e-13) return; // zero-area sliver (e.g. the crown of a tympanum)
    if (fx * n[a * 3] + fy * n[a * 3 + 1] + fz * n[a * 3 + 2] >= 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }

  /** Quad a-b-c-d (perimeter order). */
  quad(a: number, b: number, c: number, d: number): void { this.tri(a, b, c); this.tri(a, c, d); }

  /** Flat quad from four corners sharing one normal. */
  flat(p0: number[], p1: number[], p2: number[], p3: number[], n: number[], c: RGB, uv?: number[]): void {
    const u = uv ?? [0, 0, 1, 0, 1, 1, 0, 1];
    const a = this.v(p0[0], p0[1], p0[2], n[0], n[1], n[2], u[0], u[1], c[0], c[1], c[2]);
    const b = this.v(p1[0], p1[1], p1[2], n[0], n[1], n[2], u[2], u[3], c[0], c[1], c[2]);
    const cc = this.v(p2[0], p2[1], p2[2], n[0], n[1], n[2], u[4], u[5], c[0], c[1], c[2]);
    const d = this.v(p3[0], p3[1], p3[2], n[0], n[1], n[2], u[6], u[7], c[0], c[1], c[2]);
    this.quad(a, b, cc, d);
  }

  /** Bake lamp light into vertices [from, count). */
  bakeRange(from: number, lamps: readonly Lamp[]): void {
    const p = this.pos, n = this.nrm;
    for (let i = from, e = this.count; i < e; i++) bakeLight(lamps, p[i * 3], p[i * 3 + 1], p[i * 3 + 2], n[i * 3], n[i * 3 + 1], n[i * 3 + 2], this.bake, i * 3);
  }
}

export interface MeshData {
  positions: Float32Array; normals: Float32Array; uvs: Float32Array; colors: Float32Array; bake: Float32Array;
  indices: Uint32Array;
}

export function toMeshData(b: MeshBuf): MeshData {
  return {
    positions: new Float32Array(b.pos), normals: new Float32Array(b.nrm), uvs: new Float32Array(b.uv),
    colors: new Float32Array(b.col), bake: new Float32Array(b.bake), indices: new Uint32Array(b.idx),
  };
}

export interface ShellBufs { walls: MeshBuf; floor: MeshBuf; detail: MeshBuf; glow: MeshBuf; water: MeshBuf; }
export function newShellBufs(): ShellBufs { return { walls: new MeshBuf(), floor: new MeshBuf(), detail: new MeshBuf(), glow: new MeshBuf(), water: new MeshBuf() }; }

const WALL_C: RGB = [1, 1, 1], WALL_LOW: RGB = [0.62, 0.6, 0.56], CEIL_C: RGB = [0.8, 0.8, 0.8], FLOOR_C: RGB = [1, 1, 1];

// ------------------------------------------------------------------------------------------------ primitives

/** Oriented box. (ax, az) = unit horizontal axis; hl / hh / hd = half sizes along it, up, and across. */
export function obox(buf: MeshBuf, cx: number, cy: number, cz: number, ax: number, az: number, hl: number, hh: number, hd: number, c: RGB): void {
  const bx = -az, bz = ax; // across axis
  const corner = (sl: number, sh: number, sd: number): number[] => [cx + ax * hl * sl + bx * hd * sd, cy + hh * sh, cz + az * hl * sl + bz * hd * sd];
  buf.flat(corner(1, -1, -1), corner(1, -1, 1), corner(1, 1, 1), corner(1, 1, -1), [ax, 0, az], c);
  buf.flat(corner(-1, -1, -1), corner(-1, -1, 1), corner(-1, 1, 1), corner(-1, 1, -1), [-ax, 0, -az], c);
  buf.flat(corner(-1, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(-1, 1, 1), [bx, 0, bz], c);
  buf.flat(corner(-1, -1, -1), corner(1, -1, -1), corner(1, 1, -1), corner(-1, 1, -1), [-bx, 0, -bz], c);
  buf.flat(corner(-1, 1, -1), corner(1, 1, -1), corner(1, 1, 1), corner(-1, 1, 1), [0, 1, 0], c);
  buf.flat(corner(-1, -1, -1), corner(1, -1, -1), corner(1, -1, 1), corner(-1, -1, 1), [0, -1, 0], c);
}

/** Tube through a 3D polyline (flat xyz triples) with joints mitred in plan. */
export function tube(buf: MeshBuf, pts: readonly number[], radius: number, sides: number, c: RGB, capStart: boolean, capEnd: boolean): void {
  const n = pts.length / 3;
  if (n < 2) return;
  let prevRing = -1;
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
    let tx = pts[i1 * 3] - pts[i0 * 3], ty = pts[i1 * 3 + 1] - pts[i0 * 3 + 1], tz = pts[i1 * 3 + 2] - pts[i0 * 3 + 2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    // side = up x tangent (horizontal), up2 = tangent x side
    let sx = tz, sz = -tx;
    const sl = Math.hypot(sx, sz);
    if (sl < 1e-4) { sx = 1; sz = 0; } else { sx /= sl; sz /= sl; }
    const ux = ty * sz - tz * 0, uy = tz * sx - tx * sz, uz = tx * 0 - ty * sx;
    // mitre: widen sideways at plan bends
    let scale = 1;
    if (i > 0 && i < n - 1) {
      let ex = pts[i * 3] - pts[i0 * 3], ez = pts[i * 3 + 2] - pts[i0 * 3 + 2];
      const el = Math.hypot(ex, ez) || 1; ex /= el; ez /= el;
      const hl = Math.hypot(tx, tz) || 1;
      scale = 1 / Math.max(0.5, (ex * tx + ez * tz) / hl);
    }
    const ring = buf.count;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const nx = sx * ca + ux * sa, ny = uy * sa, nz = sz * ca + uz * sa;
      buf.v(pts[i * 3] + (sx * ca * scale + ux * sa) * radius, pts[i * 3 + 1] + uy * sa * radius, pts[i * 3 + 2] + (sz * ca * scale + uz * sa) * radius, nx, ny, nz, 0, 0, c[0], c[1], c[2]);
    }
    if (prevRing >= 0) {
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides;
        buf.quad(prevRing + k, prevRing + k1, ring + k1, ring + k);
      }
    }
    if ((i === 0 && capStart) || (i === n - 1 && capEnd)) {
      const s = i === 0 ? -1 : 1;
      const centre = buf.v(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], tx * s, ty * s, tz * s, 0, 0, c[0] * 0.6, c[1] * 0.6, c[2] * 0.6);
      const capRing = buf.count;
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        buf.v(pts[i * 3] + (sx * ca + ux * sa) * radius, pts[i * 3 + 1] + uy * sa * radius, pts[i * 3 + 2] + (sz * ca + uz * sa) * radius, tx * s, ty * s, tz * s, 0, 0, c[0] * 0.6, c[1] * 0.6, c[2] * 0.6);
      }
      for (let k = 0; k < sides; k++) buf.tri(centre, capRing + k, capRing + ((k + 1) % sides));
    }
    prevRing = ring;
  }
}

/** Ear clipping for a simple polygon (either winding). Returns index triples into the ring. */
export function triangulate(ring: readonly XZ[]): number[] {
  const n = ring.length;
  if (n < 3) return [];
  let area = 0;
  for (let i = 0; i < n; i++) { const p = ring[i], q = ring[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) idx.push(area >= 0 ? i : n - 1 - i);
  const out: number[] = [];
  const cross = (a: XZ, b: XZ, c: XZ): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 1000) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
      const a = ring[ia], b = ring[ib], c = ring[ic];
      if (cross(a, b, c) <= 1e-9) continue;
      let ear = true;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        const p = ring[j];
        if (cross(a, b, p) >= -1e-9 && cross(b, c, p) >= -1e-9 && cross(c, a, p) >= -1e-9) { ear = false; break; }
      }
      if (!ear) continue;
      out.push(ia, ib, ic); idx.splice(i, 1); clipped = true; break;
    }
    if (!clipped) { idx.splice(0, 1); } // degenerate (collinear) vertex: drop it
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

// ------------------------------------------------------------------------------------------------ segments

/** Shell (walls, vault / ceiling, floor or stair treads) of one segment. */
export function buildSegmentShell(seg: LaidSegment, out: ShellBufs): void {
  const dense = denseStations(seg, SHELL_STEP);
  const strips = profileWalls(seg.halfW, seg.height, seg.vaulted);
  const drop = seg.stairs ? 0.32 : 0;
  let perim = 0;
  for (let si = 0; si < strips.length; si++) {
    const strip = strips[si];
    const rows: number[] = [];
    const isCeil = !seg.vaulted && si === 1;
    for (const st of dense) {
      const ll = Math.hypot(st.lx, st.lz) || 1, ux = st.lx / ll, uz = st.lz / ll;
      let d = perim;
      rows.push(out.walls.count);
      for (let k = 0; k < strip.length; k++) {
        const p = strip[k];
        if (k > 0) d += Math.hypot(p.u - strip[k - 1].u, p.v - strip[k - 1].v);
        const low = p.v === 0;
        const v = low ? -drop : p.v;
        const c = isCeil || (seg.vaulted && si === 1) ? CEIL_C : low ? WALL_LOW : WALL_C;
        out.walls.v(st.x + st.lx * p.u, st.y + v, st.z + st.lz * p.u, ux * p.nu, p.nv, uz * p.nu, st.s / TILE, d / TILE, c[0], c[1], c[2]);
      }
    }
    for (let k = 0; k < strip.length; k++) if (k > 0) perim += Math.hypot(strip[k].u - strip[k - 1].u, strip[k].v - strip[k - 1].v);
    for (let j = 0; j + 1 < dense.length; j++) {
      for (let k = 0; k + 1 < strip.length; k++) out.walls.quad(rows[j] + k, rows[j + 1] + k, rows[j + 1] + k + 1, rows[j] + k + 1);
    }
  }
  // floor: per original span (flat / ramp / stair flight)
  const st = seg.stations, h = seg.halfW, f = out.floor;
  for (let i = 0; i + 1 < st.length; i++) {
    const a = st[i], b = st[i + 1];
    const at = (t: number, side: number): number[] => {
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, lx = a.lx + (b.lx - a.lx) * t, lz = a.lz + (b.lz - a.lz) * t;
      return [x + lx * h * side, a.y + (b.y - a.y) * t, z + lz * h * side];
    };
    const dy = b.y - a.y;
    if (seg.stairs && Math.abs(dy) > 1e-6) {
      const steps = Math.max(1, Math.round(Math.abs(dy) / 0.18));
      const d = seg.spanDir[i];
      const rn = dy > 0 ? [-d[0], 0, -d[1]] : [d[0], 0, d[1]];
      let prevY = a.y;
      for (let k = 0; k < steps; k++) {
        const t0 = k / steps, t1 = (k + 1) / steps, y = a.y + dy * ((k + 0.5) / steps);
        const p0 = at(t0, 1), p1 = at(t1, 1), p2 = at(t1, -1), p3 = at(t0, -1);
        // riser at t0
        f.flat([p0[0], prevY, p0[2]], [p3[0], prevY, p3[2]], [p3[0], y, p3[2]], [p0[0], y, p0[2]], rn, [0.7, 0.7, 0.7], [0, 0, 1, 0, 1, 0.1, 0, 0.1]);
        f.flat([p0[0], y, p0[2]], [p1[0], y, p1[2]], [p2[0], y, p2[2]], [p3[0], y, p3[2]], [0, 1, 0], FLOOR_C,
          [p0[0] / TILE, p0[2] / TILE, p1[0] / TILE, p1[2] / TILE, p2[0] / TILE, p2[2] / TILE, p3[0] / TILE, p3[2] / TILE]);
        prevY = y;
      }
      const e0 = at(1, 1), e1 = at(1, -1);
      f.flat([e0[0], prevY, e0[2]], [e1[0], prevY, e1[2]], [e1[0], b.y, e1[2]], [e0[0], b.y, e0[2]], rn, [0.7, 0.7, 0.7]);
    } else {
      const n = Math.max(1, Math.ceil((b.s - a.s) / SHELL_STEP));
      for (let k = 0; k < n; k++) {
        const p0 = at(k / n, 1), p1 = at((k + 1) / n, 1), p2 = at((k + 1) / n, -1), p3 = at(k / n, -1);
        f.flat(p0, p1, p2, p3, [0, 1, 0], FLOOR_C, [p0[0] / TILE, p0[2] / TILE, p1[0] / TILE, p1[2] / TILE, p2[0] / TILE, p2[2] / TILE, p3[0] / TILE, p3[2] / TILE]);
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------ nodes

interface Frame { ox: number; oz: number; ex: number; ez: number; nx: number; nz: number; y: number; len: number; h: number; }

function frameOf(w: Wall): Frame {
  const len = Math.hypot(w.bx - w.ax, w.bz - w.az) || 1;
  return { ox: w.ax, oz: w.az, ex: (w.bx - w.ax) / len, ez: (w.bz - w.az) / len, nx: w.nx, nz: w.nz, y: w.ay, len, h: w.h };
}
/** u along the wall, v up, d outward (negative = into the tunnel). */
function fp(f: Frame, u: number, v: number, d: number): number[] { return [f.ox + f.ex * u + f.nx * d, f.y + v, f.oz + f.ez * u + f.nz * d]; }

/** Vertical wall rectangle [u0,u1] x [v0,v1] at depth d, facing into the tunnel, subdivided for baked light. */
function wallRect(buf: MeshBuf, f: Frame, u0: number, u1: number, v0: number, v1: number, d = 0, c: RGB = WALL_C, grime = true): void {
  if (u1 - u0 < 1e-4 || v1 - v0 < 1e-4) return;
  const nu = Math.max(1, Math.ceil((u1 - u0) / SHELL_STEP)), nv = v1 - v0 > 3.2 ? 2 : 1;
  const base = buf.count;
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = u0 + ((u1 - u0) * i) / nu, v = v0 + ((v1 - v0) * j) / nv;
      const p = fp(f, u, v, d);
      const cc = grime && v < 0.01 ? WALL_LOW : c;
      buf.v(p[0], p[1], p[2], -f.nx, 0, -f.nz, u / TILE, v / TILE, cc[0], cc[1], cc[2]);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = base + j * (nu + 1) + i;
    buf.quad(a, a + 1, a + nu + 2, a + nu + 1);
  }
}

function detailBoxF(buf: MeshBuf, f: Frame, u: number, v: number, d: number, hu: number, hv: number, hd: number, c: RGB): void {
  const p = fp(f, u, v, d);
  obox(buf, p[0], p[1], p[2], f.ex, f.ez, hu, hv, hd, c);
}

function ladder(buf: MeshBuf, f: Frame, u: number, top: number): void {
  const c: RGB = [0.72, 0.58, 0.1];
  detailBoxF(buf, f, u - 0.21, top / 2, -0.13, 0.022, top / 2, 0.022, c);
  detailBoxF(buf, f, u + 0.21, top / 2, -0.13, 0.022, top / 2, 0.022, c);
  for (let v = 0.3; v < top - 0.1; v += 0.3) detailBoxF(buf, f, u, v, -0.13, 0.21, 0.014, 0.014, c);
  for (const v of [0.6, top - 0.5]) for (const s of [-1, 1]) detailBoxF(buf, f, u + 0.21 * s, v, -0.065, 0.015, 0.015, 0.065, c);
}

function buildFeature(n: LaidNode, w: Wall, out: ShellBufs): void {
  const ft = w.feature!, f = frameOf(w);
  const u0 = ft.u - ft.width / 2, u1 = ft.u + ft.width / 2, fh = ft.height;
  const { walls, floor, detail, glow } = out;
  const steel: RGB = [0.17, 0.18, 0.19];
  const inN = [-f.nx, 0, -f.nz];
  if (ft.open) {
    // jambs + soffit of the opening
    const D = ft.kind === 'portal' ? 0.5 : 0.3;
    walls.flat(fp(f, u0, 0, 0), fp(f, u0, 0, D), fp(f, u0, fh, D), fp(f, u0, fh, 0), [f.ex, 0, f.ez], WALL_C, [0, 0, D / TILE, 0, D / TILE, fh / TILE, 0, fh / TILE]);
    walls.flat(fp(f, u1, 0, 0), fp(f, u1, 0, D), fp(f, u1, fh, D), fp(f, u1, fh, 0), [-f.ex, 0, -f.ez], WALL_C, [0, 0, D / TILE, 0, D / TILE, fh / TILE, 0, fh / TILE]);
    walls.flat(fp(f, u0, fh, 0), fp(f, u1, fh, 0), fp(f, u1, fh, D), fp(f, u0, fh, D), [0, -1, 0], CEIL_C);
    if (ft.kind === 'portal') {
      floor.flat(fp(f, u0, 0, 0), fp(f, u1, 0, 0), fp(f, u1, 0, D), fp(f, u0, 0, D), [0, 1, 0], FLOOR_C);
      // daylight: hazy ground, bright horizon, blue sky (kept below 1 so it does not clip to plain white)
      const rows: [number, RGB][] = [[0, [0.5, 0.55, 0.47]], [0.34, [0.86, 0.88, 0.8]], [0.5, [1, 0.99, 0.93]], [1, [0.56, 0.76, 0.98]]];
      const base = glow.count;
      for (const [t, c] of rows) {
        const l = fp(f, u0, fh * t, D), r = fp(f, u1, fh * t, D);
        glow.v(l[0], l[1], l[2], inN[0], 0, inN[2], 0, t, c[0], c[1], c[2]);
        glow.v(r[0], r[1], r[2], inN[0], 0, inN[2], 1, t, c[0], c[1], c[2]);
      }
      for (let k = 0; k + 1 < rows.length; k++) glow.quad(base + k * 2, base + k * 2 + 1, base + k * 2 + 3, base + k * 2 + 2);
      // a few bollards in silhouette so the opening reads as "outside", not as a light panel
      const nb = Math.max(2, Math.round(ft.width / 1.6));
      for (let k = 0; k < nb; k++) detailBoxF(detail, f, u0 + ((k + 0.5) * ft.width) / nb, 0.45, D - 0.12, 0.07, 0.45, 0.07, [0.05, 0.05, 0.05]);
    } else {
      // stair well: a flight rising away from the tunnel towards daylight
      const steps = 12, rise = 0.19, run = 0.27, depth = steps * run, top = steps * rise;
      for (let k = 0; k < steps; k++) {
        const d0 = D + k * run, d1 = D + (k + 1) * run, v0 = k * rise, v1 = (k + 1) * rise;
        floor.flat(fp(f, u0, v0, d0), fp(f, u1, v0, d0), fp(f, u1, v1, d0), fp(f, u0, v1, d0), inN, [0.7, 0.7, 0.7], [0, 0, 1, 0, 1, 0.1, 0, 0.1]);
        floor.flat(fp(f, u0, v1, d0), fp(f, u1, v1, d0), fp(f, u1, v1, d1), fp(f, u0, v1, d1), [0, 1, 0], FLOOR_C, [0, 0, ft.width / TILE, 0, ft.width / TILE, run / TILE, 0, run / TILE]);
      }
      floor.flat(fp(f, u0, 0, 0), fp(f, u1, 0, 0), fp(f, u1, 0, D), fp(f, u0, 0, D), [0, 1, 0], FLOOR_C);
      const e = D + depth;
      walls.flat(fp(f, u0, 0, D), fp(f, u0, top, e), fp(f, u0, top + fh, e), fp(f, u0, fh, D), [f.ex, 0, f.ez], WALL_C, [0, 0, depth / TILE, 0, depth / TILE, fh / TILE, 0, fh / TILE]);
      walls.flat(fp(f, u1, 0, D), fp(f, u1, top, e), fp(f, u1, top + fh, e), fp(f, u1, fh, D), [-f.ex, 0, -f.ez], WALL_C, [0, 0, depth / TILE, 0, depth / TILE, fh / TILE, 0, fh / TILE]);
      const sl = Math.hypot(depth, top);
      walls.flat(fp(f, u0, fh, D), fp(f, u1, fh, D), fp(f, u1, top + fh, e), fp(f, u0, top + fh, e), [f.nx * top / sl, -depth / sl, f.nz * top / sl], CEIL_C);
      const hi: RGB = [DAYLIGHT[0] * 1.9, DAYLIGHT[1] * 1.9, DAYLIGHT[2] * 1.9], lo: RGB = [0.5, 0.56, 0.6];
      const a = glow.v(...(fp(f, u0, top, e) as [number, number, number]), inN[0], 0, inN[2], 0, 0, lo[0], lo[1], lo[2]);
      const b = glow.v(...(fp(f, u1, top, e) as [number, number, number]), inN[0], 0, inN[2], 1, 0, lo[0], lo[1], lo[2]);
      const c = glow.v(...(fp(f, u1, top + fh, e) as [number, number, number]), inN[0], 0, inN[2], 1, 1, hi[0], hi[1], hi[2]);
      const d = glow.v(...(fp(f, u0, top + fh, e) as [number, number, number]), inN[0], 0, inN[2], 0, 1, hi[0], hi[1], hi[2]);
      glow.quad(a, b, c, d);
      // handrails
      for (const u of [u0 + 0.06, u1 - 0.06]) tube(detail, [...fp(f, u, 0.95, D), ...fp(f, u, 0.95 + top, e)], 0.025, 5, [0.72, 0.58, 0.1], true, true);
    }
    return;
  }
  const seed = hashString(n.node.id);
  switch (ft.kind) {
    case 'door': {
      const leaf: RGB = [0.13, 0.25, 0.2];
      detailBoxF(detail, f, ft.u, fh / 2, -0.035, ft.width / 2, fh / 2, 0.035, leaf);
      detailBoxF(detail, f, u0 - 0.04, fh / 2, -0.05, 0.045, fh / 2 + 0.04, 0.05, steel);
      detailBoxF(detail, f, u1 + 0.04, fh / 2, -0.05, 0.045, fh / 2 + 0.04, 0.05, steel);
      detailBoxF(detail, f, ft.u, fh + 0.04, -0.05, ft.width / 2 + 0.085, 0.045, 0.05, steel);
      detailBoxF(detail, f, ft.u, 0.14, -0.075, ft.width / 2 - 0.05, 0.12, 0.008, [0.35, 0.36, 0.36]);
      detailBoxF(detail, f, u1 - 0.12, 1.02, -0.1, 0.03, 0.09, 0.03, [0.6, 0.6, 0.58]);
      const g: RGB = [1.5, 1.25, 0.8];
      glow.flat(fp(f, ft.u - 0.14, 1.42, -0.074), fp(f, ft.u + 0.14, 1.42, -0.074), fp(f, ft.u + 0.14, 1.86, -0.074), fp(f, ft.u - 0.14, 1.86, -0.074), inN, g);
      break;
    }
    case 'hatch':
    case 'ladder': {
      ladder(detail, f, ft.u, w.h);
      const p = fp(f, ft.u, w.h - 0.035, -0.5);
      obox(detail, p[0], p[1], p[2], f.ex, f.ez, 0.44, 0.035, 0.44, [0.12, 0.13, 0.14]);
      if (ft.kind === 'hatch') {
        const g: RGB = [DAYLIGHT[0] * 2, DAYLIGHT[1] * 2, DAYLIGHT[2] * 2], v = w.h - 0.075;
        for (const [du, dd, hu, hd] of [[0, -0.47, 0.5, 0.025], [0, 0.47, 0.5, 0.025], [-0.47, 0, 0.025, 0.5], [0.47, 0, 0.025, 0.5]]) {
          glow.flat(fp(f, ft.u + du - hu, v, -0.5 + dd - hd), fp(f, ft.u + du + hu, v, -0.5 + dd - hd), fp(f, ft.u + du + hu, v, -0.5 + dd + hd), fp(f, ft.u + du - hu, v, -0.5 + dd + hd), [0, -1, 0], g);
        }
      }
      break;
    }
    case 'arch': {
      const R = ft.width / 2, rowH = 0.1, brickW = 0.24, gap = 0.012;
      for (let r = 0; r * rowH < fh - 0.01; r++) {
        const vm = (r + 0.5) * rowH;
        const half = vm < fh - R ? R : Math.sqrt(Math.max(0, R * R - (vm - (fh - R)) ** 2));
        if (half < 0.08) continue;
        const off = r % 2 ? brickW / 2 : 0;
        for (let k = Math.floor((-half - off) / brickW); k * brickW + off < half; k++) {
          const a = Math.max(-half, k * brickW + off) + gap, b = Math.min(half, (k + 1) * brickW + off) - gap;
          if (b - a < 0.03) continue;
          const j = (hashString(`${seed}|${r}|${k}`) % 1000) / 1000;
          const c: RGB = [0.34 + j * 0.16, 0.15 + j * 0.06, 0.11 + j * 0.04];
          detail.flat(fp(f, ft.u + a, r * rowH + gap, -0.03), fp(f, ft.u + b, r * rowH + gap, -0.03), fp(f, ft.u + b, (r + 1) * rowH - gap, -0.03), fp(f, ft.u + a, (r + 1) * rowH - gap, -0.03), inN, c);
        }
      }
      // mortar backing so the wall behind does not show through as bright stripes
      detail.flat(fp(f, u0, 0, -0.022), fp(f, u1, 0, -0.022), fp(f, u1, fh - R, -0.022), fp(f, u0, fh - R, -0.022), inN, [0.2, 0.19, 0.18]);
      break;
    }
    case 'grate': {
      detail.flat(fp(f, u0, 0.25, -0.012), fp(f, u1, 0.25, -0.012), fp(f, u1, fh - 0.3, -0.012), fp(f, u0, fh - 0.3, -0.012), inN, [0.012, 0.014, 0.016]);
      const mid = (0.25 + fh - 0.3) / 2, hv = (fh - 0.55) / 2;
      for (let u = u0 + 0.07; u < u1; u += 0.14) detailBoxF(detail, f, u, mid, -0.05, 0.014, hv, 0.014, steel);
      for (const v of [0.25, mid, fh - 0.3]) detailBoxF(detail, f, ft.u, v, -0.05, ft.width / 2 + 0.03, 0.025, 0.025, steel);
      break;
    }
    case 'bulkhead': {
      const plate: RGB = [0.27, 0.29, 0.3], rust: RGB = [0.42, 0.2, 0.1];
      detailBoxF(detail, f, ft.u, fh / 2, -0.04, ft.width / 2, fh / 2, 0.04, plate);
      for (let v = 0.12; v < fh; v += 0.24) for (const s of [-1, 1]) detailBoxF(detail, f, ft.u + s * (ft.width / 2 - 0.07), v, -0.09, 0.022, 0.022, 0.012, [0.4, 0.41, 0.42]);
      for (let u = u0 + 0.19; u < u1 - 0.1; u += 0.24) for (const v of [0.07, fh - 0.07]) detailBoxF(detail, f, u, v, -0.09, 0.022, 0.022, 0.012, [0.4, 0.41, 0.42]);
      const cv = 1.15, wr = 0.26;
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        detailBoxF(detail, f, ft.u + Math.cos(a) * wr, cv + Math.sin(a) * wr, -0.2, 0.05, 0.05, 0.022, rust);
      }
      detailBoxF(detail, f, ft.u, cv, -0.2, wr, 0.02, 0.018, rust);
      detailBoxF(detail, f, ft.u, cv, -0.2, 0.02, wr, 0.018, rust);
      detailBoxF(detail, f, ft.u, cv, -0.13, 0.04, 0.04, 0.07, steel);
      break;
    }
    case 'rubble': {
      for (let k = 0; k < 22; k++) {
        const r = (s: string): number => (hashString(`${seed}|${k}|${s}`) % 10000) / 10000;
        const d = -r('d') * 1.7, u = u0 - 0.2 + r('u') * (ft.width + 0.4);
        const hmax = 1.25 * (1 + d / 1.7) + 0.08;
        const size = 0.12 + r('s') * 0.28;
        const v = Math.max(size * 0.5, r('v') * hmax);
        const p = fp(f, Math.min(f.len - size, Math.max(size, u)), v, d - size);
        const a = r('a') * Math.PI, g = 0.3 + r('c') * 0.25;
        obox(detail, p[0], p[1], p[2], Math.cos(a), Math.sin(a), size, size * (0.5 + r('h') * 0.5), size * (0.6 + r('w') * 0.5), [g, g * 0.97, g * 0.92]);
      }
      break;
    }
    default: break;
  }
}

/** Shell of a node: floor + ceiling polygon, its wall chain (with the feature), and lintels over the arm mouths. */
export function buildNodeShell(layout: TunnelLayout, n: LaidNode, out: ShellBufs): void {
  const { walls, floor } = out;
  if (n.ring.length >= 3) {
    if (n.chamber && n.node.size) {
      // regular grid so the baked lamp pools show up on the big surfaces
      const hx = n.node.size[0] / 2, hz = n.node.size[1] / 2, px = n.node.pos[0], pz = n.node.pos[1];
      const nx = Math.ceil((2 * hx) / 1.5), nz = Math.ceil((2 * hz) / 1.5);
      for (const top of [false, true]) {
        const buf = top ? walls : floor, y = top ? n.y + n.ceil : n.y, c = top ? CEIL_C : FLOOR_C;
        const base = buf.count;
        for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
          const x = px - hx + (2 * hx * i) / nx, z = pz - hz + (2 * hz * j) / nz;
          buf.v(x, y, z, 0, top ? -1 : 1, 0, x / TILE, z / TILE, c[0], c[1], c[2]);
        }
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
          const a = base + j * (nx + 1) + i;
          buf.quad(a, a + 1, a + nx + 2, a + nx + 1);
        }
      }
    } else {
      const tris = triangulate(n.ring);
      for (const top of [false, true]) {
        const buf = top ? walls : floor, y = top ? n.y + n.ceil : n.y, c = top ? CEIL_C : FLOOR_C;
        const base = buf.count;
        for (const p of n.ring) buf.v(p[0], y, p[1], 0, top ? -1 : 1, 0, p[0] / TILE, p[1] / TILE, c[0], c[1], c[2]);
        for (let i = 0; i < tris.length; i += 3) buf.tri(base + tris[i], base + tris[i + 1], base + tris[i + 2]);
      }
    }
  }
  for (const wi of n.walls) {
    const w = layout.walls[wi], f = frameOf(w);
    const ft = w.feature;
    if (ft && ft.open) {
      const u0 = ft.u - ft.width / 2, u1 = ft.u + ft.width / 2;
      wallRect(walls, f, 0, u0, 0, w.h);
      wallRect(walls, f, u1, f.len, 0, w.h);
      wallRect(walls, f, u0, u1, ft.height, w.h, 0, WALL_C, false);
    } else {
      wallRect(walls, f, 0, f.len, 0, w.h);
    }
    if (ft) buildFeature(n, w, out);
  }
  // lintels / tympana over arm mouths that are lower than the node's ceiling
  for (const arm of n.arms) {
    const seg = layout.segs[arm.seg];
    if (n.ring.length < 3) continue;
    const mx = n.node.pos[0] + arm.dx * arm.trim, mz = n.node.pos[1] + arm.dz * arm.trim;
    const lx = arm.dz, lz = -arm.dx;
    const strips = profileWalls(seg.halfW, seg.height, seg.vaulted);
    const top = strips[1];
    for (let k = 0; k + 1 < top.length; k++) {
      const a = top[k], b = top[k + 1];
      if (n.ceil - Math.min(a.v, b.v) < 1e-3) continue;
      const y = n.y;
      walls.flat(
        [mx + lx * a.u, y + a.v, mz + lz * a.u], [mx + lx * b.u, y + b.v, mz + lz * b.u],
        [mx + lx * b.u, y + n.ceil, mz + lz * b.u], [mx + lx * a.u, y + n.ceil, mz + lz * a.u],
        [-arm.dx, 0, -arm.dz], WALL_C,
        [a.u / TILE, a.v / TILE, b.u / TILE, b.v / TILE, b.u / TILE, n.ceil / TILE, a.u / TILE, n.ceil / TILE],
      );
    }
  }
}

// ------------------------------------------------------------------------------------------------ props

export function buildPipeRun(run: PipeRun, detail: MeshBuf): void {
  tube(detail, run.pts, run.radius, run.kind === 'electrical' ? 4 : 6, PIPE_COLORS[run.kind].body, run.capStart, run.capEnd);
}

export function buildPedestal(detail: MeshBuf, x: number, y: number, z: number): void {
  tube(detail, [x, y, z, x, y + 0.92, z], 0.17, 6, [0.22, 0.23, 0.25], false, true);
  obox(detail, x, y + 0.04, z, 1, 0, 0.26, 0.04, 0.26, [0.16, 0.17, 0.18]);
  obox(detail, x, y + 0.95, z, 1, 0, 0.24, 0.03, 0.24, [0.62, 0.46, 0.14]);
}

export function buildDrain(detail: MeshBuf, x: number, y: number, z: number, dx: number, dz: number): void {
  obox(detail, x, y, z, dx, dz, 0.22, 0.004, 0.22, [0.01, 0.01, 0.012]);
  for (let k = -2; k <= 2; k++) obox(detail, x - dz * k * 0.085, y + 0.006, z + dx * k * 0.085, dx, dz, 0.21, 0.006, 0.016, [0.2, 0.2, 0.21]);
  obox(detail, x, y + 0.004, z, dx, dz, 0.24, 0.006, 0.012, [0.2, 0.2, 0.21]);
}

export function buildPuddle(water: MeshBuf, lamps: readonly Lamp[], x: number, y: number, z: number, rx: number, rz: number, yaw: number): void {
  const sides = 10, tmp = [0, 0, 0];
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const shade = (px: number, pz: number, k: number): RGB => {
    bakeLight(lamps, px, y, pz, 0, 1, 0, tmp, 0);
    return [0.004 + tmp[0] * k, 0.006 + tmp[1] * k, 0.008 + tmp[2] * k];
  };
  const cc = shade(x, z, 0.16);
  const centre = water.v(x, y, z, 0, 1, 0, 0.5, 0.5, cc[0], cc[1], cc[2]);
  const ring = water.count;
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    const wob = 0.82 + 0.18 * Math.sin(a * 3 + x) * Math.cos(a * 2 + z);
    const lx = Math.cos(a) * rx * wob, lz = Math.sin(a) * rz * wob;
    const px = x + lx * cs + lz * sn, pz = z - lx * sn + lz * cs;
    const c = shade(px, pz, 0.07);
    water.v(px, y, pz, 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5, c[0], c[1], c[2]);
  }
  for (let k = 0; k < sides; k++) water.tri(centre, ring + k, ring + ((k + 1) % sides));
}

/** Simple frame + backing for a chamber's map board (the map itself is a textured quad added by the renderer). */
export function buildBoardFrame(detail: MeshBuf, x: number, y: number, z: number, nx: number, nz: number, w: number, h: number): void {
  const ex = nz, ez = -nx, c: RGB = [0.14, 0.15, 0.16];
  obox(detail, x - nx * 0.02, y, z - nz * 0.02, ex, ez, w / 2 + 0.06, h / 2 + 0.06, 0.015, c);
}

/** Chamber machinery: a valve manifold (header + risers + hand wheels) or a receiver tank on saddles. */
export function buildChamberProp(layout: TunnelLayout, prop: ChamberProp, detail: MeshBuf): void {
  const w = layout.walls[prop.wall], f = frameOf(w);
  const steam = PIPE_COLORS.steam.body, chilled = PIPE_COLORS.chilled.body, steel: RGB = [0.2, 0.21, 0.22];
  if (prop.kind === 'manifold') {
    const d = -0.32;
    tube(detail, [...fp(f, prop.u0, 1.0, d), ...fp(f, prop.u1, 1.0, d)], 0.12, 8, steam, true, true);
    const n = Math.max(2, Math.round((prop.u1 - prop.u0) / 1.1));
    for (let i = 0; i < n; i++) {
      const u = prop.u0 + ((i + 0.5) * (prop.u1 - prop.u0)) / n;
      tube(detail, [...fp(f, u, 1.0, d), ...fp(f, u, w.h, d)], 0.07, 6, i % 2 ? chilled : steam, false, false);
      detailBoxF(detail, f, u, 1.55, d, 0.1, 0.1, 0.1, [0.3, 0.3, 0.32]);
      detailBoxF(detail, f, u, 1.55, d - 0.17, 0.02, 0.02, 0.08, [0.5, 0.5, 0.5]);
      const wheel: RGB = i % 2 ? [0.1, 0.35, 0.7] : [0.72, 0.1, 0.08];
      for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; detailBoxF(detail, f, u + Math.cos(a) * 0.14, 1.55 + Math.sin(a) * 0.14, d - 0.26, 0.03, 0.03, 0.016, wheel); }
      detailBoxF(detail, f, u, 1.55, d - 0.26, 0.14, 0.014, 0.012, wheel);
      detailBoxF(detail, f, u, 1.55, d - 0.26, 0.014, 0.14, 0.012, wheel);
      detailBoxF(detail, f, u, w.h - 0.5, d, 0.09, 0.03, 0.09, PIPE_COLORS[i % 2 ? 'chilled' : 'steam'].band);
    }
    for (const u of [prop.u0 + 0.25, prop.u1 - 0.25]) detailBoxF(detail, f, u, 0.44, d, 0.05, 0.44, 0.05, steel);
  } else {
    const d = -0.72, r = 0.52, y = 0.86;
    tube(detail, [...fp(f, prop.u0, y, d), ...fp(f, prop.u1, y, d)], r, 12, [0.17, 0.27, 0.24], true, true);
    for (const u of [prop.u0 + 0.4, prop.u1 - 0.4]) {
      detailBoxF(detail, f, u, 0.2, d, 0.09, 0.2, 0.42, steel);
      tube(detail, [...fp(f, u - 0.04, y, d), ...fp(f, u + 0.04, y, d)], r + 0.012, 12, [0.3, 0.31, 0.3], false, false);
    }
    const uc = (prop.u0 + prop.u1) / 2;
    tube(detail, [...fp(f, uc, y + r - 0.05, d), ...fp(f, uc, w.h, d)], 0.06, 6, steam, false, false);
    detailBoxF(detail, f, uc + 0.5, y + 0.1, d - r - 0.01, 0.1, 0.1, 0.012, [0.85, 0.84, 0.78]);
    detailBoxF(detail, f, uc + 0.5, y + 0.1, d - r - 0.025, 0.012, 0.07, 0.004, [0.7, 0.1, 0.08]);
    detailBoxF(detail, f, prop.u0 + 0.7, y - 0.1, d - r - 0.006, 0.22, 0.11, 0.006, [0.8, 0.68, 0.1]);
  }
}

// ------------------------------------------------------------------------------------------------ clusters

export interface ClusterGeometry {
  walls: MeshData; floor: MeshData; detail: MeshData; glow: MeshData; water: MeshData;
  vertexCount: number; triangleCount: number;
}

/** All static geometry of a set of segments + nodes, with lamp light baked in. */
export function buildClusterGeometry(layout: TunnelLayout, decor: TunnelDecor, segs: readonly number[], nodes: readonly number[]): ClusterGeometry {
  const out = newShellBufs();
  const bufs = [out.walls, out.floor, out.detail];
  for (const si of segs) {
    const seg = layout.segs[si];
    const from = bufs.map((b) => b.count);
    buildSegmentShell(seg, out);
    for (const run of decor.segRuns[si]) buildPipeRun(run, out.detail);
    for (const d of decor.segDrains[si]) buildDrain(out.detail, d.x, d.y, d.z, d.dx, d.dz);
    const lamps = decor.lampsForSegment(si);
    bufs.forEach((b, i) => b.bakeRange(from[i], lamps));
    for (const p of decor.segPuddles[si]) buildPuddle(out.water, lamps, p.x, p.y, p.z, p.rx, p.rz, p.yaw);
  }
  for (const ni of nodes) {
    const n = layout.nodes[ni];
    const from = bufs.map((b) => b.count);
    buildNodeShell(layout, n, out);
    for (const run of decor.nodeRuns[ni]) buildPipeRun(run, out.detail);
    for (const s of decor.stamps) if (s.node === ni) buildPedestal(out.detail, s.x, s.y, s.z);
    for (const b of decor.boards) if (b.node === ni) buildBoardFrame(out.detail, b.x, b.y, b.z, b.nx, b.nz, b.w, b.h);
    for (const c of decor.chamberProps) if (c.node === ni) buildChamberProp(layout, c, out.detail);
    const lamps = decor.lampsForNode(ni);
    bufs.forEach((b, i) => b.bakeRange(from[i], lamps));
    for (const p of decor.nodePuddles[ni]) buildPuddle(out.water, lamps, p.x, p.y, p.z, p.rx, p.rz, p.yaw);
  }
  const all = [out.walls, out.floor, out.detail, out.glow, out.water];
  return {
    walls: toMeshData(out.walls), floor: toMeshData(out.floor), detail: toMeshData(out.detail), glow: toMeshData(out.glow), water: toMeshData(out.water),
    vertexCount: all.reduce((a, b) => a + b.count, 0), triangleCount: all.reduce((a, b) => a + b.idx.length / 3, 0),
  };
}
