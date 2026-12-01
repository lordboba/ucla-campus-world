// Injected ambient state + pure scheduling (who/what is out at this hour, in this weather).
// Everything here is a pure function of the state so it is unit-testable.

import type { QualityPreset, WeatherCondition } from '../../../shared/protocol-ext.ts';
import { clamp, smoothstep } from './rng.ts';

export interface AmbientWeather {
  condition: WeatherCondition | string;
  precipMmH: number;
  tempC?: number | null;
  windSpeedMs?: number | null;
  /** Direction the wind comes FROM, degrees clockwise from north. */
  windDirDeg?: number | null;
}

export interface AmbientState {
  /** Real Los Angeles local time as fractional hours, 0 <= hourLA < 24 (9:55 am = 9.9167). */
  hourLA: number;
  isWeekend?: boolean;
  /** Real LA month 1..12 (drives jacaranda petals in May-June, autumn leaves). */
  monthLA?: number;
  weather: AmbientWeather;
  quality: QualityPreset;
}

/** Real LA wall-clock parts for an epoch time (uses the IANA zone, so DST is right). */
export function laClock(nowMs: number): { hourLA: number; isWeekend: boolean; monthLA: number } {
  const parts = LA_FMT.formatToParts(new Date(nowMs));
  let h = 0, m = 0, s = 0, mo = 1, wd = 'Mon';
  for (const p of parts) {
    if (p.type === 'hour') h = Number(p.value) % 24;
    else if (p.type === 'minute') m = Number(p.value);
    else if (p.type === 'second') s = Number(p.value);
    else if (p.type === 'month') mo = Number(p.value);
    else if (p.type === 'weekday') wd = p.value;
  }
  return { hourLA: h + m / 60 + s / 3600, isWeekend: wd === 'Sat' || wd === 'Sun', monthLA: mo };
}
const LA_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', hour12: false, hour: 'numeric', minute: 'numeric', second: 'numeric', month: 'numeric', weekday: 'short',
});

/** Convenience: build the state from the clock + the server weather report. */
export function ambientStateAt(nowMs: number, weather: AmbientWeather, quality: QualityPreset): AmbientState {
  const c = laClock(nowMs);
  return { hourLA: c.hourLA, isWeekend: c.isWeekend, monthLA: c.monthLA, weather, quality };
}

// ---------------------------------------------------------------- budgets

export interface AmbientBudget {
  students: number; squirrels: number; flocks: number; birdsPerFlock: number; buses: number;
  petals: number; emitterParticles: number; crowd: number;
}
/** Pool sizes per preset. Phone is deliberately minimal. */
export const BUDGETS: Record<QualityPreset, AmbientBudget> = {
  phone: { students: 6, squirrels: 2, flocks: 1, birdsPerFlock: 5, buses: 1, petals: 0, emitterParticles: 0, crowd: 300 },
  laptop: { students: 30, squirrels: 5, flocks: 2, birdsPerFlock: 7, buses: 2, petals: 160, emitterParticles: 40, crowd: 1200 },
  desktop: { students: 60, squirrels: 8, flocks: 3, birdsPerFlock: 9, buses: 3, petals: 360, emitterParticles: 70, crowd: 3000 },
};

// ---------------------------------------------------------------- weather helpers

export function isRaining(w: AmbientWeather): boolean {
  return w.precipMmH >= 0.1 || w.condition === 'rain' || w.condition === 'drizzle' || w.condition === 'thunderstorm' || w.condition === 'heavy-rain';
}
/** 0 dry .. 1 downpour. */
export function rainAmount(w: AmbientWeather): number {
  if (!isRaining(w)) return 0;
  const base = w.condition === 'thunderstorm' ? 0.8 : w.condition === 'drizzle' ? 0.2 : 0.35;
  return clamp(Math.max(base, w.precipMmH / 8), 0, 1);
}
/** Unit-less wind vector (x east, z south) the air moves TOWARDS, scaled by speed in m/s. */
export function windVector(w: AmbientWeather, out: { x: number; z: number } = { x: 0, z: 0 }): { x: number; z: number } {
  const sp = w.windSpeedMs ?? 2.5, from = ((w.windDirDeg ?? 260) * Math.PI) / 180;
  // "from" bearing b (clockwise from north): the air comes from (sin b, -cos b) and moves the opposite way
  out.x = -Math.sin(from) * sp; out.z = Math.cos(from) * sp;
  return out;
}

// ---------------------------------------------------------------- students

/** Share of the pool that is out at a given hour on a weekday (piecewise linear between the knots). */
const DAY_CURVE = [0.04, 0.03, 0.02, 0.02, 0.03, 0.06, 0.12, 0.3, 0.52, 0.6, 0.62, 0.66, 0.7, 0.66, 0.62, 0.6, 0.58, 0.55, 0.48, 0.4, 0.32, 0.22, 0.14, 0.08];

