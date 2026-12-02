// Adversarial review tests: degenerate inputs/config, wording edge cases, and an end-to-end run
// of WeatherService against the RECORDED api.weather.gov responses in tools/fixtures/weather.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  MAX_OBSERVATION_AGE_MS, MAX_PRECIP_MM_H, WeatherService, inspectObservation, parseForecastPeriod, parseObservation,
  parsePoints, parseStationIds, refineWithForecast, weatherBroadcastKey, type FetchLike,
} from '../src/weather/index.ts';

const NOW = Date.UTC(2026, 10, 30, 18, 55, 0);
const HOUR = 3_600_000;
const REAL = new URL('../../tools/fixtures/weather/', import.meta.url);
const real = (name: string): any => JSON.parse(readFileSync(new URL(name, REAL), 'utf8'));
const obs = (props: Record<string, unknown>, ageMs = 10 * 60_000): unknown =>
  ({ properties: { timestamp: new Date(NOW - ageMs).toISOString(), ...props } });
const period = (shortForecast: string, pop: number | null): unknown => ({ properties: { periods: [{
  startTime: new Date(NOW - 1000).toISOString(), endTime: new Date(NOW + HOUR).toISOString(), shortForecast,
  probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: pop },
}] } });

function assertValid(w: ReturnType<typeof parseObservation>): void {
  assert.ok(w.cloudCover >= 0 && w.cloudCover <= 1, `cloudCover ${w.cloudCover}`);
  assert.ok(w.precipMmH >= 0 && w.precipMmH <= MAX_PRECIP_MM_H, `precip ${w.precipMmH}`);
  assert.ok(Number.isFinite(w.observedAt) && Number.isFinite(w.fetchedAt) && w.observedAt <= w.fetchedAt);
  assert.ok(w.description.length > 0);
  for (const v of [w.visibilityM, w.tempC, w.windSpeedMs, w.windDirDeg, w.humidity]) assert.ok(v === null || Number.isFinite(v));
  if (w.humidity !== null) assert.ok(w.humidity >= 0 && w.humidity <= 1);
  if (w.windDirDeg !== null) assert.ok(w.windDirDeg >= 0 && w.windDirDeg < 360);
  if (w.windSpeedMs !== null) assert.ok(w.windSpeedMs >= 0);
  JSON.stringify(w);
}

test('review: hostile / degenerate observation JSON never throws and always yields a valid Weather', () => {
  const q = (value: unknown, unitCode: unknown = 'wmoUnit:m') => ({ unitCode, value });
  const junk: unknown[] = [
    undefined, null, 0, '', 'x', [], [1], {}, { properties: null }, { properties: [] }, { properties: 'x' },
    { properties: { timestamp: 12345, textDescription: 42, icon: {}, presentWeather: 'rain', cloudLayers: { amount: 'OVC' } } },
    obs({ temperature: q(Infinity, 'wmoUnit:degC'), windSpeed: q(-5, 'wmoUnit:km_h-1'), windDirection: q(-725, 'wmoUnit:degree_(angle)'),
      relativeHumidity: q(250, 'wmoUnit:percent'), visibility: q(-10), precipitationLastHour: q(1e9, 'wmoUnit:mm'), textDescription: 'Rain' }),
    obs({ temperature: q('18', 'wmoUnit:degC'), windSpeed: q(NaN, 'wmoUnit:km_h-1'), visibility: q(5, 7), cloudLayers: [null, 3, { amount: 7 }, { amount: 'zzz' }] }),
    obs({ presentWeather: [null, 5, {}, { weather: 5, rawString: 9, intensity: [] }], textDescription: 'x'.repeat(100_000) }),
    obs({ precipitationLastHour: q(-3, 'wmoUnit:mm'), textDescription: '' }),
  ];
  for (const j of junk) for (const now of [NOW, 0, -1, 8.64e15]) assertValid(parseObservation(j, 'ucla', now));
  const capped = parseObservation(junk[12], 'ucla', NOW);
  assert.equal(capped.precipMmH, MAX_PRECIP_MM_H);
  assert.deepEqual([capped.tempC, capped.windSpeedMs, capped.windDirDeg, capped.humidity, capped.visibilityM], [null, 0, 355, 1, 0]);
  // determinism + input not mutated
  const input = obs({ textDescription: 'Light Rain', cloudLayers: [{ amount: 'OVC' }] });
  const snapshot = JSON.stringify(input);
  assert.deepEqual(parseObservation(input, 'ucla', NOW), parseObservation(input, 'ucla', NOW));
  assert.equal(JSON.stringify(input), snapshot);
});

