// WeatherService: polls api.weather.gov for each configured zone, at most once per zone per
// refresh interval no matter how many players are connected, and keeps the latest value in memory.
// Flow per zone (documented NWS flow): GET /points/{lat},{lon} (cached) -> observationStations
// (cached 24 h) -> /stations/{id}/observations/latest, nearest station first, moving on to the next
// when one has no/stale data; the hourly forecast fills in when observations are stale/incomplete.
// Nothing here throws to callers: failures degrade to the last good value, then to clear skies.
import type { Weather } from '../../../shared/protocol-ext.ts';
import {
  fallbackWeather, inspectObservation, parseForecastPeriod, parsePoints, parseStationIds, refineWithForecast,
  type ForecastPeriod, type ParsedObservation, type WeatherZoneId,
} from './parse.ts';

export interface WeatherZoneConfig { zone: WeatherZoneId; lat: number; lon: number }

/** Zone anchors (WGS84). Matches the `origin` of client/public/world/<zone>.json. */
export const DEFAULT_WEATHER_ZONES: readonly WeatherZoneConfig[] = [
  { zone: 'ucla', lat: 34.071, lon: -118.444 },
  { zone: 'rosebowl', lat: 34.1613, lon: -118.1676 },
];
/** Example of an extra zone: pass `[...DEFAULT_WEATHER_ZONES, JACKIE_ROBINSON_STADIUM_ZONE]`. */
export const JACKIE_ROBINSON_STADIUM_ZONE: WeatherZoneConfig = { zone: 'jackierobinson', lat: 34.0631, lon: -118.459 };

export const DEFAULT_USER_AGENT = 'ucla-campus-world/0.1 (campus game server)';

/** The subset of fetch() the service uses; global fetch satisfies it. */
export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface WeatherServiceOptions {
  zones?: readonly WeatherZoneConfig[];
  /** Defaults to global fetch (set NODE_USE_ENV_PROXY=1 if the host needs an HTTP proxy). */
  fetchImpl?: FetchLike;
  now?: () => number;
  /** Minimum time between refreshes of one zone. Default 10 minutes. */
  refreshMs?: number;
  userAgent?: string;
  /** Per-request timeout. Default 8 s. */
  timeoutMs?: number;
  /** How many of the nearest stations to try per refresh. Default 4. */
  maxStations?: number;
  /** Cap for the failure backoff (refreshMs, 2x, 4x, ... up to this). Default 1 h. */
  maxBackoffMs?: number;
  /** How long a last good value keeps being served while refreshes fail. Default 3 h. */
  lastGoodTtlMs?: number;
  baseUrl?: string;
  /** Diagnostics sink; default is silent. */
  log?: (message: string) => void;
}

const STATIONS_TTL_MS = 24 * 60 * 60 * 1000;

interface ZoneState {
  cfg: WeatherZoneConfig;
  points: { stationsUrl: string; forecastHourlyUrl: string | null } | null;
  stations: string[] | null;
  stationsAt: number;
  lastGood: Weather | null;
  current: Weather;
  key: string;
  failures: number;
  nextAttemptAt: number;
  inflight: Promise<void> | null;
}

const bucket = (v: number | null, step: number): number | null => (v === null ? null : Math.round(v / step) * step);

/**
 * The values clients render. Timestamps are excluded and measurements are bucketed so sensor
 * jitter (17.2 -> 17.3 degC) does not cause a broadcast every refresh.
 */
export function weatherBroadcastKey(w: Weather): string {
  return JSON.stringify([
    w.zone, w.source, w.station ?? null, w.condition, w.description,
    bucket(w.cloudCover, 0.05), bucket(w.precipMmH, 0.1), bucket(w.visibilityM, 500),
    bucket(w.tempC, 0.5), bucket(w.windSpeedMs, 0.5), bucket(w.windDirDeg, 10), bucket(w.humidity, 0.05),
  ]);
}

