import { describe, expect, it } from 'vitest';
import type { Weather } from '../../../shared/protocol-ext.ts';
import { compassPoint, conditionLabel, formatLaClock, formatWeatherHud } from '../../src/sky/hud.ts';
import { fallbackWeather } from '../../src/sky/skyState.ts';

const base: Weather = {
  zone: 'ucla', source: 'nws', station: 'KSMO', observedAt: 0, fetchedAt: 0, condition: 'cloudy',
  description: 'Mostly Cloudy', cloudCover: 0.75, precipMmH: 0, visibilityM: 16000, tempC: 17.8,
  windSpeedMs: 3.6, windDirDeg: 270, humidity: 0.7,
};

describe('formatWeatherHud', () => {
  it('formats the imperial line from the spec', () => {
    expect(formatWeatherHud(base, 'imperial')).toBe('64°F · Mostly Cloudy · Wind 8 mph W');
  });
  it('formats metric', () => {
    expect(formatWeatherHud(base, 'metric')).toBe('18°C · Mostly Cloudy · Wind 13 km/h W');
  });
  it('defaults to imperial', () => {
    expect(formatWeatherHud(base)).toBe(formatWeatherHud(base, 'imperial'));
  });
  it('skips null temperature / wind and falls back to the condition label', () => {
    expect(formatWeatherHud({ ...base, tempC: null, windSpeedMs: null, windDirDeg: null, description: '' })).toBe('Cloudy');
    expect(formatWeatherHud({ ...base, tempC: null })).toBe('Mostly Cloudy · Wind 8 mph W');
    expect(formatWeatherHud({ ...base, windDirDeg: null })).toBe('64°F · Mostly Cloudy · Wind 8 mph');
    expect(formatWeatherHud({ ...base, tempC: NaN, windSpeedMs: NaN })).toBe('Mostly Cloudy');
  });
  it('says Calm for no wind and handles negative temperatures', () => {
    expect(formatWeatherHud({ ...base, windSpeedMs: 0.1 })).toBe('64°F · Mostly Cloudy · Calm');
    expect(formatWeatherHud({ ...base, tempC: -3.4, windSpeedMs: 0 }, 'metric')).toBe('-3°C · Mostly Cloudy · Calm');
  });
  it('handles the server fallback report and no report at all', () => {
    expect(formatWeatherHud(fallbackWeather('ucla', 1))).toBe('Clear');
    expect(formatWeatherHud(null)).toBe('');
    expect(formatWeatherHud(undefined)).toBe('');
  });
});

describe('compassPoint / conditionLabel', () => {
  it('names 16 points and wraps', () => {
    expect(compassPoint(0)).toBe('N');
    expect(compassPoint(359)).toBe('N');
    expect(compassPoint(45)).toBe('NE');
    expect(compassPoint(202.5)).toBe('SSW');
    expect(compassPoint(-90)).toBe('W');
    expect(compassPoint(720 + 180)).toBe('S');
  });
  it('labels every condition', () => {
    expect(conditionLabel('partly-cloudy')).toBe('Partly Cloudy');
    expect(conditionLabel('thunderstorm')).toBe('Thunderstorm');
  });
});

describe('formatLaClock', () => {
  it('shows Pacific time with DST', () => {
    expect(formatLaClock(Date.parse('2025-06-21T22:07:00Z'))).toBe('3:07 PM');  // PDT = UTC-7
    expect(formatLaClock(Date.parse('2025-12-21T22:07:00Z'))).toBe('2:07 PM');  // PST = UTC-8
    expect(formatLaClock(Date.parse('2025-12-21T08:00:00Z'))).toBe('12:00 AM');
    expect(formatLaClock(Date.parse('2025-06-21T22:07:09Z'), true)).toBe('3:07:09 PM');
  });
});
