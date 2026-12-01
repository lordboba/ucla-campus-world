// What is underfoot outdoors, from the zone's map data (pure; no three.js, no DOM): brick on mapped steps,
// concrete on footways / roads / plazas / parking, grass on lawns / forest / pitches, else the zone default.
// Built once per zone (segments and rings bucketed on a coarse grid); at() allocates nothing.

import type { Area, Polyline, XZ } from '../../../shared/types.ts';
import type { IndoorKind } from './director.ts';
import type { Surface } from './footsteps.ts';

export interface SurfaceZone { paths: readonly Polyline[]; roads: readonly Polyline[]; areas: readonly Area[] }

const CELL = 24;
const SOFT = new Set<Area['kind']>(['grass', 'forest', 'pitch', 'sand']);
/** Extra reach beyond half the mapped width (the mapped widths are nominal; the paving is usually wider). */
const PATH_MARGIN = 0.7;

function inRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export class GroundSurfaceIndex {
  /** Segment records: ax, az, bx, bz, reach, isSteps. */
  private readonly seg: number[] = [];
  private readonly segCells = new Map<number, number[]>();
  private readonly areaCells = new Map<number, number[]>();
  private readonly areas: Area[] = [];

  constructor(zone: SurfaceZone, private readonly fallback: Surface = 'concrete') {
    const add = (lines: readonly Polyline[], road: boolean): void => {
      for (const l of lines) {
        const reach = Math.max(0.8, (l.width || 2) / 2) + PATH_MARGIN, steps = !road && l.kind === 'steps' ? 1 : 0;
        for (let i = 1; i < l.points.length; i++) {
          const a = l.points[i - 1], b = l.points[i], k = this.seg.length / 6;
          this.seg.push(a[0], a[1], b[0], b[1], reach, steps);
          this.bucket(this.segCells, k, Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach, Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach);
        }
      }
    };
    add(zone.paths, false); add(zone.roads, true);
    for (const a of zone.areas) {
      if (a.ring.length < 3 || a.kind === 'water') continue;
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (const p of a.ring) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1]; }
      this.bucket(this.areaCells, this.areas.length, minX, minZ, maxX, maxZ);
      this.areas.push(a);
    }
  }

  private bucket(map: Map<number, number[]>, item: number, minX: number, minZ: number, maxX: number, maxZ: number): void {
    for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
      for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++) {
        const key = (cx + 4096) * 8192 + (cz + 4096);
        let list = map.get(key);
        if (!list) { list = []; map.set(key, list); }
        list.push(item);
      }
    }
  }

  /** Surface under (x, z). Mapped steps win over paths, paths over areas. */
  at(x: number, z: number): Surface {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return this.fallback;
    const key = (Math.floor(x / CELL) + 4096) * 8192 + (Math.floor(z / CELL) + 4096);
    const segs = this.segCells.get(key), s = this.seg;
    let paved = false;
    if (segs) {
      for (let n = 0; n < segs.length; n++) {
        const o = segs[n] * 6, ax = s[o], az = s[o + 1], dx = s[o + 2] - ax, dz = s[o + 3] - az, len2 = dx * dx + dz * dz;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
        const ex = x - (ax + dx * t), ez = z - (az + dz * t), r = s[o + 4];
        if (ex * ex + ez * ez > r * r) continue;
        if (s[o + 5]) return 'brick';
        paved = true;
      }
    }
    if (paved) return 'concrete';
    const areas = this.areaCells.get(key);
    if (areas) {
      let hard = false;
      for (let n = 0; n < areas.length; n++) {
        const a = this.areas[areas[n]];
        if (!inRing(x, z, a.ring)) continue;
        if (SOFT.has(a.kind)) return 'grass';
        hard = true;
      }
      if (hard) return 'concrete';
    }
    return this.fallback;
  }
}

/** Ambience room of the active scene (null = outdoors). Scene ids: core/sceneManager + interior / dorms / tunnels / bus. */
export function indoorKindOf(sceneId: string | null, outdoor: boolean, dormRoomKind?: string | null): IndoorKind | null {
  if (sceneId === 'ride:bus') return 'bus'; // the ride scene is an "outdoor" scene (sky, rain) seen from inside the bus
  if (!sceneId || outdoor) return null;
  if (sceneId.startsWith('tunnels:')) return 'tunnel';
  if (sceneId.startsWith('dorm:')) return dormRoomKind === 'dining' ? 'dining' : 'dorm';
  if (sceneId.startsWith('room:')) return sceneId === 'room:BOELTER-3420' ? 'lab3420' : 'classroom';
  return 'corridor';
}
