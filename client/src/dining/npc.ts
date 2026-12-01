// NPC hook API (pure data) for the campus-life NPC system (branch feature/campus-life). This module builds no NPCs:
// it only describes where diners can queue, sit and idle and where staff stand, so another system can populate
// the venue. Coordinates are venue-local metres (DiningLayout frame); the scene's group sits at the origin.
//
//   const hooks = diningService.current()?.npcHooks();
//   hooks.open / hooks.period            serve diners only while open (closed: maybe a cleaner, nobody queues)
//   hooks.seats[]                         { id, x, z, yaw, zone, tableId } — sit with seatedTransform-like math
//   hooks.queues[]                        ordered points (head first, spacing metres); kind entry | station | dish-return | pickup
//   hooks.staff[]                         { stationId, x, z, yaw } behind counters (open only)
//   hooks.wander[]                        free floor points
//   hooks.flow                            suggested visit order: entry queue -> trays -> stations -> seat -> dish return -> exit
//   hooks.capacity                        published / estimated seats (use for crowd density)

import type { DiningVenue, MealPeriodId } from '../../../shared/dining.ts';
import type { XZ } from '../../../shared/types.ts';
import type { DiningLayout, DiningQueuePath, DiningZone } from './types.ts';
import type { VenueStatus } from './hours.ts';

export interface DiningNpcHooks {
  venueId: string;
  open: boolean;
  period: MealPeriodId | null;
  capacity: number;
  seats: { id: string; x: number; z: number; yaw: number; zone: DiningZone; tableId: string }[];
  queues: DiningQueuePath[];
  staff: { stationId: string; x: number; z: number; yaw: number }[];
  wander: XZ[];
  entry: { x: number; z: number };
  trays: { x: number; z: number };
  dishReturn: { x: number; z: number };
  flow: string[];
}

export function diningNpcHooks(venue: DiningVenue, l: DiningLayout, status: Pick<VenueStatus, 'open' | 'period'>): DiningNpcHooks {
  return {
    venueId: venue.id, open: status.open, period: status.period, capacity: venue.seating.seats,
    seats: l.seats.map((s) => ({ id: s.id, x: s.x, z: s.z, yaw: s.rot, zone: s.zone, tableId: s.tableId })),
    queues: l.queues.map((q) => ({ ...q, points: q.points.map((p) => [p[0], p[1]] as XZ) })),
    staff: status.open ? l.stations.filter((s) => s.staff).map((s) => ({ stationId: s.id, x: s.staff!.x, z: s.staff!.z, yaw: s.staff!.yaw })) : [],
    wander: l.wander.map((p) => [p[0], p[1]] as XZ),
    entry: { x: l.spawn.x, z: l.spawn.z }, trays: { x: l.trays.x, z: l.trays.z }, dishReturn: { x: l.dishReturn.x, z: l.dishReturn.z },
    flow: venue.style === 'ayce' ? ['q:entry', 'trays', 'station*', 'seat', 'q:dish-return', 'exit'] : ['q:order', 'q:pickup', 'seat?', 'exit'],
  };
}
