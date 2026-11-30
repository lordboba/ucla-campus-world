import { describe, expect, it } from 'vitest';
import type { Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';
import { makeCloudNoise } from '../../src/sky/noise.ts';
import { SKY_QUALITY, rainStreakCount } from '../../src/sky/quality.ts';
import { computeShadowFit, createShadowFit } from '../../src/sky/shadowFit.ts';
import {
  SkyController, fallbackWeather, lightningFlash, rainIntensityFor, skyState, visibilityToFogDensity, weatherInputs,
  type SkyState,
} from '../../src/sky/skyState.ts';
import { ZONE_LATLON, sunEvents } from '../../src/sky/solar.ts';

const LA = ZONE_LATLON.ucla;
const utc = (s: string): number => Date.parse(s);
const NOON = utc('2025-06-21T19:56:00Z');      // solar noon, summer solstice
const MIDNIGHT = utc('2025-06-21T08:00:00Z');  // 1 am PDT
const SUNSET = sunEvents(NOON, LA.lat, LA.lon).sunset!;
const SUNRISE = sunEvents(NOON, LA.lat, LA.lon).sunrise!;

function wx(condition: WeatherCondition, over: Partial<Weather> = {}): Weather {
  return {
    zone: 'ucla', source: 'nws', observedAt: 0, fetchedAt: 0, condition, description: '', cloudCover: 0,
    precipMmH: 0, visibilityM: 16000, tempC: 20, windSpeedMs: 4, windDirDeg: 270, humidity: 0.5, ...over,
  };
}
const at = (t: number, w: Weather | null): SkyState => skyState(t, w, LA.lat, LA.lon);
const lum = (c: { r: number; g: number; b: number }): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const len = (v: { x: number; y: number; z: number }): number => Math.hypot(v.x, v.y, v.z);

function allFinite(o: unknown, path = 's'): void {
  if (typeof o === 'number') { if (!Number.isFinite(o)) throw new Error(`${path} is ${o}`); return; }
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) allFinite(v, `${path}.${k}`);
}

describe('weatherInputs', () => {
  it('null weather and the fallback report mean a clear, lightly breezy sky', () => {
    for (const w of [null, undefined, fallbackWeather('ucla', 5)]) {
      const i = weatherInputs(w);
      expect(i.cloudCover).toBeLessThanOrEqual(0.15);
      expect(i.precipMmH).toBe(0);
      expect(i.fogDensity).toBe(0);
      expect(i.storm).toBe(0);
      expect(Math.hypot(i.windX, i.windZ)).toBeCloseTo(1.5);
      expect(i.windX).toBeGreaterThan(0); // default onshore breeze blows toward the east
    }
  });

  it('tolerates null, NaN and out-of-range fields', () => {
    const i = weatherInputs(wx('rain', {
      cloudCover: NaN, precipMmH: -4, visibilityM: null, windSpeedMs: null, windDirDeg: null, tempC: null, humidity: null,
    }));
    allFinite(i);
    expect(i.cloudCover).toBeGreaterThanOrEqual(0.9);
    expect(i.precipMmH).toBe(2.5);
    const j = weatherInputs(wx('clear', { cloudCover: 7, precipMmH: 1e9, visibilityM: -5, windSpeedMs: 1e6 }));
    allFinite(j);
    expect(j.cloudCover).toBeLessThanOrEqual(1);
    expect(j.precipMmH).toBeLessThanOrEqual(60);
    expect(Math.hypot(j.windX, j.windZ)).toBeLessThanOrEqual(45.001);
    const k = weatherInputs({ ...wx('clear'), condition: 'tornado' as WeatherCondition });
    allFinite(k);
  });

  it('converts the "from" bearing to a velocity toward the opposite side', () => {
    const w = weatherInputs(wx('clear', { windSpeedMs: 10, windDirDeg: 270 })); // from the west -> blows east (+x)
    expect(w.windX).toBeCloseTo(10); expect(w.windZ).toBeCloseTo(0);
    const n = weatherInputs(wx('clear', { windSpeedMs: 10, windDirDeg: 0 }));   // from the north -> blows south (+z)
    expect(n.windX).toBeCloseTo(0); expect(n.windZ).toBeCloseTo(10);
  });

  it('conditions imply minimum cloud / rain, and fog implies low visibility', () => {
    expect(weatherInputs(wx('overcast')).cloudCover).toBeGreaterThanOrEqual(0.9);
    expect(weatherInputs(wx('drizzle')).precipMmH).toBeGreaterThan(0);
    expect(weatherInputs(wx('thunderstorm')).storm).toBe(1);
    expect(weatherInputs(wx('fog')).fogDensity).toBeGreaterThanOrEqual(visibilityToFogDensity(450));
    expect(weatherInputs(wx('clear', { visibilityM: 800 })).fogDensity).toBeCloseTo(visibilityToFogDensity(800));
    expect(weatherInputs(wx('fog', { visibilityM: 5 })).fogDensity).toBe(visibilityToFogDensity(110)); // playability floor
    expect(weatherInputs(wx('rain', { precipMmH: 12 })).fogDensity).toBeGreaterThan(weatherInputs(wx('rain', { precipMmH: 2 })).fogDensity);
  });
});

