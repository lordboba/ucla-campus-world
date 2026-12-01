// Mini Bruin Bear mount: the wire encoding of PlayerState.m and the server's mounted speed cap. Shared by the client
// (app/features/mount.ts) and the server (server/src/validation.ts). Display only — the server trusts nothing else.

/** Cosmetic bear variants in wire order (client/src/mount/bearModel.ts BEAR_VARIANTS). */
export const MOUNT_VARIANTS = 3;

/** PlayerState.m while riding: 1 + variant index; absent / 0 = on foot. */
export function encodeMount(variant: number): number {
  return 1 + (Number.isInteger(variant) && variant >= 0 && variant < MOUNT_VARIANTS ? variant : 0);
}
/** Variant index of a PlayerState.m, or null when not riding / not a valid value. */
export function decodeMount(m: unknown): number | null {
  return typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= MOUNT_VARIANTS ? m - 1 : null;
}

/**
 * Speed cap (m/s, 3-D, as in validation.ts isTeleport) while a report says the player rides the bear. The bear tops
 * out at 27.5 m/s horizontally (dash + pounce boost, client/src/mount/tuning.ts BEAR_MAX_SPEED); the rest is room
 * for a pounce off a ledge (falling speed adds in). Below the on-foot / swing cap (60 m/s): the mount flag can only
 * ever tighten the check, never open it.
 */
export const MOUNT_MAX_SPEED = 42;
