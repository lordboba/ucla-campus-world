// The courtyard abstraction's geometry: Courtyard (world/courtyards.json) -> ground treatment. Pure (BufferGeometry
// only, unit tested). Per court, all merged into ONE mesh per zone:
//   * ground: 1 m slabs draped on the terrain over every cell whose centre is in the court — paving (two-tone slabs)
//     or lawn, per cell from the OSM features inside (lawn / paving areas), else the court's `ground`;
//   * OSM planters (raised beds), fountains (basin + water), water features;
//   * campus-plants DB pins inside courts OSM hides from the lidar tree pass (holes / cuts): palms and broadleaf trees,
//     shrubs as low clumps. Returned as trunk points for collision.
import type { Courtyard, XZ } from '../../../shared/types.ts';
import * as THREE from 'three';
import { GeomBuilder } from '../pois/geom.ts';

export type GroundFn = (x: number, z: number) => number;
export const CELL = 1;
export const LIFT = 0.035;

export function inRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

const c3 = new THREE.Color();
const paint = (b: GeomBuilder, hex: number, k = 1): void => { c3.setHex(hex); b.rgb(c3.r * k, c3.g * k, c3.b * k); };
const PAVE = [0xc9bfae, 0xbfb4a2], LAWN = [0x5f8a3a, 0x58823a], BED = 0x8c8478, SOIL = 0x4a3b2a, WATER = 0x4f86a8, TRUNK = 0x6b5440, PALM = 0x4f7a34, LEAF = 0x3f6e2e;

/** Surface of the cell at (x, z) and whether OSM says so: a feature covering it, else the court's ground (OSM unless groundDefaulted). */
export function cellSurface(c: Courtyard, x: number, z: number): { s: 'paving' | 'lawn'; osm: boolean } {
  for (const f of c.features) if (f.ring && (f.kind === 'lawn' || f.kind === 'paving' || f.kind === 'seating') && inRing(x, z, f.ring)) return { s: f.kind === 'lawn' ? 'lawn' : 'paving', osm: true };
  return { s: c.ground, osm: !c.groundDefaulted && !c.groundApproximate };
}

export interface CourtBuild { triangles: number; cells: number; trunks: { x: number; z: number; r: number }[] }

/**
 * o.lawn = false: lawn cells are not drawn (zones whose aerial ground photo already shows the lawn, and the grass grows there).
 * o.defaultGround = false: cells OSM says nothing about are not drawn (the photo shows the real court better than a guess).
 */
export function addCourtyard(b: GeomBuilder, c: Courtyard, ground: GroundFn, o: { plants?: boolean; lawn?: boolean; defaultGround?: boolean } = {}): CourtBuild {
  const t0 = b.triangles;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of c.ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  let cells = 0;
  for (let x = Math.floor(minX); x < maxX; x += CELL) {
    for (let z = Math.floor(minZ); z < maxZ; z += CELL) {
      const cx = x + CELL / 2, cz = z + CELL / 2;
      if (!inRing(cx, cz, c.ring)) continue;
      cells++;
      const { s, osm } = cellSurface(c, cx, cz), alt = ((Math.floor(x) + Math.floor(z)) & 1);
      if ((s === 'lawn' && o.lawn === false) || (!osm && o.defaultGround === false)) continue;
      if (s === 'lawn') paint(b, LAWN[alt], 0.95 + 0.1 * Math.abs(Math.sin(x * 12.9898 + z * 78.233))); else paint(b, PAVE[alt]);
      const y00 = ground(x, z) + LIFT, y10 = ground(x + CELL, z) + LIFT, y11 = ground(x + CELL, z + CELL) + LIFT, y01 = ground(x, z + CELL) + LIFT;
      // slabs inset 2 cm: the joints read as paving
      const g = s === 'paving' ? 0.02 : 0;
      b.quadN([x + g, y00, z + g], [x + CELL - g, y10, z + g], [x + CELL - g, y11, z + CELL - g], [x + g, y01, z + CELL - g], 0, 1, 0);
    }
  }
  const trunks: CourtBuild['trunks'] = [];
  for (const f of c.features) {
    const p: XZ | undefined = f.pos ?? (f.ring ? centroidOf(f.ring) : undefined);
    if (!p || !inRing(p[0], p[1], c.ring)) continue;
    const y = ground(p[0], p[1]);
    if (f.kind === 'fountain') {
      paint(b, BED); b.cyl(p[0], y, p[1], 1.6, 1.6, 0.45, 16);
      paint(b, WATER); b.disc(p[0], y + 0.4, p[1], 1.4, 16);
      paint(b, BED); b.cyl(p[0], y + 0.4, p[1], 0.18, 0.12, 0.9, 8);
      trunks.push({ x: p[0], z: p[1], r: 1.6 });
    } else if (f.kind === 'planter') {
      const s = f.ring ? Math.min(3, Math.sqrt(Math.abs(areaOf(f.ring)))) : 1.2;
      paint(b, BED); b.box(p[0], y + 0.25, p[1], s, 0.5, s);
      paint(b, SOIL); b.box(p[0], y + 0.51, p[1], s - 0.15, 0.02, s - 0.15);
      trunks.push({ x: p[0], z: p[1], r: s / 2 });
    } else if (f.kind === 'water' && f.pos) {
      paint(b, WATER); b.disc(p[0], y + 0.05, p[1], 1.2, 12);
    }
  }
  if (o.plants) {
    for (const pl of c.plants) {
      const [x, z] = pl.pos, y = ground(x, z);
      const palm = /palm/i.test(`${pl.common} ${pl.species}`) || /^(Washingtonia|Phoenix|Syagrus|Archontophoenix|Livistona|Chamaerops|Trachycarpus|Howea|Brahea|Butia)\b/.test(pl.species);
      if (palm) {
        paint(b, TRUNK); b.cyl(x, y, z, 0.22, 0.16, 9, 6);
        paint(b, PALM);
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          b.beam(x, y + 9, z, x + Math.cos(a) * 2.6, y + 8.1, z + Math.sin(a) * 2.6, 0.5, 0.06);
        }
        trunks.push({ x, z, r: 0.3 });
      } else if (pl.tree) {
        paint(b, TRUNK); b.cyl(x, y, z, 0.2, 0.15, 3.2, 6);
        paint(b, LEAF); b.cyl(x, y + 2.4, z, 2.2, 0.6, 3.6, 8);
        trunks.push({ x, z, r: 0.3 });
      } else {
        paint(b, LEAF, 1.15); b.cyl(x, y, z, 0.7, 0.35, 0.9, 7);
      }
    }
  }
  return { triangles: b.triangles - t0, cells, trunks };
}

function centroidOf(r: readonly XZ[]): XZ { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; }
function areaOf(r: readonly XZ[]): number { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; }
