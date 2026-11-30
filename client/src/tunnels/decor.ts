// Deterministic placement of everything that dresses the bare tunnel shell (pure, no three.js):
// lamp fixtures, pipe / conduit runs, hangers, colour bands, valves, puddles, drains, steam vents,
// stamp pedestals and chamber map boards. The same input always gives the same output (hash of ids).
//
// The utility dressing is FICTIONAL but plausible: an insulated steam main and a chilled-water line on one
// upper corner, electrical conduits on the other wall. Real OSM underpasses get lamps only.

import type { TunnelStamp, XZ } from '../../../shared/types.ts';
import { hashString } from '../core/math.ts';
import type { LaidNode, LaidSegment, Station, TunnelLayout, Wall } from './layout.ts';
import { ceilingAt, vaultRise } from './profile.ts';

export type PipeKind = 'steam' | 'chilled' | 'electrical';
export type RGB = [number, number, number];

export interface Lamp {
  x: number; y: number; z: number;
  color: RGB; intensity: number; radius: number;
  flicker: boolean;
  /** False for light that has no fixture (daylight at portals, glow from a stair well). */
  fixture: boolean;
  /** Burnt-out fixture: drawn, but gives no light. */
  dead: boolean;
  owner: 'seg' | 'node'; index: number;
  /** Arc length along the segment (segment lamps). */
  s: number;
  phase: number;
}

export interface PipeRun {
  kind: PipeKind;
  radius: number;
  owner: 'seg' | 'node'; index: number;
  /** Centreline, flat xyz triples. */
  pts: number[];
  capStart: boolean; capEnd: boolean;
}

export interface Fitting {
  kind: 'hanger' | 'band' | 'valve';
  x: number; y: number; z: number;
  /** Unit direction of the run in plan. */
  dx: number; dz: number;
  /** band: pipe radius; hanger: drop below the ceiling; valve: pipe radius */
  size: number;
  /** band colour / valve wheel colour. */
  color: RGB;
  /** hanger / valve: +1 or -1, the side of the tunnel the run is on (towards lateral L). */
  side: number;
}

export interface Puddle { x: number; y: number; z: number; rx: number; rz: number; yaw: number; owner: 'seg' | 'node'; index: number; }
export interface Drain { x: number; y: number; z: number; dx: number; dz: number; owner: 'seg' | 'node'; index: number; }
export interface Vent { x: number; y: number; z: number; }

/** Machinery along a chamber wall (purely decorative, but solid). u0..u1 are metres along the wall from its a end. */
export interface ChamberProp { node: number; kind: 'manifold' | 'tank'; wall: number; u0: number; u1: number; }
/** Extra solids for the collision world: stamp pedestals and chamber machinery. */
export interface Obstacle { ring: XZ[]; y0: number; y1: number; }

export interface StampSpot { stamp: TunnelStamp; node: number; x: number; y: number; z: number; }
export interface MapBoard { node: number; x: number; y: number; z: number; nx: number; nz: number; w: number; h: number; }

export const PIPE_COLORS: Record<PipeKind, { body: RGB; band: RGB }> = {
  steam: { body: [0.62, 0.6, 0.54], band: [0.95, 0.38, 0.08] },
  chilled: { body: [0.2, 0.33, 0.42], band: [0.25, 0.7, 0.95] },
  electrical: { body: [0.42, 0.43, 0.44], band: [0.95, 0.82, 0.1] },
};

export const LAMP_WARM: RGB = [1.0, 0.74, 0.42];
export const LAMP_COOL: RGB = [0.8, 0.9, 1.0];
export const LAMP_ROOM: RGB = [0.78, 1.0, 0.86];
export const DAYLIGHT: RGB = [0.72, 0.86, 1.0];

export interface SegSample { x: number; y: number; z: number; lx: number; lz: number; dx: number; dz: number; }

/** Point on a segment's (trimmed) centreline at arc length s, with the lateral vector there. */
export function segSample(seg: LaidSegment, s: number, out?: SegSample): SegSample {
  const st = seg.stations;
  let i = 0;
  while (i + 2 < st.length && st[i + 1].s < s) i++;
  const a = st[i], b = st[i + 1];
  const span = Math.max(1e-6, b.s - a.s);
  const t = Math.min(1, Math.max(0, (s - a.s) / span));
  const o = out ?? { x: 0, y: 0, z: 0, lx: 0, lz: 0, dx: 0, dz: 0 };
  o.x = a.x + (b.x - a.x) * t; o.z = a.z + (b.z - a.z) * t; o.y = a.y + (b.y - a.y) * t;
  o.lx = a.lx + (b.lx - a.lx) * t; o.lz = a.lz + (b.lz - a.lz) * t;
  o.dx = seg.spanDir[i][0]; o.dz = seg.spanDir[i][1];
  return o;
}

