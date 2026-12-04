// Circular north-up minimap. The zone is rendered once into an offscreen bitmap
// (1 px per metre, capped) and a window around the player is blitted ~12x/s.

import type { Zone } from '../../../shared/types.ts';
import { yawToBearingDeg } from '../core/math.ts';
import { h } from './dom.ts';
import type { UiHost } from './host.ts';
import { drawArrow, drawZone } from './mapDraw.ts';
import { clampToCircle } from './mapProjection.ts';

const VIEW_RADIUS_M = 140;   // metres from the player to the rim
const MAX_BITMAP = 3072;
const INDOOR_RADIUS_M = 26;  // indoors the disc shows this far around the player

export interface IndoorMark { x: number; z: number; kind: 'exit' | 'stairs' | 'lift' | 'door' }

export class Minimap {
  readonly el: HTMLElement;
  private canvas = h('canvas', { id: 'minimap' });
  private g: CanvasRenderingContext2D;
  private bitmap: HTMLCanvasElement | null = null;
  private bmpScale = 1; private bmpMinX = 0; private bmpMinZ = 0;
  private zoneId: string | null = null;
  private acc = 1;
  private size = 184;
  /** "N online" chip under the disc: you plus the other connected players; hidden while offline. */
  private playersEl = h('div', { class: 'minimap-players hidden', id: 'player-count', 'aria-live': 'polite' });
  private online = false;
  /**
   * Optional painter for the minimap while the player is indoors (e.g. the tunnel schematic); return true when
   * it drew something, false to fall back to the "Indoors" notice. (g, canvas size in px, device pixel ratio)
   */
  indoorPainter: ((g: CanvasRenderingContext2D, px: number, dpr: number) => boolean) | null = null;
  /**
   * Points of interest of the interior the player is in (exits, stairs, lifts, room doors), in its own coordinates.
   * Set by Game from the interaction system; the default indoor picture shows them around the player with the floor
   * name - the way out is always on the disc (clamped to the rim when it is far).
   */
  indoorMarks: (() => IndoorMark[]) | null = null;
  private marks: IndoorMark[] = [];
  private marksAcc = 1;
  /**
   * Extra outdoor layers drawn over the map and the player dots, under the own arrow (the social feature: player
   * names, ping dots). `project` maps zone (x, z) to canvas pixels; `radius` is the usable radius in pixels.
   */
  readonly overlays: Array<(g: CanvasRenderingContext2D, project: (x: number, z: number) => [number, number], dpr: number, radius: number) => void> = [];

