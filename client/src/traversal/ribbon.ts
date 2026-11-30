// Shape of the grapple line (pure, shared by the renderer and tests): a straight line when taut, a
// catenary-like sag when slack, and a short "cast" animation right after it is fired.

/** Seconds the cast (line flying out to the anchor) takes. */
export const RIBBON_THROW_TIME = 0.14;
/** Seconds the anchor flash lasts. */
export const RIBBON_FLASH_TIME = 0.4;

/**
 * Point at parameter t (0 = hand, 1 = tip) of the line from hand (hx,hy,hz) to anchor (ax,ay,az).
 * slack: spare rope in metres (>= 0). reach: 0..1 progress of the cast (1 = arrived).
 * time/seed only shape the ripple that runs along the line during the cast. Writes [x, y, z] into out.
 */
export function ribbonPoint(
  out: number[] | Float32Array, t: number,
  hx: number, hy: number, hz: number, ax: number, ay: number, az: number,
  slack: number, reach: number, time: number, seed: number,
): void {
  const r = reach < 0 ? 0 : reach > 1 ? 1 : reach;
  const dx = (ax - hx) * r, dy = (ay - hy) * r, dz = (az - hz) * r;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const bell = 4 * t * (1 - t);
  let x = hx + dx * t, y = hy + dy * t, z = hz + dz * t;
  if (slack > 0) {
    // approximate catenary depth for a rope `slack` longer than the chord
    const sag = Math.min(Math.sqrt(0.375 * slack * (len + slack)), len * 0.45 + 0.5);
    y -= sag * bell;
  }
  if (r < 1) {
    // the cast arcs up a little and ripples sideways; both die out as the tip arrives
    const k = 1 - r;
    y += len * 0.05 * k * bell;
    const hl = Math.hypot(dx, dz);
    if (hl > 1e-4) {
      const w = Math.sin(t * 9.4 - time * 38 + seed) * 0.35 * k * bell;
      x += (-dz / hl) * w; z += (dx / hl) * w;
    }
  }
  out[0] = x; out[1] = y; out[2] = z;
}
