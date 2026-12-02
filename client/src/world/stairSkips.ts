// Which ground the landmark models of a zone already cover with their own walkable steps: the ramp rectangles of
// every landmark manifest of the zone (world/landmarks.ts: building landmarks such as Kerckhoff's and Powell's porch
// steps, and the free-standing ones placed by landmarks/glbSites.ts such as Janss Steps, moved by their placement
// offset). The outdoor stairs (stairs.ts) leave flights on these to the landmark (stairs.ts skipFlightsOnRamps).
// The rule does not depend on the graphics settings: with "Landmark models" off the same ramps are still what is
// walked on (ExteriorScene.surfaceAt), and Janss Steps falls back to our procedural stairway, never to a generic flight.
import { siteFor } from '../landmarks/glbSites.ts';
import { LANDMARKS } from './landmarks.ts';

/** [x0, x1, z0, z1] of every landmark ramp and deck of the zone (zones whose manifests load lazily: those loaded so far). */
export function landmarkRampRects(zone: string): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (const lm of LANDMARKS) {
    if (lm.zone !== zone) continue;
    const [dx, dz] = siteFor(lm)?.offset ?? [0, 0];
    for (const r of lm.ramps) out.push([r.x0 + dx, r.x1 + dx, r.z0 + dz, r.z1 + dz]);
    // decks are walked steps too (e.g. Ackerman's corner fan: one sloped quad between two flights)
    for (const d of lm.decks ?? []) {
      const xs = d.ring.map((q) => q[0]), zs = d.ring.map((q) => q[1]);
      out.push([Math.min(...xs) + dx, Math.max(...xs) + dx, Math.min(...zs) + dz, Math.max(...zs) + dz]);
    }
  }
  return out;
}
