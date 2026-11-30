import { describe, expect, it } from 'vitest';
import { assignBuildings, distanceToChunk } from '../../src/stream/chunks.ts';
import { buildCostMs, uploadCostMs } from '../../src/stream/chunkManager.ts';
import { loadPriority, selectLod } from '../../src/stream/lod.ts';
import { BudgetScheduler } from '../../src/stream/scheduler.ts';
import { uclaZone } from './_data.ts';

describe('BudgetScheduler', () => {
  it('runs jobs in priority order (lower first), FIFO among equals', () => {
    const s = new BudgetScheduler();
    const order: string[] = [];
    s.add({ priority: 5, cost: 1, run: () => order.push('c') });
    s.add({ priority: 1, cost: 1, run: () => order.push('a1') });
    s.add({ priority: 1, cost: 1, run: () => order.push('a2') });
    s.add({ priority: 3, cost: 1, run: () => order.push('b') });
    s.pump(100);
    expect(order).toEqual(['a1', 'a2', 'b', 'c']);
  });

  it('never spends more than the budget in one pump when every job fits', () => {
    const s = new BudgetScheduler();
    let ran = 0;
    for (let i = 0; i < 200; i++) s.add({ priority: i % 17, cost: 0.1 + ((i * 37) % 19) / 10, run: () => { ran++; } });
    let pumps = 0;
    while (s.length) {
      const r = s.pump(2);
      expect(r.spent).toBeLessThanOrEqual(2 + 1e-9);
      expect(r.ran).toBeGreaterThan(0); // every job fits, so every pump makes progress
      pumps++;
      expect(pumps).toBeLessThan(1000);
    }
    expect(ran).toBe(200);
    expect(s.totals.maxSpentInPump).toBeLessThanOrEqual(2 + 1e-9);
  });

  it('pays an oversized job in instalments: average spend stays within the budget', () => {
    const s = new BudgetScheduler();
    const ranAt: number[] = [];
    s.add({ priority: 0, cost: 7, run: () => ranAt.push(pump) });
    s.add({ priority: 1, cost: 1, run: () => ranAt.push(pump) });
    let pump = 0, spent = 0;
    for (pump = 1; pump <= 10; pump++) {
      const r = s.pump(2);
      spent += r.spent;
      expect(spent).toBeLessThanOrEqual(pump * 2 + 1e-9); // cumulative spend <= cumulative budget
      if (r.spent > 2) expect(r.ran).toBe(1);             // an oversized job never shares its pump
    }
    expect(ranAt).toEqual([4, 5]); // 7 ms needs 4 pumps of 2 ms; the small job follows
    expect(s.length).toBe(0);
  });

  it('does not bank budget while idle or while normal jobs run', () => {
    const s = new BudgetScheduler();
    for (let i = 0; i < 50; i++) s.pump(2);       // idle frames
    let ran = false;
    s.add({ priority: 0, cost: 5, run: () => { ran = true; } });
    s.pump(2); expect(ran).toBe(false);
    s.pump(2); expect(ran).toBe(false);
    s.pump(2); expect(ran).toBe(true);
  });

  it('cancel and setPriority work on queued jobs', () => {
    const s = new BudgetScheduler();
    const order: string[] = [];
    const a = s.add({ priority: 1, cost: 1, run: () => order.push('a') });
    const b = s.add({ priority: 2, cost: 1, run: () => order.push('b') });
    s.add({ priority: 3, cost: 1, run: () => order.push('c') });
    expect(s.cancel(a)).toBe(true);
    expect(s.cancel(a)).toBe(false);
    s.setPriority(b, 10);
    s.pump(10);
    expect(order).toEqual(['c', 'b']);
  });

  it('jobs queued by a running job are scheduled by priority in the same pump when budget remains', () => {
    const s = new BudgetScheduler();
    const order: string[] = [];
    s.add({ priority: 1, cost: 1, run: () => { order.push('a'); s.add({ priority: 0, cost: 1, run: () => order.push('urgent') }); } });
    s.add({ priority: 2, cost: 1, run: () => order.push('b') });
    s.pump(10);
    expect(order).toEqual(['a', 'urgent', 'b']);
  });

  it('tolerates bad input', () => {
    const s = new BudgetScheduler();
    let n = 0;
    s.add({ priority: NaN, cost: NaN, run: () => { n++; } });
    s.add({ priority: 0, cost: -5, run: () => { n++; } });
    expect(s.pump(0).ran).toBe(0);
    expect(s.pump(NaN).ran).toBe(0);
    s.pump(1);
    expect(n).toBe(2);
  });
});

describe('streaming simulation on the real zone (pure parts of the ChunkManager loop)', () => {
  const zone = uclaZone();
  const chunks = [...assignBuildings(zone.buildings).values()];
  const D = [120, 350, 900] as const;

  it('loads every chunk in range within the frame budget, nearest and in-view first', () => {
    const cam = { x: 120, z: -130, fx: 0, fz: -1 }; // near Royce, facing north
    const s = new BudgetScheduler();
    const BUDGET = 2.5;
    const loaded: { key: string; dist: number; pri: number }[] = [];
    let expected = 0, oversized = 0;
    for (const c of chunks) {
      const dist = distanceToChunk(c, cam.x, cam.z);
      const lod = selectLod(dist, -1, D);
      if (lod === -1) continue;
      expected++;
      const verts = c.buildings.reduce((n, i) => n + zone.buildings[i].footprint.length, 0);
      const tx = (c.minX + c.maxX) / 2 - cam.x, tz = (c.minZ + c.maxZ) / 2 - cam.z, tl = Math.hypot(tx, tz) || 1;
      const pri = loadPriority(dist, (tx * cam.fx + tz * cam.fz) / tl);
      // the main-thread (no worker) path: build + upload both paid from the budget
      const cost = buildCostMs(verts, lod) + uploadCostMs(verts * (lod === 0 ? 14 : lod === 1 ? 9 : 5));
      if (cost > BUDGET) oversized++;
      s.add({ priority: pri, cost, run: () => loaded.push({ key: c.key, dist, pri }) });
    }
    expect(expected).toBeGreaterThan(100);
    let frames = 0, spent = 0;
    while (s.length) {
      const r = s.pump(BUDGET);
      frames++; spent += r.spent;
      expect(spent).toBeLessThanOrEqual(frames * BUDGET + 1e-6);          // never ahead of the budget
      if (r.ran > 1 || r.spent <= BUDGET) expect(r.spent).toBeLessThanOrEqual(BUDGET + 1e-9);
      expect(frames).toBeLessThan(5000);
    }
    expect(loaded.length).toBe(expected);                                  // eventually everything in range
    for (let i = 1; i < loaded.length; i++) expect(loaded[i].pri).toBeGreaterThanOrEqual(loaded[i - 1].pri);
    // the nearest chunk comes first (it is within the near radius, where the view direction is ignored)
    expect(loaded[0].dist).toBe(Math.min(...loaded.map((l) => l.dist)));
    expect(loaded[0].dist).toBeLessThan(48);
    // sanity: the whole visible set streams in within a few seconds of frames at 60 Hz
    expect(frames).toBeLessThan(600);
    expect(oversized).toBeLessThan(expected / 2);
  });
});
