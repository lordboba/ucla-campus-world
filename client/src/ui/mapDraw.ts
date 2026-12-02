// 2D map rendering of a Zone onto a canvas context (minimap bitmap + full map).

import type { Zone } from '../../../shared/types.ts';
import type { MapTransform } from './mapProjection.ts';

const AREA_FILL: Record<string, string> = {
  grass: '#bfdc9f', forest: '#9cc88a', water: '#9cc9ee', pitch: '#a5d99a', parking: '#d9dadc', plaza: '#efe6d2', sand: '#f0e4b8', track: '#dba08c',
};

export interface MapStyle { detail: boolean; }

const withoutCache = new WeakMap<Zone, { hidden: ReadonlySet<string>; zone: Zone }>();
/**
 * The zone as the maps draw it: without the buildings the exterior scene was built without (`hidden`: outlines a
 * landmark model replaces). Same object for the same inputs (the maps compare zones by identity); the zone itself
 * when nothing of it is hidden.
 */
export function zoneWithout(zone: Zone, hidden: ReadonlySet<string> | undefined): Zone {
  if (!hidden?.size || !zone.buildings.some((b) => hidden.has(b.id))) return zone;
  const hit = withoutCache.get(zone);
  if (hit && hit.hidden === hidden) return hit.zone;
  const out: Zone = { ...zone, buildings: zone.buildings.filter((b) => !hidden.has(b.id)) };
  withoutCache.set(zone, { hidden, zone: out });
  return out;
}

export function drawZone(g: CanvasRenderingContext2D, zone: Zone, t: MapTransform, style: MapStyle = { detail: true }): void {
  const X = (x: number): number => x * t.scale + t.offX, Y = (z: number): number => z * t.scale + t.offY;
  const b = zone.bounds;
  g.fillStyle = '#e9ecdf';
  g.fillRect(X(b.minX), Y(b.minZ), (b.maxX - b.minX) * t.scale, (b.maxZ - b.minZ) * t.scale);

  for (const a of zone.areas) {
    if (a.ring.length < 3) continue;
    g.beginPath();
    a.ring.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
    g.closePath(); g.fillStyle = AREA_FILL[a.kind] ?? '#dddddd'; g.fill();
  }

  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = '#ffffff';
  for (const r of zone.roads) {
    g.lineWidth = Math.max(1, r.width * t.scale);
    g.beginPath();
    r.points.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
    g.stroke();
  }
  if (style.detail || t.scale > 0.5) {
    g.strokeStyle = '#d2c3a3';
    for (const r of zone.paths) {
      g.lineWidth = Math.max(0.6, Math.min(r.width, 3) * t.scale * 0.8);
      g.beginPath();
      r.points.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
      g.stroke();
    }
  }

  for (const bld of zone.buildings) {
    if (bld.footprint.length < 3) continue;
    g.beginPath();
    bld.footprint.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
    g.closePath();
    for (const hole of bld.holes ?? []) {
      hole.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
      g.closePath();
    }
    g.fillStyle = bld.name ? '#c79a6b' : '#cfc6ba';
    g.fill('evenodd');
    if (t.scale > 0.8) { g.strokeStyle = 'rgba(70,50,30,0.45)'; g.lineWidth = 0.75; g.stroke(); }
  }

  g.fillStyle = '#2774ae';
  for (const s of zone.busStops) {
    const r = Math.max(2, Math.min(5, 3 * t.scale));
    g.fillRect(X(s.pos[0]) - r, Y(s.pos[1]) - r, r * 2, r * 2);
  }
}

/** Triangle pointing along `bearingRad` (0 = up/north, clockwise) at (x, y). */
export function drawArrow(g: CanvasRenderingContext2D, x: number, y: number, bearingRad: number, size: number, fill: string): void {
  g.save();
  g.translate(x, y); g.rotate(bearingRad);
  g.beginPath(); g.moveTo(0, -size); g.lineTo(size * 0.7, size * 0.8); g.lineTo(0, size * 0.4); g.lineTo(-size * 0.7, size * 0.8); g.closePath();
  g.fillStyle = fill; g.fill(); g.strokeStyle = '#ffffff'; g.lineWidth = 1.5; g.stroke();
  g.restore();
}

/** Five-pointed gold star (landmark marker) centred on (x, y) with outer radius `r`. */
export function drawStar(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (i) g.lineTo(px, py); else g.moveTo(px, py);
  }
  g.closePath();
  g.fillStyle = '#ffd100'; g.fill(); g.strokeStyle = '#0f1c2c'; g.lineWidth = 1.5; g.stroke();
}
