// Cross-section of a tunnel bore (pure). u = lateral offset from the centreline in metres (plus side positive),
// v = height above the floor. Rectangular for laterals / spurs / real underpasses, a shallow elliptical vault
// for the (imagined) trunks.

export interface ProfilePoint { u: number; v: number; /** inward-facing normal in the (u, v) plane */ nu: number; nv: number; }

const ARC_STEPS = 6;

export function vaultRise(halfW: number, height: number): number { return Math.min(0.9, halfW * 0.6, height * 0.4); }

/** Clear height at lateral offset u. */
export function ceilingAt(halfW: number, height: number, vaulted: boolean, u: number): number {
  if (!vaulted) return height;
  const rise = vaultRise(halfW, height);
  const t = Math.min(1, Math.abs(u) / halfW);
  return height - rise + rise * Math.sqrt(1 - t * t);
}

/**
 * Wall + ceiling outline from the plus-side floor corner, up and over, to the minus-side floor corner.
 * Consecutive points with different normals are meant to be hard edges (the builder duplicates vertices).
 */
export function profileWalls(halfW: number, height: number, vaulted: boolean): ProfilePoint[][] {
  if (!vaulted) {
    return [
      [{ u: halfW, v: 0, nu: -1, nv: 0 }, { u: halfW, v: height, nu: -1, nv: 0 }],
      [{ u: halfW, v: height, nu: 0, nv: -1 }, { u: -halfW, v: height, nu: 0, nv: -1 }],
      [{ u: -halfW, v: height, nu: 1, nv: 0 }, { u: -halfW, v: 0, nu: 1, nv: 0 }],
    ];
  }
  const rise = vaultRise(halfW, height), spring = height - rise;
  const arc: ProfilePoint[] = [];
  for (let i = 0; i <= ARC_STEPS; i++) {
    const a = (i / ARC_STEPS) * Math.PI; // 0 at plus side .. PI at minus side
    const c = Math.cos(a), s = Math.sin(a);
    // ellipse normal (inward): (-c / halfW, -s / rise) normalised
    let nu = -c / halfW, nv = -s / rise;
    const l = Math.hypot(nu, nv) || 1; nu /= l; nv /= l;
    arc.push({ u: halfW * c, v: spring + rise * s, nu, nv });
  }
  return [
    [{ u: halfW, v: 0, nu: -1, nv: 0 }, { u: halfW, v: spring, nu: -1, nv: 0 }],
    arc,
    [{ u: -halfW, v: spring, nu: 1, nv: 0 }, { u: -halfW, v: 0, nu: 1, nv: 0 }],
  ];
}
