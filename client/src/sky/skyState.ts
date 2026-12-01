// Pure sky/lighting model: (time, weather, place) -> every number the renderer needs.
// No three.js, no DOM; all colours are LINEAR rgb (0..1), directions are unit vectors in game
// axes [x east, y up, z south]. SkyController adds temporal smoothing and the wetness integrator.

import type { Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';
import type { ZoneId } from '../../../shared/types.ts';
import {
  ZONE_LATLON, horizontalToGame, moonPositionInto, sunPositionInto,
  type HorizontalPosition, type MoonPosition,
} from './solar.ts';

export interface Vec3 { x: number; y: number; z: number; }
export interface RGB { r: number; g: number; b: number; }

/** Weather reduced to the continuous quantities the sky model blends over time. */
export interface WeatherInputs {
  /** 0..1 */
  cloudCover: number;
  /** mm/h, >= 0 */
  precipMmH: number;
  /** THREE.FogExp2 density implied by visibility (before the clear-day floor). */
  fogDensity: number;
  /** Wind velocity in m/s, the direction the air moves TOWARD (x east, z south). */
  windX: number;
  windZ: number;
  /** 0..1, thunderstorm activity. */
  storm: number;
}

export interface SkyOptions {
  /** Visibility on a perfectly clear day = how far the game draws (camera far plane). Default 1700 m. */
  clearVisibilityM?: number;
}

export interface SkyState {
  /** Epoch ms this state was evaluated for. */
  timeMs: number;
  // --- astronomy ---
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  /** Unit vector toward the sun (may point below the horizon). */
  sunDir: Vec3;
  moonDir: Vec3;
  /** 0 new .. 0.5 full .. 1 new. */
  moonPhase: number;
  moonIllumination: number;
  /** 0 night .. 1 full day (smooth through twilight). */
  daylight: number;
  /** 0..1, peaks around sunrise/sunset. */
  twilight: number;
  // --- light rig ---
  /** Unit vector toward the dominant light (sun by day, moon at night), kept >= ~7 deg above the horizon. */
  lightDir: Vec3;
  /** Directional light colour / intensity (three.js units, tuned for NoToneMapping). */
  sunColor: RGB;
  sunIntensity: number;
  /** Hemisphere light: sky colour, ground colour, intensity. */
  ambientSkyColor: RGB;
  ambientGroundColor: RGB;
  ambientIntensity: number;
  // --- dome ---
  zenithColor: RGB;
  horizonColor: RGB;
  /** Colour of the forward-scatter glow around the sun and its strength 0..1. */
  sunGlowColor: RGB;
  sunGlow: number;
  /** 0..1 visibility of the sun disc through cloud/fog. */
  sunDisc: number;
  cloudCover: number;
  /** 0 fluffy white .. 1 heavy storm grey. */
  cloudDarkness: number;
  cloudLitColor: RGB;
  cloudShadeColor: RGB;
  starVisibility: number;
  // --- atmosphere ---
  fogColor: RGB;
  /** THREE.FogExp2 density. */
  fogDensity: number;
  /** 0 clear .. 1 dense fog (drives horizon haze height). */
  fogAmount: number;
  // --- weather ---
  precipMmH: number;
  /** 0..1 perceptual rain strength (0.2 light drizzle, 0.5 steady rain, 1 downpour). */
  rainIntensity: number;
  /** Wind velocity m/s toward (x east, z south), its speed, and a 0..1 strength for shaders. */
  wind: { x: number; z: number };
  windSpeed: number;
  windStrength: number;
  /** 0..1 lightning flash brightness right now (thunderstorms only). */
  lightning: number;
  /**
   * Ground wetness 0..1. From skyState() this is the equilibrium value for the current rain;
   * SkyController integrates it (ramps up while raining, dries slowly afterwards).
   */
  wetness: number;
  /** Suggested renderer.toneMappingExposure (1 by day, a little higher at night). */
  exposure: number;
}

// ---------------------------------------------------------------- helpers

export function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }
export function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
function rgb(r: number, g: number, b: number): RGB { return { r, g, b }; }
function setRgb(o: RGB, r: number, g: number, b: number): void { o.r = r; o.g = g; o.b = b; }
function mixRgb(o: RGB, a: RGB, b: RGB, t: number): void {
  o.r = a.r + (b.r - a.r) * t; o.g = a.g + (b.g - a.g) * t; o.b = a.b + (b.b - a.b) * t;
}
/** o = a*wa + b*wb + c*wc */
function mix3(o: RGB, a: RGB, wa: number, b: RGB, wb: number, c: RGB, wc: number): void {
  o.r = a.r * wa + b.r * wb + c.r * wc;
  o.g = a.g * wa + b.g * wb + c.g * wc;
  o.b = a.b * wa + b.b * wb + c.b * wc;
}

