// Additive extensions to the wire protocol and shared gameplay contracts (weather, traversal).
// Kept in a separate file so feature modules can be built and tested independently of
// shared/types.ts; the unions below are merged into C2S / S2C at integration time.
// Quest contracts live in shared/quests.ts.
import type { ZoneId } from './types.ts';

// ---------------- weather (server fetches api.weather.gov, shared by all players) ----------------
export type WeatherCondition =
  | 'clear' | 'partly-cloudy' | 'cloudy' | 'overcast' | 'fog' | 'drizzle' | 'rain' | 'thunderstorm';

export interface Weather {
  zone: ZoneId;
  source: 'nws' | 'fallback';      // 'fallback' = API unavailable, clear skies assumed
  station?: string;                // NWS station id, e.g. "KSMO"
  observedAt: number;              // epoch ms of the observation (fetch time for 'fallback')
  fetchedAt: number;               // epoch ms
  condition: WeatherCondition;
  description: string;             // NWS textDescription, e.g. "Mostly Cloudy"
  cloudCover: number;              // 0..1
  precipMmH: number;               // >= 0, rain rate estimate
  visibilityM: number | null;
  tempC: number | null;
  windSpeedMs: number | null;
  windDirDeg: number | null;       // direction the wind comes FROM, degrees clockwise from north
  humidity: number | null;         // 0..1
}
export type S2CWeather = { t: 'weather'; weather: Weather[] }; // sent on join and whenever a refresh changes it

// ---------------- traversal (grapple-and-swing) ----------------
// Additional PlayerState.anim values and an optional grapple anchor so remote lines can be drawn.
export type TraversalAnim = 'fall' | 'swing' | 'wallrun' | 'climb' | 'roll';
export interface PlayerTraversalExt {
  /** Grapple anchor in zone coordinates while a line is attached, else null/absent. */
  g?: [number, number, number] | null;
}

/** Graphics quality presets used by every client feature module. */
export type QualityPreset = 'phone' | 'laptop' | 'desktop';
