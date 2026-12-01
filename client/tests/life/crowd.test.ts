import { describe, expect, it } from 'vitest';
import { LIFE_BUDGETS, LifeCrowd, sampleAt, pathFromPoints, tourS, ACTIVITIES, ROLES, type CrowdClock, type Npc } from '../../src/life/crowd.ts';
import { laTime, termPhase } from '../../src/life/schedule.ts';
import { DRAKE_TRACK } from '../../src/world/tracks.ts';
import { laMs, uclaPlaces, uclaWalk } from './_data.ts';

const clockAt = (ms: number, rain = 0): CrowdClock => { const t = laTime(ms); return { t: ms / 1000, hour: t.hour, weekday: t.weekday, phase: termPhase(t.year, t.month, t.day), rain }; };
const fresh = (q: keyof typeof LIFE_BUDGETS = 'desktop'): LifeCrowd => new LifeCrowd(uclaWalk(), uclaPlaces(), { budget: { ...LIFE_BUDGETS[q] } });
const snap = (c: LifeCrowd): string[] => c.live.map((n) => `${n.key}:${n.role}:${n.activity}:${n.x.toFixed(2)},${n.z.toFixed(2)}`).sort();
const run = (c: LifeCrowd, ms: number, x: number, z: number, censuses = 4): void => {
  const clk = clockAt(ms);
  for (let i = 0; i < censuses; i++) c.census(clk, x, z);
  c.pose(clk.t, 0, 9999, 9999, 0, () => 0);   // player far away: no local dodge offsets
};

describe('determinism across clients', () => {
  it('same seed + same time => same crowd, whatever happened before', () => {
    const ms = laMs(2026, 12, 2, 9.92);
    const a = fresh(), b = fresh();
    // client b walked around and lived through other hours first
    run(b, laMs(2026, 12, 2, 7), -560, 40); run(b, laMs(2026, 12, 2, 9.5), 300, -500);
    run(a, ms, 0, 3, 8); run(b, ms, 0, 3, 8);
    expect(a.live.length).toBeGreaterThan(10);
    expect(snap(b)).toEqual(snap(a));
  });
  it('different seed => different crowd', () => {
    const ms = laMs(2026, 12, 2, 9.92);
    const a = fresh(), c = new LifeCrowd(uclaWalk(), uclaPlaces(), { budget: { ...LIFE_BUDGETS.desktop }, seed: 42 });
    run(a, ms, 0, 3); run(c, ms, 0, 3);
    expect(snap(c)).not.toEqual(snap(a));
  });
  it('a trip continues smoothly: the same NPC is a few metres further one second later', () => {
    const ms = laMs(2026, 12, 2, 9.92), c = fresh();
    run(c, ms, 0, 3);
    const before = new Map(c.live.filter((n) => n.src.kind === 'trip').map((n) => [n.key, [n.x, n.z]] as const));
    run(c, ms + 1000, 0, 3);
    let moved = 0;
    for (const n of c.live) { const p = before.get(n.key); if (!p) continue; const d = Math.hypot(n.x - p[0], n.z - p[1]); expect(d).toBeLessThan(6.5); if (d > 0.5) moved++; }
    expect(moved).toBeGreaterThan(3);
  });
});

describe('schedules drive the crowd', () => {
  const countAct = (c: LifeCrowd, acts: string[]): number => c.live.filter((n) => acts.includes(n.activity)).length;
  it('class-change wave: more people heading to class at 9:55 than at 9:25 (Court of Sciences)', () => {
    const wave = fresh(), mid = fresh();
    run(wave, laMs(2026, 12, 2, 9 + 55 / 60), 163, 277, 8); run(mid, laMs(2026, 12, 2, 9 + 25 / 60), 163, 277, 8);
    expect(countAct(wave, ['toClass', 'late'])).toBeGreaterThan(countAct(mid, ['toClass', 'late']) * 1.5);
  });
  it('dinner on the Hill: residents head to dining halls at 6 pm, not at 3:30 pm', () => {
    let dinner = 0, afternoon = 0;
    for (let k = 0; k < 6; k++) {   // several minutes: robust to the random trip mix
      const a = fresh(), b = fresh();
      run(a, laMs(2026, 12, 2, 18 + k / 30), -560, 40, 6); run(b, laMs(2026, 12, 2, 15.5 + k / 30), -560, 40, 6);
      dinner += countAct(a, ['toDining']); afternoon += countAct(b, ['toDining']);
    }
    expect(dinner).toBeGreaterThan(afternoon);
  });
  it('3:30 am on north campus is (nearly) empty; the Hill is not', () => {
    const core = fresh(), hill = fresh();
    run(core, laMs(2026, 12, 2, 3.5), 165, -150); run(hill, laMs(2026, 12, 2, 23), -560, 40);
    expect(core.live.length).toBeLessThanOrEqual(3);
    expect(hill.live.length).toBeGreaterThan(5);
  });
  it('the medical campus has scrubs / white coats', () => {
    const c = fresh(); run(c, laMs(2026, 12, 2, 10.3), 60, 540, 8);
    expect(c.live.filter((n) => n.role === 'scrubs' || n.role === 'whitecoat').length).toBeGreaterThan(0);
  });
  it('rain empties the lawns', () => {
    const dry = fresh(), wet = fresh(), ms = laMs(2026, 12, 2, 12.4);
    for (let i = 0; i < 4; i++) { dry.census(clockAt(ms), 165, -150); wet.census(clockAt(ms, 1), 165, -150); }
    expect(wet.live.filter((n) => n.activity === 'sitLawn').length).toBe(0);
    expect(dry.live.filter((n) => n.activity === 'sitLawn').length).toBeGreaterThan(0);
  });
});

