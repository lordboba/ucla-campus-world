// Rideable mounts & vehicles (Mini Bruin Bear, Campus Bicycle, E-Scooter): the wire encoding of PlayerState.m
// and the server's mounted speed cap. Shared by the client (app/features/mount.ts) and the server
// (server/src/validation.ts). Display only — the server trusts nothing else.

/** Cosmetic variants per vehicle kind (3 each -> wire values 1..9). */
export const BEAR_VARIANT_COUNT = 3;
export const BIKE_VARIANT_COUNT = 3;
export const SCOOTER_VARIANT_COUNT = 3;
/** Total valid wire values (1..MOUNT_VARIANTS): 1..3 = bear, 4..6 = bike, 7..9 = e-scooter. */
export const MOUNT_VARIANTS = BEAR_VARIANT_COUNT + BIKE_VARIANT_COUNT + SCOOTER_VARIANT_COUNT;

export type VehicleKind = 'bear' | 'bike' | 'scooter';

export interface DecodedVehicle {
  kind: VehicleKind;
  variant: number;
}

/** PlayerState.m while riding the bear: 1 + variant index (0..2); absent / 0 = on foot. */
export function encodeMount(variant: number): number {
  return 1 + (Number.isInteger(variant) && variant >= 0 && variant < BEAR_VARIANT_COUNT ? variant : 0);
}

/** PlayerState.m while riding any vehicle kind (bear 1..3, bike 4..6, scooter 7..9). */
export function encodeVehicle(kind: VehicleKind, variant: number): number {
  const v = Number.isInteger(variant) && variant >= 0 && variant < 3 ? variant : 0;
  if (kind === 'bike') return 1 + BEAR_VARIANT_COUNT + v;
  if (kind === 'scooter') return 1 + BEAR_VARIANT_COUNT + BIKE_VARIANT_COUNT + v;
  return 1 + v;
}

/** Variant index (0..8) of a PlayerState.m, or null when not riding / not a valid value. */
export function decodeMount(m: unknown): number | null {
  return typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= MOUNT_VARIANTS ? m - 1 : null;
}

/** Decodes PlayerState.m into { kind, variant } or null when not riding / invalid. */
export function decodeVehicle(m: unknown): DecodedVehicle | null {
  const idx = decodeMount(m);
  if (idx === null) return null;
  if (idx < BEAR_VARIANT_COUNT) return { kind: 'bear', variant: idx };
  if (idx < BEAR_VARIANT_COUNT + BIKE_VARIANT_COUNT) return { kind: 'bike', variant: idx - BEAR_VARIANT_COUNT };
  return { kind: 'scooter', variant: idx - BEAR_VARIANT_COUNT - BIKE_VARIANT_COUNT };
}

/**
 * Speed cap (m/s, 3-D, as in validation.ts isTeleport) while a report says the player rides a mount/vehicle.
 * The bear tops out at 27.5 m/s, scooters at 18 m/s (Sport+), bikes at ~15.5 m/s; the rest is room for a pounce
 * or jump off a ledge. Below the on-foot / swing cap (60 m/s): the mount flag can only tighten the check.
 */
export const MOUNT_MAX_SPEED = 42;
