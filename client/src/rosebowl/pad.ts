// Levelling the real terrain under the Rose Bowl model (pure: no three.js / DOM, used by the game and by
// the node data checks). See the header of index.ts.
import { Heightfield } from '../../../shared/terrain.ts';
import { makeGroundAt, type TerrainData } from '../terrain/load.ts';
import type { StadiumModel } from './model.ts';

/** Pad = everything inside PAD_T (in units of the model's t; 1 = outer facade); real terrain again from BLEND_T on. */
export const PAD_T = 1.14;
export const PAD_BLEND_T = 1.62;

/**
 * Sink the ground inside the bowl of the stadium MODEL (world/landmarks: rose_bowl.glb — field 8.4 m below the
 * stadium's ground, seating rising from it to the rim): every node inside `tIn` (model t: 0 = inner ring / row 1,
 * 1 = outer facade) goes to `y`, just under the field. The slope between the last sunk node and the pad-level ones
 * lies under the upper rows, which are above pad level there. Returns a NEW TerrainData.
 */
export function sinkBowl(terrain: TerrainData, model: StadiumModel, y: number, tIn: number): TerrainData {
  const hf = terrain.heightfield;
  if (terrain.flat) return terrain;
  const data = new Uint16Array(hf.data);
  const { minY, scale } = hf.meta, cs = hf.cellSize;
  const R = Math.max(model.a(tIn), model.b(tIn)) + cs;
  const c0 = Math.max(0, Math.floor((model.f.cx - R - hf.minX) / cs)), c1 = Math.min(hf.cols - 1, Math.ceil((model.f.cx + R - hf.minX) / cs));
  const r0 = Math.max(0, Math.floor((model.f.cz - R - hf.minZ) / cs)), r1 = Math.min(hf.rows - 1, Math.ceil((model.f.cz + R - hf.minZ) / cs));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    if (model.param(hf.minX + c * cs, hf.minZ + r * cs).t < tIn) data[r * hf.cols + c] = Math.min(65535, Math.max(0, Math.round((y - minY) / scale)));
  }
  const heightfield = new Heightfield(hf.meta, data);
  return { ...terrain, heightfield, groundAt: makeGroundAt(heightfield) };
}

export interface StadiumPad { terrain: TerrainData; baseY: number; /** True where the heightfield was edited. */ affects(x: number, z: number): boolean; }

/**
 * Level the terrain under the stadium. Returns a NEW TerrainData (the input is not modified): pad height =
 * median real ground just outside the facade; inside PAD_T every node is at that height, between PAD_T and
 * PAD_BLEND_T the pad eases into the real ground (smoothstep), outside nothing changes.
 */
export function flattenStadiumPad(terrain: TerrainData, model: StadiumModel): StadiumPad {
  const hf = terrain.heightfield;
  if (terrain.flat) return { terrain, baseY: hf.heightAt(model.f.cx, model.f.cz), affects: () => false };
  const ring: number[] = [];
  for (let i = 0; i < 96; i++) { const p = model.point(1.08, (i / 96) * Math.PI * 2); ring.push(hf.heightAt(p[0], p[1])); }
  ring.sort((a, b) => a - b);
  const baseY = ring[ring.length >> 1];
  const data = new Uint16Array(hf.data);
  const { minY, scale } = hf.meta, cs = hf.cellSize;
  // bounding box of the blend ellipse (axis-aligned box of a rotated ellipse, generous)
  const R = Math.max(model.a(PAD_BLEND_T), model.b(PAD_BLEND_T)) + cs;
  const c0 = Math.max(0, Math.floor((model.f.cx - R - hf.minX) / cs)), c1 = Math.min(hf.cols - 1, Math.ceil((model.f.cx + R - hf.minX) / cs));
  const r0 = Math.max(0, Math.floor((model.f.cz - R - hf.minZ) / cs)), r1 = Math.min(hf.rows - 1, Math.ceil((model.f.cz + R - hf.minZ) / cs));
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const t = model.param(hf.minX + c * cs, hf.minZ + r * cs).t;
      if (t >= PAD_BLEND_T) continue;
      const k = t <= PAD_T ? 0 : (t - PAD_T) / (PAD_BLEND_T - PAD_T), w = k * k * (3 - 2 * k); // 0 = pad, 1 = real ground
      const y = baseY + (hf.nodeHeight(c, r) - baseY) * w;
      data[r * hf.cols + c] = Math.min(65535, Math.max(0, Math.round((y - minY) / scale)));
    }
  }
  const heightfield = new Heightfield(hf.meta, data);
  return {
    terrain: { ...terrain, heightfield, groundAt: makeGroundAt(heightfield) }, baseY,
    affects: (x, z) => Math.hypot(x - model.f.cx, z - model.f.cz) < R && model.param(x, z).t < PAD_BLEND_T + 0.1,
  };
}
