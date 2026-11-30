// sky feature — real Los Angeles time + real weather. The SkySystem lives in Game (game.sky: it lights
// every outdoor scene from the first frame and is updated/attached there); this file connects it to the
// rest of the app: server weather -> ctx.weather + the sky, the HUD clock / weather line, a 'sky'
// service (state, wind + wetness uniforms for materials / trees) and the TEST-ONLY override hook.
// Owner rule: there is NO player-facing control over time or weather — nothing here adds UI for it.
import type { Weather, WeatherCondition } from '../../../../shared/protocol-ext.ts';
import type { ZoneId } from '../../../../shared/types.ts';
import { formatLaClock, formatWeatherHud } from '../../sky/hud.ts';
import { fallbackWeather, type SkyState } from '../../sky/skyState.ts';
import type { SkySystem, WindUniforms } from '../../sky/skySystem.ts';
import { h, setText } from '../../ui/dom.ts';
import type { AppContext } from '../context.ts';

export interface SkyService {
  /** The live SkySystem (replaced on preset changes: read it each time, or listen to 'sky:rebuilt'). */
  readonly system: SkySystem;
  /** Smoothed lighting / weather state of this frame. */
  readonly state: SkyState;
  /** Shareable uniforms (wind for foliage / flags, wetness for ground). Re-read after 'sky:rebuilt'. */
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
  /** Epoch ms, an ISO string, or 'noon' | 'dusk' | 'night' | 'dawn' (today, Los Angeles local time). */
  time?: number | string;
  /** A condition name or a (partial) Weather report. */
  weather?: WeatherCondition | Partial<Weather>;
}

const PRESET_HOURS: Record<string, number> = { dawn: 6.4, noon: 12.5, dusk: 17.6, night: 23 };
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

/** Epoch ms of `hour` (decimal, LA wall clock) on the LA calendar day of `ref`. */
export function laTimeToday(hour: number, ref: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(ref);
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const nowH = (get('hour') % 24) + get('minute') / 60 + get('second') / 3600;
  return ref + (hour - nowH) * 3600_000;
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

  // ---- HUD: one compact line "3:07 PM · 64°F · Mostly Cloudy · Wind 8 mph W" (LA time, real weather)
  const line = h('div', { class: 'dim hud-sky', id: 'hud-sky', title: 'Real Los Angeles time and weather' });
  document.getElementById('hud-info')?.append(line);
  let acc = 1;
  game.addSystem((dt) => {
    acc += dt;
    if (acc < 1) return;
    acc = 0;
    const clock = formatLaClock(game.sky.controller.effectiveTime(game.net.serverNow()));
    const wx = formatWeatherHud(game.sky.controller.getWeather(), 'imperial');
    setText(line, wx ? `${clock} · ${wx}` : `${clock} · Los Angeles`);
  });

  // ---- TEST ONLY: pin the sky's clock / weather. Reachable from window.__game only, never from UI.
  Object.assign(ctx.testApi, {
    setSkyForTest: (input: SkyTestInput = {}) => {
      const now = game.net.serverNow();
      let timeMs: number | undefined;
      if (typeof input.time === 'number') timeMs = input.time;
      else if (typeof input.time === 'string') {
        timeMs = input.time in PRESET_HOURS ? laTimeToday(PRESET_HOURS[input.time], now) : Date.parse(input.time);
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
        shadows: game.renderer.shadowMap.enabled ? game.sky.lights.cascades : 0, attached: !!game.sky.group.parent,
      };
    },
  });
}
