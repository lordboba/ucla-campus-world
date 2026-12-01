// Which OSM stairways the stair layer builds, and why the others are skipped. Pure (unit tested; also used by the
// coverage audit, client/scripts/stairs-audit.ts).
//   skipped: inside a building outline (porch / indoor stairs: the building draws itself), underground / indoor /
//   tunnel ways, stairs covered by a hand-made landmark model (its walkable ramps, or the solids of a free-standing
//   landmark such as Janss Steps), and lines whose resolved geometry is not a flight (resolveStair's reason).
import type { StairFile, StairWay, ZoneId } from '../../../shared/types.ts';
import { resolveStair, type GroundFn, type StairSpec } from './spec.ts';

/** Axis-aligned area [minX, maxX, minZ, maxZ] already drawn and walked by a landmark model. */
export type CoverBox = [number, number, number, number];

/** Minimal shape of a landmark manifest (client/src/world/landmarks/*.json) needed to know what it covers. */
export interface LandmarkCover {
  slug: string;
  zone: ZoneId;
  buildingId: string | null;
  solids: [number, number, number, number, number][];
  ramps: { x0: number; x1: number; z0: number; z1: number }[];
}

/** Boxes a landmark model covers: its stair ramps (always) and, for a free-standing landmark, its solids. */
export function landmarkCoverBoxes(manifests: readonly LandmarkCover[], zone: ZoneId, margin = 1): { slug: string; boxes: CoverBox[] }[] {
  return manifests.filter((m) => m.zone === zone).map((m) => {
    const boxes: CoverBox[] = (m.ramps ?? []).map((r) => [r.x0 - margin, r.x1 + margin, r.z0 - margin, r.z1 + margin]);
    if (m.buildingId === null) for (const s of m.solids ?? []) boxes.push([s[0] - margin, s[1] + margin, s[2] - margin, s[3] + margin]);
    return { slug: m.slug, boxes };
  });
}

/** Share of the line (sampled every 0.5 m) inside any of the boxes. */
export function coveredFraction(line: StairWay['line'], boxes: readonly CoverBox[]): number {
  let inside = 0, total = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(l / 0.5));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      if (boxes.some((bx) => x >= bx[0] && x <= bx[1] && z >= bx[2] && z <= bx[3])) inside += l / n;
    }
    total += l;
  }
  return total ? inside / total : 0;
}

export interface StairDecision { way: StairWay; spec: StairSpec | null; skip?: string }

export function skipReason(w: StairWay, covers: { slug: string; boxes: CoverBox[] }[]): string | undefined {
  const t = w.tags;
  if (w.buildingId) return `inside building ${w.buildingId}`;
  if (t.indoor === 'yes' || t.tunnel === 'yes' || t.tunnel === 'building_passage') return `indoor / tunnel (${t.indoor === 'yes' ? 'indoor=yes' : `tunnel=${t.tunnel}`})`;
  if (Number(t.layer) < 0 || Number(t.level) < 0) return `below ground (layer=${t.layer ?? ''} level=${t.level ?? ''})`;
  if (t.conveying && t.conveying !== 'no') return `escalator (conveying=${t.conveying})`;
  for (const c of covers) if (coveredFraction(w.line, c.boxes) > 0.5) return `covered by landmark model ${c.slug}`;
  return undefined;
}

/** Resolve every stairway of a zone. */
export function planStairs(file: Pick<StairFile, 'stairs'>, zone: ZoneId, ground: GroundFn, manifests: readonly LandmarkCover[] = []): StairDecision[] {
  const covers = landmarkCoverBoxes(manifests, zone);
  return file.stairs.filter((w) => w.zone === zone).map((way) => {
    const skip = skipReason(way, covers);
    if (skip) return { way, spec: null, skip };
    const r = resolveStair(way, ground);
    return r.spec ? { way, spec: r.spec } : { way, spec: null, skip: r.reason };
  });
}
