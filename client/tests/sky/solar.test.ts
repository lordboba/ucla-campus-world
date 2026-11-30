import { describe, expect, it } from 'vitest';
import {
  ZONE_LATLON, horizontalToGame, moonPhase, moonPosition, refractionDeg, siderealAngleDeg, sunEvents, sunPosition,
} from '../../src/sky/solar.ts';

const LA = ZONE_LATLON.ucla;
const H = 3600000;
const utc = (s: string): number => Date.parse(s);

describe('sunPosition', () => {
  it('summer solstice solar noon in LA is ~79.4 deg, due south', () => {
    const ev = sunEvents(utc('2025-06-21T20:00:00Z'), LA.lat, LA.lon);
    const p = sunPosition(ev.solarNoon, LA.lat, LA.lon);
    expect(p.elevation).toBeGreaterThan(79.2);
    expect(p.elevation).toBeLessThan(79.5);
    expect(Math.abs(p.azimuth - 180)).toBeLessThan(0.5);
    // Solar noon on Jun 21 at lon -118.445 is about 12:55:40 PDT = 19:55:40 UTC.
    expect(Math.abs(ev.solarNoon - utc('2025-06-21T19:55:40Z'))).toBeLessThan(90000);
  });

  it('winter solstice noon elevation is ~32.5 deg', () => {
    const ev = sunEvents(utc('2025-12-21T20:00:00Z'), LA.lat, LA.lon);
    const p = sunPosition(ev.solarNoon, LA.lat, LA.lon);
    expect(Math.abs(p.elevation - (90 - LA.lat - 23.44))).toBeLessThan(0.1);
  });

  it('equinox sunrise is due east and sunset due west', () => {
    const ev = sunEvents(utc('2025-03-20T20:00:00Z'), LA.lat, LA.lon);
    expect(ev.sunrise).not.toBeNull();
    const rise = sunPosition(ev.sunrise!, LA.lat, LA.lon);
    const set = sunPosition(ev.sunset!, LA.lat, LA.lon);
    expect(Math.abs(rise.azimuth - 90)).toBeLessThan(1.2);
    expect(Math.abs(set.azimuth - 270)).toBeLessThan(1.2);
    expect(Math.abs(rise.elevation + 0.833)).toBeLessThan(0.05);
    expect(Math.abs(set.elevation + 0.833)).toBeLessThan(0.05);
    // ~12 h 8 min of daylight at the equinox (refraction + disc radius).
    expect(Math.abs(ev.dayLengthMs / H - 12.13)).toBeLessThan(0.05);
  });

  it('winter solstice day length in LA is ~9 h 53 min, summer ~14 h 26 min', () => {
    const w = sunEvents(utc('2025-12-21T20:00:00Z'), LA.lat, LA.lon);
    expect(Math.abs(w.dayLengthMs / 60000 - (9 * 60 + 53))).toBeLessThan(2);
    const s = sunEvents(utc('2025-06-21T20:00:00Z'), LA.lat, LA.lon);
    expect(Math.abs(s.dayLengthMs / 60000 - (14 * 60 + 26))).toBeLessThan(2);
  });

  it('matches published LA sunrise/sunset clock times', () => {
    // 2025-12-21 Los Angeles (city): sunrise 6:55 PST, sunset 16:48 PST. UCLA is ~0.2 deg west (+~1 min).
    const ev = sunEvents(utc('2025-12-21T20:00:00Z'), LA.lat, LA.lon);
    expect(Math.abs(ev.sunrise! - utc('2025-12-21T14:55:30Z'))).toBeLessThan(3 * 60000);
    expect(Math.abs(ev.sunset! - utc('2025-12-22T00:48:30Z'))).toBeLessThan(3 * 60000);
  });

  it('agrees with an independent algorithm (Astronomical Almanac low-precision, via sidereal time) to 0.1 deg', () => {
    const R = Math.PI / 180;
    const almanac = (ms: number, lat: number, lon: number): { az: number; el: number } => {
      const n = ms / 86400000 + 2440587.5 - 2451545.0;
      const L = 280.460 + 0.9856474 * n, g = (357.528 + 0.9856003 * n) * R;
      const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * R;
      const eps = (23.439 - 0.0000004 * n) * R;
      const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
      const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
      const gmst = (18.697374558 + 24.06570982441908 * n) * 15 * R;
      const lha = gmst + lon * R - ra;
      const el = Math.asin(Math.sin(lat * R) * Math.sin(dec) + Math.cos(lat * R) * Math.cos(dec) * Math.cos(lha));
      const az = Math.atan2(-Math.sin(lha), Math.tan(dec) * Math.cos(lat * R) - Math.sin(lat * R) * Math.cos(lha));
      return { az: ((az / R) % 360 + 360) % 360, el: el / R };
    };
    let worstEl = 0, worstAz = 0;
    for (let i = 0; i < 400; i++) {
      const t = utc('2024-01-01T00:00:00Z') + i * 53.7 * H; // sweeps seasons and times of day over ~2.5 years
      for (const z of [LA, ZONE_LATLON.rosebowl, { lat: 40, lon: -105 }]) {
        const a = sunPosition(t, z.lat, z.lon), b = almanac(t, z.lat, z.lon);
        worstEl = Math.max(worstEl, Math.abs(a.elevation - b.el));
        // Compare azimuth as an on-sky distance so it is fair near the zenith.
        const dAz = Math.abs(((a.azimuth - b.az + 540) % 360) - 180) * Math.cos(b.el * R);
        worstAz = Math.max(worstAz, dAz);
      }
    }
    expect(worstEl).toBeLessThan(0.1);
    expect(worstAz).toBeLessThan(0.1);
  });

  it('is below the horizon at local midnight and azimuth stays in 0..360', () => {
    for (let h = 0; h < 48; h++) {
      const p = sunPosition(utc('2025-09-01T00:00:00Z') + h * H, LA.lat, LA.lon);
      expect(p.azimuth).toBeGreaterThanOrEqual(0);
      expect(p.azimuth).toBeLessThan(360);
      expect(Number.isFinite(p.elevation)).toBe(true);
    }
    expect(sunPosition(utc('2025-09-01T08:00:00Z'), LA.lat, LA.lon).elevation).toBeLessThan(-40); // 1 am PDT
  });

  it('morning sun is in the east, afternoon sun in the west; Rose Bowl sees it slightly earlier', () => {
    const am = sunPosition(utc('2025-09-01T16:00:00Z'), LA.lat, LA.lon); // 9 am PDT
    const pm = sunPosition(utc('2025-09-02T00:00:00Z'), LA.lat, LA.lon); // 5 pm PDT
    expect(am.azimuth).toBeLessThan(180);
    expect(pm.azimuth).toBeGreaterThan(180);
    const rb = ZONE_LATLON.rosebowl;
    const a = sunEvents(utc('2025-09-01T20:00:00Z'), LA.lat, LA.lon);
    const b = sunEvents(utc('2025-09-01T20:00:00Z'), rb.lat, rb.lon);
    const diffMin = (a.solarNoon - b.solarNoon) / 60000;
    expect(diffMin).toBeGreaterThan(0.9);
    expect(diffMin).toBeLessThan(1.3);
  });

  it('handles polar day and polar night', () => {
    const summer = sunEvents(utc('2025-06-21T12:00:00Z'), 78, 15);
    expect(summer.sunrise).toBeNull();
    expect(summer.dayLengthMs).toBe(86400000);
    const winter = sunEvents(utc('2025-12-21T12:00:00Z'), 78, 15);
    expect(winter.sunset).toBeNull();
    expect(winter.dayLengthMs).toBe(0);
  });

  it('refraction is ~0.57 deg at the horizon and negligible overhead', () => {
    expect(Math.abs(refractionDeg(0) - 0.48)).toBeLessThan(0.12);
    expect(refractionDeg(45)).toBeLessThan(0.02);
    expect(refractionDeg(90)).toBe(0);
  });
});

