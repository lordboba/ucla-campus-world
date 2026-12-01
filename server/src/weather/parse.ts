// Pure parsing of US National Weather Service (api.weather.gov) GeoJSON into the game's Weather
// contract (shared/protocol-ext.ts). No I/O, no clock access: `now` is always passed in.
// Every field of the NWS responses is treated as optional/nullable, and physical quantities are
// converted according to the unitCode carried by the response (never assumed).
import type { Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';
import type { ZoneId } from '../../../shared/types.ts';

/** Zone ids known to shared/types.ts plus any extra zone the integrator configures. */
export type WeatherZoneId = ZoneId | (string & {});

/** An observation older than this is "stale": the hourly forecast is preferred for sky/precip. */
export const STALE_OBSERVATION_MS = 2 * 60 * 60 * 1000;
/** An observation older than this is not used at all (stations that went offline keep serving their last report). */
export const MAX_OBSERVATION_AGE_MS = 6 * 60 * 60 * 1000;
/** Upper bound for precipMmH: a broken gauge must not reach clients as an absurd rain rate. */
export const MAX_PRECIP_MM_H = 100;

// ---------------------------------------------------------------- small helpers

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** `{ unitCode: "wmoUnit:degC", value: 17.2 }` -> `{ v: 17.2, unit: "degC" }`; null when no value. */
function quantity(q: unknown): { v: number; unit: string } | null {
  if (!isRec(q)) return null;
  const v = finite(q.value);
  if (v === null) return null;
  return { v, unit: str(q.unitCode).trim().replace(/^[A-Za-z]+:/, '') };
}

const LENGTH_M: Record<string, number> = {
  m: 1, km: 1000, cm: 0.01, mm: 0.001,
  '[mi_us]': 1609.344, '[mi_i]': 1609.344, mi: 1609.344,
  '[ft_i]': 0.3048, '[ft_us]': 0.3048, ft: 0.3048,
  '[in_i]': 0.0254, '[in_us]': 0.0254, in: 0.0254,
};
const SPEED_MS: Record<string, number> = {
  'm_s-1': 1, 'km_h-1': 1 / 3.6,
  kn: 0.514444, '[kn_i]': 0.514444, kt: 0.514444,
  'mi_h-1': 0.44704, '[mi_i]_h-1': 0.44704, '[mi_us]_h-1': 0.44704, mph: 0.44704,
};

/** Length quantity -> metres. Unknown or missing unitCode -> null. */
export function toMetres(q: unknown): number | null {
  const x = quantity(q);
  if (!x) return null;
  const f = LENGTH_M[x.unit];
  return f === undefined ? null : x.v * f;
}
/** Speed quantity -> m/s. */
export function toMetresPerSecond(q: unknown): number | null {
  const x = quantity(q);
  if (!x) return null;
  const f = SPEED_MS[x.unit];
  return f === undefined ? null : x.v * f;
}
/** Temperature quantity -> degrees Celsius. */
export function toCelsius(q: unknown): number | null {
  const x = quantity(q);
  if (!x) return null;
  if (x.unit === 'degC' || x.unit === 'Cel') return x.v;
  if (x.unit === 'degF' || x.unit === '[degF]') return (x.v - 32) * (5 / 9);
  if (x.unit === 'K') return x.v - 273.15;
  return null;
}
/** Percent quantity -> 0..1. */
export function toFraction(q: unknown): number | null {
  const x = quantity(q);
  if (!x) return null;
  if (x.unit === 'percent' || x.unit === '%') return clamp01(x.v / 100);
  return null;
}
/** Angle quantity -> degrees in [0, 360). */
export function toDegrees(q: unknown): number | null {
  const x = quantity(q);
  if (!x) return null;
  let d: number;
  if (x.unit === 'degree_(angle)' || x.unit === 'deg' || x.unit === 'degree') d = x.v;
  else if (x.unit === 'rad') d = (x.v * 180) / Math.PI;
  else return null;
  return ((d % 360) + 360) % 360;
}

// ---------------------------------------------------------------- evidence gathering

interface Evidence {
  thunder: boolean;
  rain: boolean;      // rain, showers, and (rare in LA) frozen precipitation
  drizzle: boolean;
  fog: boolean;       // fog or "Fog/Mist"
  haze: boolean;      // haze, mist, smoke, dust: only fog when visibility is really low
  light: boolean;
  heavy: boolean;
  chance: boolean;    // forecast wording such as "Chance Rain Showers"
  cover: number | null;                // 0..1 sky cover implied by the wording / icon
  sky: WeatherCondition | null;        // clear | partly-cloudy | cloudy | overcast
}

function emptyEvidence(): Evidence {
  return { thunder: false, rain: false, drizzle: false, fog: false, haze: false, light: false, heavy: false, chance: false, cover: null, sky: null };
}

function setSky(e: Evidence, cover: number): void {
  if (e.cover !== null) return; // first (most trusted) source wins
  e.cover = cover;
  e.sky = skyFromCover(cover);
}

/** clear < 0.3 <= partly-cloudy < 0.6 <= cloudy < 0.9 <= overcast (FEW, SCT, BKN, OVC respectively). */
export function skyFromCover(cover: number): WeatherCondition {
  if (cover >= 0.9) return 'overcast';
  if (cover >= 0.6) return 'cloudy';
  if (cover >= 0.3) return 'partly-cloudy';
  return 'clear';
}

/** Longest weather description read (real ones are under 100 characters). */
const MAX_TEXT = 256;

function readText(e: Evidence, raw: string): void {
  // "Showers in Vicinity" / "Thunderstorm in Vicinity" = within ~16 km but NOT at the station.
  // A station description is a few words. Cap it: the lazy prefix below backtracks quadratically on long input.
  const t = raw.slice(0, MAX_TEXT).toLowerCase().replace(/[a-z/ -]*?\b(thunderstorms?|showers?|rain|fog|t-?storms?)\s+in\s+vicinity/g, ' ');
  if (!t.trim()) return;
  if (/thunder|t-?storm|tstm/.test(t)) e.thunder = true;
  if (/drizzle/.test(t)) e.drizzle = true;
  if (/rain|shower|sleet|snow|hail|ice pellets|wintry|flurr|precip/.test(t)) e.rain = true;
  if (/fog/.test(t)) e.fog = true;
  if (/haze|mist|smoke|dust|sand/.test(t)) e.haze = true;
  if (/\blight\b/.test(t)) e.light = true;
  if (/\bheavy\b/.test(t)) e.heavy = true;
  // "Likely" is PoP >= 55 % in NWS wording, so it is deliberately not listed here.
  if (/chance|isolated|scattered (showers|thunder|t-?storm)/.test(t)) e.chance = true;

  if (/overcast/.test(t)) setSky(e, 1);
  else if (/mostly cloudy|considerable cloud/.test(t)) setSky(e, 0.75);
  else if (/partly (cloudy|sunny)/.test(t)) setSky(e, 0.44);
  else if (/mostly (sunny|clear)|few clouds/.test(t)) setSky(e, 0.19);
  else if (/cloud/.test(t)) setSky(e, 1);
  else if (/clear|sunny|fair/.test(t)) setSky(e, 0);
}

const ICON_COVER: Record<string, number> = { skc: 0, few: 0.19, sct: 0.44, bkn: 0.75, ovc: 1 };

/** NWS icon URL, e.g. ".../icons/land/night/rain_showers,40/bkn?size=medium". First segment wins. */
function readIcon(e: Evidence, raw: string): void {
  const m = /\/icons\/[^/]+\/(?:day|night)\/([^?#]+)/.exec(raw);
  if (!m) return;
  const first = (m[1] ?? '').split('/')[0] ?? '';
  const code = (first.split(',')[0] ?? '').toLowerCase().replace(/^wind_/, '');
  if (!code) return;
  const cover = ICON_COVER[code];
  if (cover !== undefined) return setSky(e, cover);
  if (/^(tsra|tornado|hurricane|tropical_storm)/.test(code)) e.thunder = true;
  else if (code === 'fog') e.fog = true;
  else if (/^(haze|smoke|dust)$/.test(code)) e.haze = true;
  else if (/rain|snow|sleet|fzra|blizzard/.test(code)) e.rain = true;
}

/** Observation `presentWeather` entries (decoded METAR weather groups). */
function readPresentWeather(e: Evidence, list: unknown): boolean {
  if (!Array.isArray(list)) return false;
  let any = false;
  for (const item of list) {
    if (!isRec(item)) continue;
    const w = str(item.weather).toLowerCase();
    const rawString = str(item.rawString).toUpperCase();
    if (!w && !rawString) continue;
    if (/^[-+]?VC/.test(rawString) || item.inVicinity === true) continue; // in the vicinity, not at the station
    any = true;
    if (/thunder/.test(w) || /TS/.test(rawString)) e.thunder = true;
    if (/drizzle/.test(w)) e.drizzle = true;
    if (/rain|shower|snow|sleet|hail|ice|pellets/.test(w)) e.rain = true;
    if (/fog/.test(w)) e.fog = true;
    if (/haze|mist|smoke|dust|sand|ash/.test(w)) e.haze = true;
    const intensity = str(item.intensity).toLowerCase();
    if (intensity === 'light') e.light = true;
    if (intensity === 'heavy') e.heavy = true;
  }
  return any;
}

// METAR sky-cover contractions -> fraction (midpoints of the okta ranges; VV = sky obscured).
const LAYER_COVER: Record<string, number> = { SKC: 0, CLR: 0, NSC: 0, NCD: 0, CAVOK: 0, FEW: 0.19, SCT: 0.44, BKN: 0.75, OVC: 1, VV: 1 };

function coverFromLayers(layers: unknown): number | null {
  if (!Array.isArray(layers)) return null;
  let cover: number | null = null;
  for (const layer of layers) {
    if (!isRec(layer)) continue;
    const c = LAYER_COVER[str(layer.amount).toUpperCase()];
    if (c !== undefined && (cover === null || c > cover)) cover = c;
  }
  return cover;
}

const LABEL: Record<WeatherCondition, string> = {
  clear: 'Clear', 'partly-cloudy': 'Partly Cloudy', cloudy: 'Mostly Cloudy', overcast: 'Overcast',
  fog: 'Fog', drizzle: 'Drizzle', rain: 'Rain', thunderstorm: 'Thunderstorm',
};

interface Resolved { condition: WeatherCondition; cloudCover: number; precipMmH: number; known: boolean }

/** Turn the gathered evidence into condition + cloud cover + rain rate. */
function resolve(e: Evidence, layerCover: number | null, visibilityM: number | null, measuredMm: number | null, hasWording: boolean): Resolved {
  const cover = layerCover ?? e.cover;
  let wet: WeatherCondition | null = null;
  if (e.thunder) wet = 'thunderstorm';
  else if (e.rain) wet = 'rain';
  else if (e.drizzle) wet = 'drizzle';
  // A gauge reading with no wording at all (automated stations often send an empty description).
  if (!wet && !hasWording && measuredMm !== null && measuredMm > 0) wet = measuredMm < 0.5 ? 'drizzle' : 'rain';

  if (wet) {
    let rate: number;
    if (measuredMm !== null && measuredMm > 0) rate = measuredMm;
    else if (wet === 'thunderstorm') rate = e.heavy ? 15 : 8;
    else if (wet === 'drizzle') rate = e.light ? 0.2 : 0.4;
    else rate = e.heavy ? 10 : e.light ? 1 : 3;
    const floor = wet === 'drizzle' ? 0.75 : 0.85;
    return { condition: wet, cloudCover: Math.max(cover ?? 1, floor), precipMmH: Math.min(rate, MAX_PRECIP_MM_H), known: true };
  }

  // "Fog/Mist" is also what NWS prints for light mist with miles of visibility: require the
  // visibility to agree when it is reported. Haze/smoke only count when it is truly murky.
  const foggy =
    (e.fog && (visibilityM === null || visibilityM <= 3000)) ||
    (visibilityM !== null && visibilityM < 1000);
  if (foggy) return { condition: 'fog', cloudCover: cover ?? 1, precipMmH: 0, known: true };

  if (cover !== null) {
    // Wording wins for the label when present (it is what players read), layers win for the number.
    const condition = layerCover === null && e.sky ? e.sky : skyFromCover(cover);
    return { condition, cloudCover: clamp01(cover), precipMmH: 0, known: true };
  }
  return { condition: 'clear', cloudCover: 0, precipMmH: 0, known: false };
}

// ---------------------------------------------------------------- observation

export interface ParsedObservation {
  weather: Weather;
  /** The JSON looked like an observation with a valid timestamp no older than MAX_OBSERVATION_AGE_MS and at least sky or temperature. */
  usable: boolean;
  /** Condition/cloud cover came from real data (false = nothing reported, clear was assumed). */
  skyKnown: boolean;
  /** Observation timestamp is within STALE_OBSERVATION_MS of `now`. */
  fresh: boolean;
}

function stationId(props: Rec): string | undefined {
  const direct = str(props.stationId).trim();
  if (direct) return direct;
  const m = /\/stations\/([A-Za-z0-9]+)/.exec(str(props.station));
  return m ? m[1] : undefined;
}

/** Full parse with quality flags (used by WeatherService to decide on station/forecast fallback). */
export function inspectObservation(json: unknown, zone: WeatherZoneId, now: number): ParsedObservation {
  const props = isRec(json) && isRec(json.properties) ? json.properties : null;
  if (!props) return { weather: fallbackWeather(zone, now), usable: false, skyKnown: false, fresh: false };

  const ts = Date.parse(str(props.timestamp));
  const hasTs = Number.isFinite(ts);
  const observedAt = hasTs ? Math.min(ts, now) : now;

  const visibilityM = toMetres(props.visibility);
  const precipM = toMetres(props.precipitationLastHour);
  const measuredMm = precipM === null ? null : Math.max(0, precipM * 1000);

  const text = str(props.textDescription).trim();
  const e = emptyEvidence();
  readText(e, text);
  const hasPresent = readPresentWeather(e, props.presentWeather);
  readIcon(e, str(props.icon));
  const layerCover = coverFromLayers(props.cloudLayers);
  const r = resolve(e, layerCover, visibilityM, measuredMm, text !== '' || hasPresent);

  const tempC = toCelsius(props.temperature);
  const station = stationId(props);
  const weather: Weather = {
    zone: zone as ZoneId,
    source: 'nws',
    ...(station ? { station } : {}),
    observedAt,
    fetchedAt: now,
    condition: r.condition,
    description: text || LABEL[r.condition],
    cloudCover: r.cloudCover,
    precipMmH: r.precipMmH,
    visibilityM: visibilityM === null ? null : Math.max(0, visibilityM),
    tempC,
    windSpeedMs: nonNeg(toMetresPerSecond(props.windSpeed)),
    windDirDeg: toDegrees(props.windDirection),
    humidity: toFraction(props.relativeHumidity),
  };
  return {
    weather,
    usable: hasTs && now - ts <= MAX_OBSERVATION_AGE_MS && (r.known || tempC !== null),
    skyKnown: r.known,
    fresh: hasTs && now - ts <= STALE_OBSERVATION_MS,
  };
}

const nonNeg = (v: number | null): number | null => (v === null ? null : Math.max(0, v));

/**
 * Parse a `/stations/{id}/observations/latest` GeoJSON feature into a Weather value.
 * Never throws: unknown shapes yield clear skies with null measurements (source stays 'nws'
 * only when a `properties` object exists; otherwise the 'fallback' value is returned).
 */
export function parseObservation(json: unknown, zone: WeatherZoneId, now: number): Weather {
  return inspectObservation(json, zone, now).weather;
}

/** Clear skies, used when the API is unavailable and there is no recent good value. */
export function fallbackWeather(zone: WeatherZoneId, now: number): Weather {
  return {
    zone: zone as ZoneId,
    source: 'fallback',
    observedAt: now,
    fetchedAt: now,
    condition: 'clear',
    description: 'Clear',
    cloudCover: 0,
    precipMmH: 0,
    visibilityM: null,
    tempC: null,
    windSpeedMs: null,
    windDirDeg: null,
    humidity: null,
  };
}

// ---------------------------------------------------------------- hourly forecast

export interface ForecastPeriod {
  startMs: number;
  endMs: number;
  condition: WeatherCondition;
  description: string;
  cloudCover: number;
  precipMmH: number;
  tempC: number | null;
  windSpeedMs: number | null;
  windDirDeg: number | null;
  humidity: number | null;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** Forecast periods use `62` + temperatureUnit "F" by default, or a quantity object. */
function periodTempC(p: Rec): number | null {
  const n = finite(p.temperature);
  if (n === null) return toCelsius(p.temperature);
  const unit = str(p.temperatureUnit).toUpperCase();
  if (unit === 'F') return (n - 32) * (5 / 9);
  if (unit === 'C') return n;
  return null;
}
/** "5 mph", "5 to 10 mph", "15 km/h", or a quantity object. */
function periodWindMs(v: unknown): number | null {
  if (typeof v !== 'string') return nonNeg(toMetresPerSecond(v));
  const m = /^\s*(\d+(?:\.\d+)?)(?:\s*to\s*(\d+(?:\.\d+)?))?\s*(mph|km\/h|kph|kt|kn|knots|m\/s)\s*$/i.exec(v);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  const unit = (m[3] ?? '').toLowerCase();
  const f = unit === 'mph' ? 0.44704 : unit === 'm/s' ? 1 : unit === 'km/h' || unit === 'kph' ? 1 / 3.6 : 0.514444;
  return ((a + b) / 2) * f;
}
function periodWindDir(v: unknown): number | null {
  if (typeof v !== 'string') return toDegrees(v);
  const i = COMPASS.indexOf(v.trim().toUpperCase());
  return i < 0 ? null : i * 22.5;
}

/**
 * Pick the period of a `/gridpoints/.../forecast/hourly` (or 12-hourly `/forecast`) response that
 * covers `now` (else the next upcoming one) and normalise it. Null when nothing applies.
 */
export function parseForecastPeriod(json: unknown, now: number): ForecastPeriod | null {
  const props = isRec(json) && isRec(json.properties) ? json.properties : null;
  const periods = props && Array.isArray(props.periods) ? props.periods : null;
  if (!periods) return null;
  let best: { p: Rec; start: number; end: number } | null = null;
  for (const raw of periods) {
    if (!isRec(raw)) continue;
    const start = Date.parse(str(raw.startTime));
    const end = Date.parse(str(raw.endTime));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now) continue;
    if (!best || start < best.start) best = { p: raw, start, end };
    if (start <= now) break; // periods are chronological: this one covers `now`
  }
  if (!best) return null;
  const p = best.p;
  const text = str(p.shortForecast).trim();
  const e = emptyEvidence();
  readText(e, text);
  readIcon(e, str(p.icon));
  // "Slight Chance Rain Showers" at 20 % should not make it rain in the game.
  const pop = toFraction(p.probabilityOfPrecipitation);
  const unlikely = pop !== null ? pop < 0.5 : e.chance;
  if (unlikely && (e.thunder || e.rain || e.drizzle)) {
    e.thunder = e.rain = e.drizzle = false;
    if (e.cover === null) setSky(e, 0.75);
  }
  const r = resolve(e, null, null, null, true);
  return {
    startMs: best.start,
    endMs: best.end,
    condition: r.condition,
    description: text || LABEL[r.condition],
    cloudCover: r.cloudCover,
    precipMmH: r.precipMmH,
    tempC: periodTempC(p),
    windSpeedMs: periodWindMs(p.windSpeed),
    windDirDeg: periodWindDir(p.windDirection),
    humidity: toFraction(p.relativeHumidity),
  };
}

/**
 * Combine an observation with the current forecast period:
 *  - no usable observation          -> forecast only (source 'nws', no station);
 *  - stale observation (> 2 h) or one that reported no sky/weather -> sky, description and rain
 *    from the forecast, measurements from the forecast where it has them (fresh obs values win);
 *  - otherwise only null measurements are filled in.
 * Returns null when there is neither a usable observation nor a forecast period.
 */
export function refineWithForecast(obs: ParsedObservation | null, fc: ForecastPeriod | null, zone: WeatherZoneId, now: number): Weather | null {
  const o = obs && obs.usable ? obs : null;
  if (!o && !fc) return null;
  if (!fc) return o!.weather;
  if (!o) {
    return {
      zone: zone as ZoneId, source: 'nws', observedAt: Math.min(fc.startMs, now), fetchedAt: now,
      condition: fc.condition, description: fc.description, cloudCover: fc.cloudCover, precipMmH: fc.precipMmH,
      visibilityM: null, tempC: fc.tempC, windSpeedMs: fc.windSpeedMs, windDirDeg: fc.windDirDeg, humidity: fc.humidity,
    };
  }
  const w = o.weather;
  const preferFc = !o.fresh;
  const pick = (a: number | null, b: number | null): number | null => (preferFc ? b ?? a : a ?? b);
  const useFcSky = !o.fresh || !o.skyKnown;
  return {
    ...w,
    observedAt: o.fresh ? w.observedAt : Math.min(Math.max(fc.startMs, w.observedAt), now),
    ...(useFcSky ? { condition: fc.condition, description: fc.description, cloudCover: fc.cloudCover, precipMmH: fc.precipMmH } : {}),
    visibilityM: o.fresh ? w.visibilityM : null,
    tempC: pick(w.tempC, fc.tempC),
    windSpeedMs: pick(w.windSpeedMs, fc.windSpeedMs),
    windDirDeg: pick(w.windDirDeg, fc.windDirDeg),
    humidity: pick(w.humidity, fc.humidity),
  };
}

/** Station ids, nearest first, from a `/gridpoints/.../stations` FeatureCollection. */
export function parseStationIds(json: unknown): string[] {
  if (!isRec(json)) return [];
  const out: string[] = [];
  const push = (id: string): void => { if (id && !out.includes(id)) out.push(id); };
  if (Array.isArray(json.features)) {
    for (const f of json.features) {
      if (!isRec(f)) continue;
      const p = isRec(f.properties) ? f.properties : {};
      push(str(p.stationIdentifier).trim() || (/\/stations\/([A-Za-z0-9]+)/.exec(str(f.id))?.[1] ?? ''));
    }
  }
  if (out.length === 0 && Array.isArray(json.observationStations)) {
    for (const u of json.observationStations) push(/\/stations\/([A-Za-z0-9]+)/.exec(str(u))?.[1] ?? '');
  }
  return out;
}

/** The two URLs the service needs from a `/points/{lat},{lon}` response. */
export function parsePoints(json: unknown): { stationsUrl: string; forecastHourlyUrl: string | null } | null {
  const props = isRec(json) && isRec(json.properties) ? json.properties : null;
  if (!props) return null;
  const stationsUrl = str(props.observationStations);
  if (!/^https?:\/\//.test(stationsUrl)) return null;
  const hourly = str(props.forecastHourly);
  return { stationsUrl, forecastHourlyUrl: /^https?:\/\//.test(hourly) ? hourly : null };
}
