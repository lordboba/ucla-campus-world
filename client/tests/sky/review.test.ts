// Adversarial edge cases added by the review pass: degenerate inputs, determinism, long runs,
// and the three.js-facing SkySystem (which needs no WebGL context to construct or update).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';
import { formatLaClock, formatWeatherHud } from '../../src/sky/hud.ts';
import { rainStreakCount } from '../../src/sky/quality.ts';
import { computeShadowFit, createShadowFit } from '../../src/sky/shadowFit.ts';
import { SkyController, skyState, type SkyState } from '../../src/sky/skyState.ts';
import { SkySystem } from '../../src/sky/skySystem.ts';
import { ZONE_LATLON, moonPosition, sunEvents, sunPosition } from '../../src/sky/solar.ts';

const LA = ZONE_LATLON.ucla;
const NOON = Date.parse('2025-06-21T19:56:00Z');
const MIDNIGHT = Date.parse('2025-06-21T08:00:00Z');
const DAY = 86400000;

function wx(condition: WeatherCondition, over: Partial<Weather> = {}): Weather {
  return {
    zone: 'ucla', source: 'nws', observedAt: 0, fetchedAt: 0, condition, description: '', cloudCover: 0,
    precipMmH: 0, visibilityM: 16000, tempC: 20, windSpeedMs: 4, windDirDeg: 270, humidity: 0.5, ...over,
  };
}
function allFinite(o: unknown, path = 's'): void {
  if (typeof o === 'number') { if (!Number.isFinite(o)) throw new Error(`${path} is ${o}`); return; }
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) allFinite(v, `${path}.${k}`);
}
const snapshot = (s: SkyState): string => JSON.stringify(s);

describe('solar: independent cross-checks', () => {
  it('noon elevation obeys 90 - |lat - decl| on every day of the year', () => {
    for (let d = 0; d < 365; d += 7) {
      const t = Date.parse('2026-01-01T20:00:00Z') + d * DAY;
      const ev = sunEvents(t, LA.lat, LA.lon);
      const p = sunPosition(ev.solarNoon, LA.lat, LA.lon);
      // Culmination: due south, and higher than 10 minutes either side.
      expect(Math.abs(p.azimuth - 180)).toBeLessThan(0.6);
      expect(p.elevation).toBeGreaterThan(sunPosition(ev.solarNoon - 600000, LA.lat, LA.lon).elevation);
      expect(p.elevation).toBeGreaterThan(sunPosition(ev.solarNoon + 600000, LA.lat, LA.lon).elevation);
      expect(p.elevation).toBeGreaterThan(90 - LA.lat - 23.45);
      expect(p.elevation).toBeLessThan(90 - LA.lat + 23.45);
      // Sunrise / sunset really are the -0.833 deg crossings, in order, on that day.
      expect(ev.sunrise!).toBeLessThan(ev.solarNoon);
      expect(ev.sunset!).toBeGreaterThan(ev.solarNoon);
      expect(sunPosition(ev.sunrise!, LA.lat, LA.lon).elevation).toBeCloseTo(-0.833, 1);
      expect(sunPosition(ev.sunset!, LA.lat, LA.lon).elevation).toBeCloseTo(-0.833, 1);
    }
  });

  it('is continuous in time (no jumps at UTC midnight or azimuth wrap) and deterministic', () => {
    let prev = sunPosition(NOON - DAY, LA.lat, LA.lon);
    for (let t = NOON - DAY + 60000; t < NOON + DAY; t += 60000) {
      const p = sunPosition(t, LA.lat, LA.lon);
      expect(Math.abs(p.elevation - prev.elevation)).toBeLessThan(0.26);   // <= 15 deg/h
      const dAz = Math.abs(((p.azimuth - prev.azimuth + 540) % 360) - 180);
      expect(dAz).toBeLessThan(1.6);                                        // fast only near the zenith
      prev = p;
    }
    expect(sunPosition(NOON, LA.lat, LA.lon)).toEqual(sunPosition(NOON, LA.lat, LA.lon));
    // The shared scratch state inside solar.ts must not leak between sun and moon calls.
    const a = sunPosition(NOON, LA.lat, LA.lon);
    moonPosition(MIDNIGHT, 10, 20); sunEvents(MIDNIGHT, -40, 100);
    expect(sunPosition(NOON, LA.lat, LA.lon)).toEqual(a);
  });

  it('survives the poles, the date line and far-away dates', () => {
    for (const lat of [-90, -66.6, 0, 66.6, 90]) for (const lon of [-180, 0, 179.99, 540]) {
      for (const t of [0, NOON, Date.parse('1970-01-01T00:00:00Z'), Date.parse('2099-12-31T23:59:59Z')]) {
        allFinite(sunPosition(t, lat, lon)); allFinite(moonPosition(t, lat, lon));
        const ev = sunEvents(t, lat, lon);
        expect(Number.isFinite(ev.solarNoon)).toBe(true);
        expect(ev.dayLengthMs).toBeGreaterThanOrEqual(0);
        expect(ev.dayLengthMs).toBeLessThanOrEqual(DAY);
      }
    }
    // Longitude is periodic.
    expect(sunPosition(NOON, 34, -118 + 360).elevation).toBeCloseTo(sunPosition(NOON, 34, -118).elevation, 6);
  });

  it('moon: illumination matches the phase and the moon keeps pace with the sky (rises ~50 min later each day)', () => {
    for (let i = 0; i < 60; i++) {
      const m = moonPosition(NOON + i * DAY * 0.53, LA.lat, LA.lon);
      expect(m.phase).toBeGreaterThanOrEqual(0); expect(m.phase).toBeLessThan(1);
      expect(m.illumination).toBeGreaterThanOrEqual(0); expect(m.illumination).toBeLessThanOrEqual(1);
      expect(m.illumination).toBeCloseTo((1 - Math.cos(m.phase * 2 * Math.PI)) / 2, 1);
    }
    // Synodic month: the phase returns after 29.53 days.
    const p0 = moonPosition(NOON, 0, 0).phase, p1 = moonPosition(NOON + 29.53 * DAY, 0, 0).phase;
    expect(Math.abs(((p1 - p0 + 1.5) % 1) - 0.5)).toBeLessThan(0.02);
  });
});

