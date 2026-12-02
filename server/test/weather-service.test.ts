import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { S2CWeather, Weather } from '../../shared/protocol-ext.ts';
import {
  DEFAULT_USER_AGENT, DEFAULT_WEATHER_ZONES, WeatherService, attachWeather, weatherBroadcastKey,
  type FetchLike,
} from '../src/weather/index.ts';

const FIX = new URL('./fixtures/weather/', import.meta.url);
const fx = (name: string): any => JSON.parse(readFileSync(new URL(name, FIX), 'utf8'));
const NOW = Date.UTC(2026, 10, 30, 18, 0, 0);
const MIN = 60_000;
const API = 'https://api.weather.gov';

type Reply = unknown | (() => unknown);
interface Call { url: string; headers: Record<string, string>; signal: AbortSignal | undefined }

/** Fake NWS: `routes` maps a URL (or a station id for observations) to JSON, a status number, or an Error. */
function fakeNws(overrides: Record<string, Reply> = {}) {
  const routes: Record<string, Reply> = {
    [`${API}/points/34.071,-118.444`]: fx('ucla-points.json'),
    [`${API}/points/34.1613,-118.1676`]: fx('rosebowl-points.json'),
    [`${API}/points/34.0592,-118.4593`]: fx('ucla-points.json'), // Jackie Robinson Stadium: same forecast grid cell family as UCLA
    [`${API}/gridpoints/LOX/149,48/stations`]: fx('ucla-stations.json'),
    [`${API}/gridpoints/LOX/160,50/stations`]: fx('rosebowl-stations.json'),
    [`${API}/gridpoints/LOX/149,48/forecast/hourly`]: fx('ucla-forecast-hourly.json'),
    KSMO: fx('ucla-observation-latest.json'),
    KBUR: fx('rosebowl-observation-latest.json'),
    ...overrides,
  };
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {}, signal: init?.signal });
    const station = /\/stations\/([A-Z0-9]+)\/observations\/latest$/.exec(url)?.[1];
    let reply = routes[url] ?? (station ? routes[station] : undefined);
    if (typeof reply === 'function') reply = (reply as () => unknown)();
    if (reply instanceof Error) throw reply;
    if (reply === undefined) return { ok: false, status: 404, json: async () => ({}) };
    if (typeof reply === 'number') return { ok: false, status: reply, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => structuredClone(reply) };
  };
  const count = (re: RegExp) => calls.filter((c) => re.test(c.url)).length;
  return { routes, calls, fetchImpl, count };
}

function setup(overrides: Record<string, Reply> = {}, opts: Partial<ConstructorParameters<typeof WeatherService>[0]> = {}) {
  const clock = { t: NOW };
  const nws = fakeNws(overrides);
  const logs: string[] = [];
  // the request-count tests below are written for two zones and a 10 minute refresh (the default is 60); the default zone list (with jrs) is pinned in the first test
  const svc = new WeatherService({ fetchImpl: nws.fetchImpl, now: () => clock.t, log: (m) => logs.push(m), zones: DEFAULT_WEATHER_ZONES.slice(0, 2), refreshMs: 10 * MIN, ...opts });
  return { clock, nws, svc, logs };
}
const obs = (base: string, props: Record<string, unknown>): any => {
  const j = fx(base);
  Object.assign(j.properties, props);
  return j;
};
const zone = (ws: Weather[], id: string): Weather => ws.find((w) => w.zone === id)!;

test('default zones are ucla, rosebowl and jrs; get() serves clear-sky fallback before the first fetch', () => {
  assert.deepEqual(DEFAULT_WEATHER_ZONES.map((z) => z.zone), ['ucla', 'rosebowl', 'jrs']);
  assert.deepEqual(DEFAULT_WEATHER_ZONES[2], { zone: 'jrs', lat: 34.0592, lon: -118.4593 });
  const { svc, nws } = setup({}, { zones: DEFAULT_WEATHER_ZONES });
  const ws = svc.get();
  assert.deepEqual(ws.map((w) => [w.zone, w.source, w.condition, w.cloudCover, w.precipMmH]), [['ucla', 'fallback', 'clear', 0, 0], ['rosebowl', 'fallback', 'clear', 0, 0], ['jrs', 'fallback', 'clear', 0, 0]]);
  assert.equal(nws.calls.length, 0);
});

