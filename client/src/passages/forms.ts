// The building masses that differ from the published outlines because a passage is cut through them (filled by
// passages/apply.ts at load, from world/passages.json). world/buildings.ts (rendering) and world/solids.ts (collision)
// draw / collide each building through formsOf(), so an opening is open in both. Pure, no three.js.
import type { Building, PassagePiece } from '../../../shared/types.ts';

export const BUILDING_FORMS = new Map<string, PassagePiece[]>();

/** The masses of `b`: itself, or one Building-shaped piece per form piece (same id / centroid: same terrain seat). */
export function formsOf<B extends Pick<Building, 'id' | 'footprint' | 'holes' | 'minHeight'>>(b: B): B[] {
  const pieces = BUILDING_FORMS.get(b.id);
  if (!pieces) return [b];
  return pieces.map((p) => {
    const q = { ...b, footprint: p.ring, holes: p.holes } as B;
    if (p.minHeight !== undefined) q.minHeight = p.minHeight; else delete (q as { minHeight?: number }).minHeight;
    if (p.height !== undefined) (q as { height?: number }).height = p.height;
    return q;
  });
}
