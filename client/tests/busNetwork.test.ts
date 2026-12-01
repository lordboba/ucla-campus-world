import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BusStop, Zone } from '../../shared/types.ts';
import {
  OTHER_GROUP, compareRoutes, formatDistance, groupStops, insideSoftBounds, matchesQuery, nearestStopTo, reachableStops, routeOperator, zoneDestinations,
} from '../src/bus/network.ts';
import { routeSummary } from '../src/bus/picker.ts';
import { BusSchedule } from '../src/bus/schedule.ts';
import { RIDE_TIMES, rideBudget } from '../src/bus/timing.ts';

const load = (name: string): Zone => JSON.parse(readFileSync(fileURLToPath(new URL(`../public/world/${name}.json`, import.meta.url)), 'utf8')) as Zone;
const stop = (id: string, name: string, x: number, z: number, routes: string[] = []): BusStop => ({ id, name, pos: [x, z], routes });

const STOPS: BusStop[] = [
  stop('a', 'Ackerman Union', 0, 0, ['Bruin Bus U1', 'Bruin Bus U2']),
  stop('b', 'Botany', 300, 0, ['Bruin Bus U2', 'Big Blue Bus 17']),
  stop('c', 'Hilgard / Le Conte', 100, 0, ['Big Blue Bus 17', 'Metro Local 2', 'Big Blue Bus Rapid 12']),
  stop('d', 'De Neve Plaza', 50, 0, ['Bruin Bus U1']),
  stop('e', 'Bus stop (Wallis Annenberg Stadium)', 20, 0, []),
  stop('f', 'Weyburn Terrace', 900, 0, ['Bruin Bus U10', 'Culver CityBus 6']),
];

describe('bus network: routes', () => {
  it('derives the operator from a route name', () => {
    expect(routeOperator('Bruin Bus U5')).toBe('Bruin Bus');
    expect(routeOperator('Big Blue Bus Rapid 12')).toBe('Big Blue Bus');
    expect(routeOperator('Metro Local 602')).toBe('Metro');
    expect(routeOperator('Metro Rapid 761')).toBe('Metro');
    expect(routeOperator('Commuter Express 431')).toBe('Commuter Express');
    expect(routeOperator('Foothill Transit 481')).toBe('Foothill Transit');
  });
  it('orders lines: campus shuttle first, natural numbers, plain lines before Rapid', () => {
    const r = ['Metro Local 2', 'Big Blue Bus Rapid 12', 'Bruin Bus U10', 'Big Blue Bus 17', 'Bruin Bus U2', 'Big Blue Bus 2', 'Bruin Bus U1', 'Culver CityBus 6', 'Zeta Lines 4'];
    expect([...r].sort(compareRoutes)).toEqual(['Bruin Bus U1', 'Bruin Bus U2', 'Bruin Bus U10', 'Big Blue Bus 2', 'Big Blue Bus 17', 'Big Blue Bus Rapid 12', 'Metro Local 2', 'Culver CityBus 6', 'Zeta Lines 4']);
  });
  it('summarises lines compactly', () => {
    expect(routeSummary(['Bruin Bus U1', 'Bruin Bus U2', 'Metro Local 2'])).toBe('U1 · U2 · Metro Local 2');
    expect(routeSummary(['Bruin Bus U1', 'Bruin Bus U2', 'Bruin Bus U3', 'Bruin Bus U4', 'Bruin Bus U5'], 3)).toBe('U1 · U2 · U3 +2');
    expect(routeSummary([])).toBe('');
  });
});

