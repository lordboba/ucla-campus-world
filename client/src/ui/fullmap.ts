// Full-screen map (M): pan/zoom vector map of the current zone, searchable list
// of named buildings. Click a building or any point to set a waypoint (the HUD
// guide bar and a beacon in the world guide the player); double-click / Shift+click
// on the map (double-tap on touch), or "Go" in the list, teleports there. Touch pinches to zoom.

import type { Building, Zone } from '../../../shared/types.ts';
import { yawToBearingDeg } from '../core/math.ts';
import { isTyping } from '../player/input.ts';
import { h, keyHint } from './dom.ts';
import type { UiHost } from './host.ts';
import { drawArrow, drawStar, drawZone } from './mapDraw.ts';
import { fitTransform, mapToWorld, worldToMap, zoomAt, type MapTransform } from './mapProjection.ts';
import { isTouchDevice } from './touchControls.ts';

/** Two touch taps closer than this in time (ms) and space (CSS px) are a double-tap (teleport). */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 30;

/**
 * Where to put the player to look at a building: 10 m out from its main entrance (away from the
 * centroid), facing the entrance. Without entrances: 10 m south of the footprint, facing north.
 */
export function buildingViewpoint(b: Building): { x: number; z: number; face: { x: number; z: number } } {
  const e = b.entrances[0];
  if (!e) {
    let maxZ = -Infinity;
    for (const p of b.footprint) maxZ = Math.max(maxZ, p[1]);
    return { x: b.centroid[0], z: (Number.isFinite(maxZ) ? maxZ : b.centroid[1]) + 10, face: { x: b.centroid[0], z: b.centroid[1] } };
  }
  let dx = e[0] - b.centroid[0], dz = e[1] - b.centroid[1];
  const d = Math.hypot(dx, dz) || 1;
  dx /= d; dz /= d;
  return { x: e[0] + dx * 10, z: e[1] + dz * 10, face: { x: e[0], z: e[1] } };
}

/** Case-insensitive match on name or registrar code; every query word must occur. */
export function filterBuildings(buildings: Building[], query: string): Building[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return buildings
    .filter((b) => b.name || b.code)
    .filter((b) => { const hay = `${b.name ?? ''} ${b.code ?? ''}`.toLowerCase(); return words.every((w) => hay.includes(w)); })
    .sort((a, b) => (a.name ?? a.code ?? '').localeCompare(b.name ?? b.code ?? ''));
}

/** An extra map marker (landmarks: app/features/landmarks.ts). Drawn as a gold star; its name shows when zoomed in. */
export interface MapMarker { id: string; zone: string; x: number; z: number; label: string; }

export class FullMap {
  readonly el: HTMLElement;
  /** Landmark markers of all zones (only the current zone's are drawn). Features push here; a click on one sets a waypoint to it. */
  readonly markers: MapMarker[] = [];
  /** Extra layers over the map, under the own arrow (the social feature: player names, meet-up target, pings). Canvas units are CSS pixels. */
  readonly layers: Array<(g: CanvasRenderingContext2D, project: (x: number, z: number) => [number, number], zoneId: string, scale: number) => void> = [];
  private canvas = h('canvas', { id: 'fullmap-canvas' });
  private g: CanvasRenderingContext2D;
  private search = h('input', { type: 'text', id: 'map-search', placeholder: 'Search buildings…', autocomplete: 'off' });
  private list = h('div', { class: 'fullmap-list', id: 'map-list' });
  private count = h('div', { class: 'fullmap-count' });
  /** Feature overlays (see MapOverlay). */
  readonly overlays = new Set<MapOverlay>();
  private t: MapTransform = { scale: 1, offX: 0, offY: 0 };
  private zone: Zone | null = null;
  private isOpen = false;
  private dirty = false;
  private drag: { x: number; y: number; moved: boolean } | null = null;
  /** What the last click picked, so a double-click teleports there even after the map re-centres. */
  private lastPick: { building: Building | null; x: number; z: number } | null = null;
  private timer = 0;
  /** Offscreen copy of the static part of the picture (zone geometry + building names) for the view in viewKey. */
  private layer: HTMLCanvasElement | null = null;
  private layerValid = false;
  private viewKey = '';
  private viewZone: Zone | null = null;

