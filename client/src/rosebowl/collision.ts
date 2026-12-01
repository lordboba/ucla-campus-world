// Collision of the Rose Bowl MODEL that its manifest cannot express (the manifest's solids are axis-aligned boxes):
// applied to the landmark when its manifest is loaded (world/landmarks.ts loadZoneLandmarks). Pure.
//
// THE RULE (see tests/rosebowl-glb.test.ts for the counts):
//   1. Every manifest solid that is the exporter's bounding box of a straight wall run — a tunnel side wall piece
//      (top 3.4), a rim parapet piece (top 17.3) or a perimeter fence run (top 2.4), recomputed in geometry.ts and
//      matched to 3 cm — is REMOVED: for a run that is not axis-parallel that box is as wide as the run is long
//      (it filled the 3 m tunnel corridors: 21 of 28 tunnels were blocked).
//   2. Every such run comes back as a thin rectangle along its real line (Landmark.walls). The fence gets ALL its
//      98 runs (the exporter only boxed the 42 near-axis ones); its four gates stay open.
//   3. The Terry Donahue Pavilion's blocks (geometry.ts PAVILION_BLOCKS; the manifest has no solid for it) are added.
// Columns, palms, goal posts and the video board's legs keep their manifest boxes.
import type { Landmark, LandmarkWall, Solid } from '../world/landmarks.ts';
import { PAVILION_BLOCKS, blockRing, fenceSegments, parapetSegments, segmentBox, tunnelWallSegments, wallRing, type WallSegment } from './geometry.ts';

/** Collision thickness (m): [towards the walking side, away from it]. Thicker than drawn so a fast step cannot skip a wall. */
const THICKNESS: Record<WallSegment['kind'], [number, number]> = { tunnel: [0.15, 0.6], parapet: [0.3, 0.3], fence: [0.25, 0.25] };
const MATCH = 0.03;

export interface RoseBowlCollisionReport {
  /** Manifest boxes removed, by kind of wall run. */
  removed: Record<WallSegment['kind'], number>;
  /** Oriented walls added, by kind (pavilion = its blocks). */
  added: Record<WallSegment['kind'] | 'pavilion', number>;
  /** Wall runs the exporter boxed that were NOT found in the manifest (0 while port and asset agree). */
  unmatched: number;
  /** Manifest boxes in all, and how many of them still collide as boxes. */
  solidsBefore: number; solidsAfter: number;
}

export function roseBowlCollision(solids: readonly Solid[]): { replaced: Set<number>; walls: LandmarkWall[]; report: RoseBowlCollisionReport } {
  const report: RoseBowlCollisionReport = {
    removed: { tunnel: 0, parapet: 0, fence: 0 }, added: { tunnel: 0, parapet: 0, fence: 0, pavilion: 0 }, unmatched: 0,
    solidsBefore: solids.length, solidsAfter: 0,
  };
  const gone = new Set<number>();
  // manifest boxes by top height, so each run only looks at the few candidates of its kind
  const byTop = new Map<number, number[]>();
  const key = (top: number): number => Math.round(top * 100);
  solids.forEach((s, i) => { const l = byTop.get(key(s[4])); if (l) l.push(i); else byTop.set(key(s[4]), [i]); });
  const walls: LandmarkWall[] = [];
  const runs: Array<WallSegment & { boxed?: boolean }> = [...tunnelWallSegments(), ...parapetSegments(), ...fenceSegments()];
  for (const run of runs) {
    if (run.boxed !== false) {
      const box = segmentBox(run);
      const hit = (byTop.get(key(run.top)) ?? []).find((i) => !gone.has(i) && box.every((v, k) => Math.abs(solids[i][k] - v) <= MATCH));
      if (hit === undefined) report.unmatched++; else { gone.add(hit); report.removed[run.kind]++; }
    }
    const [near, far] = THICKNESS[run.kind];
    walls.push({ ring: wallRing(run, near, far), top: run.top });
    report.added[run.kind]++;
  }
  for (const b of PAVILION_BLOCKS) { walls.push({ ring: blockRing(b), top: b.top, bottom: b.bottom }); report.added.pavilion++; }
  report.solidsAfter = solids.length - gone.size;
  return { replaced: gone, walls, report };
}

/**
 * The landmark with the rule above applied (a new object; the manifest is not touched). Landmark.solids stays the
 * manifest's list (tools and tests read the tunnel walls from it); the removed boxes are Landmark.replacedSolids,
 * which the scene leaves out of its collider.
 */
export function withRoseBowlCollision(lm: Landmark): Landmark {
  const fixed = roseBowlCollision(lm.solids);
  if (fixed.report.unmatched) console.warn(`[rosebowl] ${fixed.report.unmatched} wall runs of the model were not found in its manifest: rosebowl/geometry.ts and the asset disagree`);
  return { ...lm, walls: [...(lm.walls ?? []), ...fixed.walls], replacedSolids: fixed.replaced };
}
