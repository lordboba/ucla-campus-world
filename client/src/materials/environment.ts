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

  /** Non-finite values are ignored (the previous value stays), so a bad frame of input can never poison the shaders with NaN. */
  update(env: MaterialEnvInput): void {
    if (env.night !== undefined) this.setScalar(this.uniforms.uNight, env.night);
    if (env.wetness !== undefined) this.setScalar(this.uniforms.uWetness, env.wetness);
    if (env.sunDir) this.setDir(env.sunDir);
    if (env.skyZenith) this.setColor(this.uniforms.uSkyZenith.value, env.skyZenith);
    if (env.skyHorizon) this.setColor(this.uniforms.uSkyHorizon.value, env.skyHorizon);
  }

  /** Convenience: drive everything from the sky module's per-frame SkyState (night = 1 - daylight). No allocation. */
  updateFromSky(sky: SkyStateLike): void {
    this.setScalar(this.uniforms.uNight, 1 - sky.daylight);
    this.setScalar(this.uniforms.uWetness, sky.wetness);
    this.setDir(sky.lightDir);
    this.setColor(this.uniforms.uSkyZenith.value, sky.zenithColor);
    this.setColor(this.uniforms.uSkyHorizon.value, sky.horizonColor);
  }

  private setScalar(u: { value: number }, v: number): void {
    if (Number.isFinite(v)) u.value = Math.min(1, Math.max(0, v));
  }

  private setDir(d: XYZLike): void {
    const l = Math.hypot(d.x, d.y, d.z);
    if (Number.isFinite(l) && l > 1e-6) this.uniforms.uSunDir.value.set(d.x / l, d.y / l, d.z / l);
  }

  private setColor(target: THREE.Color, c: RGBLike): void {
    if (Number.isFinite(c.r) && Number.isFinite(c.g) && Number.isFinite(c.b)) target.setRGB(Math.max(0, c.r), Math.max(0, c.g), Math.max(0, c.b));
  }
}
