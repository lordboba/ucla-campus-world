// sky feature — real Los Angeles time + real weather. The SkyDriver lives in Game (game.sky: from the first
// frame it drives the lit exterior's own rig — world/sky.ts sun, HDR sky light, fog, AgX grading — with the
// real sun position and the server's weather, and lets it rain); this file connects it to the rest of the
// app: server weather -> ctx.weather + the sky, the HUD clock / weather line, a 'sky' service (state, wind
// + wetness uniforms for materials / trees) and the TEST-ONLY override hook.
// Owner rule: there is NO player-facing control over time or weather — nothing here adds UI for it.
import type { Weather, WeatherCondition } from '../../../../shared/protocol-ext.ts';
import type { ZoneId } from '../../../../shared/types.ts';
import { formatLaClock, formatWeatherHud } from '../../sky/hud.ts';
import { fallbackWeather, type SkyState } from '../../sky/skyState.ts';
import { ZONE_LATLON, sunEvents } from '../../sky/solar.ts';
import type { SkyDriver } from '../../sky/driver.ts';
import type { WindUniforms } from '../../sky/skySystem.ts';
import { h, setText } from '../../ui/dom.ts';
import type { AppContext } from '../context.ts';

export interface SkyService {
  /** The live SkyDriver (one instance for the whole session). */
  readonly system: SkyDriver;
  /** Smoothed lighting / weather state of this frame. */
  readonly state: SkyState;
  /** Shareable uniforms (wind for foliage / flags, wetness for ground). */
  readonly wind: WindUniforms;
  readonly wetness: { value: number };
  /** Weather the sky currently shows for the player's zone (null before the first report). */
  weather(): Weather | null;
  /** Server-synchronised real time (epoch ms); the sky may show a test-pinned instant instead. */
  now(): number;
}
export const skyService = (ctx: AppContext): SkyService | undefined => ctx.services.get('sky') as SkyService | undefined;

/** Test-only input of window.__game.setSkyForTest. */
export interface SkyTestInput {
  /**
   * Epoch ms, an ISO string, or a named moment of TODAY in the player's zone, from the real ephemeris:
   * 'dawn' (25 min after sunrise), 'noon' (solar noon), 'dusk' (25 min before sunset), 'night' (5 h after sunset).
   */
  time?: number | string;
  /** A condition name or a (partial) Weather report. */
  weather?: WeatherCondition | Partial<Weather>;
}

const NAMED_TIMES = ['dawn', 'noon', 'dusk', 'night'] as const;
type NamedTime = typeof NAMED_TIMES[number];
const CONDITION_DEFAULTS: Record<WeatherCondition, Partial<Weather>> = {
  clear: { cloudCover: 0.05, precipMmH: 0, visibilityM: 16000, description: 'Clear' },
  'partly-cloudy': { cloudCover: 0.4, precipMmH: 0, visibilityM: 16000, description: 'Partly Cloudy' },
  cloudy: { cloudCover: 0.7, precipMmH: 0, visibilityM: 14000, description: 'Mostly Cloudy' },
  overcast: { cloudCover: 1, precipMmH: 0, visibilityM: 10000, description: 'Overcast' },
  fog: { cloudCover: 0.9, precipMmH: 0, visibilityM: 300, description: 'Fog' },
  drizzle: { cloudCover: 0.9, precipMmH: 0.6, visibilityM: 6000, description: 'Drizzle' },
  rain: { cloudCover: 1, precipMmH: 6, visibilityM: 4000, windSpeedMs: 5, windDirDeg: 200, description: 'Rain' },
  thunderstorm: { cloudCover: 1, precipMmH: 18, visibilityM: 2500, windSpeedMs: 11, windDirDeg: 220, description: 'Thunderstorm' },
};

/** Epoch ms of a named moment on the day of `ref` at (lat, lon), from the sun's real rise / set times. */
export function namedTime(name: NamedTime, ref: number, lat: number, lon: number): number {
  const ev = sunEvents(ref, lat, lon);
  const rise = ev.sunrise ?? ev.solarNoon - 6 * 3600_000, set = ev.sunset ?? ev.solarNoon + 6 * 3600_000;
  return name === 'noon' ? ev.solarNoon : name === 'dawn' ? rise + 25 * 60_000 : name === 'dusk' ? set - 25 * 60_000 : set + 5 * 3600_000;
}

