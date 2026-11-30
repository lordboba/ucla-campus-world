// Pure 2D/2.5D layout of the tunnel network (no three.js, no DOM): turns a TunnelFile into
//   - trimmed, mitred corridor "stations" per segment (cross-sections the shell is swept through),
//   - a floor polygon per node (mitred junction box / chamber room / end cap) with its wall chain,
//   - walkable "pieces" (convex-ish rings with a linear floor function) for floorAt(),
//   - wall edges (inner face, floor heights, outward normal) for collision + shell rendering,
//   - one optional "feature" per node (door, stair, hatch, daylight portal, dead-end decoration) on a wall.
// Everything else in the module (collision, geometry, decor, signage) is derived from this.
//
// Conventions: x east, z south, y up. For a travel direction d = (dx, dz) the lateral vector is
// L = (dz, -dx); "plus side" of a segment = centre + L * halfWidth. Node rings are ordered so that the solid is
// on the (ez, -ex) side of every edge e (the wall's outward normal).

import type { TunnelFile, TunnelNode, TunnelSegment, XZ } from '../../../shared/types.ts';
import { hashString, pointInRing } from '../core/math.ts';

export type FeatureKind =
  | 'door' | 'stair' | 'hatch' | 'portal'
  | 'arch' | 'grate' | 'ladder' | 'bulkhead' | 'rubble';

export interface WallFeature {
  kind: FeatureKind;
  /** Opening / decoration centre measured from the wall's a end (m), its width and height (m). */
  u: number; width: number; height: number;
  /** True when the wall is cut open there (stair well, daylight portal): only a lintel is drawn above. */
  open: boolean;
}

export interface Wall {
  ax: number; az: number; bx: number; bz: number;
  /** Floor height at a / b. */
  ay: number; by: number;
  /** Clear height above the floor (crown height for vaulted segments). */
  h: number;
  /** Unit outward normal (points into the solid). */
  nx: number; nz: number;
  owner: 'seg' | 'node';
  /** Index into layout.segs / layout.nodes. */
  index: number;
  /** Segment walls: span index and side (+1 = plus/L side, -1 = minus side). */
  span: number; side: number;
  /** Collision slab thickness, set by buildTunnelCollision. */
  thickness: number;
  feature?: WallFeature;
}

export interface Station {
  x: number; z: number;
  /** Lateral vector (unit for square cuts, longer on mitres): plus edge = centre + l * halfW. */
  lx: number; lz: number;
  y: number;
  /** Arc length from the trimmed start (m). */
  s: number;
}

export interface Arm {
  seg: number;
  /** True when this node is the segment's `a` end. */
  atA: boolean;
  /** Unit direction away from the node. */
  dx: number; dz: number;
  theta: number;
  halfW: number; height: number;
  trim: number;
  /** Mouth corners: minus = pos + d*trim + L*halfW, plus = pos + d*trim - L*halfW (ring order: minus then plus). */
  minus: XZ; plus: XZ;
  /** Node index at the other end of the segment. */
  other: number;
}

export interface LaidSegment {
  index: number;
  seg: TunnelSegment;
  a: number; b: number;
  /** Simplified polyline (untrimmed, node to node). */
  pts: XZ[];
  halfW: number; height: number;
  vaulted: boolean;
  stations: Station[];
  /** Unit travel direction of each span (stations[i] -> stations[i+1]) and its length along that direction. */
  spanDir: XZ[]; spanLen: number[];
  /** Trimmed centreline length. */
  length: number;
  /** Largest |dy/ds| over all spans; `stairs` when it is steep enough to be drawn as a stair flight. */
  slope: number; stairs: boolean;
  minY: number; maxY: number;
  walls: number[];
}

export interface LaidNode {
  index: number;
  node: TunnelNode;
  arms: Arm[];
  /** Floor polygon (empty when the node is a plain joint / end cap without area). */
  ring: XZ[];
  y: number;
  /** Clear height. */
  ceil: number;
  chamber: boolean;
  walls: number[];
  /** Wall index carrying the node's feature, or -1. */
  featureWall: number;
}

export interface Piece {
  ring: XZ[];
  minX: number; maxX: number; minZ: number; maxZ: number;
  owner: 'seg' | 'node';
  index: number; span: number;
  /** floor(x, z) = y0 + (y1 - y0) * clamp(((x - ox) * dx + (z - oz) * dz) / len, 0, 1) */
  y0: number; y1: number; ox: number; oz: number; dx: number; dz: number; len: number;
  /** Clear height above the floor. */
  h: number;
}

