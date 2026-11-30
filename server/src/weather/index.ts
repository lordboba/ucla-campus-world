// Live weather for the game world, from the US National Weather Service API (api.weather.gov,
// public domain data, no key). One shared poll per zone for all players.
//
// PUBLIC API
//   parseObservation(json, zone, now): Weather          pure; /stations/{id}/observations/latest -> Weather
//   inspectObservation(json, zone, now)                 same + { usable, skyKnown, fresh } quality flags
//   parseForecastPeriod(json, now): ForecastPeriod|null pure; current period of forecast/hourly
//   refineWithForecast(obs, period, zone, now)          merge rule for stale/incomplete observations
//   fallbackWeather(zone, now): Weather                 clear skies, source 'fallback'
//   class WeatherService({ zones, fetchImpl, now, refreshMs, userAgent, ... })
//       get(): Weather[]                 current value per zone, as copies (fallback until the first success)
//       refresh(force?): Promise<Weather[]>  refresh due zones; de-duplicated; never rejects
//       onChange(cb): () => void         fired once per refresh pass when rendered values changed
//       start() / stop()                 immediate refresh + unref'd timer
//   attachWeather(hubLike, service): () => void         S2CWeather on join and on change
//   Rules worth knowing: observations > 2 h old (STALE_OBSERVATION_MS) take sky/rain from the hourly
//   forecast; > 6 h old (MAX_OBSERVATION_AGE_MS) are ignored; precipMmH is capped at MAX_PRECIP_MM_H;
//   "in Vicinity" weather is not treated as weather at the station; non-finite/non-positive numeric
//   options fall back to their defaults. Worst case one refresh pass takes ~7 requests x timeoutMs
//   per zone (zones run in parallel) and onChange fires after the slowest zone finishes.
//   DEFAULT_WEATHER_ZONES (ucla, rosebowl), JACKIE_ROBINSON_STADIUM_ZONE (example extra zone)
//
// INTEGRATION (after the core server is finished; nothing here edits hub.ts / index.ts)
//   1. shared/types.ts: add S2CWeather (shared/protocol-ext.ts) to the S2C union. Extra zones
//      (e.g. 'jackierobinson') additionally need their id added to ZoneId; until then the zone
//      string is passed through on the wire as-is.
//   2. server/src/hub.ts: Hub.broadcast is private and there is no join hook. Add either
//        - a public `broadcast(msg: S2C)` and an `onJoin(cb: (send: (msg: S2C) => void) => void)`
//          whose callbacks run right after the 'welcome' is sent in the 'join' branch
//          (`for (const cb of joinHooks) cb((m) => this.sendTo(conn, m))`), or
//        - a small adapter object with those two methods around whatever the hub exposes.
//   3. server/src/index.ts (or server.ts where the Hub is created):
//        const weather = new WeatherService();        // zones default to ucla + rosebowl
//        const detach = attachWeather(hub, weather);
//        weather.start();
//        // on shutdown: weather.stop(); detach();
//      Behind an HTTP proxy run node with NODE_USE_ENV_PROXY=1 (no proxy is hardcoded here).
//   4. Client: handle { t: 'weather', weather: Weather[] } and pick the entry whose `zone`
//      matches the local player's zone. Until the first successful fetch (and whenever the API
//      has been down for longer than lastGoodTtlMs) entries have source 'fallback' (clear skies).
export { attachWeather, type WeatherHubLike, type WeatherSource } from './attach.ts';
export {
  MAX_OBSERVATION_AGE_MS, MAX_PRECIP_MM_H, STALE_OBSERVATION_MS, fallbackWeather, inspectObservation, parseForecastPeriod, parseObservation,
  parsePoints, parseStationIds, refineWithForecast, skyFromCover,
  toCelsius, toDegrees, toFraction, toMetres, toMetresPerSecond,
  type ForecastPeriod, type ParsedObservation, type WeatherZoneId,
} from './parse.ts';
export {
  DEFAULT_USER_AGENT, DEFAULT_WEATHER_ZONES, JACKIE_ROBINSON_STADIUM_ZONE, WeatherService, weatherBroadcastKey,
  type FetchLike, type WeatherServiceOptions, type WeatherZoneConfig,
} from './service.ts';
