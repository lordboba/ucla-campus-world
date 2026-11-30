import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  fallbackWeather, inspectObservation, parseForecastPeriod, parseObservation, parsePoints, parseStationIds,
  refineWithForecast, toCelsius, toDegrees, toFraction, toMetres, toMetresPerSecond,
} from '../src/weather/index.ts';

const FIX = new URL('./fixtures/weather/', import.meta.url);
const fx = (name: string): any => JSON.parse(readFileSync(new URL(name, FIX), 'utf8'));
const NOW = Date.UTC(2026, 10, 30, 18, 0, 0);
const near = (a: number | null, b: number, eps = 1e-3) => assert.ok(a !== null && Math.abs(a - b) < eps, `${a} !~ ${b}`);
/** Observation fixture with some properties replaced. */
const obsWith = (props: Record<string, unknown>, base = 'ucla-observation-latest.json'): any => {
  const j = fx(base);
  Object.assign(j.properties, props);
  return j;
};

test('parseObservation: UCLA fixture (Mostly Cloudy, BKN layer)', () => {
  const w = parseObservation(fx('ucla-observation-latest.json'), 'ucla', NOW);
  assert.equal(w.zone, 'ucla');
  assert.equal(w.source, 'nws');
  assert.equal(w.station, 'KSMO');
  assert.equal(w.observedAt, Date.UTC(2026, 10, 30, 17, 51, 0));
  assert.equal(w.fetchedAt, NOW);
  assert.equal(w.condition, 'cloudy');
  assert.equal(w.description, 'Mostly Cloudy');
  assert.equal(w.cloudCover, 0.75);
  assert.equal(w.precipMmH, 0);
  near(w.visibilityM, 16093.44);
  near(w.tempC, 17.2);
  near(w.windSpeedMs, 3.1); // 11.16 km/h
  assert.equal(w.windDirDeg, 240);
  near(w.humidity, 0.674);
});

test('parseObservation: Rose Bowl fixture (Clear, calm)', () => {
  const w = parseObservation(fx('rosebowl-observation-latest.json'), 'rosebowl', NOW);
  assert.equal(w.zone, 'rosebowl');
  assert.equal(w.station, 'KBUR');
  assert.equal(w.condition, 'clear');
  assert.equal(w.cloudCover, 0);
  assert.equal(w.windSpeedMs, 0);
  assert.equal(w.windDirDeg, 0);
  near(w.humidity, 0.31);
});

test('parseObservation: rain fixture -> rain, measured rate, overcast from the densest layer', () => {
  const w = parseObservation(fx('observation-rain.json'), 'ucla', NOW);
  assert.equal(w.condition, 'rain');
  assert.equal(w.description, 'Light Rain');
  near(w.precipMmH, 2.3);
  assert.equal(w.cloudCover, 1);
  near(w.visibilityM, 6437.38);
});

test('parseObservation: rain without a gauge reading estimates the rate from intensity', () => {
  const light = parseObservation(obsWith({ precipitationLastHour: { unitCode: 'wmoUnit:mm', value: null } }, 'observation-rain.json'), 'ucla', NOW);
  assert.equal(light.condition, 'rain');
  assert.equal(light.precipMmH, 1);
  const heavy = parseObservation(obsWith({ textDescription: 'Heavy Rain', presentWeather: [], cloudLayers: [] }), 'ucla', NOW);
  assert.equal(heavy.condition, 'rain');
  assert.equal(heavy.precipMmH, 10);
  assert.ok(heavy.cloudCover >= 0.85);
  const drizzle = parseObservation(obsWith({ textDescription: 'Light Drizzle', presentWeather: [] }), 'ucla', NOW);
  assert.equal(drizzle.condition, 'drizzle');
  assert.ok(drizzle.precipMmH > 0 && drizzle.precipMmH < 1);
});

test('parseObservation: precipitation reported in metres (older unitCode) converts to mm', () => {
  const w = parseObservation(obsWith({ precipitationLastHour: { unitCode: 'wmoUnit:m', value: 0.0041 } }, 'observation-rain.json'), 'ucla', NOW);
  near(w.precipMmH, 4.1);
});