describe('skyState', () => {
  it('clear summer noon: high sun in the south, bright white light, blue sky, no stars', () => {
    const s = at(NOON, wx('clear'));
    allFinite(s);
    expect(s.sunElevationDeg).toBeGreaterThan(79);
    expect(s.sunDir.y).toBeGreaterThan(0.98);
    expect(s.sunDir.z).toBeGreaterThan(0);          // south is +z
    expect(len(s.sunDir)).toBeCloseTo(1);
    expect(len(s.lightDir)).toBeCloseTo(1);
    expect(s.sunIntensity).toBeGreaterThan(1.9);
    expect(s.sunColor.r).toBeGreaterThan(0.95);
    expect(s.sunColor.b).toBeGreaterThan(0.8);
    expect(s.zenithColor.b).toBeGreaterThan(s.zenithColor.r * 4);
    expect(s.starVisibility).toBe(0);
    expect(s.daylight).toBe(1);
    expect(s.twilight).toBe(0);
    expect(s.rainIntensity).toBe(0);
    expect(s.wetness).toBe(0);
    expect(s.lightning).toBe(0);
    expect(s.exposure).toBeCloseTo(1);
    expect(s.fogDensity).toBeCloseTo(1.73 / 1700);
    expect(s.fogAmount).toBe(0);
  });

  it('sun direction follows the compass: east in the morning, west in the evening', () => {
    const am = at(SUNRISE + 3600000, wx('clear'));
    const pm = at(SUNSET - 3600000, wx('clear'));
    expect(am.sunDir.x).toBeGreaterThan(0.5);
    expect(pm.sunDir.x).toBeLessThan(-0.5);
    expect(am.sunDir.z).toBeLessThan(0); // summer: rises north of east
  });

  it('sunset: warm, dim sun; twilight peaks; light direction stays above the horizon', () => {
    const s = at(SUNSET, wx('clear'));
    allFinite(s);
    expect(s.twilight).toBeGreaterThan(0.7);
    expect(s.sunColor.r).toBeGreaterThan(s.sunColor.g * 1.8);
    expect(s.sunColor.g).toBeGreaterThan(s.sunColor.b * 2);
    expect(s.sunIntensity).toBeLessThan(0.5);
    expect(s.sunIntensity).toBeGreaterThan(0);
    expect(s.lightDir.y).toBeGreaterThanOrEqual(0.119);
    expect(s.sunGlow).toBeGreaterThan(0.6);
    expect(lum(s.zenithColor)).toBeLessThan(lum(at(NOON, wx('clear')).zenithColor));
  });

  it('dawn and sunset mirror each other', () => {
    const a = at(SUNRISE, wx('clear')), b = at(SUNSET, wx('clear'));
    expect(a.twilight).toBeCloseTo(b.twilight, 2);
    expect(a.sunIntensity).toBeCloseTo(b.sunIntensity, 2);
    expect(a.sunDir.x).toBeGreaterThan(0);
    expect(b.sunDir.x).toBeLessThan(0);
  });

  it('night: stars out, dark sky, dim blue moon-or-nothing light, still some ambient', () => {
    const s = at(MIDNIGHT, wx('clear'));
    allFinite(s);
    expect(s.sunElevationDeg).toBeLessThan(-25);
    expect(s.daylight).toBe(0);
    expect(s.starVisibility).toBe(1);
    expect(lum(s.zenithColor)).toBeLessThan(0.02);
    expect(s.sunIntensity).toBeLessThanOrEqual(0.3);
    expect(s.sunColor.b).toBeGreaterThan(s.sunColor.r);
    expect(s.ambientIntensity).toBeGreaterThan(0.3);
    expect(s.ambientIntensity).toBeLessThan(0.8);
    expect(s.lightDir.y).toBeGreaterThan(0.1);
    expect(s.exposure).toBeGreaterThan(1);
    // Cloud hides the stars.
    expect(at(MIDNIGHT, wx('overcast')).starVisibility).toBeLessThan(0.02);
    expect(at(MIDNIGHT, wx('fog')).starVisibility).toBeLessThan(0.3);
  });

  it('moonlight scales with the phase', () => {
    const full = at(utc('2024-01-26T08:00:00Z'), wx('clear'));   // midnight PST just after full moon
    const newm = at(utc('2024-01-11T08:00:00Z'), wx('clear'));   // midnight PST at new moon
    expect(full.sunIntensity).toBeGreaterThan(0.2);
    expect(newm.sunIntensity).toBeLessThan(0.02);
    expect(full.moonDir.y).toBeGreaterThan(0.8);
    expect(full.lightDir.x).toBeCloseTo(full.moonDir.x, 5);
  });

  it('light intensity is continuous through dusk (no pop at the sun/moon hand-over)', () => {
    let prev = at(SUNSET - 3 * 3600000, wx('clear'));
    for (let t = SUNSET - 3 * 3600000; t < SUNSET + 3 * 3600000; t += 60000) {
      const s = at(t, wx('clear'));
      expect(Math.abs(s.sunIntensity - prev.sunIntensity)).toBeLessThan(0.09); // per minute of real time
      expect(Math.abs(s.ambientIntensity - prev.ambientIntensity)).toBeLessThan(0.03);
      expect(Math.abs(lum(s.fogColor) - lum(prev.fogColor))).toBeLessThan(0.03);
      // Direction may only jump while the light is (nearly) off.
      const jump = Math.hypot(s.lightDir.x - prev.lightDir.x, s.lightDir.y - prev.lightDir.y, s.lightDir.z - prev.lightDir.z);
      if (jump > 0.05) expect(Math.max(s.sunIntensity, prev.sunIntensity)).toBeLessThan(0.02);
      prev = s;
    }
  });

  it('overcast: flat grey light instead of sun, grey fog, sun disc hidden', () => {
    const clear = at(NOON, wx('clear')), oc = at(NOON, wx('overcast', { cloudCover: 1 }));
    expect(oc.sunIntensity).toBeLessThan(clear.sunIntensity * 0.15);
    expect(oc.ambientIntensity).toBeGreaterThan(clear.ambientIntensity);
    expect(oc.sunDisc).toBeLessThan(0.02);
    expect(oc.cloudDarkness).toBeGreaterThan(clear.cloudDarkness);
    const sat = (c: { r: number; g: number; b: number }): number => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / Math.max(c.r, c.g, c.b);
    expect(sat(oc.fogColor)).toBeLessThan(sat(clear.fogColor));
    expect(sat(oc.fogColor)).toBeLessThan(0.12);
    // Total light is lower than a sunny day but still clearly daytime.
    const total = (s: SkyState): number => s.sunIntensity + s.ambientIntensity;
    expect(total(oc)).toBeLessThan(total(clear));
    expect(total(oc)).toBeGreaterThan(1);
  });

  it('cloud cover monotonically dims the sun and hides the stars', () => {
    let prevSun = Infinity, prevStars = Infinity;
    for (let c = 0; c <= 1.0001; c += 0.05) {
      const day = at(NOON, wx('cloudy', { cloudCover: c }));
      const night = at(MIDNIGHT, wx('cloudy', { cloudCover: c }));
      expect(day.sunIntensity).toBeLessThanOrEqual(prevSun + 1e-12);
      expect(night.starVisibility).toBeLessThanOrEqual(prevStars + 1e-12);
      prevSun = day.sunIntensity; prevStars = night.starVisibility;
    }
  });

  it('rain: intensity, wetness target and darker clouds scale with the rate', () => {
    const dz = at(NOON, wx('drizzle')), rn = at(NOON, wx('rain', { precipMmH: 4 })), hv = at(NOON, wx('rain', { precipMmH: 25 }));
    expect(dz.rainIntensity).toBeGreaterThan(0.1);
    expect(dz.rainIntensity).toBeLessThan(0.3);
    expect(rn.rainIntensity).toBeGreaterThan(dz.rainIntensity);
    expect(hv.rainIntensity).toBe(1);
    expect(hv.wetness).toBe(1);
    expect(dz.wetness).toBeGreaterThan(0.3);
    expect(hv.cloudDarkness).toBeGreaterThan(rn.cloudDarkness);
    expect(lum(hv.fogColor)).toBeLessThan(lum(dz.fogColor));
    expect(hv.fogDensity).toBeGreaterThan(dz.fogDensity);
    expect(rainIntensityFor(0)).toBe(0);
    expect(rainIntensityFor(-1)).toBe(0);
  });

  it('marine-layer fog: dense pale fog from the condition or from low visibility alone', () => {
    const clear = at(NOON, wx('clear'));
    const fog = at(NOON, wx('fog', { visibilityM: null }));
    const lowVis = at(NOON, wx('cloudy', { cloudCover: 0.5, visibilityM: 300 }));
    for (const s of [fog, lowVis]) {
      expect(s.fogDensity).toBeGreaterThan(clear.fogDensity * 3);
      expect(s.fogAmount).toBeGreaterThan(0.5);
      expect(lum(s.fogColor)).toBeGreaterThan(0.45);
      expect(s.sunIntensity).toBeLessThan(clear.sunIntensity * 0.6);
    }
    expect(lowVis.fogDensity).toBeCloseTo(1.73 / 300);
    // The clear-day floor follows the draw distance option.
    expect(skyState(NOON, wx('clear'), LA.lat, LA.lon, { clearVisibilityM: 900 }).fogDensity).toBeCloseTo(1.73 / 900);
  });

  it('wind vector, speed and strength', () => {
    const s = at(NOON, wx('clear', { windSpeedMs: 7, windDirDeg: 180 })); // from the south -> blows north (-z)
    expect(s.wind.x).toBeCloseTo(0); expect(s.wind.z).toBeCloseTo(-7);
    expect(s.windSpeed).toBeCloseTo(7);
    expect(s.windStrength).toBeCloseTo(0.5);
    expect(at(NOON, wx('clear', { windSpeedMs: 40 })).windStrength).toBe(1);
  });

  it('thunderstorms flash, deterministically; other weather never does', () => {
    let flashes = 0, max = 0;
    for (let t = 0; t < 120000; t += 20) {
      const f = lightningFlash(NOON + t);
      expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThanOrEqual(1);
      if (f > 0) flashes++;
      max = Math.max(max, f);
      expect(at(NOON + t, wx('rain')).lightning).toBe(0);
    }
    expect(max).toBeGreaterThan(0.8);
    expect(flashes).toBeGreaterThan(20);
    expect(flashes).toBeLessThan(6000 * 0.12); // dark most of the time
    expect(lightningFlash(NOON + 1234)).toBe(lightningFlash(NOON + 1234));
    const lit = [...Array(6000).keys()].map((i) => at(NOON + i * 20, wx('thunderstorm')).lightning);
    expect(Math.max(...lit)).toBeGreaterThan(0.8);
  });

  it('null weather equals the fallback report; Rose Bowl differs only slightly', () => {
    const a = at(NOON, null), b = at(NOON, fallbackWeather('ucla', NOON));
    expect(a).toEqual(b);
    expect(a.sunIntensity).toBeGreaterThan(1.9);
    const rb = skyState(NOON, null, ZONE_LATLON.rosebowl.lat, ZONE_LATLON.rosebowl.lon);
    expect(Math.abs(rb.sunElevationDeg - a.sunElevationDeg)).toBeLessThan(0.3);
    expect(rb.sunAzimuthDeg).not.toBe(a.sunAzimuthDeg);
  });

  it('every condition at every hour gives finite, in-range output', () => {
    const conds: WeatherCondition[] = ['clear', 'partly-cloudy', 'cloudy', 'overcast', 'fog', 'drizzle', 'rain', 'thunderstorm'];
    for (const c of conds) {
      for (let h = 0; h < 24; h++) {
        const s = at(utc('2025-11-30T00:30:00Z') + h * 3600000, wx(c, { cloudCover: 0.5 }));
        allFinite(s);
        for (const k of ['daylight', 'twilight', 'cloudCover', 'cloudDarkness', 'starVisibility', 'fogAmount', 'rainIntensity', 'windStrength', 'wetness', 'sunDisc', 'sunGlow'] as const) {
          expect(s[k]).toBeGreaterThanOrEqual(0);
          expect(s[k]).toBeLessThanOrEqual(1);
        }
        for (const col of [s.sunColor, s.fogColor, s.zenithColor, s.horizonColor, s.ambientSkyColor, s.ambientGroundColor, s.cloudLitColor, s.cloudShadeColor]) {
          expect(Math.min(col.r, col.g, col.b)).toBeGreaterThanOrEqual(0);
          expect(Math.max(col.r, col.g, col.b)).toBeLessThanOrEqual(1.2);
        }
        expect(s.sunIntensity).toBeGreaterThanOrEqual(0);
        expect(s.ambientIntensity).toBeGreaterThan(0.2);
        expect(len(s.lightDir)).toBeCloseTo(1);
        expect(s.fogDensity).toBeGreaterThan(0);
        expect(s.fogDensity).toBeLessThanOrEqual(1.73 / 110 + 1e-9);
      }
    }
  });
});

