// Pure astronomy: sun position (NOAA / Meeus low-precision series, good to a few hundredths of a
// degree for 1950-2050), sunrise/sunset, and an approximate moon (position ~0.5 deg, phase ~1 %).
// No three.js, no DOM. All angles in the public results are DEGREES.
//
// Conventions: latitude north-positive, longitude EAST-positive (Los Angeles is about -118.4).
// Azimuth is clockwise from true north (90 = east). Elevation is the GEOMETRIC altitude of the
// body's centre above the ideal horizon (no refraction); see `refractionDeg` for the correction.

import type { ZoneId } from '../../../shared/types.ts';

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const DAY_MS = 86400000;

/** Geographic anchor of each zone (used for sun/moon geometry). */
export const ZONE_LATLON: Readonly<Record<ZoneId, { lat: number; lon: number }>> = {
  ucla: { lat: 34.0689, lon: -118.4452 },
  rosebowl: { lat: 34.1613, lon: -118.1676 },
  jrs: { lat: 34.0592, lon: -118.4593 }, // Jackie Robinson Stadium (origin of world/jrs.json)
};

export interface HorizontalPosition {
  /** Degrees clockwise from north, 0..360. */
  azimuth: number;
  /** Degrees above the horizon (negative = below), geometric. */
  elevation: number;
}

export interface MoonPosition extends HorizontalPosition {
  /** 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter. */
  phase: number;
  /** Illuminated fraction of the disc, 0..1. */
  illumination: number;
}

export interface SunEvents {
  /** Epoch ms of local solar noon nearest to the query time. */
  solarNoon: number;
  /** Epoch ms of sunrise / sunset (upper limb, standard refraction) around that noon; null in polar day/night. */
  sunrise: number | null;
  sunset: number | null;
  /** sunset - sunrise in ms (0 in polar night, 24 h in polar day). */
  dayLengthMs: number;
}

function mod(a: number, n: number): number { return ((a % n) + n) % n; }

// Scratch for the equatorial solution so per-frame callers do not allocate.
const eq = { decl: 0, eqTimeMin: 0, eclLon: 0 };

/** Sun declination (rad), equation of time (minutes) and apparent ecliptic longitude (deg) into `eq`. */
function solveSun(dateMs: number): void {
  const jd = dateMs / DAY_MS + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l0 = mod(280.46646 + t * (36000.76983 + 0.0003032 * t), 360);
  const m = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * RAD;
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * m) * (0.019993 - 0.000101 * t)
    + Math.sin(3 * m) * 0.000289;
  const omega = (125.04 - 1934.136 * t) * RAD;
  const lambdaDeg = l0 + c - 0.00569 - 0.00478 * Math.sin(omega);
  const lambda = lambdaDeg * RAD;
  const eps0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * RAD;
  const y = Math.tan(eps / 2) ** 2;
  const l0r = l0 * RAD;
  eq.decl = Math.asin(Math.sin(eps) * Math.sin(lambda));
  eq.eqTimeMin = 4 * DEG * (y * Math.sin(2 * l0r) - 2 * e * Math.sin(m) + 4 * e * y * Math.sin(m) * Math.cos(2 * l0r)
    - 0.5 * y * y * Math.sin(4 * l0r) - 1.25 * e * e * Math.sin(2 * m));
  eq.eclLon = mod(lambdaDeg, 360);
}

/** Hour angle in degrees (-180..180, 0 at solar noon, positive afternoon); assumes solveSun(dateMs) ran. */
function hourAngleDeg(dateMs: number, lonDeg: number): number {
  const utcMin = mod(dateMs, DAY_MS) / 60000;
  const trueSolarMin = mod(utcMin + eq.eqTimeMin + 4 * lonDeg, 1440);
  return trueSolarMin / 4 - 180;
}

function horizontal(out: HorizontalPosition, haDeg: number, decl: number, latDeg: number): void {
  const lat = latDeg * RAD;
  const ha = haDeg * RAD;
  const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  out.elevation = Math.asin(Math.max(-1, Math.min(1, sinEl))) * DEG;
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) * DEG + 180;
  out.azimuth = mod(az, 360);
}

/** Allocation-free variant of sunPosition. */
export function sunPositionInto(out: HorizontalPosition, dateMs: number, latDeg: number, lonDeg: number): HorizontalPosition {
  solveSun(dateMs);
  horizontal(out, hourAngleDeg(dateMs, lonDeg), eq.decl, latDeg);
  return out;
}

/** Sun azimuth/elevation (degrees) for an epoch-ms instant and a place. */
export function sunPosition(dateMs: number, latDeg: number, lonDeg: number): HorizontalPosition {
  return sunPositionInto({ azimuth: 0, elevation: 0 }, dateMs, latDeg, lonDeg);
}

/** Atmospheric refraction (degrees) to ADD to a geometric elevation to get the apparent one (NOAA fit). */
export function refractionDeg(elevationDeg: number): number {
  const e = elevationDeg;
  if (e > 85) return 0;
  const te = Math.tan(e * RAD);
  let arcsec: number;
  if (e > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (e > -0.575) arcsec = 1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)));
  else arcsec = -20.772 / te;
  return arcsec / 3600;
}

