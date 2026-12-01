// SkyState (real Los Angeles time + server weather, sky/skyState.ts) -> the lit exterior's light rig
// (world/sky.ts SkyLook). The rig, its HDR sky and the AgX grading were authored for ONE moment — the
// Blender golden-hour reference (sun 13 degrees up, clear). This maps every other moment onto the same
// rig so that the reference moment reproduces it exactly and the rest stays in its exposure range:
//   * the sun keeps the reference irradiance on level ground while it climbs (a camera exposing for the
//     ground), turns whiter with height, fades through the horizon; clouds / fog take it away;
//   * the sky light dims through twilight to a night floor (plus a little moonlight);
//   * the unlit ground layers are scaled by (irradiance now) / (reference irradiance);
//   * fog colour / range and the background follow the weather; at night and under overcast the
//     golden-hour HDR is replaced by a plain sky colour.
// Pure (no three.js, no DOM); unit tested in tests/sky/look.test.ts.
import type { SkyState } from './skyState.ts';

/** The reference rig (world/sky.ts LIGHTING). */
export interface RigReference {
  sunElevation: number;
  sunIntensity: number;
  sunColor: readonly [number, number, number];
  skyIrradiance: readonly [number, number, number];
  horizon: readonly [number, number, number];
}

export interface LookOptions {
  /** Fog end / start (m) on a clear day (graphics settings). */
  drawDistance: number;
  fogStart: number;
  /** False: no HDR (hemisphere stand-in): the background is always the plain colour. */
  envLighting: boolean;
}

type RGB3 = [number, number, number];

export interface SkyLookOut {
  sunDir: { x: number; y: number; z: number };
  sunColor: RGB3;
  sunIntensity: number;
  skyIntensity: number;
  shadowRatio: RGB3;
  fogColor: RGB3;
  fogNear: number;
  fogFar: number;
  hdrBackground: boolean;
  backgroundIntensity: number;
  backgroundColor: RGB3;
  /** Multiplier of the unlit ground layers relative to the reference rig, per channel. */
  groundScale: RGB3;
  /** Multiplier of the scene's tone mapping exposure (1 by day, higher at night so it stays playable). */
  exposure: number;
}

export function createSkyLook(): SkyLookOut {
  return {
    sunDir: { x: 0, y: 1, z: 0 }, sunColor: [1, 1, 1], sunIntensity: 0, skyIntensity: 1, shadowRatio: [1, 1, 1],
    fogColor: [0.8, 0.8, 0.8], fogNear: 350, fogFar: 1700, hdrBackground: true, backgroundIntensity: 1, backgroundColor: [0.5, 0.6, 0.8],
    groundScale: [1, 1, 1], exposure: 1,
  };
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number): number => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const RAD = Math.PI / 180;

/** Sunlight high in the sky and right at the horizon (linear), either side of the reference colour. */
const SUN_HIGH: RGB3 = [1.0, 0.95, 0.87], SUN_LOW: RGB3 = [1.0, 0.52, 0.26];
/** Sky light at night relative to the reference sky, and how much a full moon overhead adds. */
export const NIGHT_SKY = 0.32;
/** Moonlight is exaggerated (real: 1e-6 of the sun) so the campus stays readable at night. */
const MOON_GAIN = 0.5;
/** skyState.ts: clear-day directional intensity and FogExp2 constant. */
const STATE_SUN_FULL = 2.1, FOG_K = 1.73;
/** Plain sky colours (display values): clear day (what the stand-in shows), overcast, night. */
const BG_DAY: RGB3 = [0.56, 0.69, 0.87], BG_NIGHT: RGB3 = [0.015, 0.022, 0.05];