describe('SkyController', () => {
  it('the first update snaps to the current weather (no fade-in from clear)', () => {
    const c = new SkyController({ zone: 'ucla' });
    c.setWeather(wx('rain', { precipMmH: 6, cloudCover: 1 }));
    const s = c.update(0.016, NOON);
    expect(s.cloudCover).toBe(1);
    expect(s.precipMmH).toBe(6);
    expect(s.wetness).toBeCloseTo(skyState(NOON, wx('rain', { precipMmH: 6, cloudCover: 1 }), LA.lat, LA.lon).wetness);
    expect(s.timeMs).toBe(NOON);
  });

  it('a weather refresh blends in monotonically without popping or overshooting', () => {
    const c = new SkyController({ blendSeconds: 10 });
    c.setWeather(wx('clear'));
    const before = { ...c.update(1 / 60, NOON) };
    c.setWeather(wx('rain', { precipMmH: 8, cloudCover: 1, visibilityM: 2000, windSpeedMs: 12, windDirDeg: 90 }));
    const target = skyState(NOON, wx('rain', { precipMmH: 8, cloudCover: 1, visibilityM: 2000, windSpeedMs: 12, windDirDeg: 90 }), LA.lat, LA.lon);
    let prev = before;
    let t = NOON;
    for (let i = 0; i < 60 * 90; i++) {
      t += 1000 / 60;
      const s = c.update(1 / 60, t);
      if (i === 0) {
        // One frame after the refresh almost nothing has changed.
        expect(Math.abs(s.cloudCover - before.cloudCover)).toBeLessThan(0.01);
        expect(Math.abs(s.sunIntensity - before.sunIntensity)).toBeLessThan(0.03);
        expect(Math.abs(s.fogDensity - before.fogDensity)).toBeLessThan(1e-5);
        expect(s.rainIntensity).toBeLessThan(0.2);
      }
      expect(s.cloudCover).toBeGreaterThanOrEqual(prev.cloudCover);
      expect(s.cloudCover).toBeLessThanOrEqual(1);
      expect(s.precipMmH).toBeGreaterThanOrEqual(prev.precipMmH);
      expect(s.precipMmH).toBeLessThanOrEqual(8);
      expect(s.fogDensity).toBeGreaterThanOrEqual(prev.fogDensity);
      expect(s.fogDensity).toBeLessThanOrEqual(target.fogDensity + 1e-12);
      expect(s.sunIntensity).toBeLessThanOrEqual(prev.sunIntensity + 1e-9);
      expect(s.wetness).toBeGreaterThanOrEqual(prev.wetness);
      expect(s.wind.x).toBeLessThanOrEqual(prev.wind.x + 1e-9); // 4 m/s east -> 12 m/s west
      prev = { ...s, wind: { ...s.wind } };
    }
    expect(prev.cloudCover).toBeCloseTo(1, 2);
    expect(prev.precipMmH).toBeCloseTo(8, 1);
    expect(prev.fogDensity).toBeCloseTo(target.fogDensity, 5);
    expect(prev.wind.x).toBeCloseTo(-12, 1);
    expect(prev.wetness).toBeGreaterThan(0.9);   // rain only starts once the deck has built (a few s)
    // Half-way point is reached on the order of the blend time, not instantly.
    const c2 = new SkyController({ blendSeconds: 10 });
    c2.setWeather(wx('clear')); c2.update(0.1, NOON);
    c2.setWeather(wx('overcast', { cloudCover: 1 }));
    for (let i = 0; i < 20; i++) c2.update(0.1, NOON);          // 2 s
    expect(c2.state.cloudCover).toBeLessThan(0.25);
    for (let i = 0; i < 300; i++) c2.update(0.1, NOON);         // +30 s
    expect(c2.state.cloudCover).toBeGreaterThan(0.9);
  });

  it('blending is frame-rate independent', () => {
    const run = (fps: number): number => {
      const c = new SkyController();
      c.setWeather(wx('clear')); c.update(1 / fps, NOON);
      c.setWeather(wx('overcast', { cloudCover: 1 }));
      for (let i = 0; i < fps * 5; i++) c.update(1 / fps, NOON);
      return c.state.cloudCover;
    };
    expect(run(30)).toBeCloseTo(run(120), 6);
  });

  it('wetness soaks in while it rains and dries slowly (minutes) afterwards', () => {
    const c = new SkyController();
    c.setWeather(wx('clear')); c.update(1, NOON);
    expect(c.state.wetness).toBe(0);
    c.setWeather(wx('rain', { precipMmH: 5, cloudCover: 1 }));
    let t = NOON, prev = 0;
    for (let i = 0; i < 180; i++) { t += 1000; const w = c.update(1, t).wetness; expect(w).toBeGreaterThanOrEqual(prev); prev = w; }
    expect(prev).toBeGreaterThan(0.9);
    const peak = prev;
    c.setWeather(wx('partly-cloudy', { cloudCover: 0.3 }));
    for (let i = 0; i < 60; i++) { t += 1000; const w = c.update(1, t).wetness; expect(w).toBeLessThanOrEqual(prev + 1e-12); prev = w; }
    expect(c.state.rainIntensity).toBeLessThan(0.1);   // rain has stopped...
    expect(prev).toBeGreaterThan(peak * 0.6);          // ...but the ground is still wet a minute later
    for (let i = 0; i < 40 * 60; i++) { t += 1000; const w = c.update(1, t).wetness; expect(w).toBeLessThanOrEqual(prev + 1e-12); prev = w; }
    expect(prev).toBeLessThan(0.02);                   // dry after 40 minutes
    expect(prev).toBeGreaterThanOrEqual(0);
  });

  it('follows the real clock; zero / negative / huge dt are safe', () => {
    const c = new SkyController();
    const a = c.update(0.016, NOON).sunElevationDeg;
    const b = c.update(0.016, NOON + 6 * 3600000).sunElevationDeg;
    expect(b).toBeLessThan(a - 40);
    c.setWeather(wx('clear')); c.update(0.016, NOON);      // first report snaps; the next one blends
    c.setWeather(wx('overcast', { cloudCover: 1 }));
    for (const dt of [0, -1, NaN, Infinity]) { allFinite(c.update(dt, NOON)); }
    expect(c.state.cloudCover).toBeLessThan(0.2);          // none of those advanced the blend
    allFinite(c.update(1e6, NOON));
    expect(c.state.cloudCover).toBeCloseTo(1);
  });

  it('test override pins time and weather, and clearing it returns to the real ones', () => {
    const c = new SkyController();
    c.setWeather(wx('clear'));
    c.update(0.016, NOON);
    c.setTestOverride({ timeMs: MIDNIGHT, weather: wx('fog') });
    const s = c.update(0.016, NOON);
    expect(s.timeMs).toBe(MIDNIGHT);
    expect(s.daylight).toBe(0);
    expect(s.fogAmount).toBeGreaterThan(0.5);
    expect(c.getWeather()?.condition).toBe('fog');
    c.setWeather(wx('rain'));                 // real reports keep arriving but do not show while pinned
    expect(c.update(0.016, NOON).rainIntensity).toBe(0);
    c.setTestOverride(null);
    const r = c.update(0.016, NOON);
    expect(r.timeMs).toBe(NOON);
    expect(r.rainIntensity).toBeGreaterThan(0.3);
    expect(c.getWeather()?.condition).toBe('rain');
  });

  it('setZone moves the observer', () => {
    const c = new SkyController({ zone: 'ucla' });
    const a = c.update(0.016, SUNSET).sunElevationDeg;
    c.setZone('rosebowl');
    const b = c.update(0.016, SUNSET).sunElevationDeg;
    expect(b).toBeLessThan(a);               // further east: the sun is already lower
    expect(a - b).toBeLessThan(0.5);
  });
});

