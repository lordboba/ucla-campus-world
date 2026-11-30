// Deterministic roof rule: which roof a building gets, from its tags / kind / name / colour / size only.
// Pure. Zone data carries no construction year, so "era" is approximated by a name list of the 1929-1950s
// brick core of the UCLA campus.
import type { Building } from '../../../shared/types.ts';
import { facadeStyleFor } from '../materials/facade.ts';
import { Tile, type TileId } from '../materials/tiles.ts';
import { cleanRing, hashId, signedArea } from './geom2d.ts';

/** flat = bare slab at the wall top; parapet = slab recessed behind a low wall; gabled / hipped = pitched. */
export type RoofKind = 'flat' | 'parapet' | 'gabled' | 'hipped';

export interface RoofSpec {
  kind: RoofKind;
  tile: TileId;
  /** Linear RGB multiplier for the roof tile. */
  tint: [number, number, number];
  /** Roof pitch for gabled / hipped roofs, degrees (0 otherwise). */
  pitchDeg: number;
  /** Which rule fired (debugging / tests). */
  rule: 'tag' | 'windowless' | 'campus-core' | 'campus-brick' | 'house' | 'low-rise' | 'small' | 'default';
}

/** The brick-and-tile core of the campus (Lombard Romanesque originals and their immediate successors). */
export const CAMPUS_CORE = /royce hall|powell library|haines hall|kaplan hall|kerckhoff hall|moore hall|dodd hall|student activities center|physics and astronomy|kinsey|murphy hall|campbell hall|rolfe hall|bunche|perloff|schoenberg|royce|humanities building|men's gym|glorya kaufman|mira hershey/i;
const WINDOWLESS = new Set(['roof', 'parking', 'garage', 'shed', 'grandstand', 'stadium', 'tent', 'greenhouse', 'carport', 'service', 'warehouse']);
const HOUSE_KINDS = new Set(['house', 'residential', 'detached', 'semidetached_house', 'bungalow', 'chapel', 'church', 'terrace']);
const LOW_RISE = new Set(['apartments', 'hotel', 'dormitory']);
const CAMPUS_KINDS = new Set(['university', 'college', 'school', 'dormitory']);

const TERRACOTTA: [number, number, number] = [1, 1, 1];
/** Non-terracotta tile colours for houses (weathered brown, slate grey, dark red-brown). */
const SHINGLE_TINTS: [number, number, number][] = [[0.62, 0.55, 0.5], [0.42, 0.62, 0.9], [0.8, 0.62, 0.55], [0.5, 0.8, 1.15]];

export type RoofRuleInput = Pick<Building, 'id' | 'kind' | 'height' | 'levels' | 'footprint'> & Partial<Pick<Building, 'name' | 'color' | 'minHeight' | 'roofShape'>>;

/**
 * The roof of a building. Same input -> same output, independent of chunking, LOD and load order.
 *  1. An explicit OSM roof:shape wins (flat / gabled / hipped family).
 *  2. Windowless utility kinds (parking decks, sheds, stands, canopies) and anything lower than 2.6 m: flat.
 *  3. Campus core by name (CAMPUS_CORE): hipped terracotta tile.
 *  4. Other brick campus buildings whose facade style picked a tile roof (materials/facadeStyleFor: brick or
 *     dormitory, lower than 26 m, 60 % by id hash): hipped terracotta tile.
 *  5. Houses, chapels: gabled or hipped by id hash (50/50), terracotta for 55 %, otherwise a muted tile tint.
 *  6. Low-rise apartments / hotels (<= 4 levels): 45 % hipped terracotta, otherwise parapet.
 *  7. Small anonymous low buildings (kind 'yes', unnamed, <= 2 levels, < 320 m2): as houses.
 *  8. Everything else: flat roof with a parapet when the wall is >= 6 m high and the footprint >= 80 m2, else bare.
 */
export function roofSpecFor(b: RoofRuleInput): RoofSpec {
  const h = hashId(b.id);
  const r1 = ((h >>> 3) & 1023) / 1023, r2 = ((h >>> 13) & 1023) / 1023, r3 = ((h >>> 23) & 255) / 255;
  const height = Number.isFinite(b.height) ? b.height : 0;
  const minH = b.minHeight !== undefined && Number.isFinite(b.minHeight) ? Math.max(0, b.minHeight) : 0;
  const wallH = Math.max(0.5, height - minH);
  const levels = Number.isFinite(b.levels) && b.levels >= 1 ? b.levels : 1;
  const area = Math.abs(signedArea(cleanRing(b.footprint)));
  const style = facadeStyleFor(b);
  const pitch = 20 + Math.round(r3 * 10);
  const flatKind: RoofKind = wallH >= 6 && area >= 80 ? 'parapet' : 'flat';
  const flatTile: TileId = style.roofTile === Tile.RoofTile ? Tile.Gravel : style.roofTile;
  const flat = (rule: RoofSpec['rule'], kind: RoofKind = flatKind): RoofSpec => ({ kind, tile: flatTile, tint: [1, 1, 1], pitchDeg: 0, rule });
  const houseRoof = (rule: RoofSpec['rule']): RoofSpec => ({
    kind: r1 < 0.5 ? 'gabled' : 'hipped', tile: Tile.RoofTile,
    tint: r2 < 0.55 ? TERRACOTTA : SHINGLE_TINTS[Math.min(SHINGLE_TINTS.length - 1, Math.floor(((r2 - 0.55) / 0.45) * SHINGLE_TINTS.length))],
    pitchDeg: pitch, rule,
  });

  const tag = (b.roofShape ?? '').toLowerCase();
  if (tag) {
    if (tag === 'gabled' || tag === 'saltbox' || tag === 'gambrel') return { kind: 'gabled', tile: Tile.RoofTile, tint: TERRACOTTA, pitchDeg: pitch, rule: 'tag' };
    if (tag === 'hipped' || tag === 'pyramidal' || tag === 'half-hipped' || tag === 'mansard') return { kind: 'hipped', tile: Tile.RoofTile, tint: TERRACOTTA, pitchDeg: pitch, rule: 'tag' };
    return flat('tag');
  }
  if (WINDOWLESS.has(b.kind) || wallH < 2.6) return flat('windowless', 'flat');
  if (CAMPUS_CORE.test(b.name ?? '')) return { kind: 'hipped', tile: Tile.RoofTile, tint: TERRACOTTA, pitchDeg: 24, rule: 'campus-core' };
  if (CAMPUS_KINDS.has(b.kind) && style.roofTile === Tile.RoofTile) return { kind: 'hipped', tile: Tile.RoofTile, tint: TERRACOTTA, pitchDeg: 24, rule: 'campus-brick' };
  if (HOUSE_KINDS.has(b.kind)) return houseRoof('house');
  if (LOW_RISE.has(b.kind) && levels <= 4) {
    return r1 < 0.45 ? { kind: 'hipped', tile: Tile.RoofTile, tint: TERRACOTTA, pitchDeg: pitch, rule: 'low-rise' } : flat('low-rise');
  }
  if (b.kind === 'yes' && !b.name && levels <= 2 && area < 320) return houseRoof('small');
  return flat('default');
}
