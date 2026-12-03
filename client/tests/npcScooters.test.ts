import { describe, expect, it } from 'vitest';
import { PolyGraph } from '../src/ambient/walkGraph.ts';
import { SCOOTER } from '../src/mount/tuning.ts';
import {
  NPC_SCOOTER_MAX_SPEED,
  NPC_SCOOTER_MIN_SPEED,
  NpcScooterRiders,
} from '../src/mount/npcScooters.ts';

function buildTestGraph(): PolyGraph {
  // Grid of walkways around the origin spanning -120..120 in both X and Z
  const polylines = [];
  for (let k = -100; k <= 100; k += 25) {
    polylines.push({ id: `h${k}`, kind: 'footway', points: [[-100, k] as [number, number], [100, k] as [number, number]], width: 3 });
    polylines.push({ id: `v${k}`, kind: 'footway', points: [[k, -100] as [number, number], [k, 100] as [number, number]], width: 3 });
  }
  return PolyGraph.build(polylines, { maxSeg: 10 });
}

describe('NpcScooterRiders', () => {
  it('spawns NPC scooter riders strictly at or below ECO mode max speed', () => {
    const graph = buildTestGraph();
    const riders = new NpcScooterRiders(5);

    for (let i = 0; i < 10; i++) {
      riders.update(0.05, graph, 0, 0, () => 0);
    }

    const snap = riders.snapshot();
    const active = snap.filter((r) => r.active);
    expect(active.length).toBeGreaterThan(0);
    for (const r of active) {
      expect(r.speed).toBeGreaterThanOrEqual(NPC_SCOOTER_MIN_SPEED - 0.1);
      expect(r.speed).toBeLessThanOrEqual(NPC_SCOOTER_MAX_SPEED + 0.1);
      expect(r.speed).toBeLessThan(SCOOTER.SPEED_ECO);
    }
    riders.dispose();
  });

  it('triggers a dodge collision when the player stands directly in an NPC scooter path', () => {
    const graph = buildTestGraph();
    const riders = new NpcScooterRiders(4);
    // Let riders spawn and start cruising
    for (let i = 0; i < 5; i++) {
      riders.update(0.05, graph, 0, 0, () => 0);
    }
    const target = riders.snapshot().find((r) => r.active);
    expect(target).toBeDefined();

    // Place the player right at the rider's position
    const res = riders.update(0.05, graph, target!.x, target!.z, () => 0);
    expect(res.hit).not.toBeNull();
    expect(res.hit!.speed).toBeLessThan(SCOOTER.SPEED_ECO);

    // Knocking the NPC off returns their scooter pose and deactivates the rider
    const knocked = riders.knockOff(res.hit!.riderIdx);
    expect(knocked).not.toBeNull();
    expect(riders.knockOff(res.hit!.riderIdx)).toBeNull();
    riders.dispose();
  });
});