describe('budgets, placement and safety', () => {
  it('hard caps per preset; phone stays light', () => {
    for (const q of ['phone', 'laptop', 'desktop'] as const) {
      const c = fresh(q); run(c, laMs(2026, 12, 2, 11.95), 0, 3, 6);
      expect(c.live.length).toBeLessThanOrEqual(LIFE_BUDGETS[q].cap);
    }
    expect(LIFE_BUDGETS.phone.cap).toBeLessThanOrEqual(20);
  });
  it('no NPC stands inside a building footprint at several places and times', () => {
    const walk = uclaWalk();
    const spots: Array<[number, number]> = [[0, 3], [163, 277], [165, -150], [-560, 40], [60, 540], [356, 30], [-9, -196]];
    for (const [x, z] of spots) for (const h of [8.9, 12.5, 18.2, 23]) {
      const c = fresh(); run(c, laMs(2026, 12, 2, h), x, z, 5);
      for (const n of c.live) expect(walk.buildings.inside(n.x, n.z), `${n.activity} at ${n.x},${n.z}`).toBe(false);
    }
  });
  it('NPCs face where they walk (trip walkers)', () => {
    const c = fresh(); const ms = laMs(2026, 12, 2, 9.95);
    run(c, ms, 0, 3);
    for (let f = 1; f <= 30; f++) c.pose(ms / 1000 + f / 30, 1 / 30, 9999, 9999, 0, () => 0);
    let checked = 0;
    for (const n of c.live) {
      if (n.src.kind !== 'trip' || n.src.backwards || n.activity === 'tour' || n.walk < 0.5) continue;
      const fwdX = -Math.sin(n.yaw), fwdZ = -Math.cos(n.yaw);
      const p = sampleAt(n.src.path, Math.min(n.src.path.len, (ms / 1000 + 1 - n.src.t0) * n.src.speed));
      expect(fwdX * p.dx + fwdZ * p.dz).toBeGreaterThan(0.5);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
  });
  it('dodges a fast player (the rideable bear) more than a walking one', () => {
    const c = fresh(); const ms = laMs(2026, 12, 2, 9.95);
    run(c, ms, 0, 3);
    const n = c.live.find((q) => q.src.kind === 'trip' && q.walk > 0.5) as Npc;
    expect(n).toBeTruthy();
    const px = n.x + 0.3, pz = n.z + 0.3;
    const slow = fresh(), fast = fresh();
    run(slow, ms, 0, 3); run(fast, ms, 0, 3);
    for (let f = 0; f < 20; f++) { slow.pose(ms / 1000, 1 / 30, px, pz, 1.4, () => 0); fast.pose(ms / 1000, 1 / 30, px, pz, 9, () => 0); }
    const s = slow.live.find((q) => q.key === n.key)!, fq = fast.live.find((q) => q.key === n.key)!;
    expect(Math.hypot(fq.ox, fq.oz)).toBeGreaterThan(Math.hypot(s.ox, s.oz));
  });
  it('bus stop waiters board: none are waiting while the bus is at the stop', () => {
    const at = new LifeCrowd(uclaWalk(), uclaPlaces(), { budget: { ...LIFE_BUDGETS.desktop }, busSeconds: () => 0 });
    const soon = new LifeCrowd(uclaWalk(), uclaPlaces(), { budget: { ...LIFE_BUDGETS.desktop }, busSeconds: () => 120 });
    const ms = laMs(2026, 12, 2, 12.2);
    run(at, ms, -115, 183); run(soon, ms, -115, 183);
    expect(at.live.filter((n) => n.activity === 'waitBus').length).toBe(0);
    expect(soon.live.filter((n) => n.activity === 'waitBus').length).toBeGreaterThan(0);
  });
  it('vocabulary and helpers', () => {
    expect(ROLES.length).toBeGreaterThanOrEqual(15); expect(ACTIVITIES.length).toBeGreaterThanOrEqual(20);
    const p = pathFromPoints([[0, 0], [10, 0], [10, 10]]);
    expect(p.len).toBe(20); expect(sampleAt(p, 15)).toMatchObject({ x: 10, z: 5 });
    expect(tourS([{ s: 0, wait: 10 }, { s: 20, wait: 5 }], 5, 1)).toBe(0);
    expect(tourS([{ s: 0, wait: 10 }, { s: 20, wait: 5 }], 20, 1)).toBe(10);
    expect(tourS([{ s: 0, wait: 10 }, { s: 20, wait: 5 }], 32, 1)).toBe(20);
  });
});

describe('CPU cost (node, informational)', () => {
  it('census + pose for 0 / ~200 / ~1000+ simulated NPCs', () => {
    const rows: string[] = [];
    for (const density of [0, 0.25, 1, 2]) {
      const c = new LifeCrowd(uclaWalk(), uclaPlaces(), { budget: { cap: 100000, radius: 400 }, density });
      const clk = clockAt(laMs(2026, 12, 2, 11.95));
      for (let i = 0; i < 30; i++) c.census(clk, 0, 3);   // warm the path cache
      const cs: number[] = [], ps: number[] = [];
      for (let i = 0; i < 10; i++) { c.census(clk, 0, 3); cs.push(c.stats.censusMs); c.pose(clk.t + i / 60, 1 / 60, 0, 3, 1.4, () => 0); ps.push(c.stats.frameMs); }
      const med = (a: number[]): number => a.sort((x, y) => x - y)[5];
      rows.push(`density ${density}: simulated ${c.stats.simulated}, live ${c.live.length}, census ${med(cs).toFixed(2)} ms, pose ${med(ps).toFixed(2)} ms`);
    }
    console.log(rows.join('\n'));
    expect(rows.length).toBe(4);
  });
});

describe('review fixes', () => {
  it('joggers run the Drake track loop in the evening, players use the IM field, dancers appear by Kaufman', () => {
    const pl = uclaPlaces();
    expect(pl.byKind.get('track')?.length).toBe(1);
    expect(pl.anchors.some((a) => a.kind === 'stage' && a.act === 'dance')).toBe(true);
    expect(pl.anchors.some((a) => a.kind === 'stage' && a.act === 'film')).toBe(true);
    expect(pl.anchors.some((a) => a.kind === 'court' && a.name === 'Intramural Field')).toBe(true);
    let jog = 0, play = 0, dance = 0;
    for (let k = 0; k < 6; k++) {   // several 20-minute windows (slots share one coin per window)
      const a = fresh(); run(a, laMs(2026, 12, 2, 17 + k * 0.4), -400, -107, 3); jog += a.live.filter((n) => n.activity === 'jog').length;
      const b = fresh(); run(b, laMs(2026, 12, 5, 11 + k * 0.4), -266, -120, 3); play += b.live.filter((n) => n.activity === 'play').length;
      const kf = pl.anchors.find((q) => q.act === 'dance')!;
      const c = fresh(); run(c, laMs(2026, 12, 2, 10 + k * 0.4), kf.x, kf.z, 3); dance += c.live.filter((n) => n.activity === 'dance').length;
    }
    expect(jog).toBeGreaterThan(0); expect(play).toBeGreaterThan(0); expect(dance).toBeGreaterThan(0);
  });
  it('joggers stay on the track oval (outside footprints) and walkers to class talk about their building', () => {
    const c = fresh(); run(c, laMs(2026, 12, 2, 17.5), -400, -107, 3);
    for (const n of c.live.filter((q) => q.activity === 'jog')) expect(Math.hypot(n.x + 400, n.z + 107)).toBeLessThan(90);
    // ... on the outer lanes of the MODELLED track (world/tracks.ts DRAKE_TRACK), wherever they are on the lap
    let jog = 0;
    for (let k = 0; k < 8; k++) {
      const j = fresh(); run(j, laMs(2026, 12, 2, 17 + k * 0.4), -400, -107, 3);
      for (const n of j.live.filter((q) => q.activity === 'jog')) {
        jog++;
        const r = Math.hypot(n.x - DRAKE_TRACK.cx, n.z - Math.min(DRAKE_TRACK.zSouth, Math.max(DRAKE_TRACK.zNorth, n.z)));
        expect(r, `${n.x.toFixed(1)}, ${n.z.toFixed(1)}`).toBeGreaterThan(DRAKE_TRACK.outer - 4 * DRAKE_TRACK.lane);
        expect(r).toBeLessThan(DRAKE_TRACK.outer - 0.3);
      }
    }
    expect(jog).toBeGreaterThan(0);
    const d = fresh(); run(d, laMs(2026, 12, 2, 9.92), 93, 235, 6);
    const eng = d.live.filter((n) => (n.activity === 'toClass' || n.activity === 'fromClass') && n.area === 'engineering').length;
    expect(eng).toBeGreaterThan(0);
  });
  it('meal times send most Hill trips to dining halls', () => {
    let dining = 0, total = 0;
    for (let k = 0; k < 4; k++) { const a = fresh(); run(a, laMs(2026, 12, 2, 18 + k / 20), -560, 40, 6); dining += a.live.filter((n) => n.activity === 'toDining').length; total += a.live.filter((n) => n.src.kind === 'trip' && n.role === 'resident').length; }
    expect(dining / Math.max(1, total)).toBeGreaterThan(0.3);
  });
});
