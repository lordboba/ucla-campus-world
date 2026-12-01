import { describe, expect, it } from 'vitest';
import { BudgetScheduler } from '../../src/stream/scheduler.ts';

describe('BudgetScheduler', () => {
  it('runs jobs in priority order (lower first), FIFO among equals, including jobs queued by a running job; cancel / setPriority, also from inside a job', () => {
    const s = new BudgetScheduler();
    const order: string[] = [];
    s.add({ priority: 5, cost: 1, run: () => order.push('c') });
    s.add({ priority: 1, cost: 1, run: () => { order.push('a1'); s.add({ priority: 0, cost: 1, run: () => order.push('urgent') }); } });
    s.add({ priority: 1, cost: 1, run: () => order.push('a2') });
    s.add({ priority: 3, cost: 1, run: () => order.push('b') });
    s.pump(100);
    expect(order).toEqual(['a1', 'urgent', 'a2', 'b', 'c']);
    order.length = 0;
    // cancel and setPriority work on queued jobs, also from inside a running job
    const a = s.add({ priority: 1, cost: 1, run: () => order.push('a') });
    const b = s.add({ priority: 2, cost: 1, run: () => order.push('b') });
    s.add({ priority: 3, cost: 1, run: () => order.push('c') });
    expect(s.cancel(a)).toBe(true);
    expect(s.cancel(a)).toBe(false);
    expect(s.cancel(12345)).toBe(false);
    s.setPriority(b, 10);
    s.pump(10);
    expect(order).toEqual(['c', 'b']);
    let id2 = 0;
    s.add({ priority: 0, cost: 1, run: () => { s.cancel(id2); } });
    id2 = s.add({ priority: 1, cost: 1, run: () => { order.push('never'); } });
    s.pump(10);
    expect(order).toEqual(['c', 'b']);
    expect(s.length).toBe(0);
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

  it('pays an oversized job in instalments and does not bank budget while idle', () => {
    const s = new BudgetScheduler();
    const ranAt: number[] = [];
    for (let i = 0; i < 50; i++) s.pump(2); // idle frames earn nothing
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
    // an oversized job behind a job that already ran banks nothing from that pump (1.5 + 3 ms take 3 pumps, not 2)
    s.add({ priority: 0, cost: 1.5, run: () => undefined });
    s.add({ priority: 1, cost: 3, run: () => undefined });
    expect([0, 1, 2].map(() => s.pump(2).ran)).toEqual([1, 0, 1]);
  });

  it('tolerates bad input: NaN / negative costs and budgets, and a throwing job is dropped', () => {
    const s = new BudgetScheduler();
    let n = 0;
    s.add({ priority: NaN, cost: NaN, run: () => { n++; } });
    s.add({ priority: 0, cost: -5, run: () => { n++; } });
    expect(s.pump(NaN).ran).toBe(0);
    expect(s.pump(-1).ran).toBe(0);
    expect(s.pump(1).spent).toBeCloseTo(0.02, 9); // a bad cost counts as a small finite one
    expect(n).toBe(2);
    s.add({ priority: 0, cost: 1, run: () => { throw new Error('x'); } });
    s.add({ priority: 1, cost: 1, run: () => { n++; } });
    expect(() => s.pump(5)).toThrow();
    expect(s.length).toBe(1);
    expect(s.pump(Infinity).ran).toBe(1);
    expect(n).toBe(3);
  });
});
