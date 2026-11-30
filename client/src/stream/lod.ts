// LOD selection with hysteresis + load priority. Pure.

/** 0 = near (full facade), 1 = mid (plain prism), 2 = far (merged flat prisms), -1 = not loaded. */
export type Lod = 0 | 1 | 2 | -1;
export const LOD_UNLOADED = -1 as const;

/** Upper distance (m) of LOD0, LOD1 and LOD2: QualitySettings.buildingLodDistances. Beyond the last: unloaded. */
export type LodDistances = readonly [number, number, number];

/**
 * LOD for an object at `distance`, given the LOD it currently has.
 * Getting FINER happens at the nominal threshold; getting COARSER only once the distance exceeds the threshold by
 * `hysteresis` (fraction of the threshold, default 0.12, plus `margin` metres, default 4). A camera pacing back
 * and forth on a boundary therefore changes the LOD at most once.
 */
export function selectLod(distance: number, current: Lod, distances: LodDistances, hysteresis = 0.12, margin = 4): Lod {
  if (!Number.isFinite(distance)) return current;
  let nominal: Lod = LOD_UNLOADED;
  for (let i = 0; i < 3; i++) if (distance < distances[i]) { nominal = i as Lod; break; }
  if (current === nominal) return current;
  const cur = current === LOD_UNLOADED ? 3 : current, nom = nominal === LOD_UNLOADED ? 3 : nominal;
  if (nom < cur) return nominal;                       // closer: refine immediately
  // farther: every boundary between cur and nom must be exceeded with the hysteresis band; stop at the first that is not
  let out = cur;
  while (out < nom) {
    const t = distances[out];
    if (!(distance <= t * (1 + hysteresis) + margin)) out++; else break; // a NaN threshold counts as 0
  }
  return (out === 3 ? LOD_UNLOADED : out) as Lod;
}

/**
 * Load priority score: LOWER loads first. Distance, stretched for content behind the camera
 * (`cosAngle` = cos of the angle between the view direction and the direction to the chunk, both horizontal;
 * 1 = dead ahead). Content behind the camera counts as `1 + behindPenalty` times farther; anything within
 * `nearRadius` ignores the view direction (the player can turn round in one frame).
 */
export function loadPriority(distance: number, cosAngle: number, behindPenalty = 0.8, nearRadius = 48): number {
  const c = cosAngle < -1 ? -1 : cosAngle > 1 ? 1 : cosAngle;
  if (distance <= nearRadius) return distance;
  return nearRadius + (distance - nearRadius) * (1 + behindPenalty * (1 - c) * 0.5);
}
