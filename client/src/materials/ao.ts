// Baked per-vertex ambient occlusion for extruded buildings. Pure (typed arrays in, typed array out).
//
// Two cheap, plausible terms:
//   ground   - vertices near the ground are darker: 1 - groundStrength * exp(-h / groundFalloff)
//   corners  - vertices sitting in a CONCAVE vertical corner (an inner corner of an L/U-shaped footprint,
//              a courtyard corner) are darker by cornerStrength; convex corners are left alone.
// The result is one factor per vertex (1 = unoccluded) meant for `aSurf.y`. Vertex AO is interpolated across
// each triangle, so on a tall unsubdivided wall quad the ground term becomes a full-height gradient; the
// facade shader therefore also has an analytic ground term (CampusMaterialsOptions.groundAO) and walls are
// usually baked with `groundStrength: 0` (corners only), other geometry with the default.

export interface GroundAOOptions {
  /** Triangle indices; when omitted the vertices are taken three at a time. */
  indices?: ArrayLike<number>;
  /** Ground height: a constant or a function of (x, z). Default 0. */
  groundY?: number | ((x: number, z: number) => number);
  /** Darkening at ground level, 0..1. Default 0.4. */
  groundStrength?: number;
  /** Height (m) over which the ground term decays by 1/e. Default 2.5. */
  groundFalloff?: number;
  /** Darkening in concave corners, 0..1. Default 0.3. */
  cornerStrength?: number;
  /** Positions closer than this (m) are the same corner. Default 0.02. */
  weldEpsilon?: number;
  /** Reuse an output array (length >= vertex count). */
  out?: Float32Array;
}

/**
 * Bake ground + inner-corner AO for a triangle mesh (positions / normals: xyz per vertex, world or
 * building-local space with y up). Returns one occlusion factor per vertex in (0, 1].
 */
export function bakeGroundAO(positions: ArrayLike<number>, normals: ArrayLike<number>, opts: GroundAOOptions = {}): Float32Array {
  const count = Math.floor(positions.length / 3);
  const out = opts.out ?? new Float32Array(count);
  const gs = Math.min(1, Math.max(0, opts.groundStrength ?? 0.4)), gf = Math.max(1e-3, opts.groundFalloff ?? 2.5);
  const cs = Math.min(1, opts.cornerStrength ?? 0.3), eps = Math.max(1e-6, opts.weldEpsilon ?? 0.02);
  const ground = opts.groundY ?? 0;

  // --- ground term
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const gy = typeof ground === 'number' ? ground : ground(x, z);
    const h = Math.max(0, y - gy);
    // upward-facing surfaces (roofs, terraces) are open to the sky: no ground darkening
    const up = Math.max(0, normals[i * 3 + 1]);
    const ao = 1 - gs * Math.exp(-h / gf) * (1 - up);
    out[i] = ao >= 0 && ao <= 1 ? ao : 1;   // NaN / out-of-range input (bad vertex, bad strength) -> unoccluded
  }
  if (!(cs > 0)) return out;

  // --- concave vertical corners. Face centroid per vertex (a vertex of a flat-shaded wall belongs to one
  // wall plane; shared vertices take the last face, which is fine for extrusions).
  const cx = new Float32Array(count), cz = new Float32Array(count);
  const seen = new Uint8Array(count);
  const idx = opts.indices;
  const triCount = Math.floor((idx ? idx.length : count) / 3);
  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2;
    if (!(a >= 0 && a < count && b >= 0 && b < count && c >= 0 && c < count)) continue; // index outside the vertex range
    const mx = (positions[a * 3] + positions[b * 3] + positions[c * 3]) / 3;
    const mz = (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2]) / 3;
    for (const v of [a, b, c]) {
      // average the centroids of the faces sharing this vertex
      if (seen[v] < 255) { cx[v] = (cx[v] * seen[v] + mx) / (seen[v] + 1); cz[v] = (cz[v] * seen[v] + mz) / (seen[v] + 1); seen[v]++; }
    }
  }
  // weld by quantised position
  const groups = new Map<string, number[]>();
  const q = 1 / eps;
  for (let i = 0; i < count; i++) {
    if (Math.abs(normals[i * 3 + 1]) > 0.5) continue; // only near-vertical faces form wall corners
    const key = `${Math.round(positions[i * 3] * q)},${Math.round(positions[i * 3 + 1] * q)},${Math.round(positions[i * 3 + 2] * q)}`;
    const g = groups.get(key);
    if (g) g.push(i); else groups.set(key, [i]);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    for (const i of g) {
      const nx = normals[i * 3], nz = normals[i * 3 + 2];
      const px = positions[i * 3], pz = positions[i * 3 + 2];
      let concave = false;
      for (const j of g) {
        if (j === i) continue;
        const mx = normals[j * 3], mz = normals[j * 3 + 2];
        if (nx * mx + nz * mz > 0.95) continue; // same wall plane
        // the neighbouring wall lies IN FRONT of this wall's plane -> inner corner
        const dx = cx[j] - px, dz = cz[j] - pz;
        const dl = Math.hypot(dx, dz);
        if (dl > 1e-6 && (dx * nx + dz * nz) / dl > 0.05) { concave = true; break; }
      }
      if (concave) out[i] *= 1 - cs;
    }
  }
  return out;
}