test('review: wording edge cases (vicinity, unknown precip, likely)', () => {
  const cond = (textDescription: string, extra: Record<string, unknown> = {}) => parseObservation(obs({ textDescription, ...extra }), 'ucla', NOW).condition;
  assert.equal(cond('Showers in Vicinity', { cloudLayers: [{ amount: 'SCT' }] }), 'partly-cloudy');
  assert.equal(cond('Fog in Vicinity', { cloudLayers: [{ amount: 'CLR' }] }), 'clear');
  assert.equal(cond('Showers in Vicinity Fog/Mist', { visibility: { unitCode: 'wmoUnit:m', value: 800 } }), 'fog');
  assert.equal(cond('Unknown Precip'), 'rain');
  assert.equal(cond('Light Rain and Fog/Mist'), 'rain');
  assert.equal(cond('Lightning Observed'), 'clear'); // "light" must not match inside "lightning", no rain implied
  // forecasts: "Likely" (PoP >= 55 %) rains even without a PoP value; "Chance" does not
  assert.equal(parseForecastPeriod(period('Rain Likely', null), NOW)!.condition, 'rain');
  assert.equal(parseForecastPeriod(period('Showers And Thunderstorms Likely', null), NOW)!.condition, 'thunderstorm');
  assert.equal(parseForecastPeriod(period('Chance Rain Showers', null), NOW)!.precipMmH, 0);
  assert.equal(parseForecastPeriod(period('Rain Likely', 30), NOW)!.precipMmH, 0); // explicit PoP wins
  assert.equal(parseForecastPeriod(period('Chance Rain', 80), NOW)!.condition, 'rain');
});

test('review: degenerate forecasts', () => {
  for (const j of [null, {}, { properties: {} }, { properties: { periods: 'x' } }, { properties: { periods: [] } }, { properties: { periods: [null, 1, {}, { startTime: 'x', endTime: 'y' }] } }]) {
    assert.equal(parseForecastPeriod(j, NOW), null);
  }
  // every period already over (stale cached forecast) -> null
  assert.equal(parseForecastPeriod(period('Sunny', 0), NOW + 2 * HOUR), null);
  assert.equal(refineWithForecast(null, null, 'ucla', NOW), null);
  assert.deepEqual(parseStationIds({ features: [null, {}, { properties: {} }, { id: 5 }] }), []);
  assert.equal(parsePoints({ properties: { observationStations: 'javascript:alert(1)' } }), null);
});

test('review: observations older than MAX_OBSERVATION_AGE_MS are not usable (offline stations keep serving their last report)', () => {
  const o = { textDescription: 'Light Rain', temperature: { unitCode: 'wmoUnit:degC', value: 10 } };
  assert.equal(inspectObservation(obs(o, MAX_OBSERVATION_AGE_MS - 1000), 'ucla', NOW).usable, true);
  assert.equal(inspectObservation(obs(o, MAX_OBSERVATION_AGE_MS + 1000), 'ucla', NOW).usable, false);
  assert.equal(refineWithForecast(inspectObservation(obs(o, 72 * HOUR), 'ucla', NOW), null, 'ucla', NOW), null);
});

function realNws(extra: (url: string) => unknown | undefined = () => undefined) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    const ok = (j: unknown) => ({ ok: true, status: 200, json: async () => structuredClone(j) });
    const override = extra(url);
    if (override !== undefined) return typeof override === 'number' ? { ok: false, status: override, json: async () => ({}) } : ok(override);
    if (url.includes('/points/34.071,')) return ok(real('ucla-points.json'));
    if (url.includes('/points/34.1613,')) return ok(real('rosebowl-points.json'));
    if (url === real('ucla-points.json').properties.observationStations) return ok(real('ucla-stations.json'));
    if (url === real('rosebowl-points.json').properties.observationStations) return ok(real('rosebowl-stations.json'));
    if (url === real('ucla-points.json').properties.forecastHourly) return ok(real('ucla-forecast-hourly.json'));
    if (url === real('rosebowl-points.json').properties.forecastHourly) return ok(real('rosebowl-forecast-hourly.json'));
    if (url.endsWith('/stations/KSMO/observations/latest')) return ok(real('ucla-observation-latest.json'));
    if (url.endsWith('/stations/FHMC1/observations/latest')) return ok(real('rosebowl-observation-latest.json'));
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { calls, fetchImpl };
}