export function createSkyState(): SkyState {
  return {
    timeMs: 0,
    sunAzimuthDeg: 180, sunElevationDeg: 45, sunDir: { x: 0, y: 1, z: 0 }, moonDir: { x: 0, y: -1, z: 0 },
    moonPhase: 0, moonIllumination: 0, daylight: 1, twilight: 0,
    lightDir: { x: 0, y: 1, z: 0 }, sunColor: rgb(1, 1, 1), sunIntensity: 0,
    ambientSkyColor: rgb(1, 1, 1), ambientGroundColor: rgb(0.5, 0.5, 0.5), ambientIntensity: 1,
    zenithColor: rgb(0, 0, 0), horizonColor: rgb(0, 0, 0), sunGlowColor: rgb(1, 1, 1), sunGlow: 0, sunDisc: 1,
    cloudCover: 0, cloudDarkness: 0, cloudLitColor: rgb(1, 1, 1), cloudShadeColor: rgb(0.5, 0.5, 0.5), starVisibility: 0,
    fogColor: rgb(0.7, 0.8, 0.9), fogDensity: 0.001, fogAmount: 0,
    precipMmH: 0, rainIntensity: 0, wind: { x: 0, z: 0 }, windSpeed: 0, windStrength: 0, lightning: 0,
    wetness: 0, exposure: 1,
  };
}

// ---------------------------------------------------------------- weather -> inputs

const DEFAULT_CLEAR_VIS_M = 1700;
/** FogExp2 factor is exp(-(d*z)^2); 5 % contrast is left at z = 1.73 / d. */
const FOG_K = 1.73;
/** Never let fog get so thick that the game is unplayable. */
const MIN_VISIBILITY_M = 110;

export function visibilityToFogDensity(visibilityM: number): number {
  return FOG_K / Math.max(MIN_VISIBILITY_M, visibilityM);
}

const COND_MIN_CLOUD: Record<WeatherCondition, number> = {
  clear: 0, 'partly-cloudy': 0.2, cloudy: 0.6, overcast: 0.92, fog: 0.75, drizzle: 0.8, rain: 0.9, thunderstorm: 0.97,
};
/** Rain rate assumed when the report says it rains but gives no measurable rate. */
const COND_MIN_PRECIP: Record<WeatherCondition, number> = {
  clear: 0, 'partly-cloudy': 0, cloudy: 0, overcast: 0, fog: 0, drizzle: 0.4, rain: 2.5, thunderstorm: 8,
};
const COND_MAX_CLOUD: Partial<Record<WeatherCondition, number>> = { clear: 0.15, 'partly-cloudy': 0.6 };
/** Light onshore breeze used when the station reports no wind data. */
const DEFAULT_WIND_MS = 1.5;
const DEFAULT_WIND_FROM_DEG = 250;

function finite(v: number | null | undefined): v is number { return typeof v === 'number' && Number.isFinite(v); }

/** The weather assumed before the first server report (and what the server sends as 'fallback'). */
export function fallbackWeather(zone: ZoneId, nowMs: number): Weather {
  return {
    zone, source: 'fallback', observedAt: nowMs, fetchedAt: nowMs, condition: 'clear', description: 'Clear',
    cloudCover: 0.05, precipMmH: 0, visibilityM: null, tempC: null, windSpeedMs: null, windDirDeg: null, humidity: null,
  };
}