describe('skyState: degenerate inputs', () => {
  it('garbage weather objects never produce NaN or out-of-range output', () => {
    const bad: unknown[] = [
      {}, { condition: 'tornado' }, { condition: null, cloudCover: 'lots', precipMmH: -5 },
      wx('rain', { precipMmH: Infinity, cloudCover: -3, visibilityM: -1, windSpeedMs: -9, windDirDeg: 1e9 }),
      wx('fog', { visibilityM: 0, windSpeedMs: 1e9, windDirDeg: NaN }),
      wx('thunderstorm', { precipMmH: 1e9, cloudCover: 1e9, visibilityM: 1e-9 }),
    ];
    for (const w of bad) for (const t of [NOON, MIDNIGHT]) {
      const s = skyState(t, w as Weather, LA.lat, LA.lon);
      allFinite(s);
      for (const k of ['cloudCover', 'rainIntensity', 'fogAmount', 'windStrength', 'wetness', 'starVisibility', 'sunDisc', 'cloudDarkness'] as const) {
        expect(s[k]).toBeGreaterThanOrEqual(0); expect(s[k]).toBeLessThanOrEqual(1);
      }
      expect(s.windSpeed).toBeLessThanOrEqual(45);
      expect(s.precipMmH).toBeLessThanOrEqual(60);
      expect(s.fogDensity).toBeLessThanOrEqual(1.73 / 110 + 1e-12);   // never thicker than 110 m visibility
      for (const c of [s.sunColor, s.fogColor, s.zenithColor, s.horizonColor, s.ambientSkyColor, s.cloudLitColor]) {
        for (const v of [c.r, c.g, c.b]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1.2); }
      }
    }
  });

  it('a zero / negative / NaN draw distance falls back to the default instead of infinite fog', () => {
    const ref = skyState(NOON, null, LA.lat, LA.lon);
    for (const d of [0, -100, NaN, Infinity]) {
      const s = skyState(NOON, null, LA.lat, LA.lon, { clearVisibilityM: d });
      allFinite(s);
      expect(s.fogDensity).toBeCloseTo(ref.fogDensity, 9);
    }
    // A short draw distance is honoured, and never makes fogAmount negative or NaN.
    const short = skyState(NOON, wx('fog'), LA.lat, LA.lon, { clearVisibilityM: 60 });
    allFinite(short);
    expect(short.fogDensity).toBeCloseTo(1.73 / 60, 6);
  });

  it('is a pure function of its arguments (same inputs, same output; evaluation order irrelevant)', () => {
    const a = snapshot(skyState(NOON, wx('rain', { precipMmH: 4 }), LA.lat, LA.lon));
    skyState(MIDNIGHT, wx('fog'), 60, 10);
    skyState(NOON + 5e6, null, -33, 151);
    expect(snapshot(skyState(NOON, wx('rain', { precipMmH: 4 }), LA.lat, LA.lon))).toBe(a);
  });

  it('a whole day and night at one-minute steps has no pops in any lighting channel', () => {
    for (const w of [wx('clear'), wx('overcast', { cloudCover: 1 }), wx('fog', { visibilityM: 300 })]) {
      let prev = skyState(NOON, w, LA.lat, LA.lon);
      for (let t = NOON + 60000; t <= NOON + DAY; t += 60000) {
        const s = skyState(t, w, LA.lat, LA.lon);
        expect(Math.abs(s.sunIntensity - prev.sunIntensity)).toBeLessThan(0.09);   // sunrise ramp peaks ~0.075/min
        expect(Math.abs(s.ambientIntensity - prev.ambientIntensity)).toBeLessThan(0.03);
        for (const k of ['zenithColor', 'horizonColor', 'fogColor', 'ambientSkyColor', 'cloudLitColor'] as const) {
          expect(Math.abs(s[k].r - prev[k].r) + Math.abs(s[k].g - prev[k].g) + Math.abs(s[k].b - prev[k].b)).toBeLessThan(0.05);
        }
        expect(Math.abs(s.starVisibility - prev.starVisibility)).toBeLessThan(0.05);
        // The light may only swing direction while it is (almost) off.
        const dot = s.lightDir.x * prev.lightDir.x + s.lightDir.y * prev.lightDir.y + s.lightDir.z * prev.lightDir.z;
        if (dot < 0.995) expect(Math.max(s.sunIntensity, prev.sunIntensity)).toBeLessThan(0.02);
        expect(s.lightDir.y).toBeGreaterThan(0.1);
        prev = s;
      }
    }
  });
});