test('review: WeatherService end-to-end on the recorded NWS responses (ucla from KSMO; rosebowl sky from the hourly forecast)', (t) => {
  if (!existsSync(REAL)) return t.skip('tools/fixtures/weather not present');
  return (async () => {
    const nws = realNws();
    const svc = new WeatherService({ fetchImpl: nws.fetchImpl, now: () => NOW });
    const [ucla, rose] = await svc.refresh();
    assertValid(ucla!); assertValid(rose!);
    assert.deepEqual([ucla!.source, ucla!.station, ucla!.condition, ucla!.description, ucla!.tempC, ucla!.cloudCover], ['nws', 'KSMO', 'rain', 'Light Rain', 18, 1]);
    assert.ok(ucla!.precipMmH > 0);
    assert.equal(ucla!.observedAt, Date.parse('2026-11-30T18:20:00+00:00'));
    // The nearest Rose Bowl station (FHMC1, a RAWS) reports temperature/wind but no sky at all:
    // the next stations are tried, then the hourly forecast supplies sky + rain while the fresh
    // measurements are kept.
    const order = nws.calls.filter((u) => u.includes('/observations/latest')).map((u) => /stations\/(\w+)\//.exec(u)![1]);
    assert.deepEqual(order.filter((id) => id !== 'KSMO'), parseStationIds(real('rosebowl-stations.json')).slice(0, 4));
    assert.deepEqual([rose!.source, rose!.station, rose!.condition, rose!.description, rose!.tempC], ['nws', 'FHMC1', 'rain', 'Light Rain', 17.29]);
    assert.ok(rose!.precipMmH > 0 && rose!.cloudCover >= 0.85);
    assert.ok(nws.calls.includes(real('rosebowl-points.json').properties.forecastHourly));
    assert.ok(!nws.calls.includes(real('ucla-points.json').properties.forecastHourly), 'complete fresh observation needs no forecast');
  })();
});

test('review: all stations days old and forecast down -> failure path (fallback), not days-old weather', async (t) => {
  if (!existsSync(REAL)) return t.skip('tools/fixtures/weather not present');
  const nws = realNws((url) => (url.includes('/forecast') ? 503 : undefined));
  const svc = new WeatherService({ fetchImpl: nws.fetchImpl, now: () => NOW + 72 * HOUR, zones: [{ zone: 'ucla', lat: 34.071, lon: -118.444 }] });
  const [w] = await svc.refresh();
  assert.equal(w!.source, 'fallback');
});

test('review: non-finite / non-positive numeric options fall back to defaults (rate limit stays intact)', async (t) => {
  if (!existsSync(REAL)) return t.skip('tools/fixtures/weather not present');
  for (const bad of [NaN, 0, -5, Infinity]) {
    const nws = realNws();
    let now = NOW;
    const svc = new WeatherService({
      fetchImpl: nws.fetchImpl, now: () => now, zones: [{ zone: 'ucla', lat: 34.071, lon: -118.444 }],
      refreshMs: bad, timeoutMs: bad, maxStations: bad, maxBackoffMs: bad, lastGoodTtlMs: bad,
    });
    const [w] = await svc.refresh();
    assert.equal(w!.station, 'KSMO', `maxStations=${bad} must still try stations`);
    const n = nws.calls.length;
    now += 59 * 60_000; await svc.refresh(); await svc.refresh();
    assert.equal(nws.calls.length, n, `refreshMs=${bad}: no extra requests within the default 60 min`);
    now += 2 * 60_000; await svc.refresh();
    assert.equal(nws.calls.length, n + 1);
  }
  const empty = new WeatherService({ zones: [], fetchImpl: async () => { throw new Error('must not be called'); } });
  assert.deepEqual(await empty.refresh(true), []);
  empty.start(); empty.stop();
});

test('review: get() returns copies (callers cannot corrupt service state) and broadcast key ignores timestamps', async (t) => {
  if (!existsSync(REAL)) return t.skip('tools/fixtures/weather not present');
  const nws = realNws();
  const svc = new WeatherService({ fetchImpl: nws.fetchImpl, now: () => NOW });
  await svc.refresh();
  const a = svc.get()[0]!;
  const key = weatherBroadcastKey(a);
  a.condition = 'clear'; a.tempC = -99;
  assert.equal(weatherBroadcastKey(svc.get()[0]!), key);
  assert.equal(weatherBroadcastKey({ ...svc.get()[0]!, observedAt: 1, fetchedAt: 2 }), key);
});

test('review: stop() then start() while a refresh is in flight leaves exactly one timer chain', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let calls = 0;
  const fetchImpl: FetchLike = async () => { calls++; await gate; return { ok: false, status: 500, json: async () => ({}) }; };
  const realSetTimeout = globalThis.setTimeout;
  let armed = 0;
  const svc = new WeatherService({ fetchImpl, zones: [{ zone: 'ucla', lat: 1, lon: 1 }], timeoutMs: 60_000 });
  svc.start(); svc.stop(); svc.start(); svc.stop(); svc.start();
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms !== undefined && ms >= 1000 && ms !== 60_000) armed++;
    return realSetTimeout(fn, ms);
  }) as typeof setTimeout;
  try {
    release();
    await new Promise((r) => realSetTimeout(r, 30));
  } finally {
    globalThis.setTimeout = realSetTimeout;
    svc.stop();
  }
  assert.equal(calls, 1, 'in-flight request shared');
  assert.equal(armed, 1, 'only the newest start() re-arms the poll timer');
});
