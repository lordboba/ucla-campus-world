// Carves the passages out of a collision grid AFTER everything else has added its solids: the landmark manifests'
// solids and walls (exteriorScene), model solids added by features (ZoneWorld.solids), POI walls ... A solid that
// overlaps a passage's cut strip below the opening's soffit is replaced by the part outside the strip (same heights)
// and, when it rises above the soffit, the part over the strip from the soffit up. The building prisms themselves are
// already cut by passages/forms.ts; carving them again finds nothing below the soffit. Pure (no three.js).
import { area, intersect, subtract, type Poly, type Ring } from '../../../shared/polyclip.ts';
import type { Passage, XZ } from '../../../shared/types.ts';
import type { CollisionGrid, SolidPoly } from '../world/collision.ts';

interface Cut { ring: Ring; minX: number; maxX: number; minZ: number; maxZ: number; soffit: number }

/** Strip rings of the passages with the absolute soffit height (highest ground along the centre line + clearance). */
export function passageCuts(passages: readonly Passage[], ground: (x: number, z: number) => number): Cut[] {
  const out: Cut[] = [];
  for (const p of passages) {
    if (p.kind === 'underpass') continue;           // the underpass deck is its own raised part
    for (const s of p.strips ?? []) {
      // the soffit stands over the floor: the raised floor's top end (PassageStrip.floor), else the highest ground
      let g = s.floor ? Math.max(s.floor[0], s.floor[1]) : -Infinity;
      if (!s.floor) for (const q of s.centre) g = Math.max(g, ground(q[0], q[1]));
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const q of s.ring) { minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); minZ = Math.min(minZ, q[1]); maxZ = Math.max(maxZ, q[1]); }
      out.push({ ring: s.ring as Ring, minX, maxX, minZ, maxZ, soffit: g + p.clearance });
    }
  }
  return out;
}

/** Carve the cuts out of grid.polys[from..]; returns how many solids were changed. */
export function carveGrid(grid: CollisionGrid, cuts: readonly Cut[], from = 0): number {
  let changed = 0;
  const end = grid.polys.length;
  for (let i = from; i < end; i++) {
    const poly = grid.polys[i];
    for (const c of cuts) {
      if (poly.bottom >= c.soffit || poly.maxX < c.minX || poly.minX > c.maxX || poly.maxZ < c.minZ || poly.minZ > c.maxZ) continue;
      const P: Poly = { outer: poly.rings[0] as Ring, holes: poly.rings.slice(1) as Ring[] };
      const over = intersect(P, c.ring);
      if (!over.some((q) => Math.abs(area(q.outer)) > 0.01)) continue;
      const rest = subtract(P, c.ring);
      // the part over the opening: from the soffit up
      if (poly.top > c.soffit) for (const q of over) grid.add(q.outer as XZ[], q.holes.length ? (q.holes as XZ[][]) : undefined, c.soffit, poly.top, poly.ref);
      // the solid itself becomes its first remaining piece (or empty), the others are added
      replace(poly, rest[0]);
      for (const q of rest.slice(1)) grid.add(q.outer as XZ[], q.holes.length ? (q.holes as XZ[][]) : undefined, poly.bottom, poly.top, poly.ref);
      changed++;
    }
  }
  return changed;
}

function replace(poly: SolidPoly, q: Poly | undefined): void {
  if (!q) { poly.rings = [[[poly.minX, poly.minZ], [poly.minX, poly.minZ], [poly.minX, poly.minZ]]]; poly.top = poly.bottom; return; } // inert
  poly.rings = q.holes.length ? [q.outer as XZ[], ...(q.holes as XZ[][])] : [q.outer as XZ[]];
  // the bbox only shrinks, so the grid cells it is registered in still cover it
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of q.outer) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  poly.minX = minX; poly.maxX = maxX; poly.minZ = minZ; poly.maxZ = maxZ;
}

/** Carve every passage of `passages` out of the whole grid (static audit / first build). */
export function carvePassages(grid: CollisionGrid, passages: readonly Passage[], ground: (x: number, z: number) => number): number {
  return carveGrid(grid, passageCuts(passages, ground), 0);
}
