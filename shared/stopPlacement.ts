// A bus stop whose mapped point lies inside a building outline (the map's stop node a little behind the wall
// line) is moved to the nearest spot outside every outline, one step clear of the wall. The client (world/loader.ts)
// and the server (worldAnchors.ts) both apply it to the zone file's stops, so they agree on where the stop is.

type XZ = readonly [number, number];
interface Outlined { footprint?: ReadonlyArray<XZ> }

function inside(x: number, z: number, ring: ReadonlyArray<XZ>): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Distance the stop is kept from the wall it was behind, metres. */
export const STOP_WALL_CLEARANCE = 1;

/** `pos`, or the nearest point `clearance` outside the outline that contains it (and outside every other outline). */
export function stopOutsideOutlines(pos: XZ, buildings: ReadonlyArray<Outlined>, clearance = STOP_WALL_CLEARANCE): [number, number] {
  const [x, z] = pos;
  const hit = buildings.find((b) => b.footprint && b.footprint.length >= 3 && inside(x, z, b.footprint));
  if (!hit) return [x, z];
  const ring = hit.footprint!, free = (px: number, pz: number) => !buildings.some((b) => b.footprint && b.footprint.length >= 3 && inside(px, pz, b.footprint));
  const cands: { d: number; p: [number, number] }[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!, dx = b[0] - a[0], dz = b[1] - a[1], len2 = dx * dx + dz * dz;
    if (len2 < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2));
    const ex = a[0] + t * dx, ez = a[1] + t * dz, d = Math.hypot(ex - x, ez - z);
    // straight on through the wall; at a corner (or on the wall line) along the edge normal, whichever side is outside
    const len = Math.sqrt(len2), nx = -dz / len, nz = dx / len;
    const dirs: [number, number][] = d > 1e-6 && t > 0 && t < 1 ? [[(ex - x) / d, (ez - z) / d]] : [[nx, nz], [-nx, -nz]];
    for (const [ux, uz] of dirs) cands.push({ d, p: [ex + ux * clearance, ez + uz * clearance] });
  }
  cands.sort((p, q) => p.d - q.d);
  const best = cands.find((c) => free(c.p[0], c.p[1]));
  return best ? [Math.round(best.p[0] * 10) / 10, Math.round(best.p[1] * 10) / 10] : [x, z];
}
