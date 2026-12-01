// Where the street furniture stands (pure): signal poles at the corners (on the right of the traffic they serve,
// before the junction, a mast arm reaching over the road with the head facing the oncoming drivers), pedestrian heads
// on both kerbs of signalised crossings, zebra / ladder / line markings across the road, stop / give-way signs on the
// right of the drivers they address. Zone x / z; directions are unit vectors.
import type { SignalIntersection, StreetCrossing, StreetSign, XZ } from '../../../shared/types.ts';

export interface PolePlan { pos: XZ; armTo: XZ; head: XZ; faces: XZ; height: number; intersectionId: string; approach: number }
export interface PedHeadPlan { pos: XZ; faces: XZ; crossingId: string }
export interface StripePlan { center: XZ; along: XZ; across: XZ; length: number; width: number } // a painted rectangle
export interface SignPlan { pos: XZ; faces: XZ; kind: 'stop' | 'give_way'; signId: string }

/** Right-hand side of travelling along t (x east, z south): (-tz, tx). */
export const rightOf = (t: XZ): XZ => [-t[1], t[0]];

export function placePoles(it: SignalIntersection): PolePlan[] {
  const out: PolePlan[] = [];
  it.approaches.forEach((a, i) => {
    if (!a.inbound) return;
    const cross = Math.max(8, ...it.approaches.filter((b) => b !== a).map((b) => b.roadWidth));
    const d = cross / 2 + 2;                      // just before the junction, behind the crosswalk
    const travel: XZ = [-a.dir[0], -a.dir[1]];     // vehicles drive towards the centre
    const r = rightOf(travel), off = a.roadWidth / 2 + 0.8;
    const pos: XZ = [it.center[0] + a.dir[0] * d + r[0] * off, it.center[1] + a.dir[1] * d + r[1] * off];
    const reach = Math.min(7, Math.max(2.5, a.roadWidth / 2));
    const head: XZ = [pos[0] - r[0] * reach, pos[1] - r[1] * reach];
    out.push({ pos, armTo: head, head, faces: [a.dir[0], a.dir[1]], height: 5.6, intersectionId: it.id, approach: i });
  });
  return out;
}

export const signalisedCrossing = (c: StreetCrossing): boolean => c.tags.crossing === 'traffic_signals' || c.tags['crossing:signals'] === 'yes';

export function placePedHeads(c: StreetCrossing): PedHeadPlan[] {
  if (!signalisedCrossing(c)) return [];
  const across = rightOf(c.roadDir), k = c.roadWidth / 2 + 0.7;
  return [1, -1].map((s) => ({ pos: [c.pos[0] + across[0] * k * s, c.pos[1] + across[1] * k * s] as XZ, faces: [-across[0] * s, -across[1] * s] as XZ, crossingId: c.id }));
}

/** Paint across the road: zebra (bars along the road), lines (two lines across), ladder (both); nothing when unmarked. */
export function placeStripes(c: StreetCrossing): StripePlan[] {
  const m = c.tags['crossing:markings'], kind = c.tags.crossing;
  if (m === 'no' || kind === 'unmarked' || (!m && (kind === undefined || kind === 'uncontrolled'))) return [];
  const along = c.roadDir, across = rightOf(c.roadDir), w = c.roadWidth;
  const out: StripePlan[] = [];
  const bars = m === 'zebra' || m === 'ladder' || m === 'yes' || m === 'surface' || (!m && (kind === 'marked' || kind === 'zebra' || kind === 'traffic_signals'));
  const lines = m === 'lines' || m === 'ladder' || (!m && kind === 'traffic_signals');
  if (bars) {
    const n = Math.max(2, Math.floor(w / 1.1));
    for (let i = 0; i < n; i++) {
      const t = -w / 2 + 0.3 + ((w - 0.6) * (i + 0.5)) / n;
      out.push({ center: [c.pos[0] + across[0] * t, c.pos[1] + across[1] * t], along, across, length: 3, width: 0.5 });
    }
  }
  if (lines) for (const s of [-1.8, 1.8]) out.push({ center: [c.pos[0] + along[0] * s, c.pos[1] + along[1] * s], along: across, across: along, length: w, width: 0.3 });
  return out;
}

export function placeSigns(s: StreetSign): SignPlan[] {
  return s.faces.map((f) => {
    const travel: XZ = [-f[0], -f[1]], r = rightOf(travel), off = s.roadWidth / 2 + 0.7;
    return { pos: [s.pos[0] + f[0] * 1.5 + r[0] * off, s.pos[1] + f[1] * 1.5 + r[1] * off] as XZ, faces: f, kind: s.kind, signId: s.id };
  });
}
