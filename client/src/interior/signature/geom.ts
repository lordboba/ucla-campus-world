// Pure 2D helpers for signature interiors (no three.js, no DOM): shapes in the
// interior's local plan coordinates (metres; x = east, z = south, so "north" is -z,
// matching the rest of the game), polygon tests and direction conventions.

/** A point in plan (x, z). */
export type Vec2 = readonly [number, number];

/**
 * A floor outline. Every shape is stored as a simple polygon, counter-clockwise in (x, z)
 * maths orientation (positive signed area): the inside is on the LEFT of each edge a→b.
 * Circular shapes keep their centre/radius in `round` (domes, curved seating use it).
 */
export interface Shape { pts: Vec2[]; round?: { cx: number; cz: number; r: number } }

/**
 * A compass direction. 'n' = -z, 's' = +z, 'e' = +x, 'w' = -x; a number is a heading in
 * radians with the player's yaw convention (0 = north, +PI/2 = west); a Vec2 is any vector.
 */
export type Dir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | number | Vec2;

export const signedArea = (pts: readonly Vec2[]): number => {
  let a = 0;
  for (let i = 0, n = pts.length, j = n - 1; i < n; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
};

/** Normalise winding (counter-clockwise, positive area) and drop duplicate consecutive points. */
export function normPoly(pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-6) out.push([p[0], p[1]]);
  }
  if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
  return signedArea(out) < 0 ? out.reverse() : out;
}

// ------------------------------------------------------------------ shape constructors
/** Axis-aligned rectangle between two corners. */
export const rect = (x0: number, z0: number, x1: number, z1: number): Shape =>
  ({ pts: normPoly([[Math.min(x0, x1), Math.min(z0, z1)], [Math.max(x0, x1), Math.min(z0, z1)], [Math.max(x0, x1), Math.max(z0, z1)], [Math.min(x0, x1), Math.max(z0, z1)]]) });

/** Axis-aligned rectangle by centre and size (w along x, d along z). */
export const rectC = (cx: number, cz: number, w: number, d: number): Shape => rect(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2);

/**
 * Regular polygon with `n` sides, `width` across the flats. With rot = 0 one flat faces north
 * (so octagons and squares have axis-aligned flats). rot turns it (radians, counter-clockwise seen from above).
 */
export function ngon(cx: number, cz: number, n: number, width: number, rot = 0): Shape {
  const R = width / 2 / Math.cos(Math.PI / n), pts: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + Math.PI / n + (i * 2 * Math.PI) / n - rot; // first vertex just east of north
    pts.push([cx + R * Math.cos(a), cz + R * Math.sin(a)]);
  }
  return { pts: normPoly(pts), round: { cx, cz, r: width / 2 } };
}

/** Regular octagon `width` across the flats (axis-aligned flats). */
export const octagon = (cx: number, cz: number, width: number): Shape => ngon(cx, cz, 8, width);

/** Circle as a polygon of `segments` sides. */
export function circle(cx: number, cz: number, r: number, segments = 32): Shape {
  const pts: Vec2[] = [];
  for (let i = 0; i < segments; i++) { const a = (i / segments) * Math.PI * 2; pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); }
  return { pts: normPoly(pts), round: { cx, cz, r } };
}

/** Rectangle with one corner (`cut`) removed: an L. cutW along x, cutD along z. */
export function lshape(x0: number, z0: number, x1: number, z1: number, cut: 'ne' | 'nw' | 'se' | 'sw', cutW: number, cutD: number): Shape {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), az = Math.min(z0, z1), bz = Math.max(z0, z1);
  let p: Vec2[];
  if (cut === 'ne') p = [[ax, az], [bx - cutW, az], [bx - cutW, az + cutD], [bx, az + cutD], [bx, bz], [ax, bz]];
  else if (cut === 'nw') p = [[ax + cutW, az], [bx, az], [bx, bz], [ax, bz], [ax, az + cutD], [ax + cutW, az + cutD]];
  else if (cut === 'se') p = [[ax, az], [bx, az], [bx, bz - cutD], [bx - cutW, bz - cutD], [bx - cutW, bz], [ax, bz]];
  else p = [[ax, az], [bx, az], [bx, bz], [ax + cutW, bz], [ax + cutW, bz - cutD], [ax, bz - cutD]];
  return { pts: normPoly(p) };
}

/** Arbitrary simple polygon (any winding). */
export const poly = (pts: readonly Vec2[]): Shape => ({ pts: normPoly(pts) });

/** Rectangle of `length` along `dir` starting at `start` (centre of the start edge), `width` across. */
export function strip(start: Vec2, dir: Dir, length: number, width: number): Shape {
  const [dx, dz] = dirVec(dir), nx = -dz, nz = dx, hw = width / 2;
  return poly([
    [start[0] + nx * hw, start[1] + nz * hw], [start[0] - nx * hw, start[1] - nz * hw],
    [start[0] - nx * hw + dx * length, start[1] - nz * hw + dz * length], [start[0] + nx * hw + dx * length, start[1] + nz * hw + dz * length],
  ]);
}