export function dayShare(hourLA: number): number {
  const h = ((hourLA % 24) + 24) % 24, i = Math.floor(h), f = h - i;
  return DAY_CURVE[i] + (DAY_CURVE[(i + 1) % 24] - DAY_CURVE[i]) * f;
}

/**
 * Class-change rush: UCLA classes end at :50 and start on the hour, so 0..1 ramps up from :47,
 * holds :50-:00 and fades by :04, on weekdays for the 8 am .. 5 pm class blocks.
 */
export function classRush(hourLA: number, isWeekend = false): number {
  if (isWeekend) return 0;
  const h = ((hourLA % 24) + 24) % 24, hour = Math.floor(h), min = (h - hour) * 60;
  if (min >= 47) return hour >= 8 && hour <= 17 ? smoothstep(47, 50, min) : 0;
  if (min < 4) return hour >= 9 && hour <= 18 ? 1 - smoothstep(0, 4, min) : 0;
  return 0;
}

export interface StudentSchedule {
  /** How many of the pool should be out now. */
  target: number;
  /** 0..1 class-change rush. */
  rush: number;
  /** Walking speed multiplier (hurrying in rain / late for class). */
  speedMul: number;
  /** Share carrying an umbrella. */
  umbrella: number;
  /** Probability that a finished trip is followed by a sit/idle stop. */
  linger: number;
}

export function studentSchedule(s: AmbientState, pool = BUDGETS[s.quality].students, out?: StudentSchedule): StudentSchedule {
  const o = out ?? { target: 0, rush: 0, speedMul: 1, umbrella: 0, linger: 0 };
  const rush = classRush(s.hourLA, s.isWeekend), rain = rainAmount(s.weather);
  let share = dayShare(s.hourLA) * (s.isWeekend ? 0.45 : 1) * (1 + 0.9 * rush);
  share *= 1 - 0.65 * smoothstep(0, 0.8, rain);
  o.rush = rush;
  o.target = pool <= 0 ? 0 : Math.min(pool, Math.round(pool * clamp(share, 0, 1)));
  // a lone night owl rather than nobody, when there is room for one
  if (pool >= 4 && o.target === 0 && rain < 0.5) o.target = 1;
  o.speedMul = 1 + 0.18 * rush + 0.3 * smoothstep(0, 0.4, rain);
  o.umbrella = rain <= 0 ? 0 : clamp(0.35 + rain, 0, 0.85);
  o.linger = rain > 0 ? 0 : 0.45 * (1 - rush);
  return o;
}

// ---------------------------------------------------------------- effects

/** Lawn sprinklers run before the campus wakes up, never in the rain. */
export function sprinklersOn(s: AmbientState): boolean {
  return s.hourLA >= 5 && s.hourLA < 7.25 && !isRaining(s.weather);
}
/** Steam shows over the tunnel hatches on cold mornings (0..1). */
export function steamStrength(s: AmbientState): number {
  const t = s.weather.tempC;
  if (t === null || t === undefined) return 0;
  const cold = 1 - smoothstep(9, 15, t);
  const morning = smoothstep(4.5, 5.5, s.hourLA) * (1 - smoothstep(9, 10.5, s.hourLA));
  return cold * morning;
}

export type DriftKind = 'jacaranda' | 'autumn' | 'leaves';
export interface DriftPlan { kind: DriftKind; /** 0..1 share of the particle pool in the air. */ density: number; colorA: number; colorB: number; }
/** What drifts on the wind: jacaranda blossom in May-June (real date), turning leaves in autumn, a few green leaves otherwise. */
export function driftPlan(s: AmbientState, out?: DriftPlan): DriftPlan {
  const o = out ?? { kind: 'leaves' as DriftKind, density: 0, colorA: 0, colorB: 0 };
  const m = s.monthLA ?? 1, wind = s.weather.windSpeedMs ?? 2.5, gust = smoothstep(1, 9, wind);
  if (m === 5 || m === 6) { o.kind = 'jacaranda'; o.density = 0.55 + 0.45 * gust; o.colorA = 0x8f6fd6; o.colorB = 0xb79cf0; }
  else if (m >= 10 && m <= 12) { o.kind = 'autumn'; o.density = 0.3 + 0.6 * gust; o.colorA = 0xc9822e; o.colorB = 0xd9b44a; }
  else { o.kind = 'leaves'; o.density = 0.12 + 0.5 * gust; o.colorA = 0x7c9a4a; o.colorB = 0xa9b86a; }
  if (isRaining(s.weather)) o.density *= 0.35; // wet leaves stay down
  return o;
}

/** 0 day .. 1 night, for headlights and lit windows. */
export function nightAmount(hourLA: number): number {
  const h = ((hourLA % 24) + 24) % 24;
  return h < 12 ? 1 - smoothstep(5.6, 6.8, h) : smoothstep(17.2, 18.6, h);
}
