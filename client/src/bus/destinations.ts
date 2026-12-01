// Where the Bruin Bus goes (pure; unit tested). The picker at a stop lists every other zone in this order.
import type { ZoneId } from '../../../shared/types.ts';

/** Every zone the bus serves, in the order the picker lists them. */
export const BUS_ZONES: readonly ZoneId[] = ['ucla', 'rosebowl', 'jrs'];
/** Destinations offered at a stop of `from` (the first one is the default: E, E rides there). */
export const busDestinations = (from: ZoneId): ZoneId[] => BUS_ZONES.filter((z) => z !== from);
