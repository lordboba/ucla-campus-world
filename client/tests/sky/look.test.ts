// Real time + weather driving the lit exterior's rig (sky/look.ts): the golden-hour reference moment must
// reproduce the authored rig exactly; every other moment must stay finite, ordered and playable.
import { describe, expect, it } from 'vitest';
import type { Weather } from '../../../shared/protocol-ext.ts';
import { createSkyLook, skyLookInto, NIGHT_SKY, type RigReference } from '../../src/sky/look.ts';
import { skyState, fallbackWeather } from '../../src/sky/skyState.ts';
import { sunEvents, sunPosition } from '../../src/sky/solar.ts';
import { gradeNeutral, ungradeNeutral } from '../../src/sky/gradeInverse.ts';

// world/sky.ts LIGHTING (kept in step by the 'matches the rig constants' test below)
const RIG: RigReference = { sunElevation: 13, sunIntensity: 11, sunColor: [1.0, 0.70, 0.45], skyIrradiance: [0.6929, 1.0733, 1.6273], horizon: [0.83, 0.80, 0.76] };
const LAT = 34.0689, LON = -118.4452;
const OPTS = { drawDistance: 1700, fogStart: 350, envLighting: true };
const wx = (over: Partial<Weather>): Weather => ({ ...fallbackWeather('ucla', 0), ...over });
const look = (t: number, w: Weather | null, opts = OPTS) => skyLookInto(createSkyLook(), skyState(t, w, LAT, LON, { clearVisibilityM: 10000 }), RIG, opts);

