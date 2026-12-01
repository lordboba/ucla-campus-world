// Pure maths for fitting a directional light's square orthographic shadow frustum around a focus
// point, snapped to whole shadow-map texels so shadows do not shimmer as the player moves.

export interface ShadowFit {
  /** Snapped centre of the frustum (the light's target). */
  cx: number; cy: number; cz: number;
  /** Light position = centre + lightDir * distance. */
  px: number; py: number; pz: number;
  /** World size of one shadow-map texel. */
  texel: number;
  /** Orthographic half extent and near/far planes for the shadow camera. */
  radius: number; near: number; far: number;
}

export function createShadowFit(): ShadowFit {
  return { cx: 0, cy: 0, cz: 0, px: 0, py: 0, pz: 0, texel: 1, radius: 1, near: 1, far: 2 };
}

/**
 * @param lx,ly,lz unit vector TOWARD the light
 * @param fx,fy,fz focus point (the player, or a point ahead of the camera)
 * @param radius half extent of the frustum in metres
 * @param mapSize shadow map resolution in texels
 * @param casterHeight tallest caster above the focus that must still be inside the depth range
 */
export function computeShadowFit(
  out: ShadowFit, lx: number, ly: number, lz: number, fx: number, fy: number, fz: number,
  radius: number, mapSize: number, casterHeight = 90,
): ShadowFit {
  // Light-space basis identical to Object3D.lookAt with up = +y: right = up x L, upv = L x right.
  let rx = lz, rz = -lx;                       // (0,1,0) x (lx,ly,lz) = (lz, 0, -lx)
  const rl = Math.hypot(rx, rz);
  if (rl < 1e-5) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
  const ux = ly * rz, uy = lz * rx - lx * rz, uz = -ly * rx; // L x right (right.y = 0)
  const texel = (2 * radius) / Math.max(1, mapSize);
  const u = Math.round((fx * rx + fz * rz) / texel) * texel;
  const v = Math.round((fx * ux + fy * uy + fz * uz) / texel) * texel;
  const w = fx * lx + fy * ly + fz * lz;
  out.cx = rx * u + ux * v + lx * w;
  out.cy = uy * v + ly * w;
  out.cz = rz * u + uz * v + lz * w;
  // Far enough back that casters up to casterHeight above the focus anywhere in the footprint are in range.
  const dist = radius + casterHeight / Math.max(0.12, ly) * 0.35 + 40;
  out.px = out.cx + lx * dist; out.py = out.cy + ly * dist; out.pz = out.cz + lz * dist;
  out.texel = texel;
  out.radius = radius;
  out.near = 1;
  out.far = dist + radius * 2 + 30;
  return out;
}