export function skyLookInto(out: SkyLookOut, s: SkyState, rig: RigReference, opts: LookOptions): SkyLookOut {
  const e = s.sunElevationDeg, day = e > -1.5;
  const overcast = smooth(0.45, 1, s.cloudCover);
  const grey = Math.max(overcast, s.fogAmount);

  // ---- directional light
  out.sunDir.x = s.lightDir.x; out.sunDir.y = s.lightDir.y; out.sunDir.z = s.lightDir.z;
  const direct = s.sunIntensity / STATE_SUN_FULL; // 0..1 by day (horizon fade, clouds, fog); <= 0.14 moon
  if (day) {
    const sinRef = Math.sin(rig.sunElevation * RAD);
    // same irradiance on level ground as the reference once the sun is above the reference elevation
    out.sunIntensity = rig.sunIntensity * direct * (sinRef / Math.max(Math.sin(Math.max(e, 0) * RAD), sinRef));
    const up = smooth(rig.sunElevation, 45, e), low = 1 - smooth(0, rig.sunElevation, e);
    for (let c = 0; c < 3; c++) out.sunColor[c] = lerp(lerp(rig.sunColor[c], SUN_HIGH[c], up), SUN_LOW[c], low);
  } else {
    out.sunIntensity = rig.sunIntensity * direct * MOON_GAIN;
    out.sunColor[0] = s.sunColor.r; out.sunColor[1] = s.sunColor.g; out.sunColor[2] = s.sunColor.b;
  }

  // ---- sky light: reference by day, dimmer under heavy cloud, a floor at night
  const sky = lerp(NIGHT_SKY, 1, s.daylight) * (1 - 0.4 * s.cloudDarkness * overcast) * (1 - 0.3 * s.fogAmount * s.daylight)
    // overcast moves the sun's energy into the sky: without it the scene would go dark at noon
    + 0.9 * overcast * s.daylight * (1 - 0.5 * s.cloudDarkness) + 1.2 * s.lightning;
  out.skyIntensity = sky;

  // ---- unlit ground: irradiance now / reference irradiance; shadow = the sky's share of it
  const refDirect = rig.sunIntensity * Math.sin(rig.sunElevation * RAD);
  const wet = 1 - 0.22 * s.wetness;
  const sinL = Math.max(0, out.sunDir.y);
  for (let c = 0; c < 3; c++) {
    const skyPart = rig.skyIrradiance[c] * sky, sunPart = out.sunIntensity * sinL * out.sunColor[c];
    const ref = refDirect * rig.sunColor[c] + rig.skyIrradiance[c];
    out.groundScale[c] = ((skyPart + sunPart) / ref) * wet;
    out.shadowRatio[c] = skyPart + sunPart > 1e-6 ? skyPart / (skyPart + sunPart) : 1;
  }

  // ---- fog: the reference haze on a clear day, the weather's grey otherwise, dark at night
  const lum = clamp01(0.06 + 0.94 * s.daylight) * (1 - 0.25 * s.rainIntensity);
  const k = Math.max(grey, 1 - s.daylight);
  out.fogColor[0] = lerp(rig.horizon[0] * lum, s.fogColor.r, k);
  out.fogColor[1] = lerp(rig.horizon[1] * lum, s.fogColor.g, k);
  out.fogColor[2] = lerp(rig.horizon[2] * lum, s.fogColor.b, k);
  // visibility: the state's FogExp2 density is FOG_K / visibility, with clear = the draw distance
  const dd = Math.max(50, opts.drawDistance);
  const vis = s.fogDensity > 0 ? FOG_K / s.fogDensity : dd;
  const far = Math.max(60, Math.min(dd, vis) * (1 - 0.35 * s.rainIntensity));
  out.fogFar = far;
  out.fogNear = Math.max(1, Math.min(opts.fogStart, dd) * (far / dd) * (1 - 0.75 * s.fogAmount));

  // ---- background: the HDR sky on a clear day, a plain colour at night / under a cloud deck / in fog
  out.hdrBackground = opts.envLighting && s.daylight > 0.55 && grey < 0.5;
  out.backgroundIntensity = clamp01(0.25 + 0.75 * s.daylight) * (1 - 0.3 * grey);
  for (let c = 0; c < 3; c++) {
    const clear = lerp(BG_NIGHT[c], BG_DAY[c], s.daylight);
    out.backgroundColor[c] = lerp(clear, out.fogColor[c], Math.max(grey, s.twilight * 0.6));
  }

  out.exposure = lerp(1.9, 1, smooth(0, 1, s.daylight));
  return out;
}
