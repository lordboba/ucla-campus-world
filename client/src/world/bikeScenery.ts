// Bike scenery placement — pure (no three.js / DOM), unit tested in tests/world/bike-scenery.test.ts.
// Data: public/world/bike.json (tools/blender/buildings/_bike_placement.py): per OSM bicycle feature a list of
// parts [model, x, z, heading] in game metres (x east, z south); 12 prop models in public/models/props/bike/.
// The feature module (app/features/bikes.ts) turns the buckets made here into one InstancedMesh per cell and prop mesh.
import type { ZoneId } from '../../../shared/types.ts';
import { coveredGroundAt } from './covered.ts';

/** [model, x, z, heading]: heading = compass bearing (deg clockwise from north = game -z) the prop's access side faces. */
export type BikePart = [model: string, x: number, z: number, heading: number];
export interface BikeItem { id: string; type?: string; parts: BikePart[] }
export interface BikeFile { version: number; zone: ZoneId; models: Record<string, string>; items: BikeItem[] }

/** Side of the square cells the instances are bucketed into (m): a cell is shown / hidden as a whole. */
export const BIKE_CELL = 48;

/**
 * three.js rotation.y of a part. The props are authored in Blender with the access side on +Y, which the glTF
 * export turns into -z (game north): heading 0 needs no turn, heading 90 (east) a quarter turn clockwise seen
 * from above = -PI/2 about +y.
 */
export function headingToRotationY(headingDeg: number): number {
  return -headingDeg * Math.PI / 180;
}

/** Unit vector (x, z) the access side of a part faces in the game frame (for tests and debugging). */
export function facing(headingDeg: number): [number, number] {
  const r = headingToRotationY(headingDeg);
  // R_y(r) applied to (0, 0, -1)
  return [-Math.sin(r), -Math.cos(r)];
}

export function cellOf(x: number, z: number, cell = BIKE_CELL): [number, number] {
  return [Math.floor(x / cell), Math.floor(z / cell)];
}
export const cellKey = (i: number, j: number): string => `${i},${j}`;

/** Parked bicycles (thinned by the prop density); everything else is a fixture and always placed. */
export const isBicycle = (model: string): boolean => model.startsWith('bicycle_');

/** Deterministic 0..1 hash of a string (FNV-1a), so the same bikes stay on every visit and for every player. */
export function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) / 4294967296;
}

/**
 * Is part `index` of an item placed at this prop density (QualitySettings.propDensity: phone 0.35, laptop 0.7,
 * desktop 1)? Density 0 = nothing; racks, shelters, docks, kiosks, lockers and repair stands are always there
 * (they are the place); a parked bicycle stays when its hash falls under the density — a lower density shows a
 * subset of a higher one.
 */
export function partPlaced(itemId: string, index: number, model: string, density: number): boolean {
  if (!(density > 0)) return false;
  return !isBicycle(model) || hash01(`${itemId}#${index}`) < density;
}

export interface BikeInstance { x: number; z: number; rotY: number }
export interface BikeCell {
  i: number; j: number;
  /** Centre of the cell's content (bounding box of its instances) and its half diagonal, for the distance test. */
  cx: number; cz: number; radius: number;
  /** Instances per model name. */
  models: Map<string, BikeInstance[]>;
  count: number;
}

/** Bucket every placed part into square cells. Unknown models (not in file.models) are skipped. */
export function bucketParts(file: Pick<BikeFile, 'items' | 'models'> & { zone?: string }, density: number, cell = BIKE_CELL): Map<string, BikeCell> {
  const cells = new Map<string, BikeCell>();
  const box = new Map<string, [number, number, number, number]>();
  for (const item of file.items) {
    item.parts.forEach(([model, x, z, heading], index) => {
      if (!(model in file.models) || !Number.isFinite(x) || !Number.isFinite(z) || !partPlaced(item.id, index, model, density)) return;
      if (file.zone && coveredGroundAt(file.zone, x, z)) return; // mapped on a lid above this ground (world/covered.ts)
      const [i, j] = cellOf(x, z, cell), key = cellKey(i, j);
      let c = cells.get(key);
      if (!c) { cells.set(key, c = { i, j, cx: 0, cz: 0, radius: 0, models: new Map(), count: 0 }); box.set(key, [Infinity, -Infinity, Infinity, -Infinity]); }
      const list = c.models.get(model);
      const inst = { x, z, rotY: headingToRotationY(Number.isFinite(heading) ? heading : 0) };
      if (list) list.push(inst); else c.models.set(model, [inst]);
      c.count++;
      const b = box.get(key)!;
      b[0] = Math.min(b[0], x); b[1] = Math.max(b[1], x); b[2] = Math.min(b[2], z); b[3] = Math.max(b[3], z);
    });
  }
  for (const [key, c] of cells) {
    const b = box.get(key)!;
    c.cx = (b[0] + b[1]) / 2; c.cz = (b[2] + b[3]) / 2; c.radius = Math.hypot(b[1] - b[0], b[3] - b[2]) / 2;
  }
  return cells;
}

/** How far (m, to the edge of a cell's content) bike scenery is drawn: 90 m on the phone preset .. 220 m on desktop. */
export function bikeDrawDistance(drawDistance: number): number {
  return Math.min(220, Math.max(90, drawDistance * 0.14));
}
/** A shown cell is hidden again this much further out (m). */
export const BIKE_HYSTERESIS = 12;

/** Should the cell be drawn from (px, pz)? `shown` = it is drawn now (hysteresis). */
export function cellVisible(c: Pick<BikeCell, 'cx' | 'cz' | 'radius'>, px: number, pz: number, reach: number, shown: boolean): boolean {
  return Math.hypot(px - c.cx, pz - c.cz) - c.radius < reach + (shown ? BIKE_HYSTERESIS : 0);
}