/** The afternoon instant on a date when the sun is `el` degrees up (bisection between solar noon and sunset). */
function afternoonAt(dateIso: string, el: number): number {
  const ev = sunEvents(Date.parse(dateIso), LAT, LON);
  let lo = ev.solarNoon, hi = ev.sunset!;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (sunPosition(mid, LAT, LON).elevation > el) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

describe('sky look (real time + weather -> the exterior rig)', () => {
  it('matches the rig constants of world/sky.ts', async () => {
    const { LIGHTING } = await import('../../src/world/sky.ts');
    expect(RIG.sunElevation).toBe(LIGHTING.sunElevation);
    expect(RIG.sunIntensity).toBe(LIGHTING.sunIntensity);
    expect([...RIG.sunColor]).toEqual([...LIGHTING.sunColor]);
    expect([...RIG.skyIrradiance]).toEqual([...LIGHTING.skyIrradiance]);
    expect([...RIG.horizon]).toEqual([...LIGHTING.horizon]);
  });

  it('reproduces the authored rig at the reference moment (sun 13 degrees up, clear)', () => {
    const l = look(afternoonAt('2026-12-01T20:00:00Z', 13), null);
    expect(l.sunIntensity).toBeCloseTo(11, 2);
    for (let c = 0; c < 3; c++) {
      expect(l.sunColor[c]).toBeCloseTo(RIG.sunColor[c], 3);
      expect(l.groundScale[c]).toBeCloseTo(1, 2);
      expect(l.fogColor[c]).toBeCloseTo(RIG.horizon[c], 2);
    }
    expect(l.skyIntensity).toBeCloseTo(1, 3);
    expect(l.exposure).toBeCloseTo(1, 3);
    expect(l.hdrBackground).toBe(true);
    expect([l.fogNear, l.fogFar]).toEqual([350, 1700]);
    // shadow = the sky's share of the light on level ground (world/sky.ts shadowRatio())
    const direct = 11 * Math.sin(13 * Math.PI / 180);
    for (let c = 0; c < 3; c++) expect(l.shadowRatio[c]).toBeCloseTo(RIG.skyIrradiance[c] / (direct * RIG.sunColor[c] + RIG.skyIrradiance[c]), 3);
    expect(l.sunDir.y).toBeCloseTo(Math.sin(13 * Math.PI / 180), 2);
  });

  it('keeps the ground exposure at noon, whitens the sun, and never points the light below the horizon', () => {
    const noon = sunEvents(Date.parse('2026-06-21T20:00:00Z'), LAT, LON).solarNoon;
    const l = look(noon, null);
    expect(l.sunIntensity).toBeLessThan(11);
    expect(l.sunIntensity * l.sunDir.y).toBeCloseTo(11 * Math.sin(13 * Math.PI / 180), 1); // same irradiance on level ground
    expect(l.sunColor[2]).toBeGreaterThan(0.8);
    for (const g of l.groundScale) { expect(g).toBeGreaterThan(0.9); expect(g).toBeLessThan(1.6); }
    for (let h = 0; h < 24; h++) expect(look(noon + h * 3600_000, null).sunDir.y).toBeGreaterThan(0.1);
  });

  it('night is dark but not black; the plain sky replaces the golden-hour HDR', () => {
    const night = sunEvents(Date.parse('2026-12-01T20:00:00Z'), LAT, LON).sunset! + 5 * 3600_000;
    const l = look(night, null);
    expect(l.hdrBackground).toBe(false);
    expect(l.skyIntensity).toBeGreaterThanOrEqual(NIGHT_SKY * 0.9);
    expect(l.skyIntensity).toBeLessThan(0.5);
    for (const g of l.groundScale) { expect(g).toBeGreaterThan(0.01); expect(g).toBeLessThan(0.35); }
    expect(l.exposure).toBeGreaterThan(1.5);
    expect(Math.max(...l.fogColor)).toBeLessThan(0.25);
    expect(Math.max(...l.backgroundColor)).toBeLessThan(0.25);
  });

  it('overcast removes the sun shadows but keeps the scene lit; rain and fog pull the fog in', () => {
    const t = sunEvents(Date.parse('2026-03-20T20:00:00Z'), LAT, LON).solarNoon;
    const clear = look(t, null);
    const overcast = look(t, wx({ condition: 'overcast', cloudCover: 1, visibilityM: 10000 }));
    expect(overcast.sunIntensity).toBeLessThan(clear.sunIntensity * 0.15);
    for (let c = 0; c < 3; c++) expect(overcast.shadowRatio[c]).toBeGreaterThan(0.75);
    for (const g of overcast.groundScale) { expect(g).toBeGreaterThan(0.25); expect(g).toBeLessThan(1.3); }
    expect(overcast.hdrBackground).toBe(false);
    const rain = look(t, wx({ condition: 'rain', cloudCover: 1, precipMmH: 6, visibilityM: 4000 }));
    expect(rain.fogFar).toBeLessThan(clear.fogFar);
    const fog = look(t, wx({ condition: 'fog', cloudCover: 0.9, visibilityM: 300 }));
    expect(fog.fogFar).toBeLessThanOrEqual(300);
    expect(fog.fogNear).toBeLessThan(fog.fogFar);
    expect(fog.fogNear).toBeLessThan(60);
  });

  it('the draw distance of the graphics settings bounds the fog; without HDR the background is always plain', () => {
    const t = afternoonAt('2026-12-01T20:00:00Z', 13);
    const phone = look(t, null, { drawDistance: 500, fogStart: 250, envLighting: false });
    expect([phone.fogNear, phone.fogFar]).toEqual([250, 500]);
    expect(phone.hdrBackground).toBe(false);
  });

  it('is finite and bounded for every hour of the year and every condition', () => {
    const conds: Array<Partial<Weather>> = [{}, { condition: 'overcast', cloudCover: 1 }, { condition: 'thunderstorm', cloudCover: 1, precipMmH: 18, visibilityM: 2500 }, { condition: 'fog', cloudCover: 0.9, visibilityM: 120 }];
    const out = createSkyLook();
    for (let d = 0; d < 365; d += 13) for (let h = 0; h < 24; h += 1) for (const c of conds) {
      const t = Date.parse('2026-01-01T00:00:00Z') + d * 86400_000 + h * 3600_000;
      skyLookInto(out, skyState(t, wx(c), LAT, LON, { clearVisibilityM: 10000 }), RIG, OPTS);
      const nums = [out.sunIntensity, out.skyIntensity, out.fogNear, out.fogFar, out.backgroundIntensity, out.exposure, ...out.sunColor, ...out.groundScale, ...out.shadowRatio, ...out.fogColor, ...out.backgroundColor, out.sunDir.x, out.sunDir.y, out.sunDir.z];
      for (const n of nums) expect(Number.isFinite(n)).toBe(true);
      expect(out.sunIntensity).toBeGreaterThanOrEqual(0); expect(out.sunIntensity).toBeLessThanOrEqual(11.01);
      expect(out.skyIntensity).toBeGreaterThan(0.03); expect(out.skyIntensity).toBeLessThan(3.5);
      for (const g of out.groundScale) { expect(g).toBeGreaterThan(0.005); expect(g).toBeLessThan(3); }
      for (const r of out.shadowRatio) { expect(r).toBeGreaterThan(0); expect(r).toBeLessThanOrEqual(1); }
      expect(out.fogNear).toBeLessThan(out.fogFar);
    }
  });
});

describe('inverse of the exterior grading for neutral colours (sky/gradeInverse.ts)', () => {
  it('round-trips display values at day and night exposures, monotonic, mid-grey lands mid-range', () => {
    for (const exposure of [0.966, 1.4, 1.83]) {
      let prev = -1;
      for (let d = 0.02; d <= 0.95; d += 0.031) {
        const l = ungradeNeutral(d, exposure);
        expect(l).toBeGreaterThan(prev); prev = l;
        expect(gradeNeutral(l, exposure)).toBeCloseTo(d, 3);
      }
    }
    const mid = gradeNeutral(0.18, 1);
    expect(mid).toBeGreaterThan(0.3); expect(mid).toBeLessThan(0.6);
    expect(gradeNeutral(0, 1)).toBeLessThan(0.02);
  });
});