describe('horizontalToGame', () => {
  it('maps compass directions to game axes (x east, y up, z south)', () => {
    const v = { x: 0, y: 0, z: 0 };
    horizontalToGame(v, 0, 0);
    expect(v.x).toBeCloseTo(0); expect(v.z).toBeCloseTo(-1);
    horizontalToGame(v, 90, 0);
    expect(v.x).toBeCloseTo(1); expect(v.z).toBeCloseTo(0);
    horizontalToGame(v, 180, 0);
    expect(v.z).toBeCloseTo(1);
    horizontalToGame(v, 123, 90);
    expect(v.y).toBeCloseTo(1);
    horizontalToGame(v, 222, 37);
    expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(1);
  });
});

describe('moon', () => {
  it('phase matches known new / full / quarter moons', () => {
    // 2024-01-11 11:57 UTC new, 2024-01-18 03:53 first quarter, 2024-01-25 17:54 full, 2024-02-02 23:18 last quarter.
    const near = (a: number, b: number): number => { const d = Math.abs(a - b) % 1; return Math.min(d, 1 - d); };
    expect(near(moonPhase(utc('2024-01-11T11:57:00Z')), 0)).toBeLessThan(0.012);
    expect(near(moonPhase(utc('2024-01-18T03:53:00Z')), 0.25)).toBeLessThan(0.012);
    expect(near(moonPhase(utc('2024-01-25T17:54:00Z')), 0.5)).toBeLessThan(0.012);
    expect(near(moonPhase(utc('2024-02-02T23:18:00Z')), 0.75)).toBeLessThan(0.012);
    expect(near(moonPhase(utc('2026-11-24T14:53:00Z')), 0.5)).toBeLessThan(0.012); // full moon Nov 2026
  });

  it('illumination is ~0 at new moon, ~1 at full, ~0.5 at quarter', () => {
    expect(moonPosition(utc('2024-01-11T11:57:00Z'), LA.lat, LA.lon).illumination).toBeLessThan(0.02);
    expect(moonPosition(utc('2024-01-25T17:54:00Z'), LA.lat, LA.lon).illumination).toBeGreaterThan(0.98);
    expect(Math.abs(moonPosition(utc('2024-01-18T03:53:00Z'), LA.lat, LA.lon).illumination - 0.5)).toBeLessThan(0.05);
  });

  it('the full moon is opposite the sun: up at midnight, rising near sunset', () => {
    const midnight = utc('2024-01-26T08:00:00Z'); // 00:00 PST Jan 26, hours after full
    const m = moonPosition(midnight, LA.lat, LA.lon);
    const s = sunPosition(midnight, LA.lat, LA.lon);
    expect(m.elevation).toBeGreaterThan(55);
    expect(s.elevation).toBeLessThan(-55);
    // Published LA moonrise on 2024-01-25: 17:21 PST (01:21 UTC Jan 26).
    const rise = moonPosition(utc('2024-01-26T01:21:00Z'), LA.lat, LA.lon);
    expect(Math.abs(rise.elevation + 0.3)).toBeLessThan(1.5);
    expect(rise.azimuth).toBeGreaterThan(55);
    expect(rise.azimuth).toBeLessThan(80);
  });

  it('new moon sits next to the sun in the sky', () => {
    const t = utc('2024-01-11T20:00:00Z');
    const m = moonPosition(t, LA.lat, LA.lon);
    const s = sunPosition(t, LA.lat, LA.lon);
    expect(Math.abs(m.elevation - s.elevation)).toBeLessThan(8);
    expect(Math.abs(m.azimuth - s.azimuth)).toBeLessThan(8);
  });
});

describe('siderealAngleDeg', () => {
  it('advances ~360.986 deg per solar day and stays in range', () => {
    const t = utc('2025-05-05T05:00:00Z');
    const a = siderealAngleDeg(t, LA.lon), b = siderealAngleDeg(t + 86400000, LA.lon);
    expect(a).toBeGreaterThanOrEqual(0); expect(a).toBeLessThan(360);
    expect(((b - a) % 360 + 360) % 360).toBeCloseTo(0.9856, 2);
  });
});