export class WeatherService {
  private readonly zones: ZoneState[];
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly refreshMs: number;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly maxStations: number;
  private readonly maxBackoffMs: number;
  private readonly lastGoodTtlMs: number;
  private readonly baseUrl: string;
  private readonly log: (message: string) => void;
  private readonly listeners = new Set<(weather: Weather[]) => void>();
  private dirty = false;
  private running = false;
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: WeatherServiceOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? Date.now;
    // Non-finite / non-positive numbers fall back to the defaults (a NaN interval would otherwise
    // disable the rate limit and hammer the API).
    this.refreshMs = Math.max(1000, num(opts.refreshMs, 10 * 60 * 1000));
    this.userAgent = opts.userAgent || DEFAULT_USER_AGENT;
    this.timeoutMs = Math.max(1, num(opts.timeoutMs, 8000));
    this.maxStations = Math.max(1, Math.floor(num(opts.maxStations, 4)));
    this.maxBackoffMs = Math.max(this.refreshMs, num(opts.maxBackoffMs, 60 * 60 * 1000));
    this.lastGoodTtlMs = num(opts.lastGoodTtlMs, 3 * 60 * 60 * 1000);
    this.baseUrl = (opts.baseUrl ?? 'https://api.weather.gov').replace(/\/+$/, '');
    this.log = opts.log ?? (() => {});
    const t = this.now();
    const seen = new Set<string>();
    this.zones = [];
    for (const cfg of opts.zones ?? DEFAULT_WEATHER_ZONES) {
      if (seen.has(cfg.zone) || !Number.isFinite(cfg.lat) || !Number.isFinite(cfg.lon)) continue;
      seen.add(cfg.zone);
      const current = fallbackWeather(cfg.zone, t);
      this.zones.push({
        cfg: { ...cfg }, points: null, stations: null, stationsAt: 0, lastGood: null,
        current, key: weatherBroadcastKey(current), failures: 0, nextAttemptAt: 0, inflight: null,
      });
    }
  }

  /** Current weather for every configured zone, in config order (copies). Synchronous, never throws. */
  get(): Weather[] {
    return this.zones.map((z) => ({ ...z.current }));
  }

  /** Subscribe to broadcast-relevant changes (see weatherBroadcastKey). Returns an unsubscribe. */
  onChange(cb: (weather: Weather[]) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /**
   * Refresh every zone that is due (all zones when `force`). Concurrent calls share the in-flight
   * request chain of each zone. Resolves with get(); never rejects.
   */
  async refresh(force = false): Promise<Weather[]> {
    await Promise.all(this.zones.map((z) => this.refreshZone(z, force)));
    if (this.dirty) {
      this.dirty = false;
      const snapshot = this.get();
      for (const cb of [...this.listeners]) {
        try { cb(snapshot); } catch (err) { this.log(`[weather] onChange listener threw: ${String(err)}`); }
      }
    }
    return this.get();
  }

  /** Refresh now, then keep refreshing on an unref'd timer (does not keep the process alive). */
  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loop(++this.generation);
  }

  stop(): void {
    this.running = false;
    this.generation++; // a loop still awaiting its refresh must not re-arm after stop()/start()
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async loop(gen: number): Promise<void> {
    await this.refresh();
    if (!this.running || gen !== this.generation) return;
    let next = Infinity;
    for (const z of this.zones) next = Math.min(next, z.nextAttemptAt);
    const delay = Math.min(this.refreshMs, Math.max(1000, next - this.now()));
    this.timer = setTimeout(() => { this.timer = null; void this.loop(gen); }, Number.isFinite(delay) ? delay : this.refreshMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private refreshZone(z: ZoneState, force: boolean): Promise<void> {
    if (z.inflight) return z.inflight;
    if (!force && this.now() < z.nextAttemptAt) return Promise.resolve();
    const p = this.runRefresh(z).finally(() => { z.inflight = null; });
    z.inflight = p;
    return p;
  }

  private async runRefresh(z: ZoneState): Promise<void> {
    try {
      const w = await this.fetchZone(z);
      z.lastGood = w;
      z.failures = 0;
      z.nextAttemptAt = this.now() + this.refreshMs;
      this.setCurrent(z, w);
    } catch (err) {
      const t = this.now();
      z.failures++;
      z.nextAttemptAt = t + Math.min(this.maxBackoffMs, this.refreshMs * 2 ** Math.min(z.failures - 1, 20));
      this.log(`[weather] ${z.cfg.zone}: refresh failed (${z.failures}x): ${err instanceof Error ? err.message : String(err)}`);
      const good = z.lastGood;
      if (good && t - good.fetchedAt <= this.lastGoodTtlMs) this.setCurrent(z, good);
      else if (z.current.source !== 'fallback') this.setCurrent(z, fallbackWeather(z.cfg.zone, t));
    }
  }

  private setCurrent(z: ZoneState, w: Weather): void {
    z.current = w;
    const key = weatherBroadcastKey(w);
    if (key !== z.key) {
      z.key = key;
      this.dirty = true;
    }
  }

  private async fetchZone(z: ZoneState): Promise<Weather> {
    if (!z.points) {
      // NWS accepts at most 4 decimals in /points (more precision answers with a redirect).
      const url = `${this.baseUrl}/points/${trimCoord(z.cfg.lat)},${trimCoord(z.cfg.lon)}`;
      const points = parsePoints(await this.fetchJson(url));
      if (!points) throw new Error('points response has no observationStations');
      z.points = points;
    }
    if (!z.stations || this.now() - z.stationsAt > STATIONS_TTL_MS) {
      try {
        const ids = parseStationIds(await this.fetchJson(z.points.stationsUrl));
        if (ids.length === 0) throw new Error('station list is empty');
        z.stations = ids;
        z.stationsAt = this.now();
      } catch (err) {
        if (!z.stations) throw err; // otherwise keep using the previous list
      }
    }

    let best: ParsedObservation | null = null;
    let lastError: unknown = null;
    for (const id of z.stations!.slice(0, this.maxStations)) {
      let parsed: ParsedObservation;
      try {
        const json = await this.fetchJson(`${this.baseUrl}/stations/${encodeURIComponent(id)}/observations/latest`);
        parsed = inspectObservation(json, z.cfg.zone, this.now());
      } catch (err) {
        lastError = err;
        continue;
      }
      if (!parsed.usable) continue;
      if (!parsed.weather.station) parsed.weather.station = id;
      if (!best || score(parsed) > score(best)) best = parsed;
      if (parsed.fresh && parsed.skyKnown) break;
    }

    const w = best?.weather;
    const complete = best !== null && best.fresh && best.skyKnown &&
      w!.tempC !== null && w!.windSpeedMs !== null && w!.humidity !== null;
    if (complete) return w!;

    let period: ForecastPeriod | null = null;
    if (z.points.forecastHourlyUrl) {
      try {
        period = parseForecastPeriod(await this.fetchJson(z.points.forecastHourlyUrl), this.now());
      } catch (err) {
        lastError = err;
      }
    }
    const refined = refineWithForecast(best, period, z.cfg.zone, this.now());
    if (!refined) throw lastError instanceof Error ? lastError : new Error('no station reported usable data');
    return refined;
  }

  private async fetchJson(url: string): Promise<unknown> {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Race as well as abort: an injected fetch may ignore the signal.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`timeout after ${this.timeoutMs} ms: ${url}`));
        ctrl.abort();
      }, this.timeoutMs);
      (timer as { unref?: () => void }).unref?.();
    });
    try {
      const work = (async () => {
        const res = await this.fetchImpl(url, {
          headers: { 'User-Agent': this.userAgent, Accept: 'application/geo+json' },
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
        return await res.json();
      })();
      work.catch(() => {}); // a late rejection after the timeout won must not be unhandled
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}

const num = (v: number | undefined, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : dflt);
const score = (p: ParsedObservation): number => (p.fresh ? 2 : 0) + (p.skyKnown ? 1 : 0);
const trimCoord = (v: number): string => String(Number(v.toFixed(4)));
