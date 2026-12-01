// Dining interior layout contract (pure data). Produced by layout.ts, consumed by build.ts (meshes),
// scene.ts (GameScene), the NPC hooks (npc.ts) and the tests.
//
// Venue-local coordinates: metres, x east, z south, origin at the north-west inside corner of the hall:
// the hall occupies x ∈ [0, width], z ∈ [0, depth]; the entry wall is the south wall (z = depth).
// A patio, when the venue has one, is a rectangle OUTSIDE one of the walls (reached through glass doors).
// Item `rot` is a three.js yaw (0 = front faces north / −z, +π/2 = front faces west), multiples of π/2.

import type { XZ } from '../../../shared/types.ts';
import type { DiningStationKind, DiningVenue } from '../../../shared/dining.ts';

export interface DRect { x0: number; z0: number; x1: number; z1: number; }

export type DiningItemKind =
  // servery
  | 'station-counter' | 'cook-line' | 'pizza-oven' | 'grill-hood' | 'wok-range' | 'salad-island' | 'dessert-case'
  | 'soft-serve' | 'beverage-wall' | 'cereal-bar' | 'coffee-bar' | 'grab-cooler' | 'bakery-case' | 'tray-stack'
  | 'dish-return' | 'pos-counter' | 'pickup-shelf' | 'host-podium' | 'stanchion' | 'condiments'
  // seating
  | 'booth' | 'table-long' | 'table-4' | 'table-round' | 'high-top' | 'chair' | 'stool' | 'bench-seat' | 'lounge-sofa'
  | 'armchair' | 'coffee-table' | 'patio-table' | 'umbrella'
  // fabric
  | 'planter' | 'partition' | 'column' | 'fireplace' | 'railing' | 'trash-station' | 'hand-sink' | 'plant'
  // wall-mounted (not solid)
  | 'menu-board' | 'hours-sign' | 'art-panel' | 'pendant';

export interface DiningItem {
  kind: DiningItemKind;
  x: number; z: number; rot: number;
  w: number; d: number; h: number;
  /** Underside height for wall-mounted / hanging things. */
  y?: number;
  variant: number;
  /** Station this item belongs to (counters, ovens, menu boards). */
  stationId?: string;
  /** Text for menu boards / signs. */
  label?: string;
  /** Outdoors (on the patio). */
  outdoor?: boolean;
}

export type DiningZone = 'booth' | 'communal' | 'table' | 'round' | 'high-top' | 'lounge' | 'patio' | 'counter';

/** A place to sit. Chair centre on the floor; the sitter faces `rot` (0 = north). */
export interface DiningSeat { id: string; x: number; y: number; z: number; rot: number; zone: DiningZone; tableId: string; }

export interface DiningStationSpot {
  id: string;
  name: string;
  kind: DiningStationKind;
  dishes: string[];
  named: boolean;
  /** Where a diner stands to be served (customer side). */
  serve: { x: number; z: number; yaw: number };
  /** Where a server stands (behind the counter); null for self-serve. */
  staff: { x: number; z: number; yaw: number } | null;
  selfServe: boolean;
}

export type QueueKind = 'entry' | 'station' | 'dish-return' | 'pickup';
/** An ordered path a queue forms along: points[0] is the head (being served), the tail grows toward the end. */
export interface DiningQueuePath { id: string; kind: QueueKind; stationId?: string; points: XZ[]; spacing: number; }

export interface DiningWallOpening { side: 'N' | 'S' | 'E' | 'W'; a: number; b: number; kind: 'entry' | 'patio' | 'pass' | 'window'; }

export interface DiningLayout {
  venueId: string;
  name: string;
  style: DiningVenue['style'];
  seed: number;
  width: number; depth: number; ceiling: number;
  /** Servery area (inside the hall). */
  servery: DRect;
  patio: (DRect & { side: 'N' | 'S' | 'E' | 'W'; view: string }) | null;
  openings: DiningWallOpening[];
  items: DiningItem[];
  seats: DiningSeat[];
  stations: DiningStationSpot[];
  queues: DiningQueuePath[];
  /** Entry door centre on the south wall and the spot just inside it (spawn). */
  entry: { x: number; z: number };
  spawn: { x: number; z: number; yaw: number };
  podium: { x: number; z: number; yaw: number };
  trays: { x: number; z: number; yaw: number };
  dishReturn: { x: number; z: number; yaw: number };
  /** Door to the rest of the building (venues with their own building: classrooms / meeting rooms upstairs). */
  sideDoor: { x: number; z: number; yaw: number; wall: 'W' | 'E' } | null;
  /** Free points spread over the walkable floor (NPC idling / wander targets). */
  wander: XZ[];
  /** Walkable bounds (hall + patio). */
  bounds: DRect;
}
