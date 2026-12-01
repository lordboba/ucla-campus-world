// Dining venues reached from a dorm's ground floor. The dorm generator keeps a small "dining" foyer room on the
// ground floor of every dorm whose data lists in-building dining; the venue interiors themselves live in
// client/src/dining (lazy chunk). The app's dining feature installs a hook so the foyer doors know which venues
// to offer and how to enter them; without a hook each listed dining name gets a door that only shows a toast.

import type { DormLayout, DormRoom } from './types.ts';

export interface DormVenueRef { id: string; name: string; }
export interface DormVenueHook {
  /** Venues entered from this dorm's foyer (in door order). */
  venuesFor(dormId: string): DormVenueRef[];
  /** Enter a venue (switches scenes). */
  enter(dormId: string, venueId: string): void;
}

let hook: DormVenueHook | null = null;
export function setDormVenueHook(h: DormVenueHook | null): void { hook = h; }
export function dormVenueHook(): DormVenueHook | null { return hook; }

export interface VenueSpot { venue: DormVenueRef; room: DormRoom; /** door centre on the wall */ x: number; z: number; /** standing spot in front */ sx: number; sz: number; wall: 'N' | 'S'; }

/** Venue doors of a layout's ground-floor foyer: first on the north wall, second on the south wall (max 2). */
export function venueSpots(layout: DormLayout): VenueSpot[] {
  const fl = layout.floors[0];
  const room = fl?.rooms.find((r) => r.kind === 'dining');
  if (!room) return [];
  const listed = hook?.venuesFor(layout.dormId) ?? layout.plaque.dining.map((n) => ({ id: n, name: n }));
  const venues = listed.length ? listed : [{ id: room.label, name: room.label }];
  const cx = (room.rect.x0 + room.rect.x1) / 2;
  return venues.slice(0, 2).map((venue, i) => {
    const wall = i === 0 ? 'N' as const : 'S' as const;
    const z = wall === 'N' ? room.rect.z0 : room.rect.z1;
    return { venue, room, x: cx, z, sx: cx, sz: wall === 'N' ? z + 1.1 : z - 1.1, wall };
  });
}
