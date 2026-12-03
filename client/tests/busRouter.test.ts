import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../shared/types.ts';
import { findFastestRoadRoute, roadGraphFor, sampleRoadRoute } from '../src/bus/roadRouter.ts';
import { BusSchedule } from '../src/bus/schedule.ts';
import { buildStopTimetable, formatTimetableChip, STOP_ARRIVAL_WAIT_S } from '../src/bus/timetable.ts';

const uclaZone = JSON.parse(
  readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8'),
) as Zone;

describe('Campus bus A* fastest-route router and live timetables', () => {
  it('computes a real street route between UCLA bus stops and samples smoothly along it', () => {
    const graph = roadGraphFor(uclaZone);
    expect(graph.nodes.length).toBeGreaterThan(200);
    const a = uclaZone.busStops[0]!;
    const b = uclaZone.busStops[Math.min(10, uclaZone.busStops.length - 1)]!;
    const route = findFastestRoadRoute(graph, a.pos, b.pos);
    expect(route.points.length).toBeGreaterThan(2);
    expect(route.totalMeters).toBeGreaterThan(20);
    expect(route.etaSeconds).toBeGreaterThan(0);

    const start = sampleRoadRoute(route, 0);
    const mid = sampleRoadRoute(route, route.totalMeters * 0.5);
    const end = sampleRoadRoute(route, route.totalMeters);
    expect(Number.isFinite(start.yaw) && Number.isFinite(mid.x) && Number.isFinite(end.z)).toBe(true);
  });

  it('generates live stop timetables and schedules a ~10 s arrival when a rider approaches', () => {
    const stop = uclaZone.busStops.find((s) => s.routes.length > 0) ?? uclaZone.busStops[0]!;
    const sch = new BusSchedule(16);
    sch.call(STOP_ARRIVAL_WAIT_S);
    expect(sch.eta()).toBeLessThanOrEqual(STOP_ARRIVAL_WAIT_S + 0.01);

    const rows = buildStopTimetable(stop, sch);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.followingMin.length).toBe(2);

    const chip = formatTimetableChip(stop, sch);
    expect(chip).toContain(stop.name);
    expect(chip).toContain('Next bus in');
    expect(chip).not.toContain('—');
  });
});