test('parseObservation: gauge reading with no wording at all implies rain/drizzle; dry wording wins over an old gauge reading', () => {
  const base = { textDescription: '', presentWeather: [], icon: null };
  const rain = parseObservation(obsWith({ ...base, precipitationLastHour: { unitCode: 'wmoUnit:mm', value: 1.5 } }), 'ucla', NOW);
  assert.equal(rain.condition, 'rain');
  assert.equal(rain.description, 'Rain');
  near(rain.precipMmH, 1.5);
  const drizzle = parseObservation(obsWith({ ...base, precipitationLastHour: { unitCode: 'wmoUnit:mm', value: 0.2 } }), 'ucla', NOW);
  assert.equal(drizzle.condition, 'drizzle');
  const stopped = parseObservation(obsWith({ precipitationLastHour: { unitCode: 'wmoUnit:mm', value: 1.5 } }), 'ucla', NOW);
  assert.equal(stopped.condition, 'cloudy');
  assert.equal(stopped.precipMmH, 0);
});

test('parseObservation: thunderstorm fixture', () => {
  const w = parseObservation(fx('observation-thunderstorm.json'), 'ucla', NOW);
  assert.equal(w.condition, 'thunderstorm');
  assert.equal(w.precipMmH, 15);
  assert.ok(w.cloudCover >= 0.85);
  const fromRaw = parseObservation(obsWith({ textDescription: '', icon: null, presentWeather: [{ intensity: null, modifier: null, weather: '', rawString: 'TS' }] }), 'ucla', NOW);
  assert.equal(fromRaw.condition, 'thunderstorm');
  // VCTS / "in Vicinity" = nearby but not at the station: no storm, no rain rate.
  const vicinity = parseObservation(obsWith({ textDescription: 'Thunderstorm in Vicinity', icon: null, cloudLayers: [{ amount: 'BKN' }], presentWeather: [{ intensity: null, modifier: null, weather: 'thunderstorms', rawString: 'VCTS' }] }), 'ucla', NOW);
  assert.deepEqual([vicinity.condition, vicinity.precipMmH], ['cloudy', 0]);
  const both = parseObservation(obsWith({ textDescription: 'Thunderstorm in Vicinity Light Rain', icon: null, presentWeather: [] }), 'ucla', NOW);
  assert.deepEqual([both.condition, both.precipMmH], ['rain', 1]);
});

test('parseObservation: fog fixture, and Fog/Mist only counts as fog when visibility agrees', () => {
  const w = parseObservation(fx('observation-fog.json'), 'ucla', NOW);
  assert.equal(w.condition, 'fog');
  assert.equal(w.cloudCover, 1); // VV = sky obscured
  near(w.visibilityM, 402.34);
  assert.equal(w.windDirDeg, null);
  assert.equal(w.precipMmH, 0);

  const mist = parseObservation(obsWith({ textDescription: 'Fog/Mist', visibility: { unitCode: 'wmoUnit:m', value: 8046 } }), 'ucla', NOW);
  assert.equal(mist.condition, 'cloudy');
  const fogNoVis = parseObservation(obsWith({ textDescription: 'Fog/Mist', visibility: { unitCode: 'wmoUnit:m', value: null } }), 'ucla', NOW);
  assert.equal(fogNoVis.condition, 'fog');
  const haze = parseObservation(obsWith({ textDescription: 'Haze', visibility: { unitCode: 'wmoUnit:m', value: 6000 }, cloudLayers: [{ amount: 'CLR' }] }), 'ucla', NOW);
  assert.equal(haze.condition, 'clear');
  const smoke = parseObservation(obsWith({ textDescription: 'Smoke', visibility: { unitCode: 'wmoUnit:m', value: 600 } }), 'ucla', NOW);
  assert.equal(smoke.condition, 'fog');
});