  constructor(private host: UiHost) {
    this.el = h('div', { class: 'minimap-wrap hidden' },
      h('div', { class: 'minimap', title: 'Open map (M)', onclick: () => host.bus.emit('ui:map', { open: true }) }, this.canvas),
      h('div', { class: 'minimap-n' }, 'N'), this.playersEl);
    this.g = this.canvas.getContext('2d')!;
    // the disc's CSS width, read when the layout changes instead of every update: clientWidth in update() forced a
    // synchronous layout of the page 12 times a second (9-11 ms per frame on a throttled phone profile)
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => { this.cssW = this.canvas.clientWidth; }).observe(this.canvas);
    }
    host.bus.on('net:status', ({ status }) => { this.online = status === 'online'; this.updatePlayers(); });
    host.bus.on('net:welcome', () => { this.online = true; this.updatePlayers(); });
    host.bus.on('net:joined', () => this.updatePlayers());
    host.bus.on('net:left', () => this.updatePlayers());
  }

  show(): void { this.el.classList.remove('hidden'); }

  /** CSS width of the canvas: cached from the ResizeObserver (null = no observer here, read the layout). */
  private cssW: number | null = null;
  private cssWidth(): number { return this.cssW ?? this.canvas.clientWidth; }

  /** Indoors: no floor plan is drawn (interiors are generated per floor) - a compass of what matters: exits, stairs, lifts, the guide target. */
  private drawIndoors(g: CanvasRenderingContext2D, px: number, dpr: number): void {
    const s = this.host.state, half = px / 2, R = INDOOR_RADIUS_M, k = (half - 14 * dpr) / R;
    this.marksAcc += 0.08;
    if (this.marksAcc >= 0.5) { this.marksAcc = 0; this.marks = this.indoorMarks?.() ?? []; }
    g.fillStyle = '#e9ecdf'; g.fillRect(0, 0, px, px);
    g.strokeStyle = 'rgba(15,28,44,0.14)'; g.lineWidth = dpr;
    for (const r of [R / 2, R]) { g.beginPath(); g.arc(half, half, r * k, 0, Math.PI * 2); g.stroke(); }
    const x = s.pos[0], z = s.pos[2];
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const dot = (wx: number, wz: number, color: string, letter: string, clamp: boolean, r = 6): void => {
      let dx = (wx - x) * k, dy = (wz - z) * k;
      const lim = half - 12 * dpr, d = Math.hypot(dx, dy);
      if (d > lim) { if (!clamp) return; dx = (dx / d) * lim; dy = (dy / d) * lim; }
      g.beginPath(); g.arc(half + dx, half + dy, r * dpr, 0, Math.PI * 2);
      g.fillStyle = color; g.fill(); g.strokeStyle = '#0f1c2c'; g.lineWidth = 1.5 * dpr; g.stroke();
      if (letter) { g.fillStyle = '#0f1c2c'; g.font = `800 ${Math.round(r * 1.25 * dpr)}px sans-serif`; g.fillText(letter, half + dx, half + dy + 0.5 * dpr); }
    };
    for (const m of this.marks) if (m.kind === 'door') dot(m.x, m.z, '#ffffff', '', false, 2.5);
    for (const m of this.marks) if (m.kind === 'stairs') dot(m.x, m.z, '#8bb8e8', 'S', false);
    for (const m of this.marks) if (m.kind === 'lift') dot(m.x, m.z, '#8bb8e8', 'L', false);
    for (const m of this.marks) if (m.kind === 'exit') dot(m.x, m.z, '#8fe38f', 'E', true, 7.5);
    const guide = s.guide;
    if (guide && !guide.arrived) dot(guide.x, guide.z, '#ffd100', '', true, 5);
    drawArrow(g, half, half, (yawToBearingDeg(s.yaw) * Math.PI) / 180, 8 * dpr, '#d62828');
    // floor name (second part of "Building · Floor 2 · Room 2400") and the legend
    const parts = (s.indoorLabel ?? '').split(' · '), floor = parts[1] ?? parts[0] ?? 'Indoors';
    g.fillStyle = 'rgba(15,28,44,0.82)'; g.fillRect(0, px - 34 * dpr, px, 34 * dpr);
    g.fillStyle = '#f3f6fa'; g.font = `700 ${11 * dpr}px sans-serif`;
    g.fillText(floor.length > 18 ? `${floor.slice(0, 17)}…` : floor, half, px - 23 * dpr);
    g.fillStyle = '#8fe38f'; g.font = `600 ${9 * dpr}px sans-serif`;
    g.fillText(this.marks.some((m) => m.kind === 'exit') ? 'E = way out' : this.marks.length ? 'this room' : 'indoors', half, px - 11 * dpr);
    g.textBaseline = 'alphabetic';
  }

  private prepare(zone: Zone): void {
    const pad = 60;
    const w = zone.bounds.maxX - zone.bounds.minX + pad * 2, hgt = zone.bounds.maxZ - zone.bounds.minZ + pad * 2;
    this.bmpScale = Math.min(1, MAX_BITMAP / Math.max(w, hgt));
    this.bmpMinX = zone.bounds.minX - pad; this.bmpMinZ = zone.bounds.minZ - pad;
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * this.bmpScale); c.height = Math.ceil(hgt * this.bmpScale);
    const g = c.getContext('2d')!;
    g.fillStyle = '#dfe4d6'; g.fillRect(0, 0, c.width, c.height);
    drawZone(g, zone, { scale: this.bmpScale, offX: -this.bmpMinX * this.bmpScale, offY: -this.bmpMinZ * this.bmpScale }, { detail: true });
    this.bitmap = c; this.zoneId = zone.id;
  }

  /** Text of the player-count chip (unit tested). */
  static playersText(n: number): string { return `${n} player${n === 1 ? '' : 's'} online`; }

  private updatePlayers(): void {
    this.playersEl.classList.toggle('hidden', !this.online);
    if (!this.online) return;
    const text = Minimap.playersText(this.host.remoteStates().length + 1);
    if (this.playersEl.textContent !== text) this.playersEl.textContent = text;
  }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.08) return;
    this.acc = 0;
    this.updatePlayers();
    const zone = this.host.mapZone?.() ?? this.host.currentZone();
    if (!zone) return;
    if (this.zoneId !== zone.id) this.prepare(zone);
    const s = this.host.state, g = this.g;
    const css = this.cssWidth() || this.size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(css * dpr);
    if (this.canvas.width !== px) { this.canvas.width = px; this.canvas.height = px; }
    const half = px / 2, k = half / VIEW_RADIUS_M; // canvas px per metre
    g.fillStyle = '#dfe4d6'; g.fillRect(0, 0, px, px);
    if (s.interior) {
      if (this.indoorPainter?.(g, px, dpr)) return;
      this.drawIndoors(g, px, dpr);
      return;
    }
    const x = s.pos[0], z = s.pos[2];
    if (this.bitmap) {
      const bs = this.bmpScale;
      const sx = (x - VIEW_RADIUS_M - this.bmpMinX) * bs, sy = (z - VIEW_RADIUS_M - this.bmpMinZ) * bs, sw = VIEW_RADIUS_M * 2 * bs;
      g.drawImage(this.bitmap, sx, sy, sw, sw, 0, 0, px, px);
    }
    // waypoint (clamped to the rim)
    const wp = s.waypoint && s.waypoint.zone === s.zone ? s.waypoint : null;
    if (wp) {
      const [dx, dy] = clampToCircle((wp.x - x) * k, (wp.z - z) * k, half - 8 * dpr);
      g.beginPath(); g.arc(half + dx, half + dy, 5 * dpr, 0, Math.PI * 2);
      g.fillStyle = '#ffd100'; g.fill(); g.strokeStyle = '#0f1c2c'; g.lineWidth = 2 * dpr; g.stroke();
    }
    // other players in this zone, outdoors
    for (const p of this.host.remoteStates()) {
      if (p.zone !== s.zone || p.interior) continue;
      const dx = (p.p[0] - x) * k, dy = (p.p[2] - z) * k;
      if (dx * dx + dy * dy > (half - 4) * (half - 4)) continue;
      g.beginPath(); g.arc(half + dx, half + dy, 3.5 * dpr, 0, Math.PI * 2);
      g.fillStyle = p.color; g.fill(); g.strokeStyle = '#ffffff'; g.lineWidth = 1.2 * dpr; g.stroke();
    }
    if (this.overlays.length) { const project = (wx: number, wz: number): [number, number] => [half + (wx - x) * k, half + (wz - z) * k]; for (const o of this.overlays) o(g, project, dpr, half); }
    drawArrow(g, half, half, (yawToBearingDeg(s.yaw) * Math.PI) / 180, 8 * dpr, '#d62828');
  }
}
