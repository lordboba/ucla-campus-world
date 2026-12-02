// Straus Stadium (landmarks/straus.ts): stands round a court notch, on a fixture shaped like the real one (a U of stands,
// the courts open to the east, a hill behind the west stand), plus the published data it is built from.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { XZ } from '../../../shared/types.ts';
import { AISLE_W, FRONT, FRONT_D, ROW_D, ROW_H, STRAUS_BUILDING_ID, createStrausStadium, innerBoxFor, strausLayout, strausSurface, topOf } from '../../src/landmarks/straus.ts';
import { PROCEDURAL_SUPERSEDES } from '../../src/landmarks/supersede.ts';
import { MAX_CLIMB, CLIMB_RUN } from '../../src/player/climbRule.ts';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

// a U: west stand x -30..-10, north stand z -40..-20, south stand z 20..40, courts in x -10..+30, z -20..20 (open east)
const ring: XZ[] = [[30, -40], [-30, -40], [-30, 40], [30, 40], [30, 20], [-10, 20], [-10, -20], [30, -20]];
const pad: XZ[] = [[-8, -18], [28, -18], [28, 18], [-8, 18]];
// the ground: court level inside; behind the west stand a hill 8 m up beyond a 3 m trench; elsewhere court level
const ground = (x: number): number => (x < -33 ? 8 : 0);
// a footway arriving from the hill at the west stand's back, and a flight arriving at the south stand's back
const entries: XZ[][] = [[[-50, 0], [-31, 0]], [[0, 50], [0, 41]]];
const inner = innerBoxFor(ring, pad)!;
const L = strausLayout(ring, inner, (x) => ground(x), entries);
const surf = (x: number, z: number): number | undefined => strausSurface(L, x, z);

describe('Straus Stadium stands', () => {
  it('find the notch round the court pad: west, north and south grown to the outline, east open', () => {
    expect(inner.x0).toBeCloseTo(-10, 0);
    expect(inner.z0).toBeCloseTo(-20, 0);
    expect(inner.z1).toBeCloseTo(20, 0);
  });
  it('rise in rows to meet the hill behind the west stand', () => {
    expect(Math.abs(topOf(L.rows) - 8)).toBeLessThanOrEqual(ROW_H);
    // stepping back from the court: the walkway, then one row higher every ROW_D
    expect(surf(-10.5, 5)).toBe(FRONT);
    expect(surf(-10 - FRONT_D - ROW_D * 3.5, 5)).toBeCloseTo(FRONT + 4 * ROW_H, 5);
    expect(surf(0, 0)).toBeUndefined();                              // the courts are the terrain's
  });
  it('are reached from the court by the aisles only, which climb without a step anybody could not take', () => {
    const a = L.aisles.west[0];
    // the front wall is too high to climb; the aisle's ramp is not
    expect(FRONT).toBeGreaterThan(MAX_CLIMB);
    for (let d = 0; d < FRONT_D + L.rows * ROW_D; d += 0.1) {
      const y0 = surf(-10 - d, a) ?? 0, y1 = surf(-10 - d - CLIMB_RUN, a) ?? 0;
      expect(y1 - y0).toBeLessThanOrEqual(MAX_CLIMB);
    }
    // beside the aisle a row is a step a walker takes from the aisle
    const d = FRONT_D + ROW_D * 6.3;
    expect(Math.abs((surf(-10 - d, a + AISLE_W) ?? 0) - (surf(-10 - d, a) ?? 0))).toBeLessThan(ROW_H + 1e-6);
  });
  it('have aisles on all three stands', () => {
    for (const side of ['west', 'north', 'south'] as const) expect(L.aisles[side].length).toBeGreaterThan(0);
  });
  it('bridge the trench to the hill where the footway arrives up there, and open a portal where the flight arrives at court level', () => {
    expect(L.bridges).toHaveLength(1);
    expect(L.bridges[0].side).toBe('west');
    expect(surf(-32, 0)).toBeCloseTo(topOf(L.rows), 5);           // on the deck over the trench
    expect(L.portals).toEqual([{ side: 'south', along: 0 }]);
    expect(surf(0, 30)).toBeUndefined();                             // the slot through the south stand: court-level ground
  });
  it('rail the backs where the ground behind is more than a step lower, not across the bridge', () => {
    expect(L.rails.length).toBeGreaterThan(0);
    const onRail = (x: number, z: number): boolean => L.rails.some(([a, b]) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
      return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < 0.3;
    });
    expect(onRail(-30, 0)).toBe(false);                              // the bridge
    expect(onRail(-30, 30)).toBe(true);                              // the trench behind the west stand
    expect(onRail(10, 40)).toBe(true);                               // the south stand's back over the plaza
    expect(onRail(0, 40)).toBe(false);                               // the portal
    expect(onRail(-30, 1.6)).toBe(true);                             // right beside the bridge's deck: no gap to fall through
  });
  it('line an aisle up with the bridge', () => {
    expect(L.aisles.west).toContain(L.bridges[0].along);
  });
  it('build one merged mesh with collision for every rail', () => {
    const m = createStrausStadium({ quality: 'laptop', ring, inner, ground: (x) => ground(x), entries });
    const mesh = m.group.children[0] as unknown as { geometry: { getAttribute(n: string): { count: number } } };
    expect(m.group.children).toHaveLength(1);
    expect(mesh.geometry.getAttribute('position').count).toBeGreaterThan(1000);
    expect(m.solids).toHaveLength(m.layout.rails.length + 2 * m.layout.bridges.length);
    expect(m.replaces).toEqual([STRAUS_BUILDING_ID]);
    m.dispose();
  });
});

describe('the published Straus Stadium', () => {
  it('supersedes the generated model, which stays as it was', () => {
    expect(PROCEDURAL_SUPERSEDES[STRAUS_BUILDING_ID]).toBe('straus-stadium');
    const gen = JSON.parse(readFileSync(`${SRC}world/landmarks/gen/straus_stadium.json`, 'utf8')) as { buildingId: string };
    expect(gen.buildingId).toBe(STRAUS_BUILDING_ID);
    const zone = JSON.parse(readFileSync(`${PUBLIC}world/ucla.json`, 'utf8')) as { buildings: { id: string; footprint: XZ[] }[] };
    expect(zone.buildings.some((b) => b.id === STRAUS_BUILDING_ID && b.footprint.length > 8)).toBe(true);
  });
});