export function register(ctx: AppContext): void {
  const { game } = ctx;

  // ---- weather: server -> ctx.weather -> sky
  game.bus.on('net:weather', ({ weather }) => {
    for (const w of weather) if (w && typeof w.zone === 'string') ctx.weather.set(w.zone as ZoneId, w);
    game.setWeather(weather);
  });

  const service: SkyService = {
    get system() { return game.sky; },
    get state() { return game.sky.state; },
    get wind() { return game.sky.wind; },
    get wetness() { return game.sky.wetness; },
    weather: () => game.sky.controller.getWeather(),
    now: () => game.net.serverNow(),
  };
  ctx.services.set('sky', service);

  // ---- one compact line "3:07 PM · 64°F · Mostly Cloudy · Wind 8 mph W" (LA time, real weather). The HUD shows
  // only the location, so the line sits in the Esc menu under the status line (Game page).
  const main = h('span', {}), wind = h('span', { class: 'hud-sky-wind' });
  const line = h('div', { class: 'gp-menu-status hud-sky', id: 'hud-sky', title: 'Real Los Angeles time and weather' }, main, wind);
  ctx.gameplay.menu.el.querySelector('#menu-status')?.after(line);
  let acc = 1;
  game.addSystem((dt) => {
    acc += dt;
    if (acc < 1) return;
    acc = 0;
    const clock = formatLaClock(game.sky.controller.effectiveTime(game.net.serverNow()));
    const wx = formatWeatherHud(game.sky.controller.getWeather(), 'imperial');
    // "clock · temp · sky" always; the wind part is a separate span that narrow (phone) layouts hide
    const cut = wx.indexOf(' · Wind'), calm = wx.indexOf(' · Calm');
    const at = cut >= 0 ? cut : calm;
    setText(main, wx ? `${clock} · ${at >= 0 ? wx.slice(0, at) : wx}` : `${clock} · Los Angeles`);
    setText(wind, wx && at >= 0 ? wx.slice(at) : '');
  });

  // ---- TEST ONLY: pin the sky's clock / weather. Reachable from window.__game only, never from UI.
  Object.assign(ctx.testApi, {
    setSkyForTest: (input: SkyTestInput = {}) => {
      const now = game.net.serverNow();
      let timeMs: number | undefined;
      if (typeof input.time === 'number') timeMs = input.time;
      else if (typeof input.time === 'string') {
        const ll = ZONE_LATLON[game.state.zone] ?? ZONE_LATLON.ucla;
        timeMs = (NAMED_TIMES as readonly string[]).includes(input.time) ? namedTime(input.time as NamedTime, now, ll.lat, ll.lon) : Date.parse(input.time);
        if (!Number.isFinite(timeMs)) throw new Error(`setSkyForTest: bad time "${input.time}"`);
      }
      let weather: Weather | undefined;
      if (input.weather !== undefined) {
        const part: Partial<Weather> = typeof input.weather === 'string' ? { condition: input.weather } : input.weather;
        const condition = part.condition ?? 'clear';
        if (!(condition in CONDITION_DEFAULTS)) throw new Error(`setSkyForTest: unknown condition "${String(condition)}"`);
        weather = { ...fallbackWeather(game.state.zone, now), tempC: 18, windSpeedMs: 2, windDirDeg: 250, humidity: 0.6, ...CONDITION_DEFAULTS[condition], ...part, condition, zone: game.state.zone };
      }
      game.setSkyTestOverride({ timeMs, weather, snap: true });
      acc = 1; // refresh the HUD line on the next frame
      return { timeMs: timeMs ?? null, la: timeMs !== undefined ? formatLaClock(timeMs) : null, weather: weather ?? null };
    },
    clearSkyForTest: () => { game.setSkyTestOverride(null); acc = 1; },
    /** What the sky shows right now: LA clock, weather, sun elevation, rain, fog, wetness, exposure. */
    skyInfo: () => {
      const s = game.sky.state, c = game.sky.controller, t = c.effectiveTime(game.net.serverNow());
      return {
        preset: game.sky.preset, timeMs: t, la: formatLaClock(t), hud: line.textContent, weather: c.getWeather(),
        serverWeather: [...ctx.weather.values()],
        daylight: s.daylight, sunElevation: s.sunElevationDeg, cloudCover: s.cloudCover, rainIntensity: s.rainIntensity, wetness: s.wetness,
        fogDensity: s.fogDensity, exposure: s.exposure, windStrength: s.windStrength,
        shadows: game.renderer.shadowMap.enabled ? 1 : 0, attached: game.sky.attached,
        // the rig as driven right now (world/sky.ts SkyLook + ground light)
        look: { sunIntensity: game.sky.look.sunIntensity, sunColor: [...game.sky.look.sunColor], skyIntensity: game.sky.look.skyIntensity, groundScale: [...game.sky.look.groundScale], fogNear: game.sky.look.fogNear, fogFar: game.sky.look.fogFar, hdrBackground: game.sky.look.hdrBackground, exposure: game.sky.look.exposure },
        rainStreaks: game.sky.rain.count,
      };
    },
  });
}