test('parseObservation: sky condition from layers, text, then icon', () => {
  const layer = (amount: string) => parseObservation(obsWith({ textDescription: '', icon: null, cloudLayers: [{ base: { unitCode: 'wmoUnit:m', value: 900 }, amount }] }), 'ucla', NOW);
  assert.deepEqual([layer('CLR').condition, layer('FEW').condition, layer('SCT').condition, layer('BKN').condition, layer('OVC').condition],
    ['clear', 'clear', 'partly-cloudy', 'cloudy', 'overcast']);
  assert.deepEqual([layer('SKC').cloudCover, layer('FEW').cloudCover, layer('SCT').cloudCover, layer('OVC').cloudCover], [0, 0.19, 0.44, 1]);
  assert.equal(layer('SCT').description, 'Partly Cloudy'); // derived label when NWS sends no text

  const text = (textDescription: string) => parseObservation(obsWith({ textDescription, icon: null, cloudLayers: [] }), 'ucla', NOW);
  assert.equal(text('Partly Cloudy').condition, 'partly-cloudy');
  assert.equal(text('Overcast').condition, 'overcast');
  assert.equal(text('A Few Clouds').condition, 'clear');
  assert.equal(text('Mostly Clear').condition, 'clear');
  assert.equal(text('Cloudy').condition, 'overcast');
  assert.equal(text('Mostly Cloudy and Breezy').cloudCover, 0.75);

  const icon = (url: string) => parseObservation(obsWith({ textDescription: '', icon: url, cloudLayers: [] }), 'ucla', NOW);
  assert.equal(icon('https://api.weather.gov/icons/land/night/sct?size=medium').condition, 'partly-cloudy');
  assert.equal(icon('https://api.weather.gov/icons/land/day/wind_ovc?size=medium').condition, 'overcast');
  assert.equal(icon('https://api.weather.gov/icons/land/day/rain_showers,40/bkn?size=medium').condition, 'rain');
  assert.equal(icon('https://api.weather.gov/icons/land/day/tsra_hi?size=medium').condition, 'thunderstorm');
});

test('unit handling: conversions follow unitCode, unknown or missing units give null', () => {
  near(toCelsius({ unitCode: 'wmoUnit:degC', value: 20 }), 20);
  near(toCelsius({ unitCode: 'wmoUnit:degF', value: 68 }), 20);
  near(toCelsius({ unitCode: 'wmoUnit:K', value: 293.15 }), 20);
  assert.equal(toCelsius({ unitCode: 'wmoUnit:furlong', value: 20 }), null);
  assert.equal(toCelsius({ value: 20 }), null);
  assert.equal(toCelsius({ unitCode: 'wmoUnit:degC', value: null }), null);
  assert.equal(toCelsius({ unitCode: 'wmoUnit:degC', value: '20' }), null);
  assert.equal(toCelsius(null), null);
  near(toMetresPerSecond({ unitCode: 'wmoUnit:km_h-1', value: 36 }), 10);
  near(toMetresPerSecond({ unitCode: 'wmoUnit:m_s-1', value: 7 }), 7);
  near(toMetresPerSecond({ unitCode: 'wmoUnit:kn', value: 10 }), 5.14444);
  near(toMetresPerSecond({ unitCode: 'wxgov:mph', value: 10 }), 4.4704);
  assert.equal(toMetresPerSecond({ unitCode: 'wmoUnit:m', value: 10 }), null);
  near(toMetres({ unitCode: 'wmoUnit:m', value: 16090 }), 16090);
  near(toMetres({ unitCode: 'wmoUnit:km', value: 16 }), 16000);
  near(toMetres({ unitCode: 'wmoUnit:mm', value: 2.5 }), 0.0025, 1e-9);
  near(toMetres({ unitCode: 'wmoUnit:[mi_us]', value: 10 }), 16093.44);
  assert.equal(toMetres({ unitCode: 'wmoUnit:Pa', value: 101325 }), null);
  near(toFraction({ unitCode: 'wmoUnit:percent', value: 63.2 }), 0.632);
  assert.equal(toFraction({ unitCode: 'wmoUnit:percent', value: 140 }), 1);
  assert.equal(toFraction({ unitCode: 'wmoUnit:degC', value: 50 }), null);
  assert.equal(toDegrees({ unitCode: 'wmoUnit:degree_(angle)', value: 360 }), 0);
  assert.equal(toDegrees({ unitCode: 'wmoUnit:degree_(angle)', value: -90 }), 270);
  near(toDegrees({ unitCode: 'wmoUnit:rad', value: Math.PI }), 180);

  const w = parseObservation(obsWith({
    temperature: { unitCode: 'wmoUnit:degF', value: 68 },
    windSpeed: { unitCode: 'wmoUnit:m_s-1', value: 4 },
    visibility: { unitCode: 'wmoUnit:km', value: 10 },
    relativeHumidity: { unitCode: 'wmoUnit:percent', value: 50 },
  }), 'ucla', NOW);
  near(w.tempC, 20);
  near(w.windSpeedMs, 4);
  near(w.visibilityM, 10000);
  near(w.humidity, 0.5);
  const odd = parseObservation(obsWith({ temperature: { unitCode: 'wmoUnit:banana', value: 68 }, windSpeed: { value: 4 } }), 'ucla', NOW);
  assert.equal(odd.tempC, null);
  assert.equal(odd.windSpeedMs, null);
});

