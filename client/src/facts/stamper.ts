// ProximityStamper: awards "visited" stamps (landmarks and POI categories) when the player walks close.
// Pure. Uses a coarse hash grid so a few hundred stampable spots cost nothing per call, and allocates
// nothing in update() unless a stamp is actually awarded.

import type { ZoneId } from '../../../shared/types.ts';
import type { Almanac } from './almanac.ts';
import type { StampCatalog } from './catalog.ts';
import type { StampCategory, StampDef } from './types.ts';

/** Categories that are collected simply by getting close. The others need an explicit `almanac.stamp(...)`. */
export const PROXIMITY_CATEGORIES: readonly StampCategory[] = ['landmark', 'dining', 'library', 'sports', 'sculpture'];

const CELL = 32;
const NONE: readonly StampDef[] = Object.freeze([]);

export class ProximityStamper {
  private readonly cells = new Map<number, StampDef[]>();
  private readonly found: StampDef[] = [];
  readonly count: number;

  /**
   * @param radius metres; by default landmarks are generous (14 m: plazas, stairs) and POIs need 9 m.
   */
  constructor(catalog: StampCatalog, readonly zone: ZoneId, private readonly almanac: Almanac,
    private readonly radius: (def: StampDef) => number = (d) => (d.category === 'landmark' ? 14 : 9),
    categories: readonly StampCategory[] = PROXIMITY_CATEGORIES) {
    let n = 0;
    for (const c of categories) {
      for (const def of catalog.list(c)) {
        if (def.zone !== zone || !def.pos) continue;
        const k = key(Math.floor(def.pos[0] / CELL), Math.floor(def.pos[1] / CELL));
        const list = this.cells.get(k);
        if (list) list.push(def); else this.cells.set(k, [def]);
        n++;
      }
    }
    this.count = n;
  }

  /** Returns the stamps newly awarded at (x, z) — a shared array valid until the next call. */
  update(x: number, z: number, now?: number): readonly StampDef[] {
    let out: StampDef[] | null = null;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const list = this.cells.get(key(ix, iz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const def = list[i], pos = def.pos as [number, number];
          const dx = pos[0] - x, dz = pos[1] - z, r = this.radius(def);
          if (dx * dx + dz * dz > r * r) continue;
          if (!this.almanac.stamp(def.category, def.id, now)) continue;
          if (!out) { out = this.found; out.length = 0; }
          out.push(def);
        }
      }
    }
    return out ?? NONE;
  }
}

function key(ix: number, iz: number): number { return (ix + 4096) * 8192 + (iz + 4096); }
