import { describe, expect, it } from 'vitest';
import type { Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';
import { compassPoint, conditionLabel, formatLaClock, formatWeatherHud } from '../../src/sky/hud.ts';
import { fallbackWeather } from '../../src/sky/skyState.ts';

const base: Weather = {
  zone: 'ucla', source: 'nws', station: 'KSMO', observedAt: 0, fetchedAt: 0, condition: 'cloudy',
  description: 'Mostly Cloudy', cloudCover: 0.75, precipMmH: 0, visibilityM: 16000, tempC: 17.8,
  windSpeedMs: 3.6, windDirDeg: 270, humidity: 0.7,
};

describe('hud formatting', () => {
  it('formatWeatherHud: units, missing fields, calm, fallback report and garbage', () => {
    const cases: [Weather | null | undefined, 'imperial' | 'metric' | undefined, string][] = [
      [base, 'imperial', '64°F · Mostly Cloudy · Wind 8 mph W'],
      [base, 'metric', '18°C · Mostly Cloudy · Wind 13 km/h W'],
      [base, undefined, '64°F · Mostly Cloudy · Wind 8 mph W'], // defaults to imperial
      [{ ...base, tempC: null, windSpeedMs: null, windDirDeg: null, description: '' }, undefined, 'Cloudy'],
      [{ ...base, tempC: null }, undefined, 'Mostly Cloudy · Wind 8 mph W'],
      [{ ...base, windDirDeg: null }, undefined, '64°F · Mostly Cloudy · Wind 8 mph'],
      [{ ...base, tempC: NaN, windSpeedMs: NaN }, undefined, 'Mostly Cloudy'],
      [{ ...base, windSpeedMs: 0.1 }, undefined, '64°F · Mostly Cloudy · Calm'],
      [{ ...base, tempC: -3.4, windSpeedMs: 0 }, 'metric', '-3°C · Mostly Cloudy · Calm'],
      [{ ...base, tempC: -0.2, windSpeedMs: 0.1, description: '', condition: 'clear' }, 'metric', '0°C · Clear · Calm'],
      [{ ...base, condition: 'rain', tempC: NaN, windSpeedMs: -1, description: '   ' }, undefined, 'Rain'],
      [{} as Weather, undefined, 'Clear'],
      [fallbackWeather('ucla', 1), undefined, 'Clear'],
      [null, undefined, ''],
      [undefined, undefined, ''],
    ];
    for (const [w, units, want] of cases) expect(formatWeatherHud(w, units)).toBe(want);
  });

  it('compassPoint wraps 16 points; conditionLabel title-cases', () => {
    for (const [deg, want] of [[0, 'N'], [359, 'N'], [45, 'NE'], [202.5, 'SSW'], [-90, 'W'], [900, 'S']] as const) {
      expect(compassPoint(deg)).toBe(want);
    }
    for (const [c, want] of [['partly-cloudy', 'Partly Cloudy'], ['thunderstorm', 'Thunderstorm']] as const) {
      expect(conditionLabel(c as WeatherCondition)).toBe(want);
    }
  });

  it('formatLaClock shows Pacific time with DST and placeholders for bad clocks', () => {
    const cases: [number, boolean, string][] = [
      [Date.parse('2025-06-21T22:07:00Z'), false, '3:07 PM'],   // PDT = UTC-7
      [Date.parse('2025-12-21T22:07:00Z'), false, '2:07 PM'],   // PST = UTC-8
      [Date.parse('2025-12-21T08:00:00Z'), false, '12:00 AM'],
      [Date.parse('2025-06-21T22:07:09Z'), true, '3:07:09 PM'],
      [0, false, '4:00 PM'],                                     // 1969-12-31 16:00 PST
      [NaN, false, '--:--'],
      [Infinity, true, '--:--'],
      [1e300, false, '--:--'],
    ];
    for (const [t, sec, want] of cases) expect(formatLaClock(t, sec)).toBe(want);
  });
});