/** Stations resampled so that no step is longer than `step` metres (spans are straight, so this is exact). */
export function denseStations(seg: LaidSegment, step: number): Station[] {
  const out: Station[] = [];
  const st = seg.stations;
  for (let i = 0; i + 1 < st.length; i++) {
    const a = st[i], b = st[i + 1];
    const n = Math.max(1, Math.ceil((b.s - a.s) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, lx: a.lx + (b.lx - a.lx) * t, lz: a.lz + (b.lz - a.lz) * t, y: a.y + (b.y - a.y) * t, s: a.s + (b.s - a.s) * t });
    }
  }
  const last = st[st.length - 1];
  out.push({ ...last });
  return out;
}

function h01(id: string, salt: string): number { return hashString(id + '|' + salt) / 4294967296; }

/** +1 / -1: which lateral side the steam + chilled pipes run on (north / west side of the bore). */
export function pipeSide(seg: LaidSegment): number {
  const s0 = seg.stations[0];
  const l = Math.hypot(s0.lx, s0.lz) || 1;
  return (s0.lx / l) * -0.3 + (s0.lz / l) * -1 >= 0 ? 1 : -1;
}

export function hasUtilities(seg: LaidSegment): boolean { return seg.seg.source === 'procedural' && !seg.stairs; }

interface RunSpec { kind: PipeKind; radius: number; u: number; v: number; }

/** Lateral offset / height of each run in a segment's cross-section. */
export function runSpecs(seg: LaidSegment): RunSpec[] {
  if (!hasUtilities(seg)) return [];
  const side = pipeSide(seg), hw = seg.halfW, H = seg.height, vault = seg.vaulted;
  const out: RunSpec[] = [];
  const us = side * (hw - 0.32);
  out.push({ kind: 'steam', radius: 0.13, u: us, v: ceilingAt(hw, H, vault, us) - 0.13 - 0.1 });
  if (seg.seg.role !== 'spur') {
    const uc = side * (hw - 0.68);
    out.push({ kind: 'chilled', radius: 0.085, u: uc, v: ceilingAt(hw, H, vault, uc) - 0.085 - 0.1 });
  }
  const top = vault ? H - vaultRise(hw, H) : H;
  out.push({ kind: 'electrical', radius: 0.035, u: -side * (hw - 0.06), v: top - 0.22 });
  out.push({ kind: 'electrical', radius: 0.035, u: -side * (hw - 0.06), v: top - 0.36 });
  return out;
}

export class TunnelDecor {
  readonly segLamps: Lamp[][] = [];
  readonly nodeLamps: Lamp[][] = [];
  readonly segRuns: PipeRun[][] = [];
  readonly nodeRuns: PipeRun[][] = [];
  readonly segFittings: Fitting[][] = [];
  readonly segPuddles: Puddle[][] = [];
  readonly nodePuddles: Puddle[][] = [];
  readonly segDrains: Drain[][] = [];
  readonly segVents: Vent[][] = [];
  readonly stamps: StampSpot[] = [];
  readonly boards: MapBoard[] = [];
  readonly chamberProps: ChamberProp[] = [];
  readonly obstacles: Obstacle[] = [];