test('refresh follows points -> stations -> latest observation per zone', async () => {
  const { svc, nws } = setup();
  const ws = await svc.refresh();
  assert.deepEqual(nws.calls.map((c) => c.url).sort(), [
    `${API}/gridpoints/LOX/149,48/stations`,
    `${API}/gridpoints/LOX/160,50/stations`,
    `${API}/points/34.071,-118.444`,
    `${API}/points/34.1613,-118.1676`,
    `${API}/stations/KBUR/observations/latest`,
    `${API}/stations/KSMO/observations/latest`,
  ]);
  const u = zone(ws, 'ucla');
  assert.deepEqual([u.source, u.station, u.condition, u.description, u.cloudCover], ['nws', 'KSMO', 'cloudy', 'Mostly Cloudy', 0.75]);
  assert.equal(u.fetchedAt, NOW);
  const r = zone(ws, 'rosebowl');
  assert.deepEqual([r.source, r.station, r.condition], ['nws', 'KBUR', 'clear']);
  assert.deepEqual(svc.get(), ws);
});

test('every request carries the identifying User-Agent and the geo+json Accept header', async () => {
  const { svc, nws } = setup();
  await svc.refresh();
  assert.equal(DEFAULT_USER_AGENT, 'ucla-campus-world/0.1 (campus game server)');
  assert.ok(nws.calls.length >= 6);
  for (const c of nws.calls) {
    assert.equal(c.headers['User-Agent'], 'ucla-campus-world/0.1 (campus game server)', c.url);
    assert.equal(c.headers.Accept, 'application/geo+json', c.url);
    assert.ok(c.signal instanceof AbortSignal);
  }
  const custom = setup({}, { userAgent: 'my-fork/2.0 (ops@example.org)' });
  await custom.svc.refresh();
  assert.ok(custom.nws.calls.every((c) => c.headers['User-Agent'] === 'my-fork/2.0 (ops@example.org)'));
});

