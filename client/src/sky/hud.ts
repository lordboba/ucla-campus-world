// Pure HUD text helpers: weather line and the local Los Angeles clock.

import type { Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';

export type UnitSystem = 'imperial' | 'metric';

const CONDITION_LABEL: Record<WeatherCondition, string> = {
  clear: 'Clear', 'partly-cloudy': 'Partly Cloudy', cloudy: 'Cloudy', overcast: 'Overcast', fog: 'Fog',
  drizzle: 'Drizzle', rain: 'Rain', thunderstorm: 'Thunderstorm',
};
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

function finite(v: number | null | undefined): v is number { return typeof v === 'number' && Number.isFinite(v); }

/** 16-point compass name for a bearing in degrees (any real number). */
export function compassPoint(deg: number): string {
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return COMPASS[i];
}

/** Human label for a condition code, e.g. 'partly-cloudy' -> 'Partly Cloudy'. */
export function conditionLabel(condition: WeatherCondition): string {
  return CONDITION_LABEL[condition] ?? 'Clear';
}

/**
 * One-line weather summary for the HUD, e.g. '64°F · Mostly Cloudy · Wind 8 mph W'.
 * Missing fields are skipped; `null` weather (no report yet) gives '' so the HUD can hide the line.
 * The wind direction is where the wind comes FROM, as in a forecast.
 */
export function formatWeatherHud(weather: Weather | null | undefined, units: UnitSystem = 'imperial'): string {
  if (!weather) return '';
  const parts: string[] = [];
  if (finite(weather.tempC)) {
    parts.push(units === 'imperial' ? `${Math.round(weather.tempC * 9 / 5 + 32)}°F` : `${Math.round(weather.tempC)}°C`);
  }
  const desc = typeof weather.description === 'string' ? weather.description.trim() : '';
  parts.push(desc || conditionLabel(weather.condition));
  if (finite(weather.windSpeedMs) && weather.windSpeedMs >= 0) {
    const v = Math.round(units === 'imperial' ? weather.windSpeedMs * 2.236936 : weather.windSpeedMs * 3.6);
    if (v < 1) parts.push('Calm');
    else {
      const unit = units === 'imperial' ? 'mph' : 'km/h';
      parts.push(finite(weather.windDirDeg) ? `Wind ${v} ${unit} ${compassPoint(weather.windDirDeg)}` : `Wind ${v} ${unit}`);
    }
  }
  return parts.join(' · ');
}

let clockFmt: Intl.DateTimeFormat | null = null;
let clockFmtSeconds: Intl.DateTimeFormat | null = null;

/** Local Los Angeles wall-clock time for an epoch-ms instant, e.g. '3:07 PM' (DST aware). */
export function formatLaClock(nowMs: number, withSeconds = false): string {
  // Intl throws a RangeError on NaN / out-of-range dates; the HUD must never throw.
  if (!Number.isFinite(nowMs) || Math.abs(nowMs) > 8.64e15) return '--:--';
  if (withSeconds) {
    clockFmtSeconds ??= new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
    return clockFmtSeconds.format(nowMs).replace(/\u202f/g, ' ');
  }
  clockFmt ??= new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit', hour12: true });
  return clockFmt.format(nowMs).replace(/\u202f/g, ' ');
}