/** Reduce a Weather report (null = none yet) to blendable numbers. Tolerates null / NaN fields. */
export function weatherInputs(weather: Weather | null | undefined, out?: WeatherInputs): WeatherInputs {
  const o = out ?? { cloudCover: 0, precipMmH: 0, fogDensity: 0, windX: 0, windZ: 0, storm: 0 };
  const cond: WeatherCondition = weather && weather.condition in COND_MIN_CLOUD ? weather.condition : 'clear';
  let cloud = weather && finite(weather.cloudCover) ? clamp01(weather.cloudCover) : 0.05;
  cloud = Math.max(cloud, COND_MIN_CLOUD[cond]);
  const maxCloud = COND_MAX_CLOUD[cond];
  if (maxCloud !== undefined) cloud = Math.min(cloud, maxCloud);
  let precip = weather && finite(weather.precipMmH) ? Math.max(0, weather.precipMmH) : 0;
  precip = Math.min(60, Math.max(precip, COND_MIN_PRECIP[cond]));

  let vis = weather && finite(weather.visibilityM) && weather.visibilityM > 0 ? weather.visibilityM : Infinity;
  if (cond === 'fog') vis = Math.min(vis, 450);          // marine layer: thick even if the sensor says otherwise
  if (precip > 0) vis = Math.min(vis, 9000 / (1 + precip * 0.9));
  o.fogDensity = Number.isFinite(vis) ? visibilityToFogDensity(vis) : 0;

  const speed = weather && finite(weather.windSpeedMs) ? Math.max(0, Math.min(45, weather.windSpeedMs)) : DEFAULT_WIND_MS;
  const from = weather && finite(weather.windDirDeg) ? weather.windDirDeg : DEFAULT_WIND_FROM_DEG;
  const a = from * Math.PI / 180;
  // "from" bearing -> velocity toward the opposite side; bearing b maps to (sin b, -cos b) in (x east, z south).
  o.windX = -Math.sin(a) * speed;
  o.windZ = Math.cos(a) * speed;
  o.cloudCover = cloud;
  o.precipMmH = precip;
  o.storm = cond === 'thunderstorm' ? 1 : 0;
  return o;
}

/** Perceptual rain strength 0..1 from a rate in mm/h. */
export function rainIntensityFor(precipMmH: number): number {
  return precipMmH <= 0 ? 0 : clamp01(Math.sqrt(precipMmH / 10));
}