export interface LayoutOptions {
  /** Interior polyline vertices next to a procedural leg shorter than this are dropped (default 4.5 m). */
  minLeg?: number;
}

const STAIR_SLOPE = 0.2;
const CELL = 16;

function cellKey(cx: number, cz: number): number { return (cx + 32768) * 65536 + (cz + 32768); }

function simplify(seg: TunnelSegment, minLeg: number): XZ[] {
  const pts: XZ[] = seg.points.map((p) => [p[0], p[1]]);
  // drop duplicate points
  for (let i = pts.length - 1; i > 0; i--) {
    if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < 1e-6 && pts.length > 2) pts.splice(i === pts.length - 1 ? i - 1 : i, 1);
  }
  if (seg.source !== 'procedural') return pts;
  for (let guard = 0; guard < 16 && pts.length > 2; guard++) {
    let worst = -1, worstLen = minLeg;
    for (let i = 0; i + 1 < pts.length; i++) {
      const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      if (l < worstLen) { worstLen = l; worst = i; }
    }
    if (worst < 0) break;
    // remove the interior vertex of the short leg (never an endpoint)
    const k = worst === 0 ? 1 : worst + 1 === pts.length - 1 ? worst : (worst + 1);
    pts.splice(k, 1);
  }
  return pts;
}

function dedupe(pts: XZ[], closed: boolean): XZ[] {
  const out: XZ[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3) out.push(p);
  }
  if (closed && out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-3) out.pop();
  }
  return out;
}

/** Remove interior chain points that lie on the straight line between their neighbours. */
function dropCollinear(pts: XZ[], tol = 5e-3): XZ[] {
  const out = pts.slice();
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1], p = out[i], b = out[i + 1];
    const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez);
    if (el < 1e-6) continue;
    const dist = Math.abs((p[0] - a[0]) * ez - (p[1] - a[1]) * ex) / el;
    const t = ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (el * el);
    if (dist < tol && t > 0 && t < 1) out.splice(i, 1);
  }
  return out;
}

