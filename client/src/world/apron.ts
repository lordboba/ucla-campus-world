// The ground a landmark model needs under it (pure: no three.js beyond what world/landmarks.ts imports).
//
//   * APRON LEVELLING. A manifest's `apron` (LandmarkManifest.apron: the polygon of the model's own ground — a
//     stadium's floor out to its fence, an arena's paved plaza) says "this ground is level with the model's base".
//     The lidar terrain is not: it pokes through a floor (Wallis Annenberg Stadium: up to 0.87 m in the north-east
//     corner) or buries paving laid 5 cm above the base (Pauley Pavilion's plaza). levelLandmarkAprons() edits the
//     zone's heightfield when it is loaded (world/terrain.ts loadTerrain, before the stairs are graded and before
//     anything is seated, collided or meshed on it): every node inside the apron goes to the building's base
//     (Terrain.baseOf — the model's y = 0); the nodes of the cells the outline crosses, and a short skirt beyond
//     them, are only ever LOWERED towards it (the ground outside is never raised: a model whose surroundings are
//     lower keeps its plinth showing). The Rose Bowl has its own pad (rosebowl/pad.ts, on the USGS heightfield).
//   * MODEL FLOORS. The same polygon — or, for a walk-in model without one, its building's footprint — is the
//     region where the ground layers draw nothing of their own (world/covered.ts model floors): modelFloorRings().
import type { XZ } from '../../../shared/types.ts';
import { LANDMARKS, pointInRing, ringOutside, type Landmark } from './landmarks.ts';

/** Width (m) of the slope from the levelled apron up to ground that stands higher round it. */
export const APRON_SKIRT = 6;

export interface HeightGrid { x0: number; z0: number; cell: number; nx: number; nz: number }
export interface ApronResult { /** Nodes inside the outline set to the level / of those, how many moved by more than 5 cm. */ inside: number; moved: number; /** Nodes outside it that were lowered. */ lowered: number; /** Largest drop / rise applied (m). */ maxDrop: number; maxRise: number }

/**
 * Level the heightfield `h` (rows of constant z, x fastest) inside `ring` at `level`; see the header. Cells are
 * split along the (i, j) -> (i + 1, j + 1) diagonal like the terrain, so "the cells the outline crosses" are found by
 * sampling each cell on a lattice no coarser than 0.75 m.
 */
export function levelApron(h: Float32Array, g: HeightGrid, ring: ReadonlyArray<XZ>, level: number, skirt = APRON_SKIRT): ApronResult {
  const out: ApronResult = { inside: 0, moved: 0, lowered: 0, maxDrop: 0, maxRise: 0 };
  if (ring.length < 3 || !Number.isFinite(level)) return out;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  const reach = g.cell * 2 + skirt;
  const i0 = Math.max(0, Math.floor((minX - reach - g.x0) / g.cell)), i1 = Math.min(g.nx - 1, Math.ceil((maxX + reach - g.x0) / g.cell));
  const j0 = Math.max(0, Math.floor((minZ - reach - g.z0) / g.cell)), j1 = Math.min(g.nz - 1, Math.ceil((maxZ + reach - g.z0) / g.cell));
  if (i1 <= i0 || j1 <= j0) return out;
  const w = i1 - i0 + 1, rows = j1 - j0 + 1;
  // 1 = node inside the outline, 2 = corner of a cell the outline reaches into
  const mark = new Uint8Array(w * rows);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointInRing(ring, g.x0 + i * g.cell, g.z0 + j * g.cell)) mark[(j - j0) * w + (i - i0)] = 1;
  const sub = Math.max(2, Math.ceil(g.cell / 0.75));
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    const k = (j - j0) * w + (i - i0);
    let touched = (mark[k] | mark[k + 1] | mark[k + w] | mark[k + w + 1]) & 1;
    for (let b = 0; b <= sub && !touched; b++) for (let a = 0; a <= sub && !touched; a++) if (pointInRing(ring, g.x0 + (i + a / sub) * g.cell, g.z0 + (j + b / sub) * g.cell)) touched = 1;
    if (touched) for (const c of [k, k + 1, k + w, k + w + 1]) if (!(mark[c] & 1)) mark[c] = 2;
  }
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const m = mark[(j - j0) * w + (i - i0)], n = j * g.nx + i, was = h[n];
    let y = was;
    if (m === 1) { y = level; out.inside++; if (Math.abs(was - level) > 0.05) out.moved++; }
    else if (was > level) {
      // beside the apron: down to its level at the cells it reaches into, easing back to the real ground over the skirt
      const d = m === 2 ? 0 : Math.max(0, ringOutside(ring, g.x0 + i * g.cell, g.z0 + j * g.cell) - g.cell);
      const t = skirt > 0 ? Math.min(1, d / skirt) : 1;
      y = level + (was - level) * (t * t * (3 - 2 * t));
      if (was - y > 0.005) out.lowered++;
    }
    if (y === was) continue;
    h[n] = y;
    out.maxDrop = Math.max(out.maxDrop, was - y); out.maxRise = Math.max(out.maxRise, y - was);
  }
  return out;
}

/** Landmarks of a zone that carry an apron and stand in for a building (the base is that building's). */
const apronLandmarks = (zone: string, list: ReadonlyArray<Landmark>): Landmark[] => list.filter((l) => l.zone === zone && !!l.buildingId && !!l.apron && l.apron.length >= 3);

/**
 * Level a zone's terrain under the aprons of its landmark models (in place). `bases`: the terrain file's building
 * seats (TerrainMeta.bases); a landmark whose building has none is left alone. Returns what was done per model.
 */
export function levelLandmarkAprons(zone: string, h: Float32Array, g: HeightGrid, bases: Readonly<Record<string, number>>, list: ReadonlyArray<Landmark> = LANDMARKS): Array<ApronResult & { slug: string; level: number }> {
  const out: Array<ApronResult & { slug: string; level: number }> = [];
  for (const lm of apronLandmarks(zone, list)) {
    const level = bases[lm.buildingId];
    if (level === undefined) continue;
    out.push({ slug: lm.slug, level, ...levelApron(h, g, lm.apron!, level) });
  }
  return out;
}

/**
 * The model floors of a zone (world/covered.ts setModelFloors): the apron of every building landmark that has one,
 * else — for a walk-in model (Landmark.structural with a stadium's seats or gates: a place with a floor of its own,
 * not a parking deck over a street grid) — its building's footprint.
 */
export function modelFloorRings(zone: { id: string; buildings: ReadonlyArray<{ id: string; footprint: XZ[] }> }, list: ReadonlyArray<Landmark> = LANDMARKS): XZ[][] {
  const rings: XZ[][] = [];
  for (const lm of list) {
    if (lm.zone !== zone.id || !lm.buildingId) continue;
    const b = zone.buildings.find((x) => x.id === lm.buildingId);
    if (!b) continue;
    if (lm.apron && lm.apron.length >= 3) rings.push(lm.apron.map((p) => [p[0], p[1]] as XZ));
    else if (lm.structural && (lm.seats?.length || lm.gates?.length) && b.footprint.length >= 3) rings.push(b.footprint);
  }
  return rings;
}
