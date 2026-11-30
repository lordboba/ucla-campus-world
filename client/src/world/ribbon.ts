// Polyline → flat ribbon triangles (pure, unit tested). Used for roads and paths.

import type { XZ } from '../../../shared/types.ts';

/**
 * Append a mitred ribbon of the given width along `points` to `out` as a triangle
 * list of xz pairs (6 vertices = 12 numbers per segment). Returns the number of
 * vertices appended. Mitre length is clamped so sharp corners do not spike.
 */
export function appendRibbon(points: readonly XZ[], width: number, out: number[]): number {
  const n = points.length;
  if (n < 2) return 0;
  const hw = width / 2;
  let plx = 0, plz = 0, prx = 0, prz = 0, added = 0;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
    // unit normals of the incoming and outgoing segments
    let n1x = -(p[1] - a[1]), n1z = p[0] - a[0];
    let n2x = -(b[1] - p[1]), n2z = b[0] - p[0];
    const l1 = Math.hypot(n1x, n1z), l2 = Math.hypot(n2x, n2z);
    if (l1 > 1e-9) { n1x /= l1; n1z /= l1; }
    if (l2 > 1e-9) { n2x /= l2; n2z /= l2; }
    if (l1 <= 1e-9) { n1x = n2x; n1z = n2z; }
    if (l2 <= 1e-9) { n2x = n1x; n2z = n1z; }
    let mx = n1x + n2x, mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) { mx = n1x; mz = n1z; } else { mx /= ml; mz /= ml; }
    const cos = mx * n1x + mz * n1z;
    const scale = hw / Math.max(cos, 0.4);
    const lx = p[0] + mx * scale, lz = p[1] + mz * scale;
    const rx = p[0] - mx * scale, rz = p[1] - mz * scale;
    if (i > 0) {
      out.push(plx, plz, prx, prz, rx, rz, plx, plz, rx, rz, lx, lz);
      added += 6;
    }
    plx = lx; plz = lz; prx = rx; prz = rz;
  }
  return added;
}