describe('bus network: grouping, search, sorting', () => {
  it('groups every other stop by line, the origin excluded, each group nearest first', () => {
    const g = groupStops(STOPS, STOPS[0]);
    expect(g.map((x) => x.id)).toEqual(['Bruin Bus U1', 'Bruin Bus U2', 'Bruin Bus U10', 'Big Blue Bus 17', 'Big Blue Bus Rapid 12', 'Metro Local 2', 'Culver CityBus 6', OTHER_GROUP]);
    for (const grp of g) {
      expect(grp.entries.some((e) => e.stop.id === 'a')).toBe(false);
      for (let i = 1; i < grp.entries.length; i++) expect(grp.entries[i].dist).toBeGreaterThanOrEqual(grp.entries[i - 1].dist);
    }
    expect(g.find((x) => x.id === 'Big Blue Bus 17')!.entries.map((e) => e.stop.id)).toEqual(['c', 'b']);
    expect(g.find((x) => x.id === OTHER_GROUP)!.entries.map((e) => [e.stop.id, e.dist])).toEqual([['e', 20]]);
    expect(g.find((x) => x.id === 'Bruin Bus U2')!.operator).toBe('Bruin Bus');
  });
  it('search matches stop names and the line of the group', () => {
    expect(groupStops(STOPS, STOPS[0], 'u2').map((x) => [x.id, x.entries.map((e) => e.stop.id)])).toEqual([['Bruin Bus U2', ['b']]]);
    expect(groupStops(STOPS, STOPS[0], 'botany').map((x) => x.id)).toEqual(['Bruin Bus U2', 'Big Blue Bus 17']);
    expect(groupStops(STOPS, STOPS[0], 'big blue').flatMap((x) => x.entries.map((e) => e.stop.id))).toEqual(['c', 'b', 'c']);
    expect(groupStops(STOPS, STOPS[0], 'HILGARD metro').map((x) => x.id)).toEqual(['Metro Local 2']);
    expect(groupStops(STOPS, STOPS[0], 'wallis')[0].id).toBe(OTHER_GROUP);
    expect(groupStops(STOPS, STOPS[0], 'nowhere at all')).toEqual([]);
    expect(matchesQuery('', 'x')).toBe(true);
  });
  it('nearest stop to a waypoint, optionally skipping the origin', () => {
    expect(nearestStopTo(STOPS, [280, 10])!.stop.id).toBe('b');
    expect(nearestStopTo(STOPS, [2, 0], 'a')!.stop.id).toBe('e');
    expect(nearestStopTo([], [0, 0])).toBeNull();
  });
  it('formats distances', () => {
    expect(formatDistance(4)).toBe('10 m');
    expect(formatDistance(347)).toBe('350 m');
    expect(formatDistance(1234)).toBe('1.2 km');
    expect(formatDistance(26000)).toBe('26 km');
  });
  it('lists the other zones the build has', () => {
    expect(zoneDestinations('ucla', ['ucla', 'rosebowl', 'jrs']).map((d) => d.zone)).toEqual(['rosebowl', 'jrs']);
    expect(zoneDestinations('rosebowl', ['ucla', 'rosebowl']).map((d) => d.zone)).toEqual(['ucla']);
    expect(zoneDestinations('ucla', ['ucla', 'rosebowl', 'jrs'], 'pasadena').map((d) => d.zone)).toEqual(['rosebowl']);
  });
  it('real UCLA data: ~63 named stops, lines grouped, every stop reachable from every other', () => {
    const zone = load('ucla');
    expect(zone.busStops.length).toBeGreaterThan(50);
    const origin = zone.busStops.find((s) => /gateway plaza/i.test(s.name))!;
    const groups = groupStops(zone.busStops, origin);
    const ids = groups.map((g) => g.id);
    for (const u of ['Bruin Bus U1', 'Bruin Bus U2', 'Bruin Bus U3', 'Bruin Bus U4', 'Bruin Bus U5']) expect(ids).toContain(u);
    expect(ids.indexOf('Bruin Bus U1')).toBe(0);
    expect(ids.indexOf('Big Blue Bus 1')).toBeLessThan(ids.indexOf('Metro Local 2'));
    const listed = new Set(groups.flatMap((g) => g.entries.map((e) => e.stop.id)));
    expect(listed.size).toBe(zone.busStops.length - 1);
    expect(listed.has(origin.id)).toBe(false);
  });
});

