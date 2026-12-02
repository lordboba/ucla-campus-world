// The Intramural Field plan (world/intramuralField.ts) on the area's own ring from the zone data.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../shared/types.ts';
import { IM_FIELD_NAME, inscribedRect, intramuralSolids, planIntramuralField, pointInRingXZ } from '../src/world/intramuralField.ts';

const zone = JSON.parse(readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8')) as Zone;
const area = zone.areas.find((a) => a.name === IM_FIELD_NAME && a.kind === 'grass');

describe('intramural field', () => {
  it('is in the zone data', () => { expect(area).toBeTruthy(); });

  it('fences a rectangle inside the area and lines fields on the turf', () => {
    const plan = planIntramuralField(area!.ring)!;
    expect(plan).toBeTruthy();
    const { fence, turf } = plan;
    for (const [x, z] of [[fence.x0, fence.z0], [fence.x1, fence.z0], [fence.x1, fence.z1], [fence.x0, fence.z1]]) expect(pointInRingXZ(area!.ring, x, z)).toBe(true);
    expect(plan.fields.length).toBeGreaterThanOrEqual(2);
    for (const f of plan.fields) {
      expect(f.c[0] - f.len / 2).toBeGreaterThan(turf.x0);
      expect(f.c[0] + f.len / 2).toBeLessThan(turf.x1);
      expect(f.c[1] - f.wid / 2).toBeGreaterThan(turf.z0);
      expect(f.c[1] + f.wid / 2).toBeLessThan(turf.z1);
    }
    expect(plan.goals.length).toBe(plan.fields.length * 2);
    expect(plan.lights.length).toBeGreaterThanOrEqual(4);
    expect(plan.runs.some((r) => r.net)).toBe(true);
    expect(plan.gates.length).toBeGreaterThanOrEqual(4);
  });

  it('leaves the gates open', () => {
    const plan = planIntramuralField(area!.ring)!;
    const solids = intramuralSolids(plan);
    for (const g of plan.gates) {
      const inside = solids.some((s) => pointInRingXZ(s.ring, g.c[0], g.c[1]));
      expect(inside).toBe(false);
    }
  });

  it('finds the inscribed rectangle of an L shape', () => {
    const r = inscribedRect([[0, 0], [100, 0], [100, 100], [40, 100], [40, 20], [0, 20]])!;
    expect((r.x1 - r.x0) * (r.z1 - r.z0)).toBeGreaterThan(5500);
  });
});