/** `nx` × `nz` grid points filling a rectangle (cell centres). */
export function grid(x0: number, z0: number, x1: number, z1: number, nx: number, nz: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) out.push([x0 + ((i + 0.5) * (x1 - x0)) / nx, z0 + ((j + 0.5) * (z1 - z0)) / nz]);
  return out;
}

/** `n` points evenly spaced on the segment a→b (inclusive ends when `ends`, else centred in n equal parts). */
export function along(a: Vec2, b: Vec2, n: number, ends = false): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const t = ends ? (n === 1 ? 0.5 : i / (n - 1)) : (i + 0.5) / n;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/** Points on a circle arc (angles in radians, 0 = east, increasing towards +z / south). */
export function arcPoints(cx: number, cz: number, r: number, a0: number, a1: number, n: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) { const a = a0 + ((a1 - a0) * (n === 1 ? 0.5 : i / (n - 1))); out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); }
  return out;
}

// ------------------------------------------------------------------ directions
/** Unit vector of a direction. */
export function dirVec(d: Dir): Vec2 {
  if (typeof d === 'number') return [-Math.sin(d), -Math.cos(d)];
  if (typeof d === 'string') {
    const s = Math.SQRT1_2;
    switch (d) {
      case 'n': return [0, -1]; case 's': return [0, 1]; case 'e': return [1, 0]; case 'w': return [-1, 0];
      case 'ne': return [s, -s]; case 'nw': return [-s, -s]; case 'se': return [s, s]; default: return [-s, s];
    }
  }
  const l = Math.hypot(d[0], d[1]) || 1;
  return [d[0] / l, d[1] / l];
}

/** Player / avatar yaw (0 = north, PI/2 = west) that looks along a direction. */
export const yawOf = (d: Dir): number => { const [x, z] = dirVec(d); return Math.atan2(-x, -z); };

// ------------------------------------------------------------------ queries
export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

export function boundsOf(pts: readonly Vec2[]): Bounds {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1]; }
  return { minX, maxX, minZ, maxZ };
}

/** Even-odd point in polygon. */
export function inPoly(x: number, z: number, pts: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to the segment a→b and the parameter t of the closest point. */
export function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): { d: number; t: number } {
  const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
  return { d: Math.hypot(ax + ex * t - x, az + ez * t - z), t };
}

/** Inside, or within `tol` of the boundary. */
export function inPolyTol(x: number, z: number, pts: readonly Vec2[], tol: number): boolean {
  if (inPoly(x, z, pts)) return true;
  if (tol <= 0) return false;
  for (let i = 0, n = pts.length, j = n - 1; i < n; j = i++) if (segDist(x, z, pts[j][0], pts[j][1], pts[i][0], pts[i][1]).d <= tol) return true;
  return false;
}

/** Edge of a polygon closest to a point: index i is the edge pts[i] → pts[i+1]. s = distance along it. */
export function nearestEdge(pts: readonly Vec2[], x: number, z: number): { index: number; d: number; s: number; len: number } {
  let best = { index: -1, d: Infinity, s: 0, len: 0 };
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const r = segDist(x, z, a[0], a[1], b[0], b[1]), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (r.d < best.d) best = { index: i, d: r.d, s: r.t * len, len };
  }
  return best;
}

/** Area-weighted centroid. */
export function centroidOf(pts: readonly Vec2[]): Vec2 {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f; cx += (pts[j][0] + pts[i][0]) * f; cz += (pts[j][1] + pts[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) { const b = boundsOf(pts); return [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2]; }
  return [cx / (3 * a), cz / (3 * a)];
}

/** Inward unit normal of edge a→b of a counter-clockwise polygon. */
export function inwardNormal(a: Vec2, b: Vec2): Vec2 {
  const ex = b[0] - a[0], ez = b[1] - a[1], l = Math.hypot(ex, ez) || 1;
  return [-ez / l, ex / l];
}

/** Polygon moved inwards by `d` (mitred, clamped; good for convex and mildly concave outlines). */
export function insetPoly(pts: readonly Vec2[], d: number): Vec2[] {
  const n = pts.length, out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    const n1 = inwardNormal(p, c), n2 = inwardNormal(c, q);
    let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) { out.push([c[0] + n1[0] * d, c[1] + n1[1] * d]); continue; }
    mx /= ml; mz /= ml;
    const cos = mx * n1[0] + mz * n1[1];
    const k = Math.min(d / Math.max(cos, 0.25), d * 4);
    out.push([c[0] + mx * k, c[1] + mz * k]);
  }
  return out;
}

/** True when two segments properly cross. */
function segCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}

/** True when no two non-adjacent edges cross. */
export function isSimple(pts: readonly Vec2[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segCross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return false;
  }
  return true;
}