describe('quality presets', () => {
  it('phone draws no rain in light drizzle but does in real rain; desktop draws the most', () => {
    const drizzle = rainIntensityFor(0.4), rain = rainIntensityFor(4);
    expect(rainStreakCount('phone', drizzle)).toBe(0);
    expect(rainStreakCount('laptop', drizzle)).toBeGreaterThan(0);
    expect(rainStreakCount('phone', rain)).toBeGreaterThan(0);
    expect(rainStreakCount('desktop', rain)).toBeGreaterThan(rainStreakCount('laptop', rain));
    expect(rainStreakCount('laptop', rain)).toBeGreaterThan(rainStreakCount('phone', rain));
    for (const p of ['phone', 'laptop', 'desktop'] as const) {
      expect(rainStreakCount(p, 0)).toBe(0);
      expect(rainStreakCount(p, NaN)).toBe(0);
      expect(rainStreakCount(p, 5)).toBe(SKY_QUALITY[p].rainMaxStreaks);
      expect(rainStreakCount(p, 1)).toBeLessThanOrEqual(SKY_QUALITY[p].rainMaxStreaks);
    }
  });
  it('shadow cascades: off on phone, 1 on laptop, 2 on desktop', () => {
    expect(SKY_QUALITY.phone.shadowCascades).toBe(0);
    expect(SKY_QUALITY.laptop.shadowCascades).toBe(1);
    expect(SKY_QUALITY.desktop.shadowCascades).toBe(2);
    for (const p of ['phone', 'laptop', 'desktop'] as const) {
      expect(SKY_QUALITY[p].shadowRadii.length).toBe(SKY_QUALITY[p].shadowCascades);
    }
  });
});

