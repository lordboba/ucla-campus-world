// Boolean operations on simple polygons (Greiner-Hormann), enough for cutting passages through building outlines:
// intersection / difference / union of two simple rings (no holes; callers compose holes themselves). Degenerate
// cases (a vertex exactly on the other polygon's edge, overlapping collinear edges) are avoided by nudging the clip
// polygon by a few micrometres and retrying. Results are lists of rings (orientation not normalised).
export type Pt = [number, number];
export type Ring = Pt[];
export type Op = 'intersection' | 'difference' | 'union';

interface V { x: number; y: number; next: V; prev: V; inter: boolean; entry: boolean; neighbour: V | null; alpha: number; visited: boolean }

const mk = (x: number, y: number): V => { const v = { x, y, inter: false, entry: false, neighbour: null, alpha: 0, visited: false } as unknown as V; v.next = v; v.prev = v; return v; };

function list(r: Ring): V {
  let first: V | null = null;
  for (const p of r) {
    const v = mk(p[0], p[1]);
    if (!first) first = v;
    else { v.prev = first.prev; v.next = first; first.prev.next = v; first.prev = v; }
  }
  return first!;
}
const nextReal = (v: V): V => { let w = v.next; while (w.inter) w = w.next; return w; };

export function inside(x: number, y: number, r: Ring): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

export function area(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return s / 2;
}

const clean = (r: Ring): Ring => {
  const out: Ring = [];
  for (const p of r) { const q = out[out.length - 1]; if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-7) out.push(p); }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-7) out.pop();
  return out;
};

class Degenerate extends Error {}

function run(sRing: Ring, cRing: Ring, op: Op): Ring[] {
  const S = list(sRing), C = list(cRing);
  // 1. intersections
  let any = false;
  let s = S;
  do {
    const s2 = nextReal(s);
    let c = C;
    do {
      const c2 = nextReal(c);
      const d = (s2.x - s.x) * (c2.y - c.y) - (s2.y - s.y) * (c2.x - c.x);
      if (Math.abs(d) > 1e-14) {
        const a = ((c.x - s.x) * (c2.y - c.y) - (c.y - s.y) * (c2.x - c.x)) / d;
        const b = ((c.x - s.x) * (s2.y - s.y) - (c.y - s.y) * (s2.x - s.x)) / d;
        const e = 1e-9;
        if (a > -e && a < 1 + e && b > -e && b < 1 + e) {
          if (a < e || a > 1 - e || b < e || b > 1 - e) throw new Degenerate();
          const x = s.x + a * (s2.x - s.x), y = s.y + a * (s2.y - s.y);
          const i1 = mk(x, y), i2 = mk(x, y);
          i1.inter = i2.inter = true; i1.alpha = a; i2.alpha = b; i1.neighbour = i2; i2.neighbour = i1;
          insert(i1, s, s2); insert(i2, c, c2);
          any = true;
        }
      } else {
        // parallel: collinear overlap is degenerate
        const cross = (c.x - s.x) * (s2.y - s.y) - (c.y - s.y) * (s2.x - s.x);
        if (Math.abs(cross) < 1e-12) {
          const len2 = (s2.x - s.x) ** 2 + (s2.y - s.y) ** 2 || 1e-18;
          const t1 = ((c.x - s.x) * (s2.x - s.x) + (c.y - s.y) * (s2.y - s.y)) / len2, t2 = ((c2.x - s.x) * (s2.x - s.x) + (c2.y - s.y) * (s2.y - s.y)) / len2;
          if (Math.max(t1, t2) > 0 && Math.min(t1, t2) < 1) throw new Degenerate();
        }
      }
      c = c2;
    } while (c !== C);
    s = s2;
  } while (s !== S);

  if (!any) {
    const sInC = inside(sRing[0][0], sRing[0][1], cRing), cInS = inside(cRing[0][0], cRing[0][1], sRing);
    if (op === 'intersection') return sInC ? [sRing] : cInS ? [cRing] : [];
    if (op === 'union') return sInC ? [cRing] : cInS ? [sRing] : [sRing, cRing];
    // difference: S inside C -> nothing; C inside S -> S with a hole (returned as outer + reversed inner, marked by caller)
    if (sInC) return [];
    if (cInS) { const h = [...cRing]; (h as Ring & { hole?: boolean }).hole = true; return [sRing, h]; }
    return [sRing];
  }
  // 2. entry / exit flags
  const mark = (start: V, other: Ring, flip: boolean): void => {
    let status = inside(start.x, start.y, other);
    let v = start;
    do { if (v.inter) { v.entry = !status; status = !status; if (flip) v.entry = !v.entry; } v = v.next; } while (v !== start);
  };
  mark(S, cRing, op !== 'intersection');
  mark(C, sRing, op === 'union');
  // 3. traverse
  const out: Ring[] = [];
  for (;;) {
    let start: V | null = null;
    let v = S;
    do { if (v.inter && !v.visited) { start = v; break; } v = v.next; } while (v !== S);
    if (!start) break;
    const ring: Ring = [];
    let cur = start;
    ring.push([cur.x, cur.y]);
    let guard = 0;
    do {
      cur.visited = true; cur.neighbour!.visited = true;
      if (cur.entry) { do { cur = cur.next; ring.push([cur.x, cur.y]); } while (!cur.inter); }
      else { do { cur = cur.prev; ring.push([cur.x, cur.y]); } while (!cur.inter); }
      cur = cur.neighbour!;
      if (++guard > 100000) throw new Error('polyclip: runaway traversal');
    } while (!cur.visited);
    const r = clean(ring);
    if (r.length >= 3) out.push(r);
  }
  return out;
}

