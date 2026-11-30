// Wetness + time-of-day hooks: ONE object owns the uniform values that every campus material references,
// so a single `update()` per frame drives all of them (no per-material work, no allocation).

import * as THREE from 'three';

interface RGBLike { r: number; g: number; b: number; }
interface XYZLike { x: number; y: number; z: number; }

/** Everything optional: only the given fields change. Colours are linear RGB. */
export interface MaterialEnvInput {
  /** 0 = day .. 1 = full night. Windows light up progressively as this rises. */
  night?: number;
  /** 0 = dry .. 1 = soaked. */
  wetness?: number;
  /** Unit vector TOWARD the sun (or the dominant light), world space. */
  sunDir?: XYZLike;
  /** Sky colours reflected by glass. */
  skyZenith?: RGBLike;
  skyHorizon?: RGBLike;
}

/** Structural subset of sky/skyState.ts `SkyState` (kept structural so this module does not import the sky module). */
export interface SkyStateLike {
  daylight: number;
  wetness: number;
  lightDir: XYZLike;
  zenithColor: RGBLike;
  horizonColor: RGBLike;
}

export class MaterialEnvironment {
  /** Shared uniform objects; materials hold references to these exact objects. */
  readonly uniforms = {
    uWetness: { value: 0 },
    uNight: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.35, 0.8, 0.45).normalize() },
    uSkyZenith: { value: new THREE.Color(0.18, 0.36, 0.72) },
    uSkyHorizon: { value: new THREE.Color(0.62, 0.74, 0.88) },
  };

  get night(): number { return this.uniforms.uNight.value; }
  get wetness(): number { return this.uniforms.uWetness.value; }

  update(env: MaterialEnvInput): void {
    const u = this.uniforms;
    if (env.night !== undefined) u.uNight.value = Math.min(1, Math.max(0, env.night));
    if (env.wetness !== undefined) u.uWetness.value = Math.min(1, Math.max(0, env.wetness));
    if (env.sunDir) {
      const { x, y, z } = env.sunDir;
      const l = Math.hypot(x, y, z);
      if (l > 1e-6) u.uSunDir.value.set(x / l, y / l, z / l);
    }
    if (env.skyZenith) u.uSkyZenith.value.setRGB(env.skyZenith.r, env.skyZenith.g, env.skyZenith.b);
    if (env.skyHorizon) u.uSkyHorizon.value.setRGB(env.skyHorizon.r, env.skyHorizon.g, env.skyHorizon.b);
  }

  /** Convenience: drive everything from the sky module's per-frame SkyState. */
  updateFromSky(sky: SkyStateLike): void {
    const u = this.uniforms;
    u.uNight.value = Math.min(1, Math.max(0, 1 - sky.daylight));
    u.uWetness.value = Math.min(1, Math.max(0, sky.wetness));
    u.uSunDir.value.set(sky.lightDir.x, sky.lightDir.y, sky.lightDir.z);
    u.uSkyZenith.value.setRGB(sky.zenithColor.r, sky.zenithColor.g, sky.zenithColor.b);
    u.uSkyHorizon.value.setRGB(sky.horizonColor.r, sky.horizonColor.g, sky.horizonColor.b);
  }
}