  constructor(readonly layout: TunnelLayout) {
    for (const s of layout.segs) this.dressSegment(s);
    for (const n of layout.nodes) this.dressNode(n);
    for (const stamp of layout.file.stamps) {
      const ni = layout.nodeIndex.get(stamp.nodeId);
      if (ni === undefined) continue;
      const p = this.pedestalSpot(layout.nodes[ni]);
      this.stamps.push({ stamp, node: ni, x: p[0], y: p[1], z: p[2] });
      const ring: XZ[] = [];
      for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; ring.push([p[0] + Math.cos(a) * 0.26, p[2] + Math.sin(a) * 0.26]); }
      this.obstacles.push({ ring, y0: p[1], y1: p[1] + 1 });
    }
  }

  // ---------------------------------------------------------------- segments
  private dressSegment(seg: LaidSegment): void {
    const id = seg.seg.id, L = seg.length;
    const lamps: Lamp[] = [], runs: PipeRun[] = [], fits: Fitting[] = [], puddles: Puddle[] = [], drains: Drain[] = [], vents: Vent[] = [];
    const tmp: SegSample = { x: 0, y: 0, z: 0, lx: 0, lz: 0, dx: 0, dz: 0 };
    const osm = seg.seg.source === 'osm';

    // lamps: every 12-16 m on the crown
    const count = L < (seg.stairs ? 1.5 : 5) ? 0 : Math.max(1, Math.round(L / 14));
    for (let i = 0; i < count; i++) {
      const jitter = (h01(id, 'lamp' + i) - 0.5) * 0.3;
      const s = ((i + 0.5 + jitter) * L) / count;
      segSample(seg, s, tmp);
      const r = hashString(id + '|lampkind|' + i);
      const dead = !osm && r % 19 === 3;
      const flicker = !osm && !dead && r % 11 === 5;
      lamps.push({
        x: tmp.x, y: tmp.y + seg.height - 0.14, z: tmp.z,
        color: osm ? LAMP_COOL : LAMP_WARM, intensity: dead ? 0 : osm ? 1.6 : 1.5, radius: osm ? 12 : 9,
        flicker, fixture: true, dead, owner: 'seg', index: seg.index, s, phase: h01(id, 'ph' + i) * 40,
      });
    }

    // pipe runs
    const specs = runSpecs(seg);
    if (specs.length) {
      const dense = denseStations(seg, 3);
      const side = pipeSide(seg);
      for (const sp of specs) {
        const pts: number[] = [];
        for (const st of dense) pts.push(st.x + st.lx * sp.u, st.y + sp.v, st.z + st.lz * sp.u);
        runs.push({ kind: sp.kind, radius: sp.radius, owner: 'seg', index: seg.index, pts, capStart: true, capEnd: true });
      }
      const steam = specs[0], chilled = specs.find((q) => q.kind === 'chilled'), elec = specs.find((q) => q.kind === 'electrical')!;
      // hangers under the pipe rack every ~3.4 m
      const nh = Math.max(1, Math.floor(L / 3.4));
      for (let i = 0; i < nh; i++) {
        const s = ((i + 0.5) * L) / nh;
        segSample(seg, s, tmp);
        const um = chilled ? (steam.u + chilled.u) / 2 : steam.u;
        fits.push({
          kind: 'hanger', x: tmp.x + tmp.lx * um, y: tmp.y + steam.v - steam.radius - 0.02, z: tmp.z + tmp.lz * um,
          dx: tmp.dx, dz: tmp.dz, size: chilled ? 0.36 : 0.16, color: [0.3, 0.3, 0.31], side,
        });
      }
      // colour bands
      const band = (sp: RunSpec, every: number, salt: string): void => {
        const nb = Math.floor(L / every);
        for (let i = 0; i < nb; i++) {
          const s = ((i + 0.3 + h01(id, salt + i) * 0.4) * L) / nb;
          segSample(seg, s, tmp);
          fits.push({ kind: 'band', x: tmp.x + tmp.lx * sp.u, y: tmp.y + sp.v, z: tmp.z + tmp.lz * sp.u, dx: tmp.dx, dz: tmp.dz, size: sp.radius, color: PIPE_COLORS[sp.kind].band, side });
        }
      };
      band(steam, 9, 'bs');
      if (chilled) band(chilled, 11, 'bc');
      band(elec, 13, 'be');
      // valves on the steam main, some of them leak a little steam
      const nv = Math.floor(L / 42) + (h01(id, 'valve') < 0.35 && L > 12 ? 1 : 0);
      for (let i = 0; i < nv; i++) {
        const s = ((i + 0.25 + h01(id, 'vs' + i) * 0.5) * L) / nv;
        segSample(seg, s, tmp);
        const x = tmp.x + tmp.lx * steam.u, y = tmp.y + steam.v, z = tmp.z + tmp.lz * steam.u;
        fits.push({ kind: 'valve', x, y, z, dx: tmp.dx, dz: tmp.dz, size: steam.radius, color: [0.75, 0.1, 0.08], side });
        if (hashString(id + '|vent|' + i) % 3 === 0) vents.push({ x: x - tmp.lx * side * 0.2, y: y - 0.1, z: z - tmp.lz * side * 0.2 });
      }
    }

    // puddles + drains (procedural tunnels only; they sit off-centre)
    if (!osm && !seg.stairs) {
      const np = Math.floor(L / 38) + (h01(id, 'pud') < 0.3 ? 1 : 0);
      for (let i = 0; i < np; i++) {
        const s = ((i + 0.2 + h01(id, 'ps' + i) * 0.6) * L) / np;
        segSample(seg, s, tmp);
        const off = (h01(id, 'po' + i) - 0.5) * (seg.halfW * 0.9);
        const rx = 0.35 + h01(id, 'pr' + i) * 0.5;
        puddles.push({ x: tmp.x + tmp.lx * off, y: tmp.y + 0.012, z: tmp.z + tmp.lz * off, rx, rz: rx * (0.5 + h01(id, 'pq' + i) * 0.4), yaw: Math.atan2(tmp.dx, tmp.dz), owner: 'seg', index: seg.index });
      }
      const nd = Math.floor(L / 55);
      for (let i = 0; i < nd; i++) {
        const s = ((i + 0.5) * L) / nd + (h01(id, 'ds' + i) - 0.5) * 6;
        segSample(seg, Math.min(L - 0.5, Math.max(0.5, s)), tmp);
        drains.push({ x: tmp.x, y: tmp.y + 0.008, z: tmp.z, dx: tmp.dx, dz: tmp.dz, owner: 'seg', index: seg.index });
      }
    }
    this.segLamps.push(lamps); this.segRuns.push(runs); this.segFittings.push(fits);
    this.segPuddles.push(puddles); this.segDrains.push(drains); this.segVents.push(vents);
  }

  // ---------------------------------------------------------------- nodes
  private dressNode(n: LaidNode): void {
    const lamps: Lamp[] = [], runs: PipeRun[] = [], puddles: Puddle[] = [];
    const lay = this.layout, node = n.node, px = node.pos[0], pz = node.pos[1];
    const base = { fixture: true, dead: false, flicker: false, owner: 'node' as const, index: n.index, s: 0, phase: h01(node.id, 'ph') * 40 };
    if (n.chamber && node.size) {
      const hx = node.size[0] / 2, hz = node.size[1] / 2;
      for (const [sx, sz] of [[-1, -1], [1, 1], [1, -1], [-1, 1]]) {
        lamps.push({ ...base, x: px + sx * hx * 0.5, y: n.y + n.ceil - 0.14, z: pz + sz * hz * 0.5, color: LAMP_ROOM, intensity: 1.7, radius: 13 });
      }
      // map board on the longest plain wall
      const wi = this.longestWall(n, true);
      if (wi >= 0) {
        const w = lay.walls[wi];
        this.boards.push({ node: n.index, x: (w.ax + w.bx) / 2 - w.nx * 0.04, y: n.y + 1.55, z: (w.az + w.bz) / 2 - w.nz * 0.04, nx: -w.nx, nz: -w.nz, w: 1.5, h: 1.5 });
      }
      // machinery on the two longest remaining walls: a valve manifold and a receiver tank
      const free = n.walls.filter((q) => q !== wi && q !== n.featureWall)
        .map((q) => ({ q, len: Math.hypot(lay.walls[q].bx - lay.walls[q].ax, lay.walls[q].bz - lay.walls[q].az) }))
        .filter((q) => q.len >= 2.4).sort((a, b) => b.len - a.len || a.q - b.q);
      (['manifold', 'tank'] as const).forEach((kind, i) => {
        const pick = free[i];
        if (!pick) return;
        const w = lay.walls[pick.q];
        const span = Math.min(kind === 'manifold' ? 4.4 : 2.6, pick.len - 0.9);
        const u0 = (pick.len - span) / 2, u1 = u0 + span, depth = kind === 'manifold' ? 0.62 : 1.38;
        this.chamberProps.push({ node: n.index, kind, wall: pick.q, u0, u1 });
        const ex = (w.bx - w.ax) / pick.len, ez = (w.bz - w.az) / pick.len;
        const at = (u: number, d: number): XZ => [w.ax + ex * u - w.nx * d, w.az + ez * u - w.nz * d];
        this.obstacles.push({ ring: [at(u0 - 0.1, 0), at(u1 + 0.1, 0), at(u1 + 0.1, depth), at(u0 - 0.1, depth)], y0: n.y, y1: n.y + 2.2 });
      });
    } else if (n.ring.length >= 3 && n.arms.length >= 3) {
      const osm = n.arms.every((a) => lay.segs[a.seg].seg.source === 'osm');
      lamps.push({ ...base, x: px, y: n.y + n.ceil - 0.14, z: pz, color: osm ? LAMP_COOL : LAMP_WARM, intensity: 1.3, radius: 11, flicker: hashString(node.id) % 9 === 0 });
    }
    // light that comes with the node's feature
    if (n.featureWall >= 0) {
      const w = lay.walls[n.featureWall], f = w.feature!;
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az) || 1;
      const ex = (w.bx - w.ax) / len, ez = (w.bz - w.az) / len;
      const fx = w.ax + ex * f.u, fz = w.az + ez * f.u;
      if (f.kind === 'portal') lamps.push({ ...base, x: fx - w.nx * 0.5, y: n.y + f.height * 0.6, z: fz - w.nz * 0.5, color: DAYLIGHT, intensity: 3.2, radius: 20, fixture: false });
      else if (f.kind === 'stair') lamps.push({ ...base, x: fx + w.nx * 1.4, y: n.y + 2.4, z: fz + w.nz * 1.4, color: DAYLIGHT, intensity: 2.0, radius: 12, fixture: false });
      else if (f.kind === 'hatch') lamps.push({ ...base, x: fx - w.nx * 0.5, y: n.y + n.ceil - 0.1, z: fz - w.nz * 0.5, color: DAYLIGHT, intensity: 0.9, radius: 7, fixture: false });
      else if (f.kind === 'door') lamps.push({ ...base, x: fx - w.nx * 1.1, y: n.y + n.ceil - 0.14, z: fz - w.nz * 1.1, color: LAMP_ROOM, intensity: 0.9, radius: 8 });
      else if (f.kind === 'grate' && (node.label ?? '').toLowerCase().includes('sump')) {
        puddles.push({ x: fx - w.nx * 1.3, y: n.y + 0.012, z: fz - w.nz * 1.3, rx: 1.0, rz: 0.85, yaw: 0, owner: 'node', index: n.index });
      }
    }
    // carry pipes straight across between opposite arms
    for (let i = 0; i < n.arms.length; i++) {
      for (let j = i + 1; j < n.arms.length; j++) {
        const a = n.arms[i], b = n.arms[j];
        if (a.dx * b.dx + a.dz * b.dz > -0.97) continue;
        const ra = this.segRuns[a.seg], rb = this.segRuns[b.seg];
        if (!ra || !rb) continue;
        const used = new Set<number>();
        for (const run of ra) {
          const pa = endOf(run, a.atA);
          let best = -1, bd = 0.75;
          rb.forEach((other, k) => {
            if (other.kind !== run.kind || used.has(k)) return;
            const pb = endOf(other, b.atA);
            // lateral + vertical mismatch (distance from the straight continuation)
            const along = (pb[0] - pa[0]) * a.dx + (pb[2] - pa[2]) * a.dz;
            const lat = Math.hypot(pb[0] - pa[0] - a.dx * along, pb[2] - pa[2] - a.dz * along, pb[1] - pa[1]);
            if (lat < bd) { bd = lat; best = k; }
          });
          if (best < 0) continue;
          used.add(best);
          const other = rb[best], pb = endOf(other, b.atA);
          if (a.atA) run.capStart = false; else run.capEnd = false;
          if (b.atA) other.capStart = false; else other.capEnd = false;
          if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]) > 1e-3) {
            runs.push({ kind: run.kind, radius: run.radius, owner: 'node', index: n.index, pts: [...pa, ...pb], capStart: false, capEnd: false });
          }
        }
      }
    }
    this.nodeLamps.push(lamps); this.nodeRuns.push(runs); this.nodePuddles.push(puddles);
  }

  /** Longest wall of a node; plain = skip the wall that carries the node's feature. */
  longestWall(n: LaidNode, plain: boolean): number {
    let best = -1, bl = 0;
    for (const wi of n.walls) {
      if (plain && wi === n.featureWall) continue;
      const w = this.layout.walls[wi], l = Math.hypot(w.bx - w.ax, w.bz - w.az);
      if (l > bl + 1e-6) { bl = l; best = wi; }
    }
    return best;
  }

  /** Where a stamp pedestal stands at a node: tucked against a wall, clear of the walking line. */
  private pedestalSpot(n: LaidNode): [number, number, number] {
    const lay = this.layout, node = n.node;
    const inset = 0.45;
    const tryPoint = (x: number, z: number): [number, number, number] | null => {
      const y = lay.floorAt(x, z, n.y);
      if (!Number.isFinite(y)) return null;
      // keep the whole pedestal inside walkable space
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        if (!lay.insideWalkable(x + Math.cos(a) * 0.32, z + Math.sin(a) * 0.32, n.y - 1, n.y + 1)) return null;
      }
      return [x, y, z];
    };
    if (n.chamber && node.size) {
      const p = tryPoint(node.pos[0] + node.size[0] * 0.22, node.pos[1] + node.size[1] * 0.22);
      if (p) return p;
    }
    const candidates: Wall[] = [];
    const plain = this.longestWall(n, true);
    if (plain >= 0) candidates.push(lay.walls[plain]);
    if (n.featureWall >= 0) candidates.push(lay.walls[n.featureWall]);
    for (const w of candidates) {
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
      const isFeature = w === lay.walls[n.featureWall];
      const u = isFeature ? Math.max(len / 2, len - inset) : len / 2;
      const depth = isFeature && w.feature && (w.feature.kind === 'rubble' || w.feature.kind === 'stair' || w.feature.kind === 'portal') ? 1.5 : inset;
      const x = w.ax + ((w.bx - w.ax) / len) * u - w.nx * depth, z = w.az + ((w.bz - w.az) / len) * u - w.nz * depth;
      const p = tryPoint(x, z);
      if (p) return p;
    }
    // plain joint: stand beside the centreline of the first arm
    const arm = n.arms[0];
    if (arm) {
      const off = arm.halfW - inset;
      for (const d of [0.6, 1.5, 0]) {
        const p = tryPoint(node.pos[0] + arm.dx * d + arm.dz * off, node.pos[1] + arm.dz * d - arm.dx * off);
        if (p) return p;
      }
    }
    return [node.pos[0], n.y, node.pos[1]];
  }

  /** Lamps that can light a segment's surfaces: its own, its end nodes' and the first few metres of its neighbours'. */
  lampsForSegment(si: number): Lamp[] {
    const s = this.layout.segs[si];
    const out = this.segLamps[si].slice();
    for (const ni of [s.a, s.b]) {
      out.push(...this.nodeLamps[ni]);
      for (const arm of this.layout.nodes[ni].arms) {
        if (arm.seg === si) continue;
        const other = this.layout.segs[arm.seg];
        for (const l of this.segLamps[arm.seg]) if ((arm.atA ? l.s : other.length - l.s) < 9) out.push(l);
      }
    }
    return out;
  }

  lampsForNode(ni: number): Lamp[] {
    const out = this.nodeLamps[ni].slice();
    for (const arm of this.layout.nodes[ni].arms) {
      const other = this.layout.segs[arm.seg];
      for (const l of this.segLamps[arm.seg]) if ((arm.atA ? l.s : other.length - l.s) < 13) out.push(l);
    }
    return out;
  }
}