describe('computeShadowFit', () => {
  const L = (() => { const v = [0.4, 0.7, 0.5]; const l = Math.hypot(...v); return v.map((x) => x / l); })();
  it('keeps the focus inside the frustum and the light on the sun side', () => {
    const f = computeShadowFit(createShadowFit(), L[0], L[1], L[2], 120, 30, -340, 48, 1536);
    expect(Math.hypot(f.cx - 120, f.cy - 30, f.cz + 340)).toBeLessThan(f.texel * 1.5);
    const d = [f.px - f.cx, f.py - f.cy, f.pz - f.cz];
    const dist = Math.hypot(...d);
    expect(d[0] / dist).toBeCloseTo(L[0]); expect(d[1] / dist).toBeCloseTo(L[1]); expect(d[2] / dist).toBeCloseTo(L[2]);
    expect(f.far).toBeGreaterThan(dist + 48);
    expect(f.texel).toBeCloseTo(96 / 1536);
  });
  it('snaps to whole texels in light space (no shimmer while walking)', () => {
    const a = computeShadowFit(createShadowFit(), L[0], L[1], L[2], 10, 0, 10, 48, 1536);
    // Light-space right / up axes, as three's lookAt builds them.
    const rl = Math.hypot(L[2], L[0]);
    const right = [L[2] / rl, 0, -L[0] / rl];
    const up = [L[1] * right[2], L[2] * right[0] - L[0] * right[2], -L[1] * right[0]];
    for (let i = 1; i <= 200; i++) {
      const b = computeShadowFit(createShadowFit(), L[0], L[1], L[2], 10 + i * 0.0137, 0.2 * Math.sin(i), 10 - i * 0.0091, 48, 1536);
      const dx = b.cx - a.cx, dy = b.cy - a.cy, dz = b.cz - a.cz;
      const du = (dx * right[0] + dz * right[2]) / a.texel;
      const dv = (dx * up[0] + dy * up[1] + dz * up[2]) / a.texel;
      expect(Math.abs(du - Math.round(du))).toBeLessThan(1e-6);
      expect(Math.abs(dv - Math.round(dv))).toBeLessThan(1e-6);
    }
  });
  it('survives a vertical light', () => {
    const f = computeShadowFit(createShadowFit(), 0, 1, 0, 5, 0, 5, 30, 1024);
    for (const v of Object.values(f)) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('makeCloudNoise', () => {
  it('fills the byte range and tiles seamlessly', () => {
    const n = 64;
    const d = makeCloudNoise(n, 7);
    expect(d.length).toBe(n * n);
    let lo = 255, hi = 0, wrap = 0, inner = 0;
    for (const v of d) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(lo).toBe(0); expect(hi).toBe(255);
    for (let y = 0; y < n; y++) {
      wrap += Math.abs(d[y * n] - d[y * n + n - 1]);            // across the seam
      inner += Math.abs(d[y * n + 31] - d[y * n + 32]);         // inside
    }
    expect(wrap).toBeLessThan(inner * 2.5 + n * 4);
    expect(makeCloudNoise(n, 7)).toEqual(d);                    // deterministic
  });
});
