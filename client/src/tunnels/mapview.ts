// The "tunnel map": which segments the player has explored (pure tracker) and a schematic drawing of them on a
// 2D canvas context (only the tiny subset of the Canvas API below is used, so it can be tested with a fake).

import type { TunnelLayout } from './layout.ts';

export class ExploreTracker {
  readonly segments = new Set<string>();
  readonly nodes = new Set<string>();
  /** Bumped whenever something new is explored (cheap dirty check for redraws). */
  version = 0;

  constructor(private layout: TunnelLayout) {}

  /** Call with the player position; returns true when something new was explored. */
  visit(x: number, z: number, nearY?: number): boolean {
    const p = this.layout.pieceAt(x, z, nearY);
    if (!p) return false;
    let fresh = false;
    if (p.owner === 'seg') {
      const s = this.layout.segs[p.index];
      if (!this.segments.has(s.seg.id)) { this.segments.add(s.seg.id); fresh = true; }
    } else {
      const n = this.layout.nodes[p.index];
      if (!this.nodes.has(n.node.id)) { this.nodes.add(n.node.id); fresh = true; }
    }
    if (fresh) this.version++;
    return fresh;
  }

  /** Fraction of the network length explored, 0..1. */
  get fraction(): number {
    let total = 0, seen = 0;
    for (const s of this.layout.segs) { total += s.seg.length; if (this.segments.has(s.seg.id)) seen += s.seg.length; }
    return total > 0 ? seen / total : 0;
  }

  toJSON(): { segments: string[]; nodes: string[] } { return { segments: [...this.segments], nodes: [...this.nodes] }; }
  restore(data: { segments?: string[]; nodes?: string[] }): void {
    for (const s of data.segments ?? []) if (this.layout.segIndex.has(s)) this.segments.add(s);
    for (const n of data.nodes ?? []) if (this.layout.nodeIndex.has(n)) this.nodes.add(n);
    this.version++;
  }
}

/** The subset of CanvasRenderingContext2D the schematic needs. */
export interface MapCtx {
  fillStyle: string | CanvasGradient | CanvasPattern; strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number; lineCap: CanvasLineCap; lineJoin: CanvasLineJoin; font: string; textAlign: CanvasTextAlign; textBaseline: CanvasTextBaseline; globalAlpha: number;
  beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; stroke(): void; fill(): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void; rect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void; fillText(text: string, x: number, y: number): void;
  setLineDash(d: number[]): void;
}

export interface MapProjection { scale: number; ox: number; oy: number; }

/** Fit the whole network into a w x h canvas with a margin; north is up. */
export function mapProjection(layout: TunnelLayout, w: number, h: number, margin = 24): MapProjection {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const n of layout.nodes) {
    minX = Math.min(minX, n.node.pos[0]); maxX = Math.max(maxX, n.node.pos[0]);
    minZ = Math.min(minZ, n.node.pos[1]); maxZ = Math.max(maxZ, n.node.pos[1]);
  }
  if (!layout.nodes.length) { minX = maxX = minZ = maxZ = 0; }
  const scale = Math.max(1e-6, Math.min((w - 2 * margin) / Math.max(1, maxX - minX), (h - 2 * margin) / Math.max(1, maxZ - minZ)));
  return { scale, ox: w / 2 - ((minX + maxX) / 2) * scale, oy: h / 2 - ((minZ + maxZ) / 2) * scale };
}

export interface MapDrawOptions {
  /** Explored segments / nodes; omit to draw everything as explored (debug view). */
  explored?: ExploreTracker;
  /** Draw unexplored tunnels as faint dashes (false hides them completely). */
  showUnexplored?: boolean;
  player?: { x: number; z: number; yaw?: number };
  collectedStamps?: ReadonlySet<string>;
  title?: string;
  footer?: string;
  labels?: boolean;
}