describe('ride timing budget', () => {
  it('about 2 s inside a zone, about 3 s between zones, bus wait at most 1.5 s', () => {
    expect(RIDE_TIMES.maxBusWait).toBeLessThanOrEqual(1.5);
    expect(RIDE_TIMES.hurriedArrival).toBeLessThanOrEqual(RIDE_TIMES.maxBusWait);
    expect(rideBudget('local')).toBeLessThanOrEqual(2.05);
    expect(rideBudget('zone')).toBeLessThanOrEqual(3.05);
    expect(rideBudget('local', 0)).toBeLessThan(1.3); // the bus already there (it is called when the picker opens)
  });
  it('a called bus pulls up within hurriedArrival, from any phase', () => {
    for (const lead of [0, 3, 10, 18, 25, 30]) {
      const s = new BusSchedule(2.5);
      for (let t = 0; t < lead; t += 0.1) s.update(0.1);
      s.call(RIDE_TIMES.hurriedArrival);
      let t = 0;
      while (s.phase !== 'dwell' && t < 5) { s.update(1 / 30); t += 1 / 30; }
      expect(s.phase, `lead ${lead}`).toBe('dwell');
      expect(t, `lead ${lead}`).toBeLessThanOrEqual(RIDE_TIMES.hurriedArrival + 0.05);
    }
  });
  it('a hurried arrival eases in from close by and keeps progress continuous', () => {
    const s = new BusSchedule(100);
    s.call(0.8);
    expect(s.hurried).toBe(true);
    expect(s.offset(22, 70)).toBeCloseTo(-22, 6);
    s.update(0.4);
    expect(s.offset(22, 70)!).toBeGreaterThan(-22);
    expect(s.offset(22, 70)!).toBeLessThan(0);
    s.update(0.41);
    expect(s.phase).toBe('dwell');
    expect(s.offset(22, 70)).toBe(0);
    s.call(0.8); // already there: nothing changes
    expect(s.phase).toBe('dwell');
  });
});

describe('"Instant bus travel" setting', () => {
  it('defaults to off and persists', async () => {
    const { loadInstantSetting, saveInstantSetting, INSTANT_KEY } = await import('../src/bus/settings.ts');
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    expect(loadInstantSetting(store)).toBe(false);
    saveInstantSetting(true, store);
    expect(mem.get(INSTANT_KEY)).toBe('1');
    expect(loadInstantSetting(store)).toBe(true);
    expect(loadInstantSetting({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
    expect(loadInstantSetting(null)).toBe(false);
  });
});

describe('bus network: soft boundary', () => {
  it('only the listed sides of Zone.softBounds count', () => {
    const zone = { softBounds: { maxZ: 1000 } };
    expect(insideSoftBounds(zone, [5000, 999])).toBe(true);
    expect(insideSoftBounds(zone, [0, 1000.5])).toBe(false);
    expect(insideSoftBounds({}, [0, 1e6])).toBe(true);
    expect(insideSoftBounds({ softBounds: { minX: -10, maxX: 10 } }, [-11, 0])).toBe(false);
  });
  it('real data: no ride ends beyond the UCLA soft boundary (Westwood Village south of z = 1000)', () => {
    const ucla = load('ucla');
    const ok = reachableStops(ucla);
    const dropped = ucla.busStops.filter((s) => !ok.includes(s));
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped.every((s) => s.pos[1] > ucla.softBounds!.maxZ!)).toBe(true);
    expect(ok.every((s) => s.pos[1] <= ucla.softBounds!.maxZ!)).toBe(true);
    expect(ok.length).toBeGreaterThan(50);
    for (const z of ['rosebowl', 'jrs']) { const zone = load(z); expect(reachableStops(zone).length).toBe(zone.busStops.length); }
  });
});
