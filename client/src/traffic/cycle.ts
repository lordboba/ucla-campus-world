// Deterministic signal cycle (pure): a function of the shared game clock (server time), so every client shows the
// same lights with no networking. Approaches of an intersection are split into two groups by road axis; the groups
// alternate GREEN -> YELLOW -> ALL-RED. An intersection whose approaches share one axis (a mid-block crossing) gets a
// pedestrian phase instead of the second group. Pedestrians crossing a road WALK while the cross traffic is green
// (first WALK_S seconds of it), then a flashing don't-walk, else don't-walk. Each intersection is offset by a hash
// of its id so the town is not in lock step.
import type { SignalIntersection, XZ } from '../../../shared/types.ts';

export const GREEN_S = 24, YELLOW_S = 4, ALL_RED_S = 2, WALK_S = 15;
export const CYCLE_S = 2 * (GREEN_S + YELLOW_S + ALL_RED_S);
export type Light = 'green' | 'yellow' | 'red';
export type Walk = 'walk' | 'flash' | 'dont';

const axis = (d: XZ): number => { let a = Math.atan2(d[1], d[0]); if (a < 0) a += Math.PI; if (a >= Math.PI) a -= Math.PI; return a; };
const axisDiff = (a: number, b: number): number => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };

/** Group (0 / 1) of each approach: 0 = the axis of the first approach (and anything within 45 degrees of it). */
export function approachGroups(it: Pick<SignalIntersection, 'approaches'>): number[] {
  const a0 = axis(it.approaches[0].dir);
  return it.approaches.map((a) => (axisDiff(axis(a.dir), a0) < Math.PI / 4 ? 0 : 1));
}

export function hashOffset(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % CYCLE_S;
}

/** Seconds into the intersection's cycle at time tSec. */
export function cycleTime(id: string, tSec: number): number {
  const c = (tSec + hashOffset(id)) % CYCLE_S;
  return c < 0 ? c + CYCLE_S : c;
}

/** Vehicle light of group g at cycle time c (group 0 starts the cycle, group 1 follows the first all-red). */
export function lightAt(g: number, c: number): Light {
  const start = g === 0 ? 0 : GREEN_S + YELLOW_S + ALL_RED_S;
  const k = c - start;
  if (k >= 0 && k < GREEN_S) return 'green';
  if (k >= GREEN_S && k < GREEN_S + YELLOW_S) return 'yellow';
  return 'red';
}

/** Pedestrian signal for crossing a road of group g: walk while the OTHER group has green (or, with one group, during its red phase). */
export function walkAt(g: number, c: number): Walk {
  const other = g === 0 ? 1 : 0;
  const start = other === 0 ? 0 : GREEN_S + YELLOW_S + ALL_RED_S;
  const k = c - start;
  if (k >= 0 && k < WALK_S) return 'walk';
  if (k >= WALK_S && k < GREEN_S) return 'flash';
  return 'dont';
}

/** Group of a road direction at an intersection (for crossings). */
export function groupOfDir(it: Pick<SignalIntersection, 'approaches'>, d: XZ): number {
  const a0 = axis(it.approaches[0].dir);
  return axisDiff(axis(d), a0) < Math.PI / 4 ? 0 : 1;
}
