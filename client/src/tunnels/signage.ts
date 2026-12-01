// Stencilled signage (pure): what every sign says and where it goes. Rendering (canvas atlas + quads) lives in
// render.ts. Text comes from node labels, segment names, the nav graph (distance to the nearest exit through
// each junction arm) and the file's disclaimer.

import type { TunnelFile, TunnelNode } from '../../../shared/types.ts';
import { pipeSide, segSample, type SegSample } from './decor.ts';
import type { LaidNode, LaidSegment, TunnelLayout } from './layout.ts';
import { vaultRise } from './profile.ts';
import type { TunnelNav } from './nav.ts';

export type SignStyle = 'plate' | 'stencil' | 'floor' | 'notice';

export interface SignSpec {
  id: string;
  style: SignStyle;
  /** Upper-case lines; a leading "↑ " is drawn as an arrow glyph. */
  lines: string[];
  x: number; y: number; z: number;
  /** Wall signs: horizontal unit normal the sign faces. Floor signs: direction of the top of the text. */
  nx: number; nz: number;
  floor: boolean;
  w: number; h: number;
  owner: 'seg' | 'node'; index: number;
}

/** Full disclaimer for README / credits (the file's own wording plus the OSM attribution). */
export function tunnelDisclaimer(file: TunnelFile): string {
  return `${file.disclaimer.trim()} ${file.attribution.trim()}`.trim();
}

/** The disclaimer shortened to what fits on an entrance sign. */
export function shortDisclaimer(file: TunnelFile, realUnderpass = false): string[] {
  const d = file.disclaimer;
  const known = /imaginative approximation/i.test(d) && /not the real/i.test(d);
  if (!known) {
    const first = d.split(/(?<=\.)\s+/)[0] ?? d;
    return ['NOTICE', ...wrapText(first.toUpperCase(), 30).slice(0, 5)];
  }
  if (realUnderpass) {
    return ['NOTICE', 'THIS UNDERPASS IS REAL', '(OPENSTREETMAP). THE SIDE', 'TUNNELS BEYOND ARE AN', 'IMAGINATIVE APPROXIMATION,', 'NOT THE REAL UCLA TUNNELS.'];
  }
  return ['NOTICE', 'THESE TUNNELS ARE AN', 'IMAGINATIVE APPROXIMATION', 'MADE FOR EXPLORATION,', 'NOT THE REAL UCLA', 'UTILITY TUNNEL LAYOUT.'];
}

