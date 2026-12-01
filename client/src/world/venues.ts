// What the venue models (stadiums, the arena) offer gameplay besides collision and floors — typed, pure accessors
// over the landmark manifests (world/landmarks.ts), so that gameplay code needs one call and no knowledge of the
// manifests:
//   landmarkSeats(zone, baseOf)     every seat of the zone's models as a seat spot (social/seats.ts `Seat` shape);
//   landmarkStatues(zone, baseOf)   statues on a model's grounds (the John Wooden statue at Pauley Pavilion);
//   modelledTrack(x, z) / trackLoop the running track of a stadium model (Drake Stadium's blue track): world/tracks.ts
//                                   (no imports, so that the pure campus-life code can use it), re-exported here.
import type { XZ } from '../../../shared/types.ts';
import { LANDMARKS, type Landmark, type LandmarkStatue, type SeatRow } from './landmarks.ts';

type VenueZone = { id: string; buildings: ReadonlyArray<{ id: string }> };
type Base<B> = (building: B) => number;

// ---------------------------------------------------------------- seats
/** A seat of a landmark model; structurally a social/seats.ts `Seat`. */
export interface LandmarkSeat {
  /** `<slug>:<row segment>:<seat>` — stable while the manifest's `seats` list is. */
  id: string;
  /** Feet of the sitter (absolute y: the row's floor), SEAT_FEET_FORWARD in front of the seat line. */
  pos: [number, number, number];
  /** Yaw the sitter faces (three.js rotation.y; 0 = north / -z). */
  facing: number;
  kind: 'bench' | 'chair';
  /** Seat surface above pos.y (m). */
  height: number;
  label: string;
}
/** The sitter's feet are this far in front of the manifest's seat line (the middle of the bench). */
export const SEAT_FEET_FORWARD = 0.15;

/** Seat k of a row: its point on the seat line, the unit direction it faces, floor and seat height above the manifest base. */
export function seatOfRow(lm: Pick<Landmark, 'groundAt'>, row: SeatRow, k: number): { x: number; z: number; face: XZ; floor: number; height: number } {
  const t = (k + 0.5) / row.n, x = row.a[0] + (row.b[0] - row.a[0]) * t, z = row.a[1] + (row.b[1] - row.a[1]) * t;
  const f = row.facing ?? row.face ?? (row.yaw !== undefined ? [-Math.sin(row.yaw), -Math.cos(row.yaw)] as XZ : [0, -1] as XZ);
  const l = Math.hypot(f[0], f[1]) || 1, face: XZ = [f[0] / l, f[1] / l];
  // the two exporter dialects (landmarks.ts SeatRow): with `h`, y is the floor; without, y is the seat surface and
  // the floor is the model's walkable row under it
  const walk = lm.groundAt(x, z, Infinity);
  if (row.h !== undefined) return { x, z, face, floor: row.y, height: row.h };
  const floor = walk !== null && row.y - walk > 0.2 && row.y - walk < 0.8 ? walk : row.y - 0.45;
  return { x, z, face, floor, height: Math.round((row.y - floor) * 100) / 100 };
}

/**
 * Every seat of the zone's landmark models. `baseOf`: the ground a building's model stands on (ZoneWorld.buildingBaseY
 * / Terrain.baseOf). Drake Stadium has 12,509 seats and Wallis Annenberg Stadium 2,846: build the list once per zone.
 */
export function landmarkSeats<B extends { id: string }>(zone: { id: string; buildings: ReadonlyArray<B> }, baseOf: Base<B>, list: ReadonlyArray<Landmark> = LANDMARKS): LandmarkSeat[] {
  const out: LandmarkSeat[] = [];
  for (const lm of list) {
    if (lm.zone !== zone.id || !lm.seats?.length) continue;
    const b = zone.buildings.find((x) => x.id === lm.buildingId);
    if (!b) continue;
    const base = baseOf(b);
    lm.seats.forEach((row, r) => {
      if (!(row.n > 0)) return;
      const kind = row.kind === 'chair' ? 'chair' as const : 'bench' as const;
      const label = `${lm.name}${row.stand ? `, ${row.stand} stand` : ''}`;
      for (let k = 0; k < row.n; k++) {
        const s = seatOfRow(lm, row, k);
        out.push({ id: `${lm.slug}:${r}:${k}`, pos: [s.x + s.face[0] * SEAT_FEET_FORWARD, base + s.floor, s.z + s.face[1] * SEAT_FEET_FORWARD], facing: Math.atan2(-s.face[0], -s.face[1]), kind, height: s.height, label });
      }
    });
  }
  return out;
}

// ---------------------------------------------------------------- statues
/** A statue of a landmark model, placed in the zone. */
export interface PlacedStatue extends LandmarkStatue {
  /** The landmark it belongs to (manifest slug) and that landmark's building. */
  slug: string; buildingId: string;
  /** Absolute heights: the ground the plinth stands on, the figure's feet (top of the plinth) and its head. */
  groundY: number; feetY: number; topY: number;
  /** Yaw the figure faces (three.js rotation.y; 0 = north / -z). */
  yaw: number;
  /** Where somebody reading a plaque on the plinth's front stands: `stand` metres in front of the plinth centre. */
  front(stand?: number): XZ;
}

/** The statues of the zone's landmark models (Pauley Pavilion: the John Wooden statue on the north plaza). */
export function landmarkStatues<B extends { id: string }>(zone: { id: string; buildings: ReadonlyArray<B> }, baseOf: Base<B>, list: ReadonlyArray<Landmark> = LANDMARKS): PlacedStatue[] {
  const out: PlacedStatue[] = [];
  for (const lm of list) {
    if (lm.zone !== zone.id || !lm.statues?.length) continue;
    const b = zone.buildings.find((x) => x.id === lm.buildingId);
    if (!b) continue;
    const base = baseOf(b);
    for (const s of lm.statues) {
      const l = Math.hypot(s.facing[0], s.facing[1]) || 1, fx = s.facing[0] / l, fz = s.facing[1] / l;
      out.push({ ...s, slug: lm.slug, buildingId: lm.buildingId, groundY: base, feetY: base + s.y, topY: base + s.y + s.height, yaw: Math.atan2(-fx, -fz), front: (stand = 2) => [s.x + fx * stand, s.z + fz * stand] });
    }
  }
  return out;
}

/** Is (x, z) on the grounds (apron) of a landmark model that brings its own statue, within `margin` of one? For hiding stand-ins of the same work. */
export function statueStandIn(zone: VenueZone, x: number, z: number, list: ReadonlyArray<Landmark> = LANDMARKS): Landmark | undefined {
  return list.find((lm) => lm.zone === zone.id && !!lm.statues?.length && !!lm.apron && inRing(lm.apron, x, z));
}
function inRing(ring: ReadonlyArray<readonly [number, number]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
}

export { DRAKE_TRACK, MODELLED_TRACKS, modelledTrack, trackLoop, type ModelledTrack } from './tracks.ts';