test('at most one refresh per zone per refreshMs; points and station list are cached', async () => {
  const { svc, nws, clock } = setup();
  await svc.refresh();
  assert.equal(nws.calls.length, 6);
  for (let i = 0; i < 50; i++) { clock.t += 10_000; await svc.refresh(); svc.get(); } // 50 "players" over ~8 min
  assert.equal(nws.calls.length, 6);
  clock.t = NOW + 10 * MIN - 1;
  await svc.refresh();
  assert.equal(nws.calls.length, 6);
  clock.t = NOW + 10 * MIN;
  nws.routes.KSMO = obs('ucla-observation-latest.json', { timestamp: '2026-11-30T18:05:00+00:00' });
  nws.routes.KBUR = obs('rosebowl-observation-latest.json', { timestamp: '2026-11-30T18:05:00+00:00' });
  const ws = await svc.refresh();
  assert.equal(nws.calls.length, 8);
  assert.equal(nws.count(/\/points\//), 2);
  assert.equal(nws.count(/\/gridpoints\/.*\/stations$/), 2);
  assert.equal(nws.count(/observations\/latest$/), 4);
  assert.equal(zone(ws, 'ucla').fetchedAt, NOW + 10 * MIN);
  assert.equal(zone(ws, 'ucla').observedAt, Date.UTC(2026, 10, 30, 18, 5, 0));
});

test('custom refreshMs and force', async () => {
  const { svc, nws, clock } = setup({}, { refreshMs: 60_000 });
  await svc.refresh();
  clock.t += 59_000;
  await svc.refresh();
  assert.equal(nws.count(/observations\/latest$/), 2);
  await svc.refresh(true);
  assert.equal(nws.count(/observations\/latest$/), 4);
  clock.t += 60_000;
  await svc.refresh();
  assert.equal(nws.count(/observations\/latest$/), 6);
});

test('station list is re-fetched after 24 h, and a failing re-fetch keeps the old list', async () => {
  const { svc, nws, clock } = setup();
  await svc.refresh();
  clock.t += 24 * 60 * MIN + 1;
  nws.routes[`${API}/gridpoints/LOX/149,48/stations`] = 503;
  nws.routes.KSMO = obs('ucla-observation-latest.json', { timestamp: new Date(clock.t - MIN).toISOString() });
  nws.routes.KBUR = obs('rosebowl-observation-latest.json', { timestamp: new Date(clock.t - MIN).toISOString() });
  const ws = await svc.refresh();
  assert.equal(nws.count(/\/gridpoints\/.*\/stations$/), 4);
  assert.equal(nws.count(/\/points\//), 2);
  assert.deepEqual([zone(ws, 'ucla').source, zone(ws, 'ucla').station], ['nws', 'KSMO']);
});

test('in-flight de-duplication: concurrent refreshes share one request chain', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const { nws } = setup();
  const slow: FetchLike = async (url, init) => { await gate; return nws.fetchImpl(url, init); };
  let started = 0;
  const counting: FetchLike = (url, init) => { started++; return slow(url, init); };
  const svc = new WeatherService({ fetchImpl: counting, now: () => NOW });
  const changes: Weather[][] = [];
  svc.onChange((w) => changes.push(w));
  const pending = [svc.refresh(), svc.refresh(), svc.refresh(true), svc.refresh()];
  assert.equal(started, DEFAULT_WEATHER_ZONES.length); // one /points request per zone (ucla, rosebowl, jrs), nothing duplicated
  release();
  const results = await Promise.all(pending);
  assert.equal(nws.calls.length, 3 * DEFAULT_WEATHER_ZONES.length);
  for (const r of results) assert.deepEqual(r.map((w) => w.source), ['nws', 'nws', 'nws']);
  assert.equal(changes.length, 1);
});

test('station fallback: null data or an HTTP error at the nearest station moves on to the next', async () => {
  const a = setup({ KSMO: fx('observation-null.json'), KLAX: obs('ucla-observation-latest.json', { station: `${API}/stations/KLAX`, stationId: 'KLAX', textDescription: 'Overcast', cloudLayers: [{ amount: 'OVC' }] }) });
  const wa = zone(await a.svc.refresh(), 'ucla');
  assert.deepEqual([wa.source, wa.station, wa.condition], ['nws', 'KLAX', 'overcast']);
  assert.equal(a.nws.count(/stations\/KSMO\//), 1);
  assert.equal(a.nws.count(/stations\/KLAX\//), 1);
  assert.equal(a.nws.count(/stations\/KCQT\//), 0); // stopped at the first good one
  assert.equal(a.nws.count(/forecast/), 0);

  const b = setup({ KSMO: 500, KLAX: new Error('socket hang up'), KCQT: obs('observation-rain.json', { stationId: 'KCQT' }) });
  const wb = zone(await b.svc.refresh(), 'ucla');
  assert.deepEqual([wb.station, wb.condition], ['KCQT', 'rain']);
});

test('station fallback: a stale nearest station loses to a fresh farther one', async () => {
  const { svc } = setup({
    KSMO: obs('observation-rain.json', { timestamp: '2026-11-30T09:51:00+00:00' }),
    KLAX: obs('ucla-observation-latest.json', { stationId: 'KLAX' }),
  });
  const w = zone(await svc.refresh(), 'ucla');
  assert.deepEqual([w.station, w.condition], ['KLAX', 'cloudy']);
});

test('only maxStations nearest stations are tried', async () => {
  const { svc, nws } = setup({ KSMO: 500 }, { maxStations: 2, zones: [DEFAULT_WEATHER_ZONES[0]!] });
  const [w] = await svc.refresh();
  assert.equal(nws.count(/observations\/latest$/), 2);
  // nothing usable from stations, but the hourly forecast still gives real weather
  assert.deepEqual([w!.source, w!.station, w!.condition, w!.description], ['nws', undefined, 'partly-cloudy', 'Partly Sunny']);
});

test('hourly forecast refines stale observations and fills missing fields', async () => {
  const staleEverywhere = obs('observation-rain.json', { timestamp: '2026-11-30T12:00:00+00:00' });
  const a = setup({ KSMO: staleEverywhere, KLAX: staleEverywhere, KCQT: staleEverywhere, KVNY: staleEverywhere }, { zones: [DEFAULT_WEATHER_ZONES[0]!] });
  const [wa] = await a.svc.refresh();
  assert.equal(a.nws.count(/forecast\/hourly$/), 1);
  assert.deepEqual([wa!.source, wa!.station, wa!.condition, wa!.precipMmH], ['nws', 'KSMO', 'partly-cloudy', 0]);
  assert.ok(Math.abs(wa!.tempC! - (64 - 32) * 5 / 9) < 1e-6);

  const b = setup({ KSMO: obs('ucla-observation-latest.json', { temperature: { unitCode: 'wmoUnit:degC', value: null } }) }, { zones: [DEFAULT_WEATHER_ZONES[0]!] });
  const [wb] = await b.svc.refresh();
  assert.equal(b.nws.count(/forecast\/hourly$/), 1);
  assert.equal(b.nws.count(/observations\/latest$/), 1);
  assert.equal(wb!.condition, 'cloudy');
  assert.ok(Math.abs(wb!.tempC! - (64 - 32) * 5 / 9) < 1e-6);

  // forecast endpoint down: the incomplete observation is still used
  const c = setup({ KSMO: obs('ucla-observation-latest.json', { temperature: null }), [`${API}/gridpoints/LOX/149,48/forecast/hourly`]: 500 }, { zones: [DEFAULT_WEATHER_ZONES[0]!] });
  const [wc] = await c.svc.refresh();
  assert.deepEqual([wc!.source, wc!.condition, wc!.tempC], ['nws', 'cloudy', null]);
});

test('failure before any success -> clear-sky fallback, never throws, backs off exponentially', async () => {
  const { svc, nws, clock, logs } = setup({ [`${API}/points/34.071,-118.444`]: new Error('ECONNREFUSED'), [`${API}/points/34.1613,-118.1676`]: 503 });
  const ws = await svc.refresh();
  assert.deepEqual(ws.map((w) => w.source), ['fallback', 'fallback']);
  assert.deepEqual(ws.map((w) => w.condition), ['clear', 'clear']);
  assert.equal(nws.calls.length, 2);
  assert.equal(logs.length, 2);
  assert.match(logs.join('\n'), /ECONNREFUSED/);
  assert.match(logs.join('\n'), /HTTP 503/);

  clock.t = NOW + 10 * MIN - 1; await svc.refresh();
  assert.equal(nws.calls.length, 2);
  clock.t = NOW + 10 * MIN; await svc.refresh();          // 2nd failure -> wait 20 min
  assert.equal(nws.calls.length, 4);
  clock.t = NOW + 30 * MIN - 1; await svc.refresh();
  assert.equal(nws.calls.length, 4);
  clock.t = NOW + 30 * MIN; await svc.refresh();          // 3rd failure -> wait 40 min
  assert.equal(nws.calls.length, 6);
  clock.t = NOW + 70 * MIN - 1; await svc.refresh();
  assert.equal(nws.calls.length, 6);
  clock.t = NOW + 70 * MIN; await svc.refresh();          // 4th failure -> capped at 60 min
  assert.equal(nws.calls.length, 8);
  clock.t = NOW + 130 * MIN - 1; await svc.refresh();
  assert.equal(nws.calls.length, 8);
  clock.t = NOW + 130 * MIN; await svc.refresh();
  assert.equal(nws.calls.length, 10);

  // recovery resets the backoff
  nws.routes[`${API}/points/34.071,-118.444`] = fx('ucla-points.json');
  nws.routes[`${API}/points/34.1613,-118.1676`] = fx('rosebowl-points.json');
  nws.routes.KSMO = obs('ucla-observation-latest.json', { timestamp: new Date(NOW + 189 * MIN).toISOString() });
  nws.routes.KBUR = obs('rosebowl-observation-latest.json', { timestamp: new Date(NOW + 189 * MIN).toISOString() });
  clock.t = NOW + 190 * MIN;
  assert.deepEqual((await svc.refresh()).map((w) => w.source), ['nws', 'nws']);
  const n = nws.calls.length;
  clock.t += 10 * MIN; await svc.refresh();
  assert.equal(nws.calls.length, n + 2);
});

test('failure after a success -> last good value, then clear-sky fallback once it is too old', async () => {
  const { svc, nws, clock } = setup({ KSMO: fx('observation-rain.json') }, { zones: [DEFAULT_WEATHER_ZONES[0]!] });
  const changes: Weather[][] = [];
  svc.onChange((w) => changes.push(w));
  const [good] = await svc.refresh();
  assert.equal(good!.condition, 'rain');
  assert.equal(changes.length, 1);

  for (const id of ['KSMO', 'KLAX', 'KCQT', 'KVNY']) nws.routes[id] = 500;
  nws.routes[`${API}/gridpoints/LOX/149,48/forecast/hourly`] = 500;
  clock.t = NOW + 10 * MIN;
  const [kept] = await svc.refresh();
  assert.deepEqual(kept, good); // last good, original timestamps
  assert.equal(kept!.fetchedAt, NOW);
  assert.equal(changes.length, 1);

  clock.t = NOW + 20 * MIN; await svc.refresh();  // failure 2 -> next attempt +20 min
  clock.t = NOW + 40 * MIN; await svc.refresh();  // failure 3 -> +40
  clock.t = NOW + 80 * MIN; await svc.refresh();  // failure 4 -> +60
  clock.t = NOW + 140 * MIN;
  assert.equal((await svc.refresh())[0]!.condition, 'rain'); // 2 h 20 min old: still served
  clock.t = NOW + 200 * MIN;                      // > 3 h since the last good fetch
  const [gone] = await svc.refresh();
  assert.deepEqual([gone!.source, gone!.condition, gone!.fetchedAt], ['fallback', 'clear', NOW + 200 * MIN]);
  assert.equal(changes.length, 2);
  assert.equal(changes[1]![0]!.source, 'fallback');
});

test('malformed bodies (HTML error page, empty station list, json() rejecting) degrade to fallback', async () => {
  const a = setup({ [`${API}/points/34.071,-118.444`]: '<html>Bad Gateway</html>', [`${API}/gridpoints/LOX/160,50/stations`]: { type: 'FeatureCollection', features: [] } });
  assert.deepEqual((await a.svc.refresh()).map((w) => w.source), ['fallback', 'fallback']);
  const bad: FetchLike = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } });
  const svc = new WeatherService({ fetchImpl: bad, now: () => NOW });
  assert.deepEqual((await svc.refresh()).map((w) => w.source), ['fallback', 'fallback', 'fallback']);
  const sync = new WeatherService({ fetchImpl: (() => { throw new Error('sync boom'); }) as FetchLike, now: () => NOW });
  assert.deepEqual((await sync.refresh()).map((w) => w.source), ['fallback', 'fallback', 'fallback']);
});

test('timeout: a hanging request is abandoned and aborted', async () => {
  const signals: AbortSignal[] = [];
  const hang: FetchLike = (_url, init) => { if (init?.signal) signals.push(init.signal); return new Promise(() => {}); };
  const logs: string[] = [];
  const svc = new WeatherService({ fetchImpl: hang, now: () => NOW, timeoutMs: 25, log: (m) => logs.push(m), zones: [DEFAULT_WEATHER_ZONES[0]!] });
  const t0 = Date.now();
  // The service's timeout timer is unref'd (by design); keep the loop alive for the test itself.
  const keepAlive = setTimeout(() => {}, 5000);
  const ws = await svc.refresh();
  clearTimeout(keepAlive);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(ws[0]!.source, 'fallback');
  assert.equal(signals.length, 1);
  assert.equal(signals[0]!.aborted, true);
  assert.match(logs[0]!, /timeout after 25 ms/);
});

test('onChange fires only when broadcast-relevant values change', async () => {
  const { svc, nws, clock } = setup();
  const changes: Weather[][] = [];
  const off = svc.onChange((w) => changes.push(w));
  svc.onChange(() => { throw new Error('bad listener'); }); // must not break anything
  await svc.refresh();
  assert.equal(changes.length, 1); // fallback -> nws, one event for both zones
  assert.deepEqual(changes[0]!.map((w) => w.zone), ['ucla', 'rosebowl']);

  // newer observation, same weather apart from timestamps and sensor jitter -> silent
  clock.t += 10 * MIN;
  nws.routes.KSMO = obs('ucla-observation-latest.json', { timestamp: '2026-11-30T18:05:00+00:00', temperature: { unitCode: 'wmoUnit:degC', value: 17.1 }, relativeHumidity: { unitCode: 'wmoUnit:percent', value: 66.9 } });
  await svc.refresh();
  assert.equal(changes.length, 1);
  assert.equal(svc.get()[0]!.tempC, 17.1); // get() still has the newest numbers

  // it starts to rain at UCLA only -> one event carrying every zone
  clock.t += 10 * MIN;
  nws.routes.KSMO = obs('observation-rain.json', { timestamp: '2026-11-30T18:15:00+00:00' });
  await svc.refresh();
  assert.equal(changes.length, 2);
  assert.deepEqual(changes[1]!.map((w) => w.condition), ['rain', 'clear']);

  // temperature moves by 2 degrees -> event
  clock.t += 10 * MIN;
  nws.routes.KSMO = obs('observation-rain.json', { timestamp: '2026-11-30T18:25:00+00:00', temperature: { unitCode: 'wmoUnit:degC', value: 11.3 } });
  await svc.refresh();
  assert.equal(changes.length, 3);

  off();
  clock.t += 10 * MIN;
  nws.routes.KSMO = obs('observation-fog.json', { timestamp: '2026-11-30T18:35:00+00:00' });
  await svc.refresh();
  assert.equal(svc.get()[0]!.condition, 'fog');
  assert.equal(changes.length, 3);
});

test('weatherBroadcastKey ignores timestamps and jitter, sees real changes', () => {
  const base: Weather = { zone: 'ucla', source: 'nws', station: 'KSMO', observedAt: 1, fetchedAt: 2, condition: 'cloudy', description: 'Mostly Cloudy', cloudCover: 0.75, precipMmH: 0, visibilityM: 16093, tempC: 17.2, windSpeedMs: 3.1, windDirDeg: 240, humidity: 0.67 };
  const k = weatherBroadcastKey(base);
  assert.equal(weatherBroadcastKey({ ...base, observedAt: 99, fetchedAt: 100, tempC: 17.1, windSpeedMs: 3.2, windDirDeg: 242, visibilityM: 16000 }), k);
  for (const patch of [{ condition: 'rain' }, { description: 'Overcast' }, { cloudCover: 1 }, { precipMmH: 1 }, { tempC: 19 }, { tempC: null }, { source: 'fallback' }, { station: 'KLAX' }, { windDirDeg: 90 }, { visibilityM: 800 }] as Partial<Weather>[]) {
    assert.notEqual(weatherBroadcastKey({ ...base, ...patch }), k, JSON.stringify(patch));
  }
});

test('additional zones by config; duplicates and invalid coordinates are dropped', async () => {
  const points = fx('ucla-points.json');
  const { svc, nws } = setup({ [`${API}/points/34.0631,-118.459`]: points }, {
    zones: [...DEFAULT_WEATHER_ZONES, { zone: 'extra', lat: 34.0631, lon: -118.459 }, { zone: 'ucla', lat: 1, lon: 2 }, { zone: 'nowhere', lat: Number.NaN, lon: 0 }],
  });
  assert.deepEqual(svc.get().map((w) => w.zone), ['ucla', 'rosebowl', 'jrs', 'extra']);
  const ws = await svc.refresh();
  assert.equal(nws.count(/\/points\/34\.0631,-118\.459$/), 1);
  const j = ws[3]!;
  assert.deepEqual([j.zone as string, j.source, j.station, j.condition], ['extra', 'nws', 'KSMO', 'cloudy']);
  assert.deepEqual([ws[2]!.zone, ws[2]!.source, ws[2]!.station], ['jrs', 'nws', 'KSMO']); // the default Jackie Robinson Stadium zone
  // coordinates are sent with at most 4 decimals
  const precise = setup({}, { zones: [{ zone: 'x', lat: 34.07100004, lon: -118.44399999 }] });
  await precise.svc.refresh();
  assert.equal(precise.nws.calls[0]!.url, `${API}/points/34.071,-118.444`);
});

test('start() refreshes immediately, stop() cancels the timer; restart works', async () => {
  const { svc, nws } = setup();
  const changed = new Promise<Weather[]>((resolve) => svc.onChange(resolve));
  svc.start();
  svc.start(); // idempotent
  const ws = await changed;
  assert.deepEqual(ws.map((w) => w.source), ['nws', 'nws']);
  assert.equal(nws.calls.length, 6);
  svc.stop();
  svc.stop();
  svc.start(); // nothing due: no new requests
  await new Promise((r) => setImmediate(r));
  assert.equal(nws.calls.length, 6);
  svc.stop();
});

test('start() timer keeps polling on the real clock and is unref\'d', async () => {
  // This service runs on the REAL clock, so the observation must be fresh relative to Date.now(): the recorded
  // fixture (2026-11-30T17:51Z) is "stale" from two hours after it was captured, and a stale observation makes
  // every refresh walk on through the other stations (maxStations requests per refresh instead of one).
  // The wait is event-driven instead of "sleep 1.3 s and count": a stalled event loop stretches a sleep
  // arbitrarily, while timers never fire early, so the lower bound on the poll spacing is deterministic.
  const nws = fakeNws({ KSMO: () => obs('ucla-observation-latest.json', { timestamp: new Date().toISOString() }) });
  const pollAt: number[] = [];
  let onPoll: (() => void) | null = null;
  const fetchImpl: FetchLike = (url, init) => {
    if (/observations\/latest$/.test(url)) { pollAt.push(performance.now()); onPoll?.(); }
    return nws.fetchImpl(url, init);
  };
  const polls = (n: number) => new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error(`only ${pollAt.length} of ${n} polls after 30 s`)), 30_000);
    onPoll = () => { if (pollAt.length >= n) { clearTimeout(guard); onPoll = null; resolve(); } };
    onPoll();
  });
  const svc = new WeatherService({ fetchImpl, refreshMs: 1000, zones: [DEFAULT_WEATHER_ZONES[0]!] });
  svc.start();
  await polls(3);                         // the immediate refresh + two timer-driven ones: the timer re-arms itself
  svc.stop();
  assert.equal(pollAt.length, 3);
  assert.equal(nws.count(/\/stations\/KSMO\/observations\/latest$/), 3); // one request per refresh: the first station answered
  assert.deepEqual(svc.get().map((w) => [w.source, w.station]), [['nws', 'KSMO']]);
  for (let i = 1; i < pollAt.length; i++) {
    const gap = pollAt[i]! - pollAt[i - 1]!;
    assert.ok(gap >= 950, `poll ${i} came ${gap.toFixed(0)} ms after the previous one (refreshMs is 1000)`);
  }
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(nws.count(/observations\/latest$/), 3); // stopped: no further poll although a full interval passed
  // Left running on purpose: an unref'd timer must not keep this test process alive.
  new WeatherService({ fetchImpl: nws.fetchImpl, refreshMs: 3_600_000 }).start();
});

test('attachWeather: sends the current weather on join and broadcasts on change', async () => {
  const { svc, nws, clock } = setup();
  const broadcasts: S2CWeather[] = [];
  const joinHooks = new Set<(send: (m: S2CWeather) => void) => void>();
  const hub = {
    broadcast: (m: S2CWeather) => { broadcasts.push(m); },
    onJoin: (cb: (send: (m: S2CWeather) => void) => void) => { joinHooks.add(cb); return () => { joinHooks.delete(cb); }; },
  };
  const join = () => { const got: S2CWeather[] = []; for (const cb of joinHooks) cb((m) => got.push(m)); return got; };
  const detach = attachWeather(hub, svc);

  const early = join();
  assert.equal(early.length, 1);
  assert.equal(early[0]!.t, 'weather');
  assert.deepEqual(early[0]!.weather.map((w) => w.source), ['fallback', 'fallback']);
  assert.equal(broadcasts.length, 0);

  await svc.refresh();
  assert.equal(broadcasts.length, 1);
  assert.deepEqual(broadcasts[0], { t: 'weather', weather: svc.get() });
  assert.deepEqual(JSON.parse(JSON.stringify(broadcasts[0])).weather[0].station, 'KSMO'); // wire-serialisable
  assert.deepEqual(join()[0]!.weather.map((w) => w.condition), ['cloudy', 'clear']);

  clock.t += 10 * MIN;
  await svc.refresh();
  assert.equal(broadcasts.length, 1); // unchanged -> no broadcast

  // a hub whose send/broadcast throws must not break joins or the refresh loop
  for (const cb of joinHooks) cb(() => { throw new Error('socket gone'); });
  detach();
  assert.equal(joinHooks.size, 0);
  clock.t += 10 * MIN;
  nws.routes.KSMO = obs('observation-rain.json', { timestamp: '2026-11-30T18:19:00+00:00' });
  await svc.refresh();
  assert.equal(broadcasts.length, 1);

  // onJoin without an unsubscribe return value is accepted
  const off = attachWeather({ broadcast: () => { throw new Error('boom'); }, onJoin: () => {} }, svc);
  clock.t += 10 * MIN;
  nws.routes.KSMO = obs('observation-fog.json', { timestamp: '2026-11-30T18:29:00+00:00' });
  await svc.refresh();
  assert.equal(svc.get()[0]!.condition, 'fog');
  off();
});