function ringArea(r: XZ[]): number {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

export class TunnelLayout {
  readonly nodes: LaidNode[] = [];
  readonly segs: LaidSegment[] = [];
  readonly walls: Wall[] = [];
  readonly pieces: Piece[] = [];
  readonly nodeIndex = new Map<string, number>();
  readonly segIndex = new Map<string, number>();
  /** Problems found while laying out (empty for the published file; checked by the tests). */
  readonly warnings: string[] = [];
  private cells = new Map<number, number[]>();

  constructor(readonly file: TunnelFile, opts: LayoutOptions = {}) {
    const minLeg = opts.minLeg ?? 4.5;
    file.nodes.forEach((node, index) => {
      this.nodeIndex.set(node.id, index);
      this.nodes.push({ index, node, arms: [], ring: [], y: node.y, ceil: 2.6, chamber: false, walls: [], featureWall: -1 });
    });
    file.segments.forEach((seg, index) => {
      this.segIndex.set(seg.id, index);
      const a = this.nodeIndex.get(seg.a), b = this.nodeIndex.get(seg.b);
      if (a === undefined || b === undefined) throw new Error(`tunnels: segment ${seg.id} references an unknown node`);
      const pts = simplify(seg, minLeg);
      this.segs.push({
        index, seg, a, b, pts, halfW: seg.width / 2, height: seg.height,
        vaulted: seg.source === 'procedural' && seg.role === 'trunk',
        stations: [], spanDir: [], spanLen: [], length: 0, slope: 0, stairs: false, minY: 0, maxY: 0, walls: [],
      });
    });
    this.buildArms();
    for (const s of this.segs) this.buildStations(s);
    for (const n of this.nodes) this.buildNode(n);
    for (const s of this.segs) this.buildSegmentPieces(s);
    for (const n of this.nodes) this.assignFeature(n);
    this.index();
  }

  // ------------------------------------------------------------------ arms + trims
  private buildArms(): void {
    for (const s of this.segs) {
      const p = s.pts, n = p.length;
      const mk = (atA: boolean): void => {
        const o = atA ? p[0] : p[n - 1], q = atA ? p[1] : p[n - 2];
        let dx = q[0] - o[0], dz = q[1] - o[1];
        const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        this.nodes[atA ? s.a : s.b].arms.push({
          seg: s.index, atA, dx, dz, theta: Math.atan2(dz, dx), halfW: s.halfW, height: s.height, trim: 0,
          minus: [0, 0], plus: [0, 0], other: atA ? s.b : s.a,
        });
      };
      mk(true); mk(false);
    }
    for (const n of this.nodes) {
      n.arms.sort((u, v) => u.theta - v.theta);
      const size = n.node.kind === 'chamber' ? n.node.size : undefined;
      if (size) {
        const hx = size[0] / 2, hz = size[1] / 2;
        n.chamber = n.arms.every((a) => Math.abs(a.dx) < 1e-3 || Math.abs(a.dz) < 1e-3) &&
          n.arms.every((a) => a.halfW < (Math.abs(a.dx) > 0.5 ? hz : hx) - 0.05);
        if (!n.chamber) this.warnings.push(`chamber ${n.node.id}: arms are not axis-aligned, laid out as a junction`);
        else {
          for (const a of n.arms) a.trim = Math.abs(a.dx) > 0.5 ? hx : hz;
          n.ceil = size[2];
        }
      }
      if (!n.chamber) {
        const k = n.arms.length;
        for (let i = 0; i < k; i++) {
          const c = this.corner(n, i, (i + 1) % k);
          const ai = n.arms[i], aj = n.arms[(i + 1) % k];
          if (c.a > ai.trim) ai.trim = c.a;
          if (c.b > aj.trim) aj.trim = c.b;
        }
        // through-running access nodes get a short box so that they have side walls for the door / stair / hatch
        if (n.node.kind === 'access' && k >= 2) {
          for (const a of n.arms) {
            const s = this.segs[a.seg];
            const first = a.atA ? [s.pts[0], s.pts[1]] : [s.pts[s.pts.length - 1], s.pts[s.pts.length - 2]];
            const leg = Math.hypot(first[1][0] - first[0][0], first[1][1] - first[0][1]);
            a.trim = Math.max(a.trim, Math.min(1.7, leg * 0.12));
          }
        }
        // joints between different bores (width / height / vault) get a short box so a lintel can close the gap
        if (k >= 2) {
          const s0 = this.segs[n.arms[0].seg];
          const mixed = n.arms.some((a) => { const s = this.segs[a.seg]; return s.halfW !== s0.halfW || s.height !== s0.height || s.vaulted !== s0.vaulted; });
          if (mixed) for (const a of n.arms) a.trim = Math.max(a.trim, 0.3);
        }
        n.ceil = n.arms.reduce((m, a) => Math.max(m, a.height), 0) || 2.6;
      }
      for (const a of n.arms) {
        const px = n.node.pos[0] + a.dx * a.trim, pz = n.node.pos[1] + a.dz * a.trim;
        const lx = a.dz, lz = -a.dx;
        a.minus = [px + lx * a.halfW, pz + lz * a.halfW];
        a.plus = [px - lx * a.halfW, pz - lz * a.halfW];
      }
    }
    // trims must fit on the end legs
    for (const s of this.segs) {
      const p = s.pts, n = p.length;
      const ta = this.armOf(s.a, s.index, true).trim, tb = this.armOf(s.b, s.index, false).trim;
      const l0 = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
      const l1 = Math.hypot(p[n - 1][0] - p[n - 2][0], p[n - 1][1] - p[n - 2][1]);
      const over = n === 2 ? ta + tb > l0 - 0.05 : ta > l0 - 0.05 || tb > l1 - 0.05;
      if (over) this.warnings.push(`segment ${s.seg.id}: junction trims (${ta.toFixed(2)} + ${tb.toFixed(2)}) do not fit`);
    }
  }

  armOf(node: number, seg: number, atA: boolean): Arm {
    const arm = this.nodes[node].arms.find((a) => a.seg === seg && a.atA === atA);
    if (!arm) throw new Error('tunnels: missing arm');
    return arm;
  }

  /** Wall corner between arm i and the next arm j (ascending angle). a / b = trim it needs on i / j. */
  private corner(n: LaidNode, i: number, j: number): { pts: XZ[]; a: number; b: number } {
    const ai = n.arms[i], aj = n.arms[j];
    const px = n.node.pos[0], pz = n.node.pos[1];
    // plus-side perpendicular p = (-dz, dx)
    const pix = -ai.dz, piz = ai.dx, pjx = -aj.dz, pjz = aj.dx;
    let delta = aj.theta - ai.theta;
    if (i === j) delta = Math.PI * 2;
    else { while (delta <= 0) delta += Math.PI * 2; while (delta > Math.PI * 2) delta -= Math.PI * 2; }
    const s = Math.sin(delta), c = Math.cos(delta);
    if (Math.abs(s) > 1e-3) {
      const a = (aj.halfW + ai.halfW * c) / s, b = (ai.halfW + aj.halfW * c) / s;
      const lim = 2.2 * Math.max(ai.halfW, aj.halfW) + 0.3;
      if (Math.abs(a) <= lim && Math.abs(b) <= lim) {
        return { pts: [[px + ai.dx * a + pix * ai.halfW, pz + ai.dz * a + piz * ai.halfW]], a, b };
      }
    }
    if (delta < Math.PI * 0.6) this.warnings.push(`node ${n.node.id}: arms meet at a sharp angle (${(delta * 180 / Math.PI).toFixed(0)} deg)`);
    return {
      pts: [[px + pix * ai.halfW, pz + piz * ai.halfW], [px - pjx * aj.halfW, pz - pjz * aj.halfW]],
      a: 0, b: 0,
    };
  }

  // ------------------------------------------------------------------ segments
  private buildStations(s: LaidSegment): void {
    const p = s.pts, n = p.length - 1;
    const ta = this.armOf(s.a, s.index, true).trim, tb = this.armOf(s.b, s.index, false).trim;
    const dir: XZ[] = [];
    for (let k = 0; k < n; k++) {
      const dx = p[k + 1][0] - p[k][0], dz = p[k + 1][1] - p[k][1], l = Math.hypot(dx, dz) || 1;
      dir.push([dx / l, dz / l]);
    }
    const v: XZ[] = p.map((q) => [q[0], q[1]]);
    v[0] = [p[0][0] + dir[0][0] * ta, p[0][1] + dir[0][1] * ta];
    v[n] = [p[n][0] - dir[n - 1][0] * tb, p[n][1] - dir[n - 1][1] * tb];
    const len: number[] = [], lat: XZ[] = [], mext: number[] = [];
    for (let k = 0; k < n; k++) len.push(Math.max(1e-3, (v[k + 1][0] - v[k][0]) * dir[k][0] + (v[k + 1][1] - v[k][1]) * dir[k][1]));
    for (let k = 0; k <= n; k++) {
      if (k === 0) { lat.push([dir[0][1], -dir[0][0]]); mext.push(0); }
      else if (k === n) { lat.push([dir[n - 1][1], -dir[n - 1][0]]); mext.push(0); }
      else {
        const l0x = dir[k - 1][1], l0z = -dir[k - 1][0], l1x = dir[k][1], l1z = -dir[k][0];
        const den = Math.max(0.2, 1 + l0x * l1x + l0z * l1z);
        const mx = (l0x + l1x) / den, mz = (l0z + l1z) / den;
        lat.push([mx, mz]);
        mext.push(s.halfW * Math.abs(mx * dir[k][0] + mz * dir[k][1]));
      }
    }
    const ya = this.nodes[s.a].y, yb = this.nodes[s.b].y;
    const eff: number[] = [];
    let total = 0;
    for (let k = 0; k < n; k++) {
      let e = len[k] - mext[k] - mext[k + 1];
      if (e < 0.05) e = 0;
      eff.push(e); total += e;
    }
    if (total <= 0 && Math.abs(ya - yb) > 1e-6) { this.warnings.push(`segment ${s.seg.id}: no room for its ramp`); }
    const vy: number[] = [ya];
    let acc = 0;
    for (let k = 0; k < n; k++) { acc += eff[k]; vy.push(total > 0 ? ya + (yb - ya) * (acc / total) : (k === n - 1 ? yb : ya)); }
    vy[n] = yb;
    let arc = 0;
    const push = (x: number, z: number, lx: number, lz: number, y: number, sAt: number): void => {
      s.stations.push({ x, z, lx, lz, y, s: sAt });
    };
    push(v[0][0], v[0][1], lat[0][0], lat[0][1], vy[0], 0);
    for (let k = 0; k < n; k++) {
      const d = dir[k], lx = d[1], lz = -d[0];
      const ramp = Math.abs(vy[k + 1] - vy[k]) > 1e-9;
      const m0 = mext[k], m1 = mext[k + 1];
      const mark = (at: number, y: number): void => {
        push(v[k][0] + d[0] * at, v[k][1] + d[1] * at, lx, lz, y, arc + at);
        s.spanDir.push(d);
      };
      if (ramp && m0 > 1e-6) mark(m0, vy[k]);
      if (ramp && m1 > 1e-6) mark(len[k] - m1, vy[k + 1]);
      push(v[k + 1][0], v[k + 1][1], lat[k + 1][0], lat[k + 1][1], vy[k + 1], arc + len[k]);
      s.spanDir.push(d);
      arc += len[k];
    }
    s.length = arc;
    let minY = Infinity, maxY = -Infinity, slope = 0;
    for (let i = 0; i < s.stations.length; i++) {
      const st = s.stations[i];
      minY = Math.min(minY, st.y); maxY = Math.max(maxY, st.y);
      if (i + 1 < s.stations.length) {
        const nx = s.stations[i + 1], d = s.spanDir[i];
        const l = Math.max(1e-3, (nx.x - st.x) * d[0] + (nx.z - st.z) * d[1]);
        s.spanLen.push(l);
        slope = Math.max(slope, Math.abs(nx.y - st.y) / l);
      }
    }
    s.minY = minY; s.maxY = maxY; s.slope = slope; s.stairs = slope > STAIR_SLOPE;
  }

  private addWall(w: Omit<Wall, 'nx' | 'nz' | 'thickness'>): number {
    const ex = w.bx - w.ax, ez = w.bz - w.az, l = Math.hypot(ex, ez) || 1;
    const wall: Wall = { ...w, nx: ez / l, nz: -ex / l, thickness: 0.3 };
    return this.walls.push(wall) - 1;
  }

  private addPiece(p: Omit<Piece, 'minX' | 'maxX' | 'minZ' | 'maxZ'>): void {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const q of p.ring) {
      if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0];
      if (q[1] < minZ) minZ = q[1]; if (q[1] > maxZ) maxZ = q[1];
    }
    this.pieces.push({ ...p, minX, maxX, minZ, maxZ });
  }

  private buildSegmentPieces(s: LaidSegment): void {
    const st = s.stations, h = s.halfW;
    for (let i = 0; i + 1 < st.length; i++) {
      const a = st[i], b = st[i + 1], d = s.spanDir[i];
      const ap: XZ = [a.x + a.lx * h, a.z + a.lz * h], am: XZ = [a.x - a.lx * h, a.z - a.lz * h];
      const bp: XZ = [b.x + b.lx * h, b.z + b.lz * h], bm: XZ = [b.x - b.lx * h, b.z - b.lz * h];
      this.addPiece({
        ring: [ap, bp, bm, am], owner: 'seg', index: s.index, span: i,
        y0: a.y, y1: b.y, ox: a.x, oz: a.z, dx: d[0], dz: d[1], len: s.spanLen[i], h: s.height,
      });
      // plus side runs with the travel direction, minus side against it (solid on the (ez,-ex) side)
      s.walls.push(this.addWall({ ax: ap[0], az: ap[1], bx: bp[0], bz: bp[1], ay: a.y, by: b.y, h: s.height, owner: 'seg', index: s.index, span: i, side: 1 }));
      s.walls.push(this.addWall({ ax: bm[0], az: bm[1], bx: am[0], bz: am[1], ay: b.y, by: a.y, h: s.height, owner: 'seg', index: s.index, span: i, side: -1 }));
    }
  }

  // ------------------------------------------------------------------ nodes
  private buildNode(n: LaidNode): void {
    const k = n.arms.length;
    if (k === 0) { this.warnings.push(`node ${n.node.id} has no segments`); return; }
    const ring: XZ[] = [];
    const chains: XZ[][] = [];
    if (n.chamber && n.node.size) {
      const hx = n.node.size[0] / 2, hz = n.node.size[1] / 2, px = n.node.pos[0], pz = n.node.pos[1];
      const corners: XZ[] = [[px - hx, pz - hz], [px + hx, pz - hz], [px + hx, pz + hz], [px - hx, pz + hz]];
      const sideLen = [2 * hx, 2 * hz, 2 * hx, 2 * hz];
      const param = (q: XZ): number => {
        let best = Infinity, u = 0, acc = 0;
        for (let e = 0; e < 4; e++) {
          const a = corners[e], b = corners[(e + 1) % 4];
          const ex = (b[0] - a[0]) / sideLen[e], ez = (b[1] - a[1]) / sideLen[e];
          const t = Math.min(sideLen[e], Math.max(0, (q[0] - a[0]) * ex + (q[1] - a[1]) * ez));
          const d = Math.hypot(a[0] + ex * t - q[0], a[1] + ez * t - q[1]);
          if (d < best) { best = d; u = acc + t; }
          acc += sideLen[e];
        }
        return u;
      };
      interface Bp { u: number; p: XZ; mouthStart: boolean; }
      const bps: Bp[] = [];
      let acc = 0;
      for (let e = 0; e < 4; e++) { bps.push({ u: acc, p: corners[e], mouthStart: false }); acc += sideLen[e]; }
      for (const a of n.arms) {
        const u0 = param(a.minus), u1 = param(a.plus);
        if (!(u1 > u0)) this.warnings.push(`chamber ${n.node.id}: a mouth wraps a corner`);
        bps.push({ u: u0, p: a.minus, mouthStart: true }, { u: u1, p: a.plus, mouthStart: false });
      }
      bps.sort((a, b) => a.u - b.u);
      let chain: XZ[] = [];
      // start right after a mouth so chains never wrap
      let start = bps.findIndex((b) => b.mouthStart);
      start = start < 0 ? 0 : (start + 1) % bps.length;
      for (let i = 0; i < bps.length; i++) {
        const b = bps[(start + i) % bps.length];
        ring.push(b.p);
        chain.push(b.p);
        if (b.mouthStart) { chains.push(chain); chain = []; }
      }
      if (chain.length) { if (chains.length) chains[0] = chain.concat(chains[0]); else { chain.push(chain[0]); chains.push(chain); } }
    } else {
      for (let i = 0; i < k; i++) {
        const ai = n.arms[i], aj = n.arms[(i + 1) % k];
        const c = this.corner(n, i, (i + 1) % k);
        const chain = dropCollinear(dedupe([ai.plus, ...c.pts, aj.minus], false), 0.08);
        ring.push(ai.minus, ...chain);
        chains.push(chain);
      }
    }
    const clean = dedupe(ring, true);
    if (clean.length >= 3 && Math.abs(ringArea(clean)) > 0.02) {
      n.ring = clean;
      this.addPiece({ ring: clean, owner: 'node', index: n.index, span: 0, y0: n.y, y1: n.y, ox: n.node.pos[0], oz: n.node.pos[1], dx: 1, dz: 0, len: 1, h: n.ceil });
    }
    for (const chain of chains) {
      const c = dedupe(chain, false);
      for (let i = 0; i + 1 < c.length; i++) {
        n.walls.push(this.addWall({ ax: c[i][0], az: c[i][1], bx: c[i + 1][0], bz: c[i + 1][1], ay: n.y, by: n.y, h: n.ceil, owner: 'node', index: n.index, span: 0, side: 0 }));
      }
    }
  }

  private assignFeature(n: LaidNode): void {
    const node = n.node;
    let kind: FeatureKind | null = null;
    let pref: XZ | null = null;
    if (node.kind === 'access') {
      kind = node.accessKind === 'portal' ? 'portal' : node.accessKind === 'stair' ? 'stair' : node.accessKind === 'hatch' ? 'hatch' : 'door';
      if (kind === 'portal') {
        const osm = n.arms.find((a) => this.segs[a.seg].seg.source === 'osm');
        if (osm) pref = [-osm.dx, -osm.dz];
      } else if (node.surfacePos) {
        const dx = node.surfacePos[0] - node.pos[0], dz = node.surfacePos[1] - node.pos[1], l = Math.hypot(dx, dz);
        if (l > 0.2) pref = [dx / l, dz / l];
      }
    } else if (node.kind === 'deadend') {
      const label = (node.label ?? '').toLowerCase();
      if (label.includes('brick')) kind = 'arch';
      else if (label.includes('bulkhead')) kind = 'bulkhead';
      else if (label.includes('sump')) kind = 'grate';
      else if (label.includes('collapsed')) kind = 'rubble';
      else kind = (['arch', 'grate', 'ladder'] as const)[hashString(node.id) % 3];
    }
    if (!kind) return;
    let best = -1, bestScore = -Infinity;
    for (const wi of n.walls) {
      const w = this.walls[wi];
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
      if (len < 1.5) continue;
      const score = (pref ? (w.nx * pref[0] + w.nz * pref[1]) * 2 : 0) + Math.min(len, 4) * 0.1;
      if (score > bestScore) { bestScore = score; best = wi; }
    }
    if (best < 0) { this.warnings.push(`node ${node.id}: no wall for its ${kind}`); return; }
    const w = this.walls[best];
    const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
    const open = kind === 'portal' || kind === 'stair';
    const width = kind === 'portal' ? Math.max(1.2, len - 0.5) : kind === 'stair' ? Math.min(1.5, len - 0.4) : kind === 'arch' || kind === 'rubble' || kind === 'bulkhead' ? Math.min(1.7, len - 0.3) : Math.min(1.0, len - 0.3);
    const height = kind === 'portal' ? w.h - 0.25 : Math.min(2.1, w.h - 0.3);
    w.feature = { kind, u: len / 2, width, height, open };
    n.featureWall = best;
  }

  // ------------------------------------------------------------------ queries
  private index(): void {
    this.pieces.forEach((p, i) => {
      for (let cx = Math.floor(p.minX / CELL); cx <= Math.floor(p.maxX / CELL); cx++) {
        for (let cz = Math.floor(p.minZ / CELL); cz <= Math.floor(p.maxZ / CELL); cz++) {
          const k = cellKey(cx, cz), list = this.cells.get(k);
          if (list) list.push(i); else this.cells.set(k, [i]);
        }
      }
    });
  }

  static pieceFloor(p: Piece, x: number, z: number): number {
    if (p.y0 === p.y1) return p.y0;
    let t = ((x - p.ox) * p.dx + (z - p.oz) * p.dz) / p.len;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return p.y0 + (p.y1 - p.y0) * t;
  }

  /**
   * The walkable piece under (x, z), or null in the void. Where tunnels cross at different levels `nearY`
   * (the walker's current feet height) picks the closest floor; without it the highest floor wins.
   */
  pieceAt(x: number, z: number, nearY?: number): Piece | null {
    const list = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return null;
    let best: Piece | null = null, bestD = Infinity;
    for (let i = 0; i < list.length; i++) {
      const p = this.pieces[list[i]];
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      if (!pointInRing(x, z, p.ring)) continue;
      const y = TunnelLayout.pieceFloor(p, x, z);
      const d = nearY === undefined ? -y : Math.abs(y - nearY);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  /** Floor height under (x, z), or NaN outside the tunnels. */
  floorAt(x: number, z: number, nearY?: number): number {
    const p = this.pieceAt(x, z, nearY);
    return p ? TunnelLayout.pieceFloor(p, x, z) : NaN;
  }

  /** True when (x, z) is inside walkable space whose floor..ceiling range overlaps [y0, y1]. */
  insideWalkable(x: number, z: number, y0 = -Infinity, y1 = Infinity): boolean {
    const list = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const p = this.pieces[list[i]];
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      if (!pointInRing(x, z, p.ring)) continue;
      const y = TunnelLayout.pieceFloor(p, x, z);
      if (y < y1 && y + p.h > y0) return true;
    }
    return false;
  }

  node(id: string): LaidNode {
    const i = this.nodeIndex.get(id);
    if (i === undefined) throw new Error(`tunnels: unknown node ${id}`);
    return this.nodes[i];
  }

  /** Point `dist` metres into the network from a node (along its first arm, or its centre for rooms). */
  standPoint(nodeIndex: number, dist = 1.2): { x: number; z: number; y: number; yaw: number } {
    const n = this.nodes[nodeIndex];
    let arm = n.arms[0];
    if (n.featureWall >= 0 && n.arms.length > 1) {
      // face away from the feature wall: pick the arm most opposed to the wall normal
      const w = this.walls[n.featureWall];
      let best = Infinity;
      for (const a of n.arms) { const d = a.dx * w.nx + a.dz * w.nz; if (d < best) { best = d; arm = a; } }
    }
    let x = n.node.pos[0], z = n.node.pos[1];
    if (n.ring.length < 3 && arm) { x += arm.dx * dist; z += arm.dz * dist; }
    const yaw = arm ? Math.atan2(-arm.dx, -arm.dz) : 0;
    const y = this.floorAt(x, z, n.y);
    return { x, z, y: Number.isFinite(y) ? y : n.y, yaw };
  }
}

export function buildTunnelLayout(file: TunnelFile, opts?: LayoutOptions): TunnelLayout {
  return new TunnelLayout(file, opts);
}
