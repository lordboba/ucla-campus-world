import { describe, expect, it } from 'vitest';
import {
  ZONE_LATLON, horizontalToGame, moonPhase, moonPosition, refractionDeg, siderealAngleDeg, sunEvents, sunPosition,
} from '../../src/sky/solar.ts';

const LA = ZONE_LATLON.ucla;
const H = 3600000;
const DAY = 86400000;
const utc = (s: string): number => Date.parse(s);

describe('sunPosition / sunEvents', () => {
  it('matches known LA solstice / equinox values and published clock times', () => {
    // Summer solstice: solar noon ~12:55:40 PDT at ~79.4 deg, due south; ~14 h 26 min of day.
    const su = sunEvents(utc('2025-06-21T20:00:00Z'), LA.lat, LA.lon);
    const pSu = sunPosition(su.solarNoon, LA.lat, LA.lon);
    expect(pSu.elevation).toBeGreaterThan(79.2);
    expect(pSu.elevation).toBeLessThan(79.5);
    expect(Math.abs(pSu.azimuth - 180)).toBeLessThan(0.5);
    expect(Math.abs(su.solarNoon - utc('2025-06-21T19:55:40Z'))).toBeLessThan(90000);
    expect(Math.abs(su.dayLengthMs / 60000 - (14 * 60 + 26))).toBeLessThan(2);
    // Winter solstice: noon at 90 - lat - 23.44; ~9 h 53 min; LA city sunrise 6:55 / sunset 16:48 PST (+~1 min at UCLA).
    const wi = sunEvents(utc('2025-12-21T20:00:00Z'), LA.lat, LA.lon);
    expect(Math.abs(sunPosition(wi.solarNoon, LA.lat, LA.lon).elevation - (90 - LA.lat - 23.44))).toBeLessThan(0.1);
    expect(Math.abs(wi.dayLengthMs / 60000 - (9 * 60 + 53))).toBeLessThan(2);
    expect(Math.abs(wi.sunrise! - utc('2025-12-21T14:55:30Z'))).toBeLessThan(3 * 60000);
    expect(Math.abs(wi.sunset! - utc('2025-12-22T00:48:30Z'))).toBeLessThan(3 * 60000);
    // Equinox: rises due east, sets due west, ~12 h 8 min of daylight (refraction + disc radius).
    const eq = sunEvents(utc('2025-03-20T20:00:00Z'), LA.lat, LA.lon);
    expect(Math.abs(sunPosition(eq.sunrise!, LA.lat, LA.lon).azimuth - 90)).toBeLessThan(1.2);
    expect(Math.abs(sunPosition(eq.sunset!, LA.lat, LA.lon).azimuth - 270)).toBeLessThan(1.2);
    expect(Math.abs(eq.dayLengthMs / H - 12.13)).toBeLessThan(0.05);
    // Refraction: ~0.5 deg at the horizon, negligible overhead.
    expect(Math.abs(refractionDeg(0) - 0.48)).toBeLessThan(0.12);
    expect(refractionDeg(45)).toBeLessThan(0.02);
    expect(refractionDeg(90)).toBe(0);
  });

  it('sunEvents on every week of the year: culmination due south, sunrise/sunset are the -0.833 deg crossings', () => {
    for (let d = 0; d < 365; d += 7) {
      const ev = sunEvents(utc('2026-01-01T20:00:00Z') + d * DAY, LA.lat, LA.lon);
      const p = sunPosition(ev.solarNoon, LA.lat, LA.lon);
      expect(Math.abs(p.azimuth - 180)).toBeLessThan(0.6);
      expect(p.elevation).toBeGreaterThan(sunPosition(ev.solarNoon - 600000, LA.lat, LA.lon).elevation);
      expect(p.elevation).toBeGreaterThan(sunPosition(ev.solarNoon + 600000, LA.lat, LA.lon).elevation);
      expect(ev.sunrise!).toBeLessThan(ev.solarNoon);
      expect(ev.sunset!).toBeGreaterThan(ev.solarNoon);
      expect(sunPosition(ev.sunrise!, LA.lat, LA.lon).elevation).toBeCloseTo(-0.833, 1);
      expect(sunPosition(ev.sunset!, LA.lat, LA.lon).elevation).toBeCloseTo(-0.833, 1);
    }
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
        expect(a.azimuth).toBeGreaterThanOrEqual(0);
        expect(a.azimuth).toBeLessThan(360);
        worstEl = Math.max(worstEl, Math.abs(a.elevation - b.el));
        // Compare azimuth as an on-sky distance so it is fair near the zenith.
        worstAz = Math.max(worstAz, Math.abs(((a.azimuth - b.az + 540) % 360) - 180) * Math.cos(b.el * R));
      }
    }
    expect(worstEl).toBeLessThan(0.1);
    expect(worstAz).toBeLessThan(0.1);
  });

  it('is deterministic and shares no scratch state with the moon / sunEvents (regression)', () => {
    const t = utc('2025-06-21T19:56:00Z');
    const a = sunPosition(t, LA.lat, LA.lon);
    moonPosition(t, 10, 20); sunEvents(t, -40, 100);
    expect(sunPosition(t, LA.lat, LA.lon)).toEqual(a);
  });

  it('polar day / night, the poles, the date line and far-away dates stay finite and bounded', () => {
    const summer = sunEvents(utc('2025-06-21T12:00:00Z'), 78, 15);
    expect(summer.sunrise).toBeNull();
    expect(summer.dayLengthMs).toBe(DAY);
    const winter = sunEvents(utc('2025-12-21T12:00:00Z'), 78, 15);
    expect(winter.sunset).toBeNull();
    expect(winter.dayLengthMs).toBe(0);
    for (const lat of [-90, 0, 90]) for (const lon of [-180, 179.99, 540]) {
      for (const t of [0, utc('2099-12-31T23:59:59Z')]) {
        for (const v of [...Object.values(sunPosition(t, lat, lon)), ...Object.values(moonPosition(t, lat, lon))]) {
          expect(Number.isFinite(v)).toBe(true);
        }
        const ev = sunEvents(t, lat, lon);
        expect(Number.isFinite(ev.solarNoon)).toBe(true);
        expect(ev.dayLengthMs).toBeGreaterThanOrEqual(0);
        expect(ev.dayLengthMs).toBeLessThanOrEqual(DAY);
      }
    }
    expect(sunPosition(H, 34, -118 + 360).elevation).toBeCloseTo(sunPosition(H, 34, -118).elevation, 6); // lon is periodic
  });
});

