// dining — residential restaurants and quick-service spots on the Hill (world/dining.json).
// This is the LAZY chunk: app/features/dining.ts imports it with import() on first use (or idle prefetch).
//
// PUBLIC API
//   generateDiningLayout(venue) -> DiningLayout          pure, deterministic (seed = hash(venue.id))
//   validateDiningLayout(layout) -> string[]             reachability / overlap invariants (empty = OK)
//   venueStatus(hours, ms) / scheduleText(hours, ms)     meal periods in America/Los_Angeles
//   new DiningScene(venue, layout, deps)                 GameScene, id "room:dining:<venueId>" (social seats work)
//   diningNpcHooks(venue, layout, status)                seats / queues / staff spots / wander points for NPCs
//   grabTray / takeDish / returnTray / plateStyle        the cosmetic "build a plate" activity

export * from './types.ts';
export { generateDiningLayout, DINING_ITEMS, itemRect, isSolidItem } from './layout.ts';
export { validateDiningLayout, diningColliders, WalkGrid } from './geom.ts';
export { venueStatus, scheduleText, laClock, formatHM, parseHM, PERIOD_LABEL } from './hours.ts';
export type { VenueStatus } from './hours.ts';
export { DiningScene, clockDaylight } from './scene.ts';
export type { DiningSceneDeps, DiningInteractable } from './scene.ts';
export { diningNpcHooks } from './npc.ts';
export type { DiningNpcHooks } from './npc.ts';
export { grabTray, takeDish, returnTray, plateStyle, newPlate, PLATE_MAX } from './plate.ts';
export { FIXTURE_VENUES } from './fixtures.ts';