test('null fields: value-null quantities and wholly null properties are safe', () => {
  for (const name of ['observation-null.json', 'observation-all-null.json']) {
    const r = inspectObservation(fx(name), 'ucla', NOW);
    const w = r.weather;
    assert.equal(w.source, 'nws');
    assert.equal(w.station, 'KSMO');
    assert.equal(w.condition, 'clear');
    assert.equal(w.description, 'Clear');
    assert.equal(w.cloudCover, 0);
    assert.equal(w.precipMmH, 0);
    assert.deepEqual([w.visibilityM, w.tempC, w.windSpeedMs, w.windDirDeg, w.humidity], [null, null, null, null, null]);
    assert.equal(r.usable, false, name);
    assert.equal(r.skyKnown, false);
  }
});

test('parseObservation never throws on junk and falls back when there are no properties', () => {
  for (const junk of [null, undefined, 42, 'x', [], {}, { properties: null }, { properties: [] }]) {
    const w = parseObservation(junk, 'ucla', NOW);
    assert.deepEqual(w, fallbackWeather('ucla', NOW));
  }
  const weird = parseObservation({ properties: { timestamp: 'not a date', temperature: 5, cloudLayers: [null, 3, { amount: 7 }], presentWeather: [null, {}], icon: 12, textDescription: {} } }, 'ucla', NOW);
  assert.equal(weird.source, 'nws');
  assert.equal(weird.observedAt, NOW);
  assert.equal(weird.station, undefined);
  assert.ok(!('station' in weird));
  assert.equal(weird.tempC, null);
});

test('inspectObservation: fresh / stale / future timestamps and station id from URL', () => {
  const fresh = inspectObservation(fx('ucla-observation-latest.json'), 'ucla', NOW);
  assert.deepEqual([fresh.usable, fresh.skyKnown, fresh.fresh], [true, true, true]);
  const stale = inspectObservation(fx('ucla-observation-latest.json'), 'ucla', NOW + 3 * 3600_000);
  assert.deepEqual([stale.usable, stale.fresh], [true, false]);
  const future = parseObservation(fx('ucla-observation-latest.json'), 'ucla', NOW - 3600_000);
  assert.equal(future.observedAt, NOW - 3600_000); // clamped to now
  const viaUrl = parseObservation(obsWith({ stationId: undefined }), 'ucla', NOW);
  assert.equal(viaUrl.station, 'KSMO');
});

test('fallbackWeather: clear skies, source fallback, timestamps = now', () => {
  const w = fallbackWeather('rosebowl', NOW);
  assert.deepEqual(w, {
    zone: 'rosebowl', source: 'fallback', observedAt: NOW, fetchedAt: NOW, condition: 'clear', description: 'Clear',
    cloudCover: 0, precipMmH: 0, visibilityM: null, tempC: null, windSpeedMs: null, windDirDeg: null, humidity: null,
  });
});

test('parseForecastPeriod: picks the period covering now and converts its units', () => {
  const f = fx('ucla-forecast-hourly.json');
  const p = parseForecastPeriod(f, NOW + 10 * 60_000)!; // 18:10 -> period 2
  assert.equal(p.description, 'Partly Sunny');
  assert.equal(p.condition, 'partly-cloudy');
  assert.equal(p.cloudCover, 0.44);
  near(p.tempC, (64 - 32) * 5 / 9);
  near(p.windSpeedMs, 7.5 * 0.44704);
  assert.equal(p.windDirDeg, 247.5);
  near(p.humidity, 0.55);
  assert.equal(p.startMs, NOW);

  const first = parseForecastPeriod(f, NOW - 30 * 60_000)!;
  assert.equal(first.condition, 'clear');
  near(first.windSpeedMs, 5 * 0.44704);
  assert.equal(first.windDirDeg, 225);
});