describe('horizontalToGame / siderealAngleDeg', () => {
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

  it('sidereal angle advances ~360.986 deg per solar day and stays in range', () => {
    const t = utc('2025-05-05T05:00:00Z');
    const a = siderealAngleDeg(t, LA.lon), b = siderealAngleDeg(t + DAY, LA.lon);
    expect(a).toBeGreaterThanOrEqual(0); expect(a).toBeLessThan(360);
    expect(((b - a) % 360 + 360) % 360).toBeCloseTo(0.9856, 2);
  });
});

describe('moon', () => {
  it('phase matches known new / quarter / full moons; illumination follows the phase; synodic month 29.53 d', () => {
    // 2024-01-11 11:57 UTC new, 2024-01-18 03:53 first quarter, 2024-01-25 17:54 full, 2024-02-02 23:18 last quarter.
    const near = (a: number, b: number): number => { const d = Math.abs(a - b) % 1; return Math.min(d, 1 - d); };
    for (const [s, ph] of [
      ['2024-01-11T11:57:00Z', 0], ['2024-01-18T03:53:00Z', 0.25], ['2024-01-25T17:54:00Z', 0.5],
      ['2024-02-02T23:18:00Z', 0.75], ['2026-11-24T14:53:00Z', 0.5],
    ] as const) expect(near(moonPhase(utc(s)), ph)).toBeLessThan(0.012);
    const t0 = utc('2025-06-21T19:56:00Z');
    for (let i = 0; i < 60; i++) {
      const m = moonPosition(t0 + i * DAY * 0.53, LA.lat, LA.lon);
      expect(m.phase).toBeGreaterThanOrEqual(0); expect(m.phase).toBeLessThan(1);
      expect(m.illumination).toBeGreaterThanOrEqual(0); expect(m.illumination).toBeLessThanOrEqual(1);
      expect(m.illumination).toBeCloseTo((1 - Math.cos(m.phase * 2 * Math.PI)) / 2, 1);
    }
    expect(near(moonPosition(t0 + 29.53 * DAY, 0, 0).phase, moonPosition(t0, 0, 0).phase)).toBeLessThan(0.02);
  });

  it('full moon is opposite the sun (up at midnight, rising near sunset); new moon sits next to the sun', () => {
    const midnight = utc('2024-01-26T08:00:00Z'); // 00:00 PST Jan 26, hours after full
    expect(moonPosition(midnight, LA.lat, LA.lon).elevation).toBeGreaterThan(55);
    expect(sunPosition(midnight, LA.lat, LA.lon).elevation).toBeLessThan(-55);
    // Published LA moonrise on 2024-01-25: 17:21 PST (01:21 UTC Jan 26).
    const rise = moonPosition(utc('2024-01-26T01:21:00Z'), LA.lat, LA.lon);
    expect(Math.abs(rise.elevation + 0.3)).toBeLessThan(1.5);
    expect(rise.azimuth).toBeGreaterThan(55);
    expect(rise.azimuth).toBeLessThan(80);
    const t = utc('2024-01-11T20:00:00Z');
    const m = moonPosition(t, LA.lat, LA.lon), s = sunPosition(t, LA.lat, LA.lon);
    expect(Math.abs(m.elevation - s.elevation)).toBeLessThan(8);
    expect(Math.abs(m.azimuth - s.azimuth)).toBeLessThan(8);
  });
});