function endOf(run: PipeRun, start: boolean): [number, number, number] {
  const p = run.pts, k = start ? 0 : p.length - 3;
  return [p[k], p[k + 1], p[k + 2]];
}

/**
 * Baked light at a surface point (pure): cool ambient plus every lamp in reach with a soft inverse-square
 * falloff and a wrapped Lambert term. Writes linear RGB into out[o..o+2].
 */
export function bakeLight(
  lamps: readonly Lamp[], x: number, y: number, z: number, nx: number, ny: number, nz: number,
  out: number[] | Float32Array, o: number,
): void {
  let r = 0.02, g = 0.026, b = 0.034;
  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    if (l.intensity <= 0) continue;
    const dx = l.x - x, dy = l.y - y, dz = l.z - z;
    const d2 = dx * dx + dy * dy + dz * dz, R = l.radius;
    if (d2 >= R * R) continue;
    const d = Math.sqrt(d2) || 1e-3;
    const win = 1 - d2 / (R * R);
    const ndl = (dx * nx + dy * ny + dz * nz) / d;
    const wrap = 0.3 + 0.7 * (ndl > 0 ? ndl : 0);
    const k = (l.intensity * (l.flicker ? 0.45 : 1) * win * win * wrap) / (1 + d2 / 3.6);
    r += l.color[0] * k; g += l.color[1] * k; b += l.color[2] * k;
  }
  out[o] = r; out[o + 1] = g; out[o + 2] = b;
}

export function buildTunnelDecor(layout: TunnelLayout): TunnelDecor { return new TunnelDecor(layout); }
