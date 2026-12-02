// Doors of landmark buildings follow their models (world/landmarkEntrances.ts), on the real data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXTRA_ENTRANCES, MODEL_ENTRANCES, serverExtraEntrances } from '../../../shared/extraEntrances.ts';
import type { Zone } from '../../../shared/types.ts';
import { entranceFrame } from '../../src/world/entrances.ts';
import { applyLandmarkEntrances, nearestGate, unmappedEntrances } from '../../src/world/landmarkEntrances.ts';
import { loadZoneLandmarks, LANDMARKS, segmentDistance } from '../../src/world/landmarks.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const WORLD = new URL('../../public/world/', import.meta.url);
const load = (): Zone => JSON.parse(new TextDecoder().decode(readFileSync(new URL('ucla.json', WORLD) as unknown as string))) as Zone;
const DRAKE = 'way/665447306', WALLIS = 'way/1350369662', PAULEY = 'way/422876622';
const lm = (id: string) => LANDMARKS.find((l) => l.buildingId === id)!;
const b = (z: Zone, id: string) => z.buildings.find((x) => x.id === id)!;

describe('landmark entrances', () => {
  const mapped = load(), zone = load();
  const done = applyLandmarkEntrances(zone);

  it('stadium entrances stand in their gates', () => {
    // Drake: the map's entrance node is on the model's fence line, 10 m along it from the main gate's middle
    expect(b(mapped, DRAKE).entrances).toEqual([[-358.5, -23.9]]);
    expect(nearestGate(lm(DRAKE), -358.5, -23.9)!.name).toBe('main');
    expect(b(zone, DRAKE).entrances).toEqual([[-364.94, -16.62]]);
    expect(lm(DRAKE).walls!.length).toBeGreaterThan(0);
    // Wallis Annenberg: the east (Levine / Leichtman) gate, not the middle of the east fence
    expect(b(zone, WALLIS).entrances).toEqual([[-89.6, -130.9]]);
    for (const id of [DRAKE, WALLIS]) {
      const e = b(zone, id).entrances[0], g = nearestGate(lm(id), e[0], e[1])!;
      expect(g.dist).toBeLessThan(0.02);
      // on the footprint's outline, facing out
      const f = entranceFrame(b(zone, id), e);
      expect(Math.hypot(f.x - e[0], f.z - e[1])).toBeLessThan(0.3);
      const c = b(zone, id).centroid;
      expect((e[0] - c[0]) * f.nx + (e[1] - c[1]) * f.nz).toBeGreaterThan(0);
    }
    expect(done.find((d) => d.buildingId === DRAKE)).toEqual({ buildingId: DRAKE, moved: 1, added: 0 });
  });

  it('Pauley Pavilion: the mapped corner doors sit on the modelled ones, the other modelled doors are extra entrances', () => {
    const p = b(zone, PAULEY), model = lm(PAULEY).entrances!;
    expect(b(mapped, PAULEY).entrances.length).toBe(4);
    expect(p.entrances.length).toBe(model.length);
    // indices 0..3 are still the four mapped doors (east x 2, west x 2), each within SNAP of where the map has it
    b(mapped, PAULEY).entrances.forEach((e, i) => expect(Math.hypot(p.entrances[i][0] - e[0], p.entrances[i][1] - e[1])).toBeLessThan(2.6));
    // shared/extraEntrances.ts lists exactly the modelled door groups the map lacks (the server reads the same list)
    expect(EXTRA_ENTRANCES.ucla![PAULEY].map((e) => [e[0], e[1]])).toEqual(unmappedEntrances(lm(PAULEY), b(mapped, PAULEY).entrances));
    expect(p.entrances.slice(4)).toEqual(EXTRA_ENTRANCES.ucla![PAULEY].map((e) => [e[0], e[1]]));
    // every door is one the model shows, on the outline, facing the way the model's doors face
    for (const e of p.entrances) {
      const m = model.find((q) => Math.hypot(q.x - e[0], q.z - e[1]) < 0.01)!;
      expect(m, `${e}`).toBeTruthy();
      const f = entranceFrame(p, e);
      expect(Math.hypot(f.x - e[0], f.z - e[1]), m.name).toBeLessThan(0.6);
      expect(f.nx * m.facing[0] + f.nz * m.facing[1], m.name).toBeGreaterThan(0.9);
    }
    // the north front door: four door groups on the north wall, by the statue
    const north = p.entrances.filter((e) => e[1] < 14);
    expect(north.length).toBe(4);
    expect(done.find((d) => d.buildingId === PAULEY)).toEqual({ buildingId: PAULEY, moved: 4, added: 6 });
  });

  it('the server knows every door a model moved (shared/extraEntrances.ts MODEL_ENTRANCES)', () => {
    const moved: Record<string, [number, number][]> = {};
    for (const x of zone.buildings) {
      const was = b(mapped, x.id).entrances ?? [], extra = EXTRA_ENTRANCES.ucla![x.id] ?? [];
      const list = (x.entrances ?? []).filter((e) => !was.some((m) => Math.hypot(m[0] - e[0], m[1] - e[1]) < 0.01) && !extra.some((m) => Math.hypot(m[0] - e[0], m[1] - e[1]) < 0.01));
      if (list.length) moved[x.id] = list;
    }
    expect(MODEL_ENTRANCES.ucla).toEqual(moved);
    // every door the client offers is within 0.01 m of one the server counts
    const server = serverExtraEntrances('ucla');
    for (const id of [DRAKE, WALLIS, PAULEY]) for (const e of b(zone, id).entrances) {
      expect([...(b(mapped, id).entrances ?? []), ...(server[id] ?? [])].some((m) => Math.hypot(m[0] - e[0], m[1] - e[1]) < 0.01), `${id} ${e}`).toBe(true);
    }
  });

  it('is idempotent and leaves every other building alone', () => {
    const again = applyLandmarkEntrances(zone);
    expect(again).toEqual([]);
    const ids = new Set([DRAKE, WALLIS, PAULEY]);
    for (const x of mapped.buildings) if (!ids.has(x.id)) expect(b(zone, x.id).entrances ?? []).toEqual(x.entrances ?? []);
    // Drake's gates are open in its fence: no wall run crosses a gate's middle
    for (const g of lm(DRAKE).gates!) {
      const mx = (g.a[0] + g.b[0]) / 2, mz = (g.a[1] + g.b[1]) / 2;
      const d = Math.min(...(lm(DRAKE).walls ?? []).filter((w) => w.kind === 'fence').map((w) => segmentDistance(w.ring[0], w.ring[1], mx, mz)));
      expect(d, g.name).toBeGreaterThan(0.6);
    }
  });
});
