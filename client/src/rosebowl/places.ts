// Named places in the Rose Bowl that players look for: the UCLA student section (The Den), the Field Club and the
// mascots' sideline spot. Their outlines and walkable spots come from the stadium manifest's `places` (written by
// tools/blender/buildings/rose_bowl.py, checked by data/arch/rose_bowl/check_manifest.py 13). Pure: the HUD line
// (glb.ts GlbStadiumModel.describe), the map markers and the directory entries (app/features/landmarks.ts) read it.
import { pointInRing, type Landmark, type LandmarkPlace } from '../world/landmarks.ts';

/** Places with an outline: the HUD names them while the player stands inside. */
export function areaPlaces(lm: Pick<Landmark, 'places'> | undefined): LandmarkPlace[] {
  return (lm?.places ?? []).filter((p) => p.ring.length >= 3);
}

/** The area place whose outline holds (x, z), or null. */
export function placeAt(places: readonly LandmarkPlace[], x: number, z: number): LandmarkPlace | null {
  return places.find((p) => p.ring.length >= 3 && pointInRing(p.ring, x, z)) ?? null;
}

/** Map / directory label of a place. */
export function placeLabel(p: Pick<LandmarkPlace, 'name' | 'kind'>): string {
  return p.kind === 'section' ? `${p.name} (The Den)` : p.name;
}

/** The places a player is sent to from the map directory (not the mascots' spot: nothing stands there yet). */
export function directoryPlaces(lm: Pick<Landmark, 'places'> | undefined): LandmarkPlace[] {
  return (lm?.places ?? []).filter((p) => p.kind === 'section' || p.kind === 'club');
}
