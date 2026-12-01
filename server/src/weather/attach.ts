// Glue between WeatherService and the player hub, written against a minimal interface so it
// does not depend on (or modify) server/src/hub.ts. See index.ts for the wiring steps.
import type { S2CWeather, Weather } from '../../../shared/protocol-ext.ts';

/** What attachWeather needs from the hub. */
export interface WeatherHubLike {
  /** Send to every joined player. */
  broadcast(msg: S2CWeather): void;
  /**
   * Register a callback invoked once for each player right after their 'welcome';
   * `send` delivers a message to that player only. May return an unsubscribe function.
   */
  onJoin(cb: (send: (msg: S2CWeather) => void) => void): (() => void) | void;
}

export interface WeatherSource {
  get(): Weather[];
  onChange(cb: (weather: Weather[]) => void): () => void;
}

/**
 * Sends `{ t: 'weather', weather }` to each player on join and to everyone when the weather
 * changes. Returns a detach function. Does not start the service (call service.start()).
 */
export function attachWeather(hub: WeatherHubLike, service: WeatherSource): () => void {
  const offJoin = hub.onJoin((send) => {
    try { send({ t: 'weather', weather: service.get() }); } catch { /* socket gone */ }
  });
  const offChange = service.onChange((weather) => {
    try { hub.broadcast({ t: 'weather', weather }); } catch { /* never break the refresh loop */ }
  });
  return () => {
    offChange();
    if (typeof offJoin === 'function') offJoin();
  };
}