test('parseForecastPeriod: low-probability showers stay dry, likely showers rain, fog, expiry', () => {
  const f = fx('ucla-forecast-hourly.json');
  const slight = parseForecastPeriod(f, NOW + 90 * 60_000)!;
  assert.equal(slight.condition, 'cloudy');
  assert.equal(slight.precipMmH, 0);
  const likely = parseForecastPeriod(f, NOW + 150 * 60_000)!;
  assert.equal(likely.condition, 'rain');
  assert.ok(likely.precipMmH > 0);
  const fog = parseForecastPeriod(f, NOW + 210 * 60_000)!;
  assert.equal(fog.condition, 'fog');
  assert.equal(parseForecastPeriod(f, NOW + 24 * 3600_000), null); // every period is over
  const upcoming = parseForecastPeriod(f, NOW - 5 * 3600_000)!;     // before the first period
  assert.equal(upcoming.description, 'Mostly Sunny');
  for (const junk of [null, {}, { properties: {} }, { properties: { periods: [null, { startTime: 'x' }] } }]) assert.equal(parseForecastPeriod(junk, NOW), null);
});

test('parseForecastPeriod: quantity-object temperature/wind (feature-flag shape) and unknown strings', () => {
  const f = fx('ucla-forecast-hourly.json');
  Object.assign(f.properties.periods[1], {
    temperature: { unitCode: 'wmoUnit:degC', value: 18 }, temperatureUnit: undefined,
    windSpeed: { unitCode: 'wmoUnit:km_h-1', value: 18 }, windDirection: { unitCode: 'wmoUnit:degree_(angle)', value: 200 },
  });
  const p = parseForecastPeriod(f, NOW + 60_000)!;
  near(p.tempC, 18);
  near(p.windSpeedMs, 5);
  assert.equal(p.windDirDeg, 200);
  Object.assign(f.properties.periods[1], { temperature: 60, temperatureUnit: 'X', windSpeed: 'breezy', windDirection: 'VRB' });
  const q = parseForecastPeriod(f, NOW + 60_000)!;
  assert.deepEqual([q.tempC, q.windSpeedMs, q.windDirDeg], [null, null, null]);
});

test('refineWithForecast: stale observation takes sky from the forecast, fresh one only fills nulls', () => {
  const period = parseForecastPeriod(fx('ucla-forecast-hourly.json'), NOW + 60_000)!;
  const later = NOW + 60_000;

  const old = obsWith({ timestamp: '2026-11-30T12:51:00+00:00' }, 'observation-rain.json');
  const stale = refineWithForecast(inspectObservation(old, 'ucla', later), period, 'ucla', later)!;
  assert.equal(stale.source, 'nws');
  assert.equal(stale.station, 'KSMO');
  assert.equal(stale.condition, 'partly-cloudy');
  assert.equal(stale.precipMmH, 0);
  near(stale.tempC, (64 - 32) * 5 / 9);
  assert.equal(stale.visibilityM, null);
  assert.equal(stale.observedAt, NOW);

  const fresh = refineWithForecast(inspectObservation(obsWith({ temperature: { unitCode: 'wmoUnit:degC', value: null } }), 'ucla', later), period, 'ucla', later)!;
  assert.equal(fresh.condition, 'cloudy');            // observation wins
  near(fresh.tempC, (64 - 32) * 5 / 9);               // filled
  near(fresh.windSpeedMs, 3.1);                       // observation wins
  near(fresh.visibilityM, 16093.44);

  const noSky = refineWithForecast(inspectObservation(obsWith({ textDescription: '', icon: null, cloudLayers: [] }), 'ucla', later), period, 'ucla', later)!;
  assert.equal(noSky.condition, 'partly-cloudy');
  assert.equal(noSky.description, 'Partly Sunny');
  near(noSky.tempC, 17.2);

  const only = refineWithForecast(null, period, 'ucla', later)!;
  assert.equal(only.source, 'nws');
  assert.equal(only.station, undefined);
  assert.equal(only.condition, 'partly-cloudy');
  const unusable = refineWithForecast(inspectObservation(fx('observation-null.json'), 'ucla', later), period, 'ucla', later)!;
  assert.equal(unusable.station, undefined);

  assert.equal(refineWithForecast(null, null, 'ucla', later), null);
  assert.equal(refineWithForecast(inspectObservation(fx('observation-null.json'), 'ucla', later), null, 'ucla', later), null);
  const obsOnly = inspectObservation(fx('ucla-observation-latest.json'), 'ucla', later);
  assert.equal(refineWithForecast(obsOnly, null, 'ucla', later), obsOnly.weather);
});

