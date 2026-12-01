// Running tracks of the stadium MODELS (world/landmarks: drake_stadium.glb), for whoever sends runners round them
// (life/crowd.ts joggers). Pure data + geometry, no imports beyond types: usable from node-side code.
import type { XZ } from '../../../shared/types.ts';

/** A running track as modelled: two straights along z between the centres of two half circles. */
export interface ModelledTrack {
  slug: string; zone: string;
  /** x of both curve centres; z of the north and the south one. */
  cx: number; zNorth: number; zSouth: number;
  /** Inside edge of lane 1 and outside edge of the last lane (m), lane width, lanes. */
  inner: number; outer: number; lane: number; lanes: number;
  /** Track surface above the manifest base (m). */
  surface: number;
}
/**
 * Drake Stadium's Betsy & Rafer Johnson Track. The manifest carries no track frame, so these are the constants of
 * its spec (tools/blender/buildings/drake_stadium.py: CX, YS, YN, RI, LANE, NL; game z = -Blender y; lanes at
 * +0.10 m). tests/world/venues.test.ts checks them against the manifest's walkable ramps.
 */
export const DRAKE_TRACK: ModelledTrack = { slug: 'drake_stadium', zone: 'ucla', cx: -393.0, zNorth: -145.1, zSouth: -73.7, inner: 40.4, outer: 40.4 + 1.22 * 9, lane: 1.22, lanes: 9, surface: 0.10 };
export const MODELLED_TRACKS: ReadonlyArray<ModelledTrack> = [DRAKE_TRACK];

/** The modelled track whose middle is within `reach` metres of (x, z) — a map's track POI. */
export function modelledTrack(x: number, z: number, reach = 60): ModelledTrack | undefined {
  return MODELLED_TRACKS.find((t) => Math.hypot(x - t.cx, z - (t.zNorth + t.zSouth) / 2) < reach);
}

/**
 * A closed loop along the track at `radius` from the curve centres, run counter-clockwise seen from above (the
 * east straight northwards, as on the real track): east straight, north bend, west straight, south bend.
 */
export function trackLoop(t: ModelledTrack, radius: number, perStraight = 12, perBend = 16): XZ[] {
  const pts: XZ[] = [], len = t.zSouth - t.zNorth;
  for (let k = 0; k <= perStraight; k++) pts.push([t.cx + radius, t.zSouth - (len * k) / perStraight]);
  for (let k = 1; k <= perBend; k++) { const a = (Math.PI * k) / perBend; pts.push([t.cx + Math.cos(a) * radius, t.zNorth - Math.sin(a) * radius]); }
  for (let k = 1; k <= perStraight; k++) pts.push([t.cx - radius, t.zNorth + (len * k) / perStraight]);
  for (let k = 1; k <= perBend; k++) { const a = Math.PI + (Math.PI * k) / perBend; pts.push([t.cx + Math.cos(a) * radius, t.zSouth - Math.sin(a) * radius]); }
  return pts;
}