/** Draw the schematic. Returns the number of segments drawn as explored. */
export function drawTunnelMap(ctx: MapCtx, layout: TunnelLayout, w: number, h: number, opts: MapDrawOptions = {}): number {
  const pr = mapProjection(layout, w, h, Math.round(Math.min(w, h) * 0.07));
  const X = (x: number): number => pr.ox + x * pr.scale, Y = (z: number): number => pr.oy + z * pr.scale;
  const k = Math.min(w, h) / 512;
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#0d1418'; ctx.fillRect(0, 0, w, h);
  // faint 100 m grid
  ctx.strokeStyle = '#17242b'; ctx.lineWidth = 1; ctx.setLineDash([]);
  ctx.beginPath();
  for (let g = -800; g <= 800; g += 100) { ctx.moveTo(X(g), 0); ctx.lineTo(X(g), h); ctx.moveTo(0, Y(g)); ctx.lineTo(w, Y(g)); }
  ctx.stroke();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  let drawn = 0;
  for (const pass of [0, 1]) {
    for (const s of layout.segs) {
      const seen = !opts.explored || opts.explored.segments.has(s.seg.id);
      if ((pass === 1) !== seen) continue;
      if (!seen && opts.showUnexplored === false) continue;
      const real = s.seg.source === 'osm';
      ctx.setLineDash(seen ? [] : [3 * k, 5 * k]);
      ctx.strokeStyle = !seen ? '#2a3a42' : real ? '#8fd3ff' : s.seg.role === 'trunk' ? '#ffb347' : '#c98b4a';
      ctx.lineWidth = (seen ? (s.seg.role === 'trunk' || real ? 3.2 : 2.2) : 1.2) * k;
      ctx.beginPath();
      s.pts.forEach((p, i) => { if (i === 0) ctx.moveTo(X(p[0]), Y(p[1])); else ctx.lineTo(X(p[0]), Y(p[1])); });
      ctx.stroke();
      if (seen) drawn++;
    }
  }
  ctx.setLineDash([]);
  const stampNode = new Map(layout.file.stamps.map((s) => [s.nodeId, s]));
  for (const n of layout.nodes) {
    const seen = !opts.explored || opts.explored.nodes.has(n.node.id) || n.arms.some((a) => opts.explored!.segments.has(layout.segs[a.seg].seg.id));
    if (!seen) continue;
    const x = X(n.node.pos[0]), y = Y(n.node.pos[1]);
    if (n.node.kind === 'chamber') { ctx.fillStyle = '#ffd98a'; ctx.fillRect(x - 5 * k, y - 5 * k, 10 * k, 10 * k); }
    else if (n.node.kind === 'access') { ctx.fillStyle = n.node.accessKind === 'portal' ? '#8fd3ff' : '#7dffa0'; ctx.beginPath(); ctx.arc(x, y, 3.2 * k, 0, Math.PI * 2); ctx.fill(); }
    else if (n.node.kind === 'deadend') { ctx.fillStyle = '#ff6b5a'; ctx.fillRect(x - 2.5 * k, y - 2.5 * k, 5 * k, 5 * k); }
    const st = stampNode.get(n.node.id);
    if (st) {
      ctx.strokeStyle = opts.collectedStamps?.has(st.id) ? '#ffe14d' : '#8a7a3a'; ctx.lineWidth = 1.6 * k;
      ctx.beginPath(); ctx.arc(x, y, 7 * k, 0, Math.PI * 2); ctx.stroke();
    }
    if (opts.labels && n.node.kind === 'chamber' && n.node.label) {
      ctx.fillStyle = '#ffd98a'; ctx.font = `${Math.round(11 * k)}px monospace`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(n.node.label.toUpperCase(), x + 9 * k, y);
    }
  }
  if (opts.player) {
    const x = X(opts.player.x), y = Y(opts.player.z);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y, 4.5 * k, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ff3d3d'; ctx.lineWidth = 2 * k; ctx.beginPath(); ctx.arc(x, y, 8 * k, 0, Math.PI * 2); ctx.stroke();
    if (opts.player.yaw !== undefined) {
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.sin(opts.player.yaw) * 14 * k, y - Math.cos(opts.player.yaw) * 14 * k); ctx.stroke();
    }
  }
  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  ctx.fillStyle = '#ffb347'; ctx.font = `bold ${Math.round(17 * k)}px monospace`;
  ctx.fillText(opts.title ?? 'TUNNEL SURVEY MAP', 12 * k, 10 * k);
  ctx.fillStyle = '#7f949e'; ctx.font = `${Math.round(10 * k)}px monospace`;
  ctx.fillText('N ↑   ORANGE: IMAGINED TUNNELS   BLUE: REAL UNDERPASSES (OSM)', 12 * k, 32 * k);
  if (opts.footer) { ctx.textBaseline = 'bottom'; ctx.fillText(opts.footer, 12 * k, h - 8 * k); }
  return drawn;
}