export function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > maxChars) { out.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

/** "↑ Dickson Court (hatch)" -> "DICKSON COURT HATCH"; "(daylight)" is dropped. */
export function exitName(node: TunnelNode): string {
  const raw = (node.label ?? node.id).replace(/^↑\s*/, '').replace(/\(daylight\)/i, '').replace(/[()]/g, ' ');
  return raw.replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Lines for the name plate of a node (every labelled node gets one). */
export function nodeSignLines(node: TunnelNode): string[] {
  const label = (node.label ?? '').trim();
  if (!label) return [];
  if (label.startsWith('↑')) {
    const body = wrapText(exitName(node), 22);
    return [`↑ ${body[0]}`, ...body.slice(1, 3)];
  }
  const parts = label.split(' / ').map((p) => p.trim().toUpperCase()).filter(Boolean);
  const lines: string[] = [];
  for (const p of parts) for (const l of wrapText(p, 30)) if (lines.length < 4) lines.push(l);
  return lines;
}

/** Floor stencil for one junction arm: distance to the nearest way out through that arm. */
export function directionLines(nav: TunnelNav, nodeId: string, segmentId: string): string[] {
  if (!nav.layout.nodeIndex.has(nodeId) || !nav.layout.segIndex.has(segmentId)) return [];
  const exit = nav.nearestExit(nodeId, segmentId);
  if (!exit) return ['NO EXIT', 'THIS WAY'];
  return [`↑ EXIT ${Math.max(1, Math.round(exit.distance))} M`, ...wrapText(exitName(exit.node), 22).slice(0, 2)];
}

export class TunnelSignage {
  readonly nodeSigns: SignSpec[][] = [];
  readonly segSigns: SignSpec[][] = [];

  constructor(readonly layout: TunnelLayout, readonly nav: TunnelNav) {
    for (const n of layout.nodes) this.nodeSigns.push(this.forNode(n));
    for (const s of layout.segs) this.segSigns.push(this.forSegment(s));
  }

  all(): SignSpec[] { return [...this.nodeSigns.flat(), ...this.segSigns.flat()]; }

  private forNode(n: LaidNode): SignSpec[] {
    const lay = this.layout, out: SignSpec[] = [];
    const lines = nodeSignLines(n.node);
    const base = { owner: 'node' as const, index: n.index };
    if (lines.length) {
      const plateH = 0.14 + 0.17 * lines.length, plateW = Math.min(2.2, 0.5 + 0.105 * Math.max(...lines.map((l) => l.length)));
      let placed = false;
      const fw = n.featureWall >= 0 ? lay.walls[n.featureWall] : null;
      if (fw && fw.feature && fw.feature.kind !== 'portal') {
        // above (or as high as possible over) the feature
        const len = Math.hypot(fw.bx - fw.ax, fw.bz - fw.az);
        const room = fw.h - fw.feature.height;
        const side = room < plateH + 0.06; // not enough room above: put it beside the feature
        const u = side ? Math.min(len - plateW / 2 - 0.05, fw.feature.u + fw.feature.width / 2 + plateW / 2 + 0.1) : fw.feature.u;
        if (!side || u - plateW / 2 > fw.feature.u + fw.feature.width / 2) {
          const y = side ? n.y + 1.7 : n.y + fw.feature.height + room / 2;
          out.push({ ...base, id: `label:${n.node.id}`, style: 'plate', lines, floor: false, w: Math.min(plateW, len - 1.1), h: side ? plateH : Math.min(plateH, room - 0.04),
            x: fw.ax + ((fw.bx - fw.ax) / len) * u - fw.nx * 0.02, y, z: fw.az + ((fw.bz - fw.az) / len) * u - fw.nz * 0.02, nx: -fw.nx, nz: -fw.nz });
          placed = true;
        }
      }
      if (!placed) {
        let best = -1, bl = 1.3;
        for (const wi of n.walls) {
          if (wi === n.featureWall) continue;
          const w = lay.walls[wi], l = Math.hypot(w.bx - w.ax, w.bz - w.az);
          if (l > bl) { bl = l; best = wi; }
        }
        if (best >= 0) {
          const w = lay.walls[best];
          // chambers also carry a map board in the middle of their longest wall: shift the plate above it
          const y = n.chamber ? n.y + 2.75 : n.y + 1.75;
          out.push({ ...base, id: `label:${n.node.id}`, style: 'plate', lines, floor: false, w: Math.min(plateW, bl - 0.1), h: plateH,
            x: (w.ax + w.bx) / 2 - w.nx * 0.02, y, z: (w.az + w.bz) / 2 - w.nz * 0.02, nx: -w.nx, nz: -w.nz });
          placed = true;
        }
      }
      if (!placed) {
        // no wall to hang it on (cross / straight joint / daylight portal): stencil it on the floor
        const arm = n.arms[0];
        const p = n.ring.length >= 3 || !arm ? { x: n.node.pos[0], z: n.node.pos[1] } : { x: n.node.pos[0] + arm.dx * 0.9, z: n.node.pos[1] + arm.dz * 0.9 };
        const w = Math.min(2.0, (arm ? arm.halfW * 2 : 2.4) - 0.3);
        const fy = lay.floorAt(p.x, p.z, n.y);
        out.push({ ...base, id: `label:${n.node.id}`, style: 'floor', lines, floor: true, w, h: Math.min(1.4, 0.2 + 0.26 * lines.length),
          x: p.x, y: (Number.isFinite(fy) ? fy : n.y) + 0.012, z: p.z, nx: arm ? arm.dx : 0, nz: arm ? arm.dz : -1 });
      }
    }
    // entrance notice (disclaimer) on the wall of the corridor that leads away from every access node
    if (n.node.kind === 'access' && n.arms.length) {
      const arm = n.arms.find((a) => lay.segs[a.seg].seg.source === 'procedural') ?? n.arms[0];
      const seg = lay.segs[arm.seg];
      const real = n.node.accessKind === 'portal';
      const d = Math.min(2.2, seg.length * 0.4);
      const side = pipeSide(seg);
      const sm: SegSample = { x: 0, y: 0, z: 0, lx: 0, lz: 0, dx: 0, dz: 0 };
      if (this.wallSpot(seg, arm.atA ? d : seg.length - d, side, sm) === null) segSample(seg, arm.atA ? d : seg.length - d, sm);
      const ll = Math.hypot(sm.lx, sm.lz) || 1, lx = sm.lx / ll, lz = sm.lz / ll;
      const wallTop = seg.vaulted ? seg.height - vaultRise(seg.halfW, seg.height) : seg.height - 0.5;
      const h = Math.min(0.86, wallTop - 0.5);
      out.push({ ...base, id: `notice:${n.node.id}`, style: 'notice', lines: shortDisclaimer(lay.file, real), floor: false, w: 1.3, h,
        x: sm.x + lx * side * (seg.halfW - 0.02), y: sm.y + wallTop - 0.1 - h / 2, z: sm.z + lz * side * (seg.halfW - 0.02), nx: -lx * side, nz: -lz * side });
    }
    // exit distances stencilled on the floor of every arm of a real junction
    if (n.arms.length >= 3) {
      for (const arm of n.arms) {
        const seg = lay.segs[arm.seg];
        if (seg.stairs) continue;
        const lines2 = directionLines(this.nav, n.node.id, seg.seg.id);
        if (!lines2.length) continue;
        const d = Math.min(1.7, seg.length * 0.3);
        const sm = segSample(seg, arm.atA ? d : seg.length - d);
        out.push({ ...base, id: `dir:${n.node.id}:${seg.seg.id}`, style: 'floor', lines: lines2, floor: true, w: Math.min(1.9, seg.halfW * 2 - 0.4), h: 0.3 + 0.27 * lines2.length,
          x: sm.x, y: sm.y + 0.012, z: sm.z, nx: arm.dx, nz: arm.dz });
      }
    }
    return out;
  }

  /**
   * Sample the segment near arc length s where a flat sign can sit on the `side` wall (not on a mitred bend):
   * fills `out` and returns the arc length used, or null when no such spot exists.
   */
  private wallSpot(seg: LaidSegment, s: number, side: number, out: SegSample): number | null {
    for (const off of [0, 1.5, -1.5, 3, -3, 5, -5, 8, -8]) {
      const at = s + off;
      if (at < 0.3 || at > seg.length - 0.3) continue;
      segSample(seg, at, out);
      const ll = Math.hypot(out.lx, out.lz);
      if (ll > 1.0005) continue; // inside a mitre
      const wx = out.x + (out.lx / ll) * side * seg.halfW, wz = out.z + (out.lz / ll) * side * seg.halfW;
      const ix = -(out.lx / ll) * side, iz = -(out.lz / ll) * side;
      let ok = true;
      // flat wall for a metre either side: inside in front, solid behind
      for (const t of [-1, 0, 1]) {
        const px = wx + out.dx * t, pz = wz + out.dz * t;
        if (!this.layout.insideWalkable(px + ix * 0.15, pz + iz * 0.15, out.y - 1, out.y + 1) || this.layout.insideWalkable(px - ix * 0.15, pz - iz * 0.15, out.y - 1, out.y + 1)) { ok = false; break; }
      }
      if (ok) return at;
    }
    return null;
  }

  private forSegment(s: LaidSegment): SignSpec[] {
    const out: SignSpec[] = [];
    const name = (s.seg.name ?? '').trim();
    if (!name || s.length < 10 || s.stairs) return out;
    const real = s.seg.source === 'osm';
    const text = real ? `${name.toUpperCase()} UNDERPASS` : name.replace(/\s*\(way\/\d+\)/, '').toUpperCase();
    const lines = wrapText(text, 28).slice(0, 2);
    const count = Math.max(1, Math.round(s.length / 48));
    const side = -pipeSide(s);
    const tmp: SegSample = { x: 0, y: 0, z: 0, lx: 0, lz: 0, dx: 0, dz: 0 };
    for (let i = 0; i < count; i++) {
      const at = this.wallSpot(s, ((i + 0.5) * s.length) / count + 1.2, side, tmp);
      if (at === null) continue;
      const ll = Math.hypot(tmp.lx, tmp.lz) || 1, lx = tmp.lx / ll, lz = tmp.lz / ll;
      out.push({ id: `name:${s.seg.id}:${i}`, style: 'stencil', lines, floor: false, w: Math.min(2.8, 0.3 + 0.12 * Math.max(...lines.map((l) => l.length))), h: 0.12 + 0.2 * lines.length,
        x: tmp.x + lx * side * (s.halfW - 0.015), y: tmp.y + 0.95, z: tmp.z + lz * side * (s.halfW - 0.015), nx: -lx * side, nz: -lz * side, owner: 'seg', index: s.index });
    }
    return out;
  }
}