describe('SkyController: degenerate inputs and determinism', () => {
  it('a NaN / infinite clock keeps the last good instant instead of poisoning the state', () => {
    const c = new SkyController();
    c.setWeather(wx('rain', { precipMmH: 3 }));
    const good = snapshot(c.update(0.016, NOON));
    for (const t of [NaN, Infinity, -Infinity]) {
      const s = c.update(0.016, t);
      allFinite(s);
      expect(s.timeMs).toBe(NOON);
    }
    expect(snapshot(c.update(0, NOON))).toBe(good);
    // Even as the very first call.
    allFinite(new SkyController().update(0.016, NaN));
  });

  it('the first real report snaps (sky and wet ground are right on join); later ones blend', () => {
    const c = new SkyController();
    c.update(0.016, NOON); c.update(0.016, NOON);              // a couple of frames before the server answers
    expect(c.state.rainIntensity).toBe(0);
    c.setWeather(wx('rain', { precipMmH: 6, cloudCover: 1 }));
    const s = c.update(0.016, NOON);
    expect(s.cloudCover).toBe(1);
    expect(s.precipMmH).toBe(6);
    expect(s.wetness).toBe(1);
    c.setWeather(wx('clear'));
    expect(c.update(0.016, NOON).cloudCover).toBeGreaterThan(0.99);   // this one eases
    // Going back to "no report" and forward again also behaves.
    c.setWeather(null);
    allFinite(c.update(0.016, NOON));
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
    // A malformed "clear but raining" report shows no rain; a real rain report is unaffected.
    expect(skyState(NOON, wx('clear', { precipMmH: 9 }), LA.lat, LA.lon).rainIntensity).toBe(0);
    expect(skyState(NOON, wx('rain', { precipMmH: 10 }), LA.lat, LA.lon).rainIntensity).toBe(1);
    expect(skyState(NOON, wx('drizzle'), LA.lat, LA.lon).precipMmH).toBeCloseTo(0.4, 9);
  });

  it('two controllers fed the same sequence agree exactly, whatever junk dt is interleaved', () => {
    const run = (junk: boolean): string => {
      const c = new SkyController({ blendSeconds: 5 });
      let t = NOON;
      const seq: (Weather | null)[] = [wx('clear'), wx('thunderstorm', { precipMmH: 20, cloudCover: 1 }), null, wx('fog', { visibilityM: 200 })];
      for (let i = 0; i < 400; i++) {
        if (i % 100 === 0) c.setWeather(seq[i / 100]);
        if (junk) { c.update(NaN, t); c.update(-5, t); c.update(0, t); }
        t += 250; c.update(0.25, t);
      }
      return snapshot(c.state);
    };
    expect(run(true)).toBe(run(false));
  });

  it('weather flapping every frame for an hour stays bounded and finite', () => {
    const c = new SkyController();
    const a = wx('thunderstorm', { precipMmH: 40, cloudCover: 1, windSpeedMs: 30, windDirDeg: 10 });
    const b = wx('clear', { windSpeedMs: 0 });
    let t = NOON;
    for (let i = 0; i < 3600 * 4; i++) {
      c.setWeather(i & 1 ? a : b);
      t += 250;
      const s = c.update(0.25, t);
      if (i % 97 === 0) allFinite(s);
      expect(s.wetness).toBeGreaterThanOrEqual(0); expect(s.wetness).toBeLessThanOrEqual(1);
      expect(s.cloudCover).toBeGreaterThanOrEqual(0); expect(s.cloudCover).toBeLessThanOrEqual(1);
    }
  });

  it('bad locations are ignored; blendSeconds 0 means instant', () => {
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

describe('hud and presets: degenerate inputs', () => {
  it('the clock never throws', () => {
    expect(formatLaClock(NaN)).toBe('--:--');
    expect(formatLaClock(Infinity, true)).toBe('--:--');
    expect(formatLaClock(1e300)).toBe('--:--');
    expect(formatLaClock(0)).toBe('4:00 PM');               // 1969-12-31 16:00 PST
    expect(formatLaClock(0, true)).toBe('4:00:00 PM');
    expect(formatLaClock(NOON)).not.toMatch(/ /);
  });

  it('the weather line tolerates garbage', () => {
    expect(formatWeatherHud({} as Weather)).toBe('Clear');
    expect(formatWeatherHud(wx('rain', { tempC: NaN, windSpeedMs: -1, description: '   ' }))).toBe('Rain');
    expect(formatWeatherHud(wx('clear', { tempC: -0.2, windSpeedMs: 0.1 }), 'metric')).toBe('0°C · Clear · Calm');
    expect(formatWeatherHud(wx('clear', { tempC: -40, windSpeedMs: 10, windDirDeg: -90 }))).toBe('-40°F · Clear · Wind 22 mph W');
    expect(formatWeatherHud(wx('clear', { windDirDeg: 359.9, windSpeedMs: 5 }), 'metric')).toBe('20°C · Clear · Wind 18 km/h N');
  });

  it('rain streak counts are monotonic, bounded and safe for junk intensities', () => {
    for (const p of ['phone', 'laptop', 'desktop'] as const) {
      let prev = 0;
      for (let i = 0; i <= 100; i++) { const n = rainStreakCount(p, i / 100); expect(n).toBeGreaterThanOrEqual(prev); prev = n; }
      for (const v of [NaN, -1, 0, Infinity, 50]) {
        const n = rainStreakCount(p, v);
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeLessThanOrEqual(p === 'phone' ? 1200 : p === 'laptop' ? 4500 : 9000);
      }
      expect(rainStreakCount(p, NaN)).toBe(0);
    }
  });

  it('shadow fit: the depth range always contains the focus and tall casters, at every sun angle', () => {
    const fit = createShadowFit();
    for (let el = 7; el <= 90; el += 4) for (let az = 0; az < 360; az += 45) {
      const e = el * Math.PI / 180, a = az * Math.PI / 180;
      const lx = Math.sin(a) * Math.cos(e), ly = Math.sin(e), lz = -Math.cos(a) * Math.cos(e);
      for (const r of [34, 48, 150]) {
        computeShadowFit(fit, lx, ly, lz, 300, 120, -500, r, 2048);
        allFinite(fit);
        // Depth along -L from the light position of: the focus on the ground, and a 90 m roof above it.
        const depth = (x: number, y: number, z: number): number => (fit.px - x) * lx + (fit.py - y) * ly + (fit.pz - z) * lz;
        expect(depth(300, 120, -500)).toBeGreaterThan(fit.near);
        expect(depth(300, 120, -500)).toBeLessThan(fit.far);
        expect(depth(300, 210, -500)).toBeGreaterThan(fit.near);
        // The snapped centre is within one texel of the focus (in the light plane).
        const dx = fit.cx - 300, dy = fit.cy - 120, dz = fit.cz + 500;
        const along = dx * lx + dy * ly + dz * lz;
        expect(Math.hypot(dx - along * lx, dy - along * ly, dz - along * lz)).toBeLessThan(fit.texel * 0.75);
      }
    }
  });
});

describe('SkySystem (no WebGL needed)', () => {
  const cam = new THREE.PerspectiveCamera(60, 1, 0.3, 1700);
  cam.position.set(10, 2, 5); cam.updateMatrixWorld();
  const rainUcla = wx('rain', { precipMmH: 6, cloudCover: 1 });
  const clearRb = wx('clear', { zone: 'rosebowl' });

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
    expect(sky.rain.count).toBe(9000);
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

  it('phone draws no streaks at light drizzle; the test override is the only way to move the clock', () => {
    const sky = new SkySystem({ preset: 'phone' });
    sky.setWeather(wx('drizzle', { precipMmH: 0.4 }));
    expect(sky.update(0.016, NOON, cam).rainIntensity).toBeGreaterThan(0);
    expect(sky.rain.count).toBe(0);
    sky.setTestOverride({ timeMs: MIDNIGHT });
    expect(sky.update(0.016, NOON, cam).timeMs).toBe(MIDNIGHT);
    sky.setTestOverride(null);
    expect(sky.update(0.016, NOON, cam).timeMs).toBe(NOON);
    sky.dispose();
  });
});