/** Solar noon nearest to `dateMs`, and the sunrise/sunset that bracket it. */
export function sunEvents(dateMs: number, latDeg: number, lonDeg: number): SunEvents {
  let noon = dateMs;
  for (let i = 0; i < 3; i++) {
    solveSun(noon);
    noon -= hourAngleDeg(noon, lonDeg) * 240000; // 4 minutes per degree
  }
  const lat = latDeg * RAD;
  const h0 = Math.sin(-0.833 * RAD);
  const edge = (sign: number): number | null => {
    let t = noon;
    let decl = eq.decl;
    for (let i = 0; i < 4; i++) {
      solveSun(t);
      decl = eq.decl;
      const cosH = (h0 - Math.sin(lat) * Math.sin(decl)) / (Math.cos(lat) * Math.cos(decl));
      if (cosH < -1 || cosH > 1) return null;
      // Re-derive from the hour angle at the current estimate so the equation of time drift is included.
      const want = sign * Math.acos(cosH) * DEG;
      const have = i === 0 ? 0 : hourAngleDeg(t, lonDeg);
      t += (want - have) * 240000;
    }
    return t;
  };
  solveSun(noon);
  const noonDecl = eq.decl;
  const sunrise = edge(-1);
  const sunset = edge(1);
  let dayLengthMs: number;
  if (sunrise !== null && sunset !== null) dayLengthMs = sunset - sunrise;
  else dayLengthMs = Math.sin(lat) * Math.sin(noonDecl) > 0 ? DAY_MS : 0;
  return { solarNoon: noon, sunrise, sunset, dayLengthMs };
}

/** Allocation-free variant of moonPosition. */
export function moonPositionInto(out: MoonPosition, dateMs: number, latDeg: number, lonDeg: number): MoonPosition {
  const d = dateMs / DAY_MS + 2440587.5 - 2451545;
  // Low-precision lunar theory (largest periodic terms only).
  const lp = (218.316 + 13.176396 * d) * RAD;   // mean longitude
  const m = (134.963 + 13.064993 * d) * RAD;    // mean anomaly
  const f = (93.272 + 13.229350 * d) * RAD;     // argument of latitude
  const dEl = (297.850 + 12.190749 * d) * RAD;  // mean elongation
  const ms = (357.529 + 0.98560028 * d) * RAD;  // sun mean anomaly
  const lon = lp + RAD * (6.289 * Math.sin(m) + 1.274 * Math.sin(2 * dEl - m) + 0.658 * Math.sin(2 * dEl)
    + 0.214 * Math.sin(2 * m) - 0.186 * Math.sin(ms) - 0.114 * Math.sin(2 * f));
  const bLat = RAD * (5.128 * Math.sin(f) + 0.281 * Math.sin(m + f) + 0.278 * Math.sin(m - f));
  const eps = 23.4397 * RAD;
  const ra = Math.atan2(Math.sin(lon) * Math.cos(eps) - Math.tan(bLat) * Math.sin(eps), Math.cos(lon));
  const decl = Math.asin(Math.sin(bLat) * Math.cos(eps) + Math.cos(bLat) * Math.sin(eps) * Math.sin(lon));
  const sidereal = (280.16 + 360.9856235 * d + lonDeg) * RAD;
  const ha = mod((sidereal - ra) * DEG + 180, 360) - 180;
  horizontal(out, ha, decl, latDeg);
  // Topocentric parallax lowers the moon by up to ~0.95 deg near the horizon.
  out.elevation -= 0.95 * Math.cos(out.elevation * RAD);

  solveSun(dateMs);
  const elong = mod(lon * DEG - eq.eclLon, 360);
  out.phase = elong / 360;
  const cosPsi = Math.cos(bLat) * Math.cos(elong * RAD);
  out.illumination = (1 - cosPsi) / 2;
  return out;
}

/** Approximate moon azimuth/elevation (degrees), phase and illuminated fraction. */
export function moonPosition(dateMs: number, latDeg: number, lonDeg: number): MoonPosition {
  return moonPositionInto({ azimuth: 0, elevation: 0, phase: 0, illumination: 0 }, dateMs, latDeg, lonDeg);
}

/** Moon phase only: 0 new, 0.5 full. */
export function moonPhase(dateMs: number): number {
  return moonPosition(dateMs, 0, 0).phase;
}

/**
 * Horizontal coordinates -> unit vector TOWARD the body in game axes [x east, y up, z south].
 * Writes into `out` (any {x,y,z}) and returns it.
 */
export function horizontalToGame<T extends { x: number; y: number; z: number }>(out: T, azimuthDeg: number, elevationDeg: number): T {
  const az = azimuthDeg * RAD;
  const el = elevationDeg * RAD;
  const c = Math.cos(el);
  out.x = Math.sin(az) * c;
  out.y = Math.sin(el);
  out.z = -Math.cos(az) * c;
  return out;
}

/** Local mean sidereal angle in degrees (rotation of the star field about the celestial pole). */
export function siderealAngleDeg(dateMs: number, lonDeg: number): number {
  const d = dateMs / DAY_MS + 2440587.5 - 2451545;
  return mod(280.46061837 + 360.98564736629 * d + lonDeg, 360);
}
