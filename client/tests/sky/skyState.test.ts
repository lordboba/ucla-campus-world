import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';
import { makeCloudNoise } from '../../src/sky/noise.ts';
import { SKY_QUALITY, rainStreakCount } from '../../src/sky/quality.ts';
import { computeShadowFit, createShadowFit } from '../../src/sky/shadowFit.ts';
import {
  SkyController, fallbackWeather, lightningFlash, rainIntensityFor, skyState, visibilityToFogDensity, weatherInputs,
  type SkyState,
} from '../../src/sky/skyState.ts';
import { SkySystem } from '../../src/sky/skySystem.ts';
import { ZONE_LATLON, sunEvents } from '../../src/sky/solar.ts';

const LA = ZONE_LATLON.ucla;
const utc = (s: string): number => Date.parse(s);
const DAY = 86400000;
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
const snapshot = (s: SkyState): string => JSON.stringify(s);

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

  it('converts the "from" bearing to a velocity toward the opposite side; strength saturates', () => {
    const w = weatherInputs(wx('clear', { windSpeedMs: 10, windDirDeg: 270 })); // from the west -> blows east (+x)
    expect(w.windX).toBeCloseTo(10); expect(w.windZ).toBeCloseTo(0);
    const n = weatherInputs(wx('clear', { windSpeedMs: 10, windDirDeg: 0 }));   // from the north -> blows south (+z)
    expect(n.windX).toBeCloseTo(0); expect(n.windZ).toBeCloseTo(10);
    const s = at(NOON, wx('clear', { windSpeedMs: 7, windDirDeg: 180 }));      // from the south -> blows north (-z)
    expect(s.wind.x).toBeCloseTo(0); expect(s.wind.z).toBeCloseTo(-7);
    expect(s.windSpeed).toBeCloseTo(7);
    expect(s.windStrength).toBeCloseTo(0.5);
    expect(at(NOON, wx('clear', { windSpeedMs: 40 })).windStrength).toBe(1);
  });

  it('conditions imply minimum cloud / rain, and fog implies low visibility', () => {
    expect(weatherInputs(wx('overcast')).cloudCover).toBeGreaterThanOrEqual(0.9);
    expect(weatherInputs(wx('drizzle')).precipMmH).toBeGreaterThan(0);
    expect(weatherInputs(wx('thunderstorm')).storm).toBe(1);
    expect(weatherInputs(wx('fog')).fogDensity).toBeGreaterThanOrEqual(visibilityToFogDensity(450));
    expect(weatherInputs(wx('clear', { visibilityM: 800 })).fogDensity).toBeCloseTo(visibilityToFogDensity(800));
    expect(weatherInputs(wx('fog', { visibilityM: 5 })).fogDensity).toBe(visibilityToFogDensity(110)); // playability floor
    expect(weatherInputs(wx('rain', { precipMmH: 12 })).fogDensity).toBeGreaterThan(weatherInputs(wx('rain', { precipMmH: 2 })).fogDensity);
    // Rain with unusable fields still means a full deck and a default rate.
    const r = weatherInputs(wx('rain', { cloudCover: NaN, precipMmH: -4, visibilityM: null, windSpeedMs: null, windDirDeg: null }));
    expect(r.cloudCover).toBeGreaterThanOrEqual(0.9);
    expect(r.precipMmH).toBe(2.5);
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

  it('sunset: warm, dim sun, twilight peaks, light stays above the horizon; dawn mirrors it from the east', () => {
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
    const dawn = at(SUNRISE, wx('clear'));
    expect(dawn.twilight).toBeCloseTo(s.twilight, 2);
    expect(dawn.sunIntensity).toBeCloseTo(s.sunIntensity, 2);
    const am = at(SUNRISE + 3600000, wx('clear')), pm = at(SUNSET - 3600000, wx('clear'));
    expect(am.sunDir.x).toBeGreaterThan(0.5);
    expect(pm.sunDir.x).toBeLessThan(-0.5);
    expect(am.sunDir.z).toBeLessThan(0); // summer: rises north of east
  });

  it('night: stars out, dark sky, dim moonlight scaled by phase, still some ambient; cloud hides the stars', () => {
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
    expect(at(MIDNIGHT, wx('overcast')).starVisibility).toBeLessThan(0.02);
    expect(at(MIDNIGHT, wx('fog')).starVisibility).toBeLessThan(0.3);
    const full = at(utc('2024-01-26T08:00:00Z'), wx('clear'));   // midnight PST just after full moon
    const newm = at(utc('2024-01-11T08:00:00Z'), wx('clear'));   // midnight PST at new moon
    expect(full.sunIntensity).toBeGreaterThan(0.2);
    expect(newm.sunIntensity).toBeLessThan(0.02);
    expect(full.moonDir.y).toBeGreaterThan(0.8);
    expect(full.lightDir.x).toBeCloseTo(full.moonDir.x, 5);
  });

  it('overcast: flat grey light instead of sun; cloud cover monotonically dims the sun and hides the stars', () => {
    const clear = at(NOON, wx('clear')), oc = at(NOON, wx('overcast', { cloudCover: 1 }));
    expect(oc.sunIntensity).toBeLessThan(clear.sunIntensity * 0.15);
    expect(oc.ambientIntensity).toBeGreaterThan(clear.ambientIntensity);
    expect(oc.sunDisc).toBeLessThan(0.02);
    expect(oc.cloudDarkness).toBeGreaterThan(clear.cloudDarkness);
    const sat = (c: { r: number; g: number; b: number }): number => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / Math.max(c.r, c.g, c.b);
    expect(sat(oc.fogColor)).toBeLessThan(sat(clear.fogColor));
    expect(sat(oc.fogColor)).toBeLessThan(0.12);
    const total = (s: SkyState): number => s.sunIntensity + s.ambientIntensity;
    expect(total(oc)).toBeLessThan(total(clear));
    expect(total(oc)).toBeGreaterThan(1);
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
    expect(dz.precipMmH).toBeCloseTo(0.4, 9);
    expect(rn.rainIntensity).toBeGreaterThan(dz.rainIntensity);
    expect(hv.rainIntensity).toBe(1);
    expect(hv.wetness).toBe(1);
    expect(dz.wetness).toBeGreaterThan(0.3);
    expect(hv.cloudDarkness).toBeGreaterThan(rn.cloudDarkness);
    expect(lum(hv.fogColor)).toBeLessThan(lum(dz.fogColor));
    expect(hv.fogDensity).toBeGreaterThan(dz.fogDensity);
    expect(rainIntensityFor(0)).toBe(0);
    expect(rainIntensityFor(-1)).toBe(0);
    // Regression: a malformed "clear but raining" report shows no rain.
    expect(at(NOON, wx('clear', { precipMmH: 9 })).rainIntensity).toBe(0);
  });

  it('marine-layer fog from the condition or low visibility; the clear-day floor follows the draw distance', () => {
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
    expect(skyState(NOON, wx('clear'), LA.lat, LA.lon, { clearVisibilityM: 900 }).fogDensity).toBeCloseTo(1.73 / 900);
    expect(skyState(NOON, wx('fog'), LA.lat, LA.lon, { clearVisibilityM: 60 }).fogDensity).toBeCloseTo(1.73 / 60, 6);
    // A zero / negative / NaN / infinite draw distance falls back to the default instead of infinite fog.
    const ref = at(NOON, null);
    for (const d of [0, -100, NaN, Infinity]) {
      expect(skyState(NOON, null, LA.lat, LA.lon, { clearVisibilityM: d }).fogDensity).toBeCloseTo(ref.fogDensity, 9);
    }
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

  it('is pure; null weather equals the fallback report; Rose Bowl differs only slightly', () => {
    const a = at(NOON, null), b = at(NOON, fallbackWeather('ucla', NOON));
    expect(a).toEqual(b);
    expect(a.sunIntensity).toBeGreaterThan(1.9);
    const rb = skyState(NOON, null, ZONE_LATLON.rosebowl.lat, ZONE_LATLON.rosebowl.lon);
    expect(Math.abs(rb.sunElevationDeg - a.sunElevationDeg)).toBeLessThan(0.3);
    expect(rb.sunAzimuthDeg).not.toBe(a.sunAzimuthDeg);
    const r = snapshot(at(NOON, wx('rain', { precipMmH: 4 })));
    skyState(MIDNIGHT, wx('fog'), 60, 10);
    expect(snapshot(at(NOON, wx('rain', { precipMmH: 4 })))).toBe(r);
  });

  it('every condition at every hour, and garbage reports, give finite in-range output', () => {
    const conds: WeatherCondition[] = ['clear', 'partly-cloudy', 'cloudy', 'overcast', 'fog', 'drizzle', 'rain', 'thunderstorm'];
    const inputs: [number, Weather][] = [];
    for (const c of conds) for (let h = 0; h < 24; h++) inputs.push([utc('2025-11-30T00:30:00Z') + h * 3600000, wx(c, { cloudCover: 0.5 })]);
    const bad: unknown[] = [
      {}, { condition: 'tornado' }, { condition: null, cloudCover: 'lots', precipMmH: -5 },
      wx('rain', { precipMmH: Infinity, cloudCover: -3, visibilityM: -1, windSpeedMs: -9, windDirDeg: 1e9, tempC: null, humidity: null }),
      wx('fog', { visibilityM: 0, windSpeedMs: 1e9, windDirDeg: NaN }),
      wx('thunderstorm', { precipMmH: 1e9, cloudCover: 1e9, visibilityM: 1e-9 }),
    ];
    for (const w of bad) { allFinite(weatherInputs(w as Weather)); inputs.push([NOON, w as Weather], [MIDNIGHT, w as Weather]); }
    for (const [t, w] of inputs) {
      const s = at(t, w);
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
      expect(s.fogDensity).toBeLessThanOrEqual(1.73 / 110 + 1e-9);   // never thicker than 110 m visibility
      expect(s.windSpeed).toBeLessThanOrEqual(45);
      expect(s.precipMmH).toBeLessThanOrEqual(60);
    }
  });

  it('a whole day and night at one-minute steps has no pops in any lighting channel', () => {
    for (const w of [wx('clear'), wx('overcast', { cloudCover: 1 }), wx('fog', { visibilityM: 300 })]) {
      let prev = at(NOON, w);
      for (let t = NOON + 60000; t <= NOON + DAY; t += 60000) {
        const s = at(t, w);
        expect(Math.abs(s.sunIntensity - prev.sunIntensity)).toBeLessThan(0.09);   // sunrise ramp peaks ~0.075/min
        expect(Math.abs(s.ambientIntensity - prev.ambientIntensity)).toBeLessThan(0.03);
        for (const k of ['zenithColor', 'horizonColor', 'fogColor', 'ambientSkyColor', 'cloudLitColor'] as const) {
          expect(Math.abs(s[k].r - prev[k].r) + Math.abs(s[k].g - prev[k].g) + Math.abs(s[k].b - prev[k].b)).toBeLessThan(0.05);
        }
        expect(Math.abs(s.starVisibility - prev.starVisibility)).toBeLessThan(0.05);
        // The light may only swing direction while it is (almost) off (sun/moon hand-over).
        const dot = s.lightDir.x * prev.lightDir.x + s.lightDir.y * prev.lightDir.y + s.lightDir.z * prev.lightDir.z;
        if (dot < 0.995) expect(Math.max(s.sunIntensity, prev.sunIntensity)).toBeLessThan(0.02);
        expect(s.lightDir.y).toBeGreaterThan(0.1);
        prev = s;
      }
    }
  });
});

describe('SkyController', () => {
  it('the first real report snaps (sky and wet ground are right on join); later ones blend', () => {
    const c = new SkyController();
    c.update(0.016, NOON); c.update(0.016, NOON);              // a couple of frames before the server answers
    expect(c.state.rainIntensity).toBe(0);
    c.setWeather(wx('rain', { precipMmH: 6, cloudCover: 1 }));
    const s = c.update(0.016, NOON);
    expect(s.cloudCover).toBe(1);
    expect(s.precipMmH).toBe(6);
    expect(s.wetness).toBe(1);
    expect(s.timeMs).toBe(NOON);
    c.setWeather(wx('clear'));
    expect(c.update(0.016, NOON).cloudCover).toBeGreaterThan(0.99);   // this one eases
    c.setWeather(null);
    allFinite(c.update(0.016, NOON));
  });

  it('a weather refresh blends in monotonically, frame-rate independently, without popping or overshooting', () => {
    const c = new SkyController({ blendSeconds: 10 });
    c.setWeather(wx('clear'));
    const before = { ...c.update(1 / 60, NOON) };
    c.setWeather(wx('rain', { precipMmH: 8, cloudCover: 1, visibilityM: 2000, windSpeedMs: 12, windDirDeg: 90 }));
    const target = at(NOON, wx('rain', { precipMmH: 8, cloudCover: 1, visibilityM: 2000, windSpeedMs: 12, windDirDeg: 90 }));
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
    const run = (fps: number): number => {
      const k = new SkyController();
      k.setWeather(wx('clear')); k.update(1 / fps, NOON);
      k.setWeather(wx('overcast', { cloudCover: 1 }));
      for (let i = 0; i < fps * 5; i++) k.update(1 / fps, NOON);
      return k.state.cloudCover;
    };
    expect(run(30)).toBeCloseTo(run(120), 6);
  });

  it('clear -> downpour: no rain falls from a still-blue sky, and nothing jumps within a frame', () => {
    const c = new SkyController({ blendSeconds: 10 });
    c.setWeather(wx('clear')); c.update(1 / 60, NOON);
    c.setWeather(wx('thunderstorm', { precipMmH: 25, cloudCover: 1 }));
    let prevRain = 0, t = NOON, sawRain = false;
    for (let i = 0; i < 60 * 120; i++) {
      t += 1000 / 60;
      const s = c.update(1 / 60, t);
      if (s.cloudCover < 0.35) expect(s.rainIntensity).toBe(0);
      if (s.rainIntensity > 0.3) expect(s.cloudCover).toBeGreaterThan(0.4);
      expect(s.rainIntensity - prevRain).toBeLessThan(0.02);        // per frame
      expect(s.rainIntensity).toBeGreaterThanOrEqual(prevRain);
      prevRain = s.rainIntensity; sawRain ||= s.rainIntensity > 0;
    }
    expect(sawRain).toBe(true);
    expect(prevRain).toBe(1);
    // And back: the rain has stopped by the time the sky is mostly open.
    c.setWeather(wx('clear'));
    for (let i = 0; i < 60 * 120; i++) {
      t += 1000 / 60;
      const s = c.update(1 / 60, t);
      expect(s.rainIntensity).toBeLessThanOrEqual(prevRain + 1e-12);
      expect(prevRain - s.rainIntensity).toBeLessThan(0.02);
      if (s.cloudCover < 0.35) expect(s.rainIntensity).toBe(0);
      prevRain = s.rainIntensity;
    }
    expect(prevRain).toBe(0);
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

  it('follows the real clock; junk dt does not advance the blend and a junk clock keeps the last good instant', () => {
    const c = new SkyController();
    const a = c.update(0.016, NOON).sunElevationDeg;
    const b = c.update(0.016, NOON + 6 * 3600000).sunElevationDeg;
    expect(b).toBeLessThan(a - 40);
    c.setWeather(wx('clear')); c.update(0.016, NOON);      // first report snaps; the next one blends
    c.setWeather(wx('overcast', { cloudCover: 1 }));
    for (const dt of [0, -1, NaN, Infinity]) allFinite(c.update(dt, NOON));
    expect(c.state.cloudCover).toBeLessThan(0.2);          // none of those advanced the blend
    for (const t of [NaN, Infinity, -Infinity]) {
      const s = c.update(0, t);
      allFinite(s);
      expect(s.timeMs).toBe(NOON);
    }
    allFinite(c.update(1e6, NOON));
    expect(c.state.cloudCover).toBeCloseTo(1);
    allFinite(new SkyController().update(0.016, NaN));     // even as the very first call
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

  it('setZone moves the observer; bad locations are ignored; blendSeconds 0 means instant', () => {
    const z = new SkyController({ zone: 'ucla' });
    const a = z.update(0.016, SUNSET).sunElevationDeg;
    z.setZone('rosebowl');
    const b = z.update(0.016, SUNSET).sunElevationDeg;
    expect(b).toBeLessThan(a);               // further east: the sun is already lower
    expect(a - b).toBeLessThan(0.5);
    const c = new SkyController({ blendSeconds: 0 });
    c.setWeather(wx('clear')); c.update(0.016, NOON);
    c.setLocation(NaN, NaN);
    allFinite(c.update(0.016, NOON));
    c.setLocation(1234, -118);                              // clamped to the pole, still finite
    allFinite(c.update(0.016, NOON));
    c.setWeather(wx('overcast', { cloudCover: 1 }));
    expect(c.update(0.016, NOON).cloudCover).toBe(1);
  });
});

describe('quality presets, shadow fit, cloud noise', () => {
  it('rain streaks: phone skips drizzle, desktop draws the most; monotonic, bounded, integer, safe for junk', () => {
    const drizzle = rainIntensityFor(0.4), rain = rainIntensityFor(4);
    expect(rainStreakCount('phone', drizzle)).toBe(0);
    expect(rainStreakCount('laptop', drizzle)).toBeGreaterThan(0);
    expect(rainStreakCount('phone', rain)).toBeGreaterThan(0);
    expect(rainStreakCount('desktop', rain)).toBeGreaterThan(rainStreakCount('laptop', rain));
    expect(rainStreakCount('laptop', rain)).toBeGreaterThan(rainStreakCount('phone', rain));
    for (const p of ['phone', 'laptop', 'desktop'] as const) {
      let prev = 0;
      for (let i = 0; i <= 100; i++) { const n = rainStreakCount(p, i / 100); expect(n).toBeGreaterThanOrEqual(prev); prev = n; }
      expect(rainStreakCount(p, 5)).toBe(SKY_QUALITY[p].rainMaxStreaks);
      for (const v of [NaN, -1, 0]) expect(rainStreakCount(p, v)).toBe(0);
      for (const v of [Infinity, 50]) {
        const n = rainStreakCount(p, v);
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeLessThanOrEqual(SKY_QUALITY[p].rainMaxStreaks);
      }
    }
  });

  it('shadow fit: light on the sun side, depth range holds the focus and tall casters, centre within a texel, at every sun angle', () => {
    const fit = createShadowFit();
    for (let el = 7; el <= 91; el += 4) for (let az = 0; az < 360; az += 45) {
      const e = Math.min(el, 90) * Math.PI / 180, a = az * Math.PI / 180;   // el 91 -> a vertical light
      const lx = Math.sin(a) * Math.cos(e), ly = Math.sin(e), lz = -Math.cos(a) * Math.cos(e);
      for (const r of [34, 48, 150]) {
        computeShadowFit(fit, lx, ly, lz, 300, 120, -500, r, 2048);
        allFinite(fit);
        expect(fit.texel).toBeCloseTo(2 * r / 2048);
        const d = [fit.px - fit.cx, fit.py - fit.cy, fit.pz - fit.cz], dist = Math.hypot(...d);
        expect(d[0] / dist).toBeCloseTo(lx); expect(d[1] / dist).toBeCloseTo(ly); expect(d[2] / dist).toBeCloseTo(lz);
        // Depth along -L from the light position of: the focus on the ground, and a 90 m roof above it.
        const depth = (x: number, y: number, z: number): number => (fit.px - x) * lx + (fit.py - y) * ly + (fit.pz - z) * lz;
        expect(depth(300, 120, -500)).toBeGreaterThan(fit.near);
        expect(depth(300, 120, -500)).toBeLessThan(fit.far);
        expect(depth(300, 210, -500)).toBeGreaterThan(fit.near);
        const dx = fit.cx - 300, dy = fit.cy - 120, dz = fit.cz + 500;
        const along = dx * lx + dy * ly + dz * lz;
        expect(Math.hypot(dx - along * lx, dy - along * ly, dz - along * lz)).toBeLessThan(fit.texel * 0.75);
      }
    }
    allFinite(computeShadowFit(createShadowFit(), 0, 1, 0, 5, 0, 5, 30, 1024));   // exactly vertical light
  });

  it('shadow fit snaps to whole texels in light space (no shimmer while walking)', () => {
    const L = (() => { const v = [0.4, 0.7, 0.5]; const l = Math.hypot(...v); return v.map((x) => x / l); })();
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

  it('cloud noise fills the byte range, tiles seamlessly and is deterministic', () => {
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
    expect(makeCloudNoise(n, 7)).toEqual(d);
  });
});

describe('SkySystem (no WebGL needed)', () => {
  const cam = new THREE.PerspectiveCamera(60, 1, 0.3, 1700);
  cam.position.set(10, 2, 5); cam.updateMatrixWorld();

  it('attach / indoor / detach / dispose leave the scene exactly as found', () => {
    const scene = new THREE.Scene();
    const mine = new THREE.Mesh();
    scene.add(mine);
    for (const preset of ['phone', 'laptop', 'desktop'] as const) {
      const sky = new SkySystem({ preset });
      sky.attach(scene);
      expect(scene.fog).toBe(sky.fog);
      expect(scene.children).toContain(sky.group);
      expect(scene.children).toContain(sky.lights.group);
      sky.update(0.016, NOON, cam);
      sky.attach(scene, { indoor: true });                  // same scene, now indoors: dome and fog go away
      expect(scene.fog).toBeNull();
      expect(scene.children).not.toContain(sky.group);
      expect(scene.children).toContain(sky.lights.group);
      sky.update(0.016, NOON, cam);
      expect(sky.rain.count).toBe(0);
      const other = new THREE.Scene();
      sky.attach(other);                                    // moving scenes cleans the old one
      expect(scene.children).toEqual([mine]);
      expect(other.fog).toBe(sky.fog);
      sky.dispose();
      expect(other.children).toEqual([]);
      expect(other.fog).toBeNull();
    }
    // Someone else's fog is not removed.
    const sky = new SkySystem({ preset: 'phone' });
    sky.attach(scene);
    const theirs = new THREE.Fog(0, 1, 2);
    scene.fog = theirs;
    sky.dispose();
    expect(scene.fog).toBe(theirs);
  });

  it('junk dt never poisons the shared wind / cloud / wetness uniforms', () => {
    const sky = new SkySystem({ preset: 'desktop' });
    sky.setWeather(wx('thunderstorm', { precipMmH: 20, cloudCover: 1, windSpeedMs: 15 }));
    for (const dt of [NaN, -1, Infinity, 0, 1e9, 0.016]) {
      const s = sky.update(dt, NOON, cam, { x: 1, y: 0, z: 2 }, 2);
      allFinite(s);
      expect(Number.isFinite(sky.wind.time.value)).toBe(true);
      expect(sky.wind.time.value).toBeGreaterThanOrEqual(0); expect(sky.wind.time.value).toBeLessThan(3600);
      expect(sky.wind.dir.value.length()).toBeCloseTo(1, 6);
      const off = sky.dome.cloudUniforms.uCloudOffset.value;
      expect(off.x).toBeGreaterThanOrEqual(0); expect(off.x).toBeLessThanOrEqual(1);
      expect(off.y).toBeGreaterThanOrEqual(0); expect(off.y).toBeLessThanOrEqual(1);
      expect(Number.isFinite(sky.fog.density)).toBe(true);
      allFinite(sky.lights.sun.position); allFinite(sky.lights.sunFar!.position);
    }
    expect(sky.wetness.value).toBe(1);
    expect(sky.rain.count).toBe(SKY_QUALITY.desktop.rainMaxStreaks);
    // A NaN focus (e.g. a player that has not spawned) falls back to the camera.
    sky.update(0.016, NOON, cam, { x: NaN, y: 0, z: 0 });
    allFinite(sky.lights.sun.position); allFinite(sky.lights.sun.target.position);
    sky.dispose();
  });

  it('lights follow the state: split across cascades on desktop, shadows off on phone', () => {
    const d = new SkySystem({ preset: 'desktop' }), l = new SkySystem({ preset: 'laptop' }), p = new SkySystem({ preset: 'phone' });
    for (const s of [d, l, p]) s.update(0.016, NOON, cam);
    expect(l.lights.sun.intensity).toBeCloseTo(l.state.sunIntensity, 9);
    expect(d.lights.sun.intensity + d.lights.sunFar!.intensity).toBeCloseTo(d.state.sunIntensity, 9);
    expect(p.lights.sun.castShadow).toBe(false);
    expect(p.lights.sunFar).toBeNull();
    expect(l.lights.sun.castShadow).toBe(true);
    // The light sits on the sun side of its target.
    const dir = l.lights.sun.position.clone().sub(l.lights.sun.target.position).normalize();
    expect(dir.dot(new THREE.Vector3(l.state.lightDir.x, l.state.lightDir.y, l.state.lightDir.z))).toBeGreaterThan(0.9999);
    expect(l.fog.density).toBe(l.state.fogDensity);
    for (const s of [d, l, p]) s.dispose();
  });

  it('setWeatherList picks the zone, remembers the list for setZone, and ignores junk', () => {
    const rainUcla = wx('rain', { precipMmH: 6, cloudCover: 1 });
    const clearRb = wx('clear', { zone: 'rosebowl' });
    const sky = new SkySystem({ preset: 'laptop', zone: 'ucla' });
    sky.setWeatherList([clearRb, rainUcla]);
    expect(sky.update(0.016, NOON, cam).rainIntensity).toBeGreaterThan(0.5);
    expect(sky.rain.count).toBeGreaterThan(0);
    sky.setZone('rosebowl');                                // no re-feed needed
    expect(sky.controller.getWeather()).toBe(clearRb);
    const s = sky.update(0.016, NOON, cam);
    expect(s.rainIntensity).toBe(0);                        // snapped, not blended
    expect(s.wetness).toBe(0);
    expect(sky.rain.count).toBe(0);
    sky.setWeatherList([]);                                 // nothing for this zone: keep what we have
    expect(sky.controller.getWeather()).toBe(clearRb);
    sky.setWeatherList(null as unknown as Weather[]);
    sky.setWeatherList([null as unknown as Weather]);
    sky.setZone('mars' as never);
    allFinite(sky.update(0.016, NOON, cam));
    sky.dispose();
  });
});