/** Deterministic lightning envelope 0..1 for a time (a double flash in roughly every other 7 s window). */
export function lightningFlash(timeMs: number): number {
  const WINDOW = 7000;
  const k = Math.floor(timeMs / WINDOW);
  let h = Math.imul(k ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  const r1 = (h & 0xffff) / 0xffff;
  const r2 = ((h >>> 16) & 0xffff) / 0xffff;
  if (r1 > 0.5) return 0;
  const t = timeMs - k * WINDOW - r2 * (WINDOW - 700);
  if (t < 0 || t > 600) return 0;
  const a = t < 120 ? 1 - t / 120 : 0;
  const b = t >= 220 && t < 600 ? (1 - (t - 220) / 380) * 0.7 : 0;
  return Math.max(a, b);
}

// ---------------------------------------------------------------- the model

// Palette (linear rgb).
const ZENITH_DAY = rgb(0.06, 0.22, 0.62), ZENITH_TWI = rgb(0.05, 0.09, 0.26), ZENITH_NIGHT = rgb(0.004, 0.007, 0.022);
const HORIZON_DAY = rgb(0.6, 0.76, 0.9), HORIZON_TWI = rgb(0.36, 0.27, 0.33), HORIZON_NIGHT = rgb(0.018, 0.024, 0.05);
const AMB_SKY_DAY = rgb(0.72, 0.83, 1.0), AMB_SKY_TWI = rgb(0.62, 0.5, 0.58), AMB_SKY_NIGHT = rgb(0.2, 0.27, 0.5);
const AMB_GND_DAY = rgb(0.25, 0.23, 0.14), AMB_GND_TWI = rgb(0.2, 0.15, 0.12), AMB_GND_NIGHT = rgb(0.05, 0.055, 0.08);
const CLOUD_DAY = rgb(1, 1, 1), CLOUD_TWI = rgb(0.95, 0.55, 0.4), CLOUD_NIGHT = rgb(0.07, 0.068, 0.075);
const OVERCAST_AMB = rgb(0.8, 0.83, 0.88);
const MOON_COLOR = rgb(0.55, 0.66, 1.0);
/** Per-channel optical depth for the sun colour (blue is scattered out first). */
const EXT_R = 0.016, EXT_G = 0.042, EXT_B = 0.105;

const sunPos: HorizontalPosition = { azimuth: 0, elevation: 0 };
const moonPos: MoonPosition = { azimuth: 0, elevation: 0, phase: 0, illumination: 0 };
const tmpA = rgb(0, 0, 0);
const tmpB = rgb(0, 0, 0);

/** Kasten-Young relative air mass for an elevation in degrees (clamped at the horizon). */
function airMass(elevationDeg: number): number {
  const e = Math.max(0, elevationDeg);
  return 1 / (Math.sin(e * Math.PI / 180) + 0.50572 * (e + 6.07995) ** -1.6364);
}

/**
 * Evaluate the model into `out` without allocating. `inputs` are (possibly time-smoothed) weather numbers.
 * `out.wetness` is set to the equilibrium wetness for the current rain.
 */
export function skyStateInto(
  out: SkyState, dateMs: number, inputs: WeatherInputs, latDeg: number, lonDeg: number, opts?: SkyOptions,
): SkyState {
  const cv = opts?.clearVisibilityM;
  // A missing / zero / negative / NaN draw distance must not turn into infinite fog density.
  const clearVis = cv !== undefined && cv > 0 && Number.isFinite(cv) ? cv : DEFAULT_CLEAR_VIS_M;
  sunPositionInto(sunPos, dateMs, latDeg, lonDeg);
  moonPositionInto(moonPos, dateMs, latDeg, lonDeg);
  const e = sunPos.elevation;
  out.timeMs = dateMs;
  out.sunAzimuthDeg = sunPos.azimuth;
  out.sunElevationDeg = e;
  horizontalToGame(out.sunDir, sunPos.azimuth, e);
  horizontalToGame(out.moonDir, moonPos.azimuth, moonPos.elevation);
  out.moonPhase = moonPos.phase;
  out.moonIllumination = moonPos.illumination;

  // Day / twilight / night weights (sum to 1).
  const wDay = smoothstep(-2, 12, e);
  const wNight = 1 - smoothstep(-14, -3, e);
  const wTwi = Math.max(0, 1 - wDay - wNight);
  out.daylight = smoothstep(-8, 10, e);
  out.twilight = wTwi;

  // Weather terms.
  const cloud = clamp01(inputs.cloudCover);
  // Rain needs cloud to fall from. Every rainy report already implies cover >= 0.8, so this only
  // matters while the controller is blending (clear -> rain: the deck builds first, then streaks
  // appear; rain -> clear: the rain stops before the sky opens) and for malformed reports.
  const precip = Math.max(0, inputs.precipMmH) * smoothstep(0.35, 0.8, cloud);
  const rain = rainIntensityFor(precip);
  const clearDensity = FOG_K / clearVis;
  const density = Math.max(clearDensity, inputs.fogDensity);
  const maxDensity = FOG_K / MIN_VISIBILITY_M;
  // Perceptual fog amount: logarithmic in visibility (450 m ~ 0.58, 300 m ~ 0.7, 110 m = 1).
  const fogAmount = maxDensity > clearDensity ? clamp01(Math.log(density / clearDensity) / Math.log(maxDensity / clearDensity)) ** 0.75 : 0;
  const overcast = smoothstep(0.45, 1, cloud);
  const storm = clamp01(inputs.storm);
  out.cloudCover = cloud;
  out.precipMmH = precip;
  out.rainIntensity = rain;
  out.fogDensity = density;
  out.fogAmount = fogAmount;
  out.cloudDarkness = clamp01(0.12 + 0.38 * smoothstep(0.6, 1, cloud) + 0.4 * rain + 0.15 * storm);
  out.wetness = clamp01(rain * 2.2);
  out.lightning = storm > 0 ? storm * lightningFlash(dateMs) : 0;

  // Wind.
  const speed = Math.hypot(inputs.windX, inputs.windZ);
  out.wind.x = inputs.windX;
  out.wind.z = inputs.windZ;
  out.windSpeed = speed;
  out.windStrength = clamp01(speed / 14);

  // Direct light: sun by day, moon at night. Intensity passes through zero in between so the
  // direction switch is invisible.
  const direct = (1 - 0.92 * overcast) * (1 - 0.85 * fogAmount);
  const sunUp = smoothstep(-1.5, 7, e);
  const m = airMass(e) - 1;
  const tr = Math.exp(-EXT_R * m), tg = Math.exp(-EXT_G * m), tb = Math.exp(-EXT_B * m);
  setRgb(out.sunGlowColor, tr, 0.96 * tg, 0.88 * tb);
  const moonUp = smoothstep(-2, 8, moonPos.elevation) * (1 - smoothstep(-9, -4, e));
  if (e > -1.5) {
    setRgb(out.sunColor, tr, 0.96 * tg, 0.88 * tb);
    out.sunIntensity = 2.1 * sunUp * direct;
    out.lightDir.x = out.sunDir.x; out.lightDir.y = out.sunDir.y; out.lightDir.z = out.sunDir.z;
  } else {
    setRgb(out.sunColor, MOON_COLOR.r, MOON_COLOR.g, MOON_COLOR.b);
    out.sunIntensity = 0.3 * moonPos.illumination * moonUp * direct;
    if (moonPos.elevation > -2) {
      out.lightDir.x = out.moonDir.x; out.lightDir.y = out.moonDir.y; out.lightDir.z = out.moonDir.z;
    } else {
      out.lightDir.x = 0.3; out.lightDir.y = 0.8; out.lightDir.z = 0.5;
    }
  }
  // Keep the rig light at least ~7 deg up so shadows stay finite, then renormalise.
  const ld = out.lightDir;
  if (ld.y < 0.12) ld.y = 0.12;
  const ll = Math.hypot(ld.x, ld.y, ld.z) || 1;
  ld.x /= ll; ld.y /= ll; ld.z /= ll;
  out.sunDisc = (1 - smoothstep(0.55, 0.98, cloud)) * (1 - fogAmount);
  out.sunGlow = (0.3 + 0.7 * wTwi) * (1 - 0.8 * overcast) * (1 - 0.7 * fogAmount) * smoothstep(-9, 0, e);

  // Clouds: lit colour follows time of day; underside darkens with thickness / rain.
  // Low cloud over a city glows faintly at night.
  mix3(out.cloudLitColor, CLOUD_DAY, wDay, CLOUD_TWI, wTwi, CLOUD_NIGHT, wNight);
  const cityGlow = wNight * 0.05 * (0.4 + 0.6 * cloud);
  out.cloudLitColor.r += cityGlow * 1.25; out.cloudLitColor.g += cityGlow * 0.95; out.cloudLitColor.b += cityGlow * 0.75;
  // Twilight colour only reaches thin cloud; a full deck is grey.
  const greyTwi = wTwi * overcast;
  const lum = (out.cloudLitColor.r + out.cloudLitColor.g + out.cloudLitColor.b) / 3 * 0.8;
  out.cloudLitColor.r = lerp(out.cloudLitColor.r, lum, greyTwi);
  out.cloudLitColor.g = lerp(out.cloudLitColor.g, lum, greyTwi);
  out.cloudLitColor.b = lerp(out.cloudLitColor.b, lum * 1.08, greyTwi);
  const thick = lerp(1, 0.52, out.cloudDarkness);
  out.cloudLitColor.r *= thick; out.cloudLitColor.g *= thick; out.cloudLitColor.b *= thick;
  const shade = lerp(0.74, 0.38, out.cloudDarkness);
  setRgb(out.cloudShadeColor, out.cloudLitColor.r * shade * 0.96, out.cloudLitColor.g * shade * 0.98, out.cloudLitColor.b * shade * 1.04);

  // Dome gradient.
  mix3(out.zenithColor, ZENITH_DAY, wDay, ZENITH_TWI, wTwi, ZENITH_NIGHT, wNight);
  mix3(out.horizonColor, HORIZON_DAY, wDay, HORIZON_TWI, wTwi, HORIZON_NIGHT, wNight);
  // Haze / humidity under heavy cloud desaturates what sky shows through.
  mixRgb(tmpA, out.cloudLitColor, out.cloudShadeColor, 0.55);
  mixRgb(out.zenithColor, out.zenithColor, tmpA, 0.6 * overcast);
  mixRgb(out.horizonColor, out.horizonColor, tmpA, 0.85 * overcast);

  // Fog takes the horizon colour, greying toward the cloud deck in fog / overcast and darkening in rain.
  mixRgb(tmpB, out.cloudLitColor, out.cloudShadeColor, 0.3);
  mixRgb(out.fogColor, out.horizonColor, tmpB, Math.max(fogAmount, overcast * 0.6));
  const rainDim = 1 - 0.25 * rain;
  out.fogColor.r *= rainDim; out.fogColor.g *= rainDim; out.fogColor.b *= rainDim;

  // Hemisphere light. Overcast moves energy from the sun into the (grey) sky; rain dims it.
  mix3(out.ambientSkyColor, AMB_SKY_DAY, wDay, AMB_SKY_TWI, wTwi, AMB_SKY_NIGHT, wNight);
  mix3(out.ambientGroundColor, AMB_GND_DAY, wDay, AMB_GND_TWI, wTwi, AMB_GND_NIGHT, wNight);
  const greyAmb = Math.max(overcast, fogAmount) * (1 - wNight);
  mixRgb(out.ambientSkyColor, out.ambientSkyColor, OVERCAST_AMB, 0.85 * greyAmb);
  const dayAmb = lerp(1.15, 1.75, Math.max(overcast, fogAmount * 0.8)) * lerp(1, 0.58, out.cloudDarkness * overcast);
  const nightAmb = 0.42 + 0.1 * moonPos.illumination * moonUp * (1 - overcast) + 0.12 * cloud;
  out.ambientIntensity = dayAmb * wDay + 0.8 * wTwi + nightAmb * wNight + 1.6 * out.lightning;

  out.starVisibility = (1 - smoothstep(-13, -4, e)) * (1 - cloud) * (1 - cloud) * (1 - fogAmount);
  out.exposure = lerp(1.2, 1, out.daylight);
  return out;
}

/**
 * Lighting parameters for an instant, a weather report and a place (no smoothing; `wetness` is the
 * equilibrium value). Pass `null` weather for clear-sky fallback.
 */
export function skyState(dateMs: number, weather: Weather | null, latDeg: number, lonDeg: number, opts?: SkyOptions): SkyState {
  return skyStateInto(createSkyState(), dateMs, weatherInputs(weather), latDeg, lonDeg, opts);
}

// ---------------------------------------------------------------- controller

/** Test-only override (automated tests / screenshot harness). Never expose this in player UI. */
export interface SkyTestOverride {
  /** Fixed epoch ms used instead of the real clock. */
  timeMs?: number;
  /** Weather used instead of the server's. */
  weather?: Weather;
  /** Jump straight to the new targets instead of easing (default true). */
  snap?: boolean;
}

export interface SkyControllerOptions extends SkyOptions {
  zone?: ZoneId;
  lat?: number;
  lon?: number;
  /** Seconds for cloud / fog / wind to cover ~63 % of a change. Default 10. */
  blendSeconds?: number;
}

function ease(cur: number, target: number, dt: number, tau: number): number {
  if (tau <= 0) return target;
  return cur + (target - cur) * (1 - Math.exp(-dt / tau));
}

/**
 * Owns the smoothed SkyState. Feed it weather reports as they arrive and call update() every frame
 * with the real clock; `state` then never pops when the weather refreshes.
 */
export class SkyController {
  readonly state: SkyState = createSkyState();
  private lat: number;
  private lon: number;
  private readonly opts: SkyOptions;
  private readonly blendSeconds: number;
  private readonly target: WeatherInputs = weatherInputs(null);
  private readonly current: WeatherInputs = weatherInputs(null);
  private weather: Weather | null = null;
  private override: SkyTestOverride | null = null;
  private wet = 0;
  private needSnap = true;
  private lastTimeMs = 0;

  constructor(options: SkyControllerOptions = {}) {
    const z = ZONE_LATLON[options.zone ?? 'ucla'];
    this.lat = options.lat ?? z.lat;
    this.lon = options.lon ?? z.lon;
    this.opts = { clearVisibilityM: options.clearVisibilityM };
    this.blendSeconds = options.blendSeconds ?? 10;
  }

  /**
   * Latest weather report for the current zone (null = none yet -> clear-sky fallback).
   * The first non-null report snaps; every later one eases in over `blendSeconds`.
   */
  setWeather(weather: Weather | null): void {
    // The first real report after "none yet" is shown at once (sky, rain and ground wetness) instead
    // of fading in from the clear placeholder; later refreshes blend.
    if (this.weather === null && weather !== null) this.needSnap = true;
    this.weather = weather;
    if (!this.override?.weather) weatherInputs(weather, this.target);
  }

  getWeather(): Weather | null { return this.override?.weather ?? this.weather; }

  setLocation(lat: number, lon: number): void {
    if (Number.isFinite(lat) && Number.isFinite(lon)) { this.lat = Math.max(-90, Math.min(90, lat)); this.lon = lon; }
  }
  setZone(zone: ZoneId): void { const z = ZONE_LATLON[zone]; this.setLocation(z.lat, z.lon); }

  /** Skip the easing on the next update (use after a zone switch or the very first weather report). */
  snap(): void { this.needSnap = true; }

  /** TEST ONLY: pin the clock and/or the weather. Pass null to return to real time and real weather. */
  setTestOverride(override: SkyTestOverride | null): void {
    this.override = override;
    weatherInputs(override?.weather ?? this.weather, this.target);
    if (!override || override.snap !== false) this.needSnap = true;
  }

  /** The time the sky is evaluated for: the real clock unless a test override pins it. */
  effectiveTime(nowMs: number): number { return this.override?.timeMs ?? nowMs; }

  /**
   * Advance the smoothing by `dt` seconds and evaluate the sky for `nowMs` (epoch ms, normally the
   * server-synchronised clock). Returns the live `state` object (mutated in place every call).
   */
  update(dt: number, nowMs: number): SkyState {
    const c = this.current, t = this.target;
    const s = this.state;
    const step = dt > 0 && Number.isFinite(dt) ? dt : 0;
    if (this.needSnap) {
      c.cloudCover = t.cloudCover; c.precipMmH = t.precipMmH; c.fogDensity = t.fogDensity;
      c.windX = t.windX; c.windZ = t.windZ; c.storm = t.storm;
    } else if (step > 0) {
      const tau = this.blendSeconds;
      c.cloudCover = ease(c.cloudCover, t.cloudCover, step, tau);
      c.precipMmH = ease(c.precipMmH, t.precipMmH, step, tau * 0.8);
      c.fogDensity = ease(c.fogDensity, t.fogDensity, step, tau * 1.5);
      c.windX = ease(c.windX, t.windX, step, tau * 0.6);
      c.windZ = ease(c.windZ, t.windZ, step, tau * 0.6);
      c.storm = ease(c.storm, t.storm, step, tau);
    }
    // A non-finite clock (e.g. a not-yet-synchronised server time) must not poison the state with
    // NaN: keep evaluating the last good instant instead.
    let timeMs = this.effectiveTime(nowMs);
    if (Number.isFinite(timeMs)) this.lastTimeMs = timeMs; else timeMs = this.lastTimeMs;
    skyStateInto(s, timeMs, c, this.lat, this.lon, this.opts);

    // Wetness: soak quickly in proportion to the rain, dry over minutes (faster in sun and wind).
    const wetTarget = s.wetness;
    if (this.needSnap) {
      this.wet = wetTarget;
    } else if (step > 0) {
      if (wetTarget > this.wet) {
        this.wet = Math.min(wetTarget, ease(this.wet, wetTarget + 0.05, step, 40 / (0.25 + s.rainIntensity)));
      } else {
        const dryTau = 480 / (1 + 1.2 * s.daylight * (1 - s.cloudCover) + s.windStrength);
        this.wet = Math.max(wetTarget, ease(this.wet, wetTarget - 0.05, step, dryTau));
      }
    }
    s.wetness = this.wet;
    this.needSnap = false;
    return s;
  }
}