function insert(v: V, a: V, b: V): void {
  let w = a.next;
  while (w !== b && w.inter && w.alpha < v.alpha) w = w.next;
  v.next = w; v.prev = w.prev; w.prev.next = v; w.prev = v;
}

/** Boolean op of two simple rings. Rings flagged `.hole` (difference only) are inner rings of the previous ring. */
export function clip(subject: Ring, clipRing: Ring, op: Op): Ring[] {
  const s = clean(subject), c = clean(clipRing);
  if (s.length < 3 || c.length < 3) return op === 'intersection' ? [] : op === 'difference' ? (s.length >= 3 ? [s] : []) : [s, c].filter((r) => r.length >= 3);
  for (let k = 0; k < 8; k++) {
    const dx = k === 0 ? 0 : 3.1e-6 * Math.cos(k * 2.3) * k, dy = k === 0 ? 0 : 2.7e-6 * Math.sin(k * 1.7) * k;
    try { return run(s, c.map((p) => [p[0] + dx, p[1] + dy] as Pt), op); } catch (e) { if (!(e instanceof Degenerate)) throw e; }
  }
  throw new Error('polyclip: degenerate input');
}

/** A polygon with holes. */
export interface Poly { outer: Ring; holes: Ring[] }

/** subject (with holes) minus a simple ring `cut`: holes the cut touches are merged into it first. */
export function subtract(p: Poly, cut: Ring): Poly[] {
  let u: Ring = cut;
  const keep: Ring[] = [];
  for (const h of p.holes) {
    const touches = h.some((q) => inside(q[0], q[1], u)) || u.some((q) => inside(q[0], q[1], h)) || clip(u, h, 'intersection').length > 0;
    if (!touches) { keep.push(h); continue; }
    const m = clip(u, h, 'union');
    u = m.reduce((best, r) => (Math.abs(area(r)) > Math.abs(area(best)) ? r : best), m[0]);
  }
  const parts = clip(p.outer, u, 'difference');
  const out: Poly[] = [];
  for (const r of parts) {
    if ((r as Ring & { hole?: boolean }).hole) { out[out.length - 1]?.holes.push(r); continue; }
    if (Math.abs(area(r)) < 0.05) continue;
    out.push({ outer: r, holes: [] });
  }
  for (const h of keep) {
    const host = out.find((q) => inside(h[0][0], h[0][1], q.outer));
    if (host) host.holes.push(h);
  }
  return out;
}

/** subject (with holes) intersected with a simple ring `win`. */
export function intersect(p: Poly, win: Ring): Poly[] {
  let parts: Poly[] = clip(p.outer, win, 'intersection').filter((r) => Math.abs(area(r)) >= 0.05).map((r) => ({ outer: r, holes: [] }));
  for (const h of p.holes) parts = parts.flatMap((q) => subtract(q, h));
  return parts;
}

/** Buffer of a polyline: a simple ring `width` wide (mitred joins, capped at 3 x half-width). */
export function bufferLine(line: Pt[], width: number): Ring {
  const hw = width / 2, L: Pt[] = [], R: Pt[] = [];
  const n = line.length;
  for (let i = 0; i < n; i++) {
    const a = line[Math.max(0, i - 1)], b = line[i], c = line[Math.min(n - 1, i + 1)];
    const d1 = i > 0 ? norm(b[0] - a[0], b[1] - a[1]) : norm(c[0] - b[0], c[1] - b[1]);
    const d2 = i < n - 1 ? norm(c[0] - b[0], c[1] - b[1]) : d1;
    // left normal of a direction (dx, dy) is (-dy, dx); averaged at joins, scaled by 1 / cos(half angle)
    let nx = -(d1[1] + d2[1]), ny = d1[0] + d2[0];
    const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
    const cos = Math.max(1 / 3, nx * -d1[1] + ny * d1[0]);
    const k = hw / cos;
    L.push([b[0] + nx * k, b[1] + ny * k]); R.push([b[0] - nx * k, b[1] - ny * k]);
  }
  return [...L, ...R.reverse()];
}
const norm = (x: number, y: number): Pt => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