  constructor(private host: UiHost) {
    this.g = this.canvas.getContext('2d')!;
    const side = h('div', { class: 'fullmap-side' },
      h('h2', {}, 'Campus map', h('button', { type: 'button', id: 'map-close', onclick: () => this.setOpen(false) }, 'Close', keyHint('M'))),
      this.search, this.list, this.count,
      h('div', { class: 'fullmap-actions' },
        h('button', { type: 'button', id: 'map-clear', onclick: () => { host.setWaypoint(null); this.dirty = true; } }, 'Clear waypoint'),
        h('button', { type: 'button', onclick: () => this.fit() }, 'Fit zone'),
        h('button', { type: 'button', onclick: () => this.centerOn(host.state.pos[0], host.state.pos[2], 1.6) }, 'Find me')),
    );
    this.el = h('div', { class: 'fullmap hidden', id: 'fullmap' },
      h('div', { class: 'fullmap-canvas' }, this.canvas, h('div', { class: 'fullmap-tip' }, isTouchDevice()
        ? 'Tap: waypoint · Double-tap: teleport · Drag: pan · Pinch: zoom'
        : 'Click: waypoint · Double-click or Shift+click: teleport · Drag: pan · Wheel: zoom')),
      side);

    host.bus.on('ui:map', ({ open }) => this.setOpen(open));
    host.bus.on('scene:changed', () => { this.zone = null; if (this.isOpen) this.refreshZone(); });
    this.search.addEventListener('input', () => this.renderList());
    this.search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.setOpen(false); });
    window.addEventListener('keydown', (e) => {
      if (!host.state.started || isTyping(e.target)) return;
      // M closes the map; it opens it only from play — not on top of the Almanac, the quest board, the menu ...
      // (like every other panel hotkey: while one panel is open the others' keys are ignored)
      if (e.code === 'KeyM') { if (this.isOpen) this.setOpen(false); else if (host.input?.enabled !== false) this.setOpen(true); }
      else if (e.code === 'Escape' && this.isOpen) this.setOpen(false);
    });
    window.addEventListener('resize', () => { this.dirty = true; });

    // Pointers: one = drag to pan / tap; two (touch) = pinch to zoom around the fingers' midpoint and pan with it.
    // Touch has no Shift key or reliable dblclick, so a second tap on the same spot within DOUBLE_TAP_MS teleports.
    const c = this.canvas;
    const pts = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; mx: number; my: number } | null = null;
    let lastTap = { t: -1e9, x: 0, y: 0 };
    let touchTeleportAt = -1e9;
    const pinchState = (): { d: number; mx: number; my: number } => {
      const [a, b] = [...pts.values()];
      return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    };
    c.addEventListener('pointerdown', (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { c.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      if (pts.size === 2) { pinch = pinchState(); this.drag = null; }
      else if (pts.size === 1) this.drag = { x: e.clientX, y: e.clientY, moved: false };
    });
    c.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        if (pts.size < 2) return;
        const p = pinchState(), r = c.getBoundingClientRect();
        const panned = { ...this.t, offX: this.t.offX + p.mx - pinch.mx, offY: this.t.offY + p.my - pinch.my };
        this.t = zoomAt(panned, p.mx - r.left, p.my - r.top, p.d / pinch.d);
        pinch = p; this.dirty = true;
        return;
      }
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      if (!this.drag.moved && Math.hypot(dx, dy) < 5) return;
      this.drag.moved = true; this.drag.x = e.clientX; this.drag.y = e.clientY;
      this.t = { ...this.t, offX: this.t.offX + dx, offY: this.t.offY + dy }; this.dirty = true;
    });
    const release = (e: PointerEvent): boolean => {
      if (!pts.delete(e.pointerId)) return false;
      if (pinch) { if (pts.size < 2) pinch = null; this.drag = null; return false; } // a pinch never ends in a tap
      return true;
    };
    c.addEventListener('pointercancel', (e) => { release(e); this.drag = null; });
    c.addEventListener('pointerup', (e) => {
      if (!release(e)) { if (pts.size === 0) this.drag = null; return; }
      const d = this.drag; this.drag = null;
      if (!d || d.moved) return;
      const r = c.getBoundingClientRect();
      const [x, z] = mapToWorld(this.t, e.clientX - r.left, e.clientY - r.top);
      if (e.shiftKey) { this.lastPick = { building: this.buildingAt(x, z), x, z }; this.teleportToPick(); return; }
      if (e.pointerType === 'touch') {
        const now = e.timeStamp; // input time: a slow frame between the taps does not count against the window
        if (now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < DOUBLE_TAP_PX) {
          lastTap.t = -1e9; touchTeleportAt = now; this.teleportToPick(); return;
        }
        lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
      for (const o of this.overlays) if (o.pick?.(x, z, 12 / this.t.scale)) return;
      this.clickWorld(x, z);
    });
    // a browser that also fires dblclick after a touch double-tap must not teleport a second time
    c.addEventListener('dblclick', (e) => { e.preventDefault(); if (e.timeStamp - touchTeleportAt > 800) this.teleportToPick(); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      this.t = zoomAt(this.t, e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2); this.dirty = true;
    }, { passive: false });
  }

  get open(): boolean { return this.isOpen; }

  setOpen(open: boolean): void {
    if (open === this.isOpen) return;
    if (open && (!this.host.state.started || !this.host.currentZone())) return;
    this.isOpen = open;
    this.el.classList.toggle('hidden', !open);
    this.host.blockInput('map', open);
    if (open) { document.exitPointerLock?.(); this.refreshZone(); this.dirty = true; }
    else { this.search.blur(); this.dropLayer(); }
  }

  private dropLayer(): void {
    if (this.layer) { this.layer.width = 0; this.layer.height = 0; } // releases the backing store
    this.layer = null; this.layerValid = false; this.viewKey = ''; this.viewZone = null;
  }

  /** The static part of the picture: zone geometry and (zoomed in) building names. Expects the dpr transform on `g`. */
  private drawStatic(g: CanvasRenderingContext2D, zone: Zone, w: number, hh: number): void {
    const t = this.t;
    g.fillStyle = '#dfe4d6'; g.fillRect(0, 0, w, hh);
    drawZone(g, zone, t, { detail: t.scale > 0.35 });
    if (t.scale > 0.75) {
      g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#2a1c0e';
      g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 3;
      for (const b of zone.buildings) {
        if (!b.name) continue;
        const [x, y] = worldToMap(t, b.centroid[0], b.centroid[1]);
        if (x < -50 || y < -10 || x > w + 50 || y > hh + 10) continue;
        g.strokeText(b.name, x, y); g.fillText(b.name, x, y);
      }
    }
  }

  /**
   * Paint the static part onto the map canvas. While the view is moving (pan / zoom / resize) it is drawn
   * directly, as before. Once the same view is drawn a second time — the 4 Hz marker refresh — it is rendered
   * into an offscreen canvas instead, and every later refresh of that view is a single blit rather than a
   * re-draw of every area, road and building outline.
   */
  private paintStatic(zone: Zone, w: number, hh: number, dpr: number): void {
    const g = this.g, t = this.t, pw = this.canvas.width, ph = this.canvas.height;
    const key = `${t.scale}|${t.offX}|${t.offY}|${pw}|${ph}|${dpr}`;
    const sameView = key === this.viewKey && zone === this.viewZone;
    this.viewKey = key; this.viewZone = zone;
    if (!sameView) { this.layerValid = false; g.setTransform(dpr, 0, 0, dpr, 0, 0); this.drawStatic(g, zone, w, hh); return; }
    const layer = this.layer ??= document.createElement('canvas');
    if (!this.layerValid) {
      if (layer.width !== pw || layer.height !== ph) { layer.width = pw; layer.height = ph; }
      const lg = layer.getContext('2d')!;
      lg.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawStatic(lg, zone, w, hh);
      this.layerValid = true;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(layer, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineCap = 'round'; g.lineJoin = 'round'; // what drawZone() leaves on the context it draws on (used by the markers)
  }

  private refreshZone(): void {
    const zone = this.host.mapZone?.() ?? this.host.currentZone();
    if (!zone) return;
    if (zone !== this.zone) { this.zone = zone; this.search.value = ''; this.renderList(); requestAnimationFrame(() => this.fit()); }
  }

  private viewSize(): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [Math.max(50, r.width), Math.max(50, r.height)];
  }

  fit(): void { if (!this.zone) return; const [w, hh] = this.viewSize(); this.t = fitTransform(this.zone.bounds, w, hh, 20); this.dirty = true; }

  centerOn(x: number, z: number, minScale = 0): void {
    const [w, hh] = this.viewSize();
    const scale = Math.max(this.t.scale, minScale);
    this.t = { scale, offX: w / 2 - x * scale, offY: hh / 2 - z * scale }; this.dirty = true;
  }

  private renderList(): void {
    if (!this.zone) return;
    const items = filterBuildings(this.zone.buildings, this.search.value);
    this.list.replaceChildren(...items.slice(0, 400).map((b) =>
      h('div', { class: 'fullmap-row' },
        h('button', { class: 'fullmap-item', type: 'button', 'data-id': b.id, onclick: () => this.pick(b) }, b.name ?? b.code ?? b.id, b.code && b.name ? h('small', {}, b.code) : null),
        h('button', { class: 'fullmap-go', type: 'button', title: `Teleport to ${b.name ?? b.code ?? 'building'}`, onclick: () => this.teleportToBuilding(b) }, 'Go'))));
    this.count.textContent = `${items.length} named building${items.length === 1 ? '' : 's'}${this.zone.buildings.length ? ` of ${this.zone.buildings.length} mapped` : ''}`;
  }

  /** Waypoint at the building's first entrance (falls back to its centroid). */
  private pick(b: Building): void {
    if (!this.zone) return;
    const p = b.entrances[0] ?? b.centroid;
    this.host.setWaypoint({ x: p[0], z: p[1], label: b.name ?? b.code ?? 'Building', zone: this.zone.id });
    this.centerOn(b.centroid[0], b.centroid[1], 1.2);
  }

  /** Nearest named building whose centroid is close to (x, z). */
  private buildingAt(x: number, z: number): Building | null {
    if (!this.zone) return null;
    let best: Building | null = null, bestD = 30;
    for (const b of this.zone.buildings) {
      if (!b.name) continue;
      const d = Math.hypot(b.centroid[0] - x, b.centroid[1] - z);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  private teleportToBuilding(b: Building): void {
    const v = buildingViewpoint(b);
    this.host.teleportTo(v.x, v.z, v.face);
    this.setOpen(false);
  }

  private teleportToPick(): void {
    const p = this.lastPick;
    if (!p) return;
    if (p.building) { this.teleportToBuilding(p.building); return; }
    this.host.teleportTo(p.x, p.z);
    this.setOpen(false);
  }

  /** Marker under a map point (within ~12 px), nearest first. */
  private markerAt(x: number, z: number): MapMarker | null {
    if (!this.zone) return null;
    let best: MapMarker | null = null, bestD = 12 / this.t.scale;
    for (const m of this.markers) {
      if (m.zone !== this.zone.id) continue;
      const d = Math.hypot(m.x - x, m.z - z);
      if (d < bestD) { bestD = d; best = m; }
    }
    return best;
  }

  private clickWorld(x: number, z: number): void {
    if (!this.zone) return;
    const marker = this.markerAt(x, z);
    if (marker) {
      this.lastPick = { building: null, x: marker.x, z: marker.z };
      this.host.setWaypoint({ x: marker.x, z: marker.z, label: marker.label, zone: this.zone.id });
      this.dirty = true;
      return;
    }
    // nearest named building whose centroid is close to the click, else a free point
    const best = this.buildingAt(x, z);
    this.lastPick = { building: best, x, z };
    if (best) this.pick(best);
    else { this.host.setWaypoint({ x, z, label: 'Waypoint', zone: this.zone.id }); this.dirty = true; }
  }

  update(dt: number): void {
    if (!this.isOpen || !this.zone) return;
    this.timer += dt;
    if (this.timer > 0.25) { this.timer = 0; this.dirty = true; } // keep player markers fresh
    if (!this.dirty) return;
    this.dirty = false;
    const [w, hh] = this.viewSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(hh * dpr)) {
      this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(hh * dpr);
    }
    const g = this.g, s = this.host.state, t = this.t;
    this.paintStatic(this.zone, w, hh, dpr);
    // landmark stars (names from a moderate zoom on)
    for (const m of this.markers) {
      if (m.zone !== this.zone.id) continue;
      const [x, y] = worldToMap(t, m.x, m.z);
      if (x < -20 || y < -20 || x > w + 20 || y > hh + 20) continue;
      drawStar(g, x, y, t.scale > 0.5 ? 8 : 6);
      if (t.scale > 0.45) {
        g.font = '700 11px system-ui, sans-serif'; g.textAlign = 'center';
        g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 3; g.fillStyle = '#5a3d00';
        g.strokeText(m.label, x, y + 20); g.fillText(m.label, x, y + 20);
      }
    }
    const wp = s.waypoint && s.waypoint.zone === this.zone.id ? s.waypoint : null;
    if (wp) {
      const [x, y] = worldToMap(t, wp.x, wp.z);
      g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.fillStyle = '#ffd100'; g.fill(); g.strokeStyle = '#0f1c2c'; g.lineWidth = 2.5; g.stroke();
      g.beginPath(); g.arc(x, y, 2.5, 0, Math.PI * 2); g.fillStyle = '#0f1c2c'; g.fill();
    }
    for (const o of this.overlays) o.draw(g, (x, z) => worldToMap(t, x, z), t.scale);
    for (const p of this.host.remoteStates()) {
      if (p.zone !== this.zone.id) continue;
      const [x, y] = worldToMap(t, p.p[0], p.p[2]);
      g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fillStyle = p.color; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
    }
    for (const o of this.layers) o(g, (wx, wz) => worldToMap(t, wx, wz), this.zone.id, t.scale);
    if (s.zone === this.zone.id) {
      const [x, y] = worldToMap(t, s.pos[0], s.pos[2]);
      drawArrow(g, x, y, (yawToBearingDeg(s.yaw) * Math.PI) / 180, 10, '#d62828');
    }
  }
}

/**
 * Extra markers drawn over the map by a feature (bus stops ...). draw() runs on every map refresh;
 * pick() gets each plain click first (world x/z and a hit radius in metres) and returns true when it used it.
 */
export interface MapOverlay {
  draw(g: CanvasRenderingContext2D, toMap: (x: number, z: number) => [number, number], scale: number): void;
  pick?(x: number, z: number, hitRadius: number): boolean;
}