test('parsePoints / parseStationIds: fixtures and degenerate inputs', () => {
  assert.deepEqual(parsePoints(fx('ucla-points.json')), {
    stationsUrl: 'https://api.weather.gov/gridpoints/LOX/149,48/stations',
    forecastHourlyUrl: 'https://api.weather.gov/gridpoints/LOX/149,48/forecast/hourly',
  });
  assert.equal(parsePoints({ properties: { observationStations: null } }), null);
  assert.equal(parsePoints(null), null);
  assert.equal(parsePoints({ properties: { observationStations: 'https://x/y' } })!.forecastHourlyUrl, null);
  assert.deepEqual(parseStationIds(fx('ucla-stations.json')), ['KSMO', 'KLAX', 'KCQT', 'KVNY', 'KBUR']);
  assert.deepEqual(parseStationIds(fx('rosebowl-stations.json')), ['KBUR', 'KEMT', 'KCQT']);
  assert.deepEqual(parseStationIds({ observationStations: ['https://api.weather.gov/stations/KSMO', 'https://api.weather.gov/stations/KSMO', 5] }), ['KSMO']);
  assert.deepEqual(parseStationIds({ features: [{ id: 'https://api.weather.gov/stations/KVNY' }, null] }), ['KVNY']);
  assert.deepEqual(parseStationIds(null), []);
});

// Recorded real responses (tools/fixtures/weather) are produced by another pipeline step; when
// present, every one of them must parse without throwing into a structurally valid value.
test('recorded NWS responses in tools/fixtures/weather (when present) parse into valid values', (t) => {
  const dir = new URL('../../tools/fixtures/weather/', import.meta.url);
  if (!existsSync(dir)) return t.skip('tools/fixtures/weather not present');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const CONDITIONS = ['clear', 'partly-cloudy', 'cloudy', 'overcast', 'fog', 'drizzle', 'rain', 'thunderstorm'];
  for (const f of files) {
    const json = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    const when = Date.parse(json?.properties?.timestamp ?? json?.properties?.periods?.[0]?.startTime ?? '') || NOW;
    const w = parseObservation(json, 'ucla', when + 60_000);
    assert.ok(CONDITIONS.includes(w.condition), f);
    assert.ok(w.cloudCover >= 0 && w.cloudCover <= 1 && w.precipMmH >= 0, f);
    assert.ok(typeof w.description === 'string' && w.description.length > 0, f);
    if (/observation/.test(f) && typeof json?.properties?.timestamp === 'string') {
      assert.equal(w.source, 'nws', f);
      if (typeof json.properties.temperature?.value === 'number' && json.properties.temperature.unitCode === 'wmoUnit:degC') {
        assert.equal(w.tempC, json.properties.temperature.value, f);
      }
      if (/rain/.test(f)) assert.ok(['rain', 'drizzle', 'thunderstorm'].includes(w.condition), f);
      if (/fog/.test(f)) assert.equal(w.condition, 'fog', f);
    }
    if (/forecast/.test(f)) {
      const p = parseForecastPeriod(json, when + 60_000);
      assert.ok(p && CONDITIONS.includes(p.condition), f);
    }
    if (/points/.test(f)) assert.ok(parsePoints(json), f);
    if (/stations/.test(f)) assert.ok(parseStationIds(json).length > 0, f);
  }
});
