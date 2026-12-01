// Collision of the Rose Bowl MODEL: which of its manifest's legacy boxes the manifest's own oriented walls replace
// (applied to the landmark when the manifest is loaded: world/landmarks.ts loadZoneLandmarks). Pure.
//
// The manifest (client/src/world/landmarks/rose_bowl.json, format documented at the top of its exporter
// tools/blender/buildings/rose_bowl.py) carries every wall twice: in `solids` as the axis-aligned bounding box of
// each straight run — for a run that is not axis-parallel as wide as the run is long: those boxes filled the tunnel
// corridors — and in `walls` as the run itself, with the fence complete and the pavilion in `blocks`.
// world/landmarks.ts turns `walls` and `blocks` into Landmark.walls for every landmark; what is left to say here is
// which legacy boxes must then NOT collide. The exporter names them by their tops: 3.4 = tunnel walls, 17.3 = rim
// parapet, 2.4 = fence. (Checked against the asset in tests/rosebowl-glb.test.ts: they are 518 of the 618 boxes, all
// of them wall-sized; the columns (14.1), palms, goal posts and the video board's legs have other tops and stay.)
import type { Landmark, Solid } from '../world/landmarks.ts';

/** Tops (m above the stadium's ground) of the legacy boxes that the manifest's `walls` stand in for. */
export const LEGACY_WALL_TOPS: readonly number[] = [3.4, 17.3, 2.4];

/** Indices of the legacy wall boxes in `solids`. */
export function legacyWallBoxes(solids: readonly Solid[]): Set<number> {
  const gone = new Set<number>();
  solids.forEach((s, i) => { if (LEGACY_WALL_TOPS.some((t) => Math.abs(s[4] - t) < 0.005)) gone.add(i); });
  return gone;
}

/**
 * The landmark with its legacy wall boxes marked as replaced (a new object; the manifest is not touched, and
 * Landmark.solids stays its list as authored). A manifest WITHOUT oriented walls (an old export) is returned as it
 * is: its boxes are then all the collision there is — fat, most tunnels closed, but nothing is walk-through.
 */
export function withRoseBowlCollision(lm: Landmark): Landmark {
  if (!lm.walls?.some((w) => w.kind === 'tunnel')) {
    console.warn('[rosebowl] the manifest has no oriented walls: colliding with its legacy boxes');
    return lm;
  }
  return { ...lm, replacedSolids: legacyWallBoxes(lm.solids) };
}
