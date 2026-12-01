import { describe, expect, it } from 'vitest';
import { ACADEMIC_AREAS } from '../../src/life/areas.ts';
import { Chatter, EXCHANGES, LINES, bucketFor, situations, type ChatterContext } from '../../src/life/chatter.ts';
import type { Npc } from '../../src/life/crowd.ts';

const SITUATIONS = ['morning', 'lateNight', 'midterms', 'finals', 'weekend', 'rain', 'hot', 'cold', 'gloom', 'wind', 'hurry', 'tour', 'dining', 'skate'] as const;
const MIN: Record<string, number> = { engineering: 90, humanities: 95, hill: 100 };
const npc = (key: number, dist: number, over: Partial<Npc> = {}): Npc => ({ key, dist, fade: 1, activity: 'stroll', area: 'engineering', role: 'student', ...over } as Npc);
const ctx: ChatterContext = { hour: 12, weekday: 3, phase: 'normal', weather: { condition: 'clear', precipMmH: 0, tempC: 20, windSpeedMs: 2 } };

describe('line bank', () => {
  it('every academic area has >= 60 lines (more for the big ones) and every situation bucket has lines', () => {
    for (const a of ACADEMIC_AREAS) expect(LINES[a]?.length ?? 0, a).toBeGreaterThanOrEqual(MIN[a] ?? 60);
    for (const s of SITUATIONS) expect(LINES[s]?.length ?? 0, s).toBeGreaterThanOrEqual(12);
  });
  it('no duplicates (case-insensitive, across all buckets and exchanges), length limits, plain text', () => {
    const seen = new Map<string, string>();
    const all: Array<[string, string]> = [];
    for (const [b, list] of Object.entries(LINES)) for (const l of list ?? []) all.push([b, l]);
    for (const [b, list] of Object.entries(EXCHANGES)) for (const e of list ?? []) { all.push([`x:${b}`, e.npc]); if (e.follow) all.push([`x:${b}`, e.follow]); }
    for (const [b, l] of all) {
      const k = l.trim().toLowerCase();
      expect(seen.has(k), `duplicate "${l}" in ${b} and ${seen.get(k)}`).toBe(false);
      seen.set(k, b);
      expect(l.length, l).toBeLessThanOrEqual(90);
      expect(l.length).toBeGreaterThan(3);
      expect(/[<>{}]/.test(l), l).toBe(false);
      if (b === 'hurry') expect(l.length, l).toBeLessThanOrEqual(40);
    }
    expect(all.length).toBeGreaterThan(1500);
  });
  it('every area has exchanges (or falls back to general)', () => {
    expect(EXCHANGES.general?.length).toBeGreaterThanOrEqual(10);
    for (const a of ACADEMIC_AREAS) expect((EXCHANGES[a] ?? EXCHANGES.general)!.length).toBeGreaterThanOrEqual(10);
  });
  it('content guard: no course numbers, no obvious politics words', () => {
    for (const list of Object.values(LINES)) for (const l of list ?? []) {
      expect(/\b(CS|MATH|CHEM|PHYSICS|LS|ENGL)\s?\d{1,3}[A-Z]?\b/.test(l), l).toBe(false);
      expect(/\b(democrat|republican|election|president|senator|congress)\b/i.test(l), l).toBe(false);
    }
  });
});

describe('time / weather buckets', () => {
  it('derives situations from the clock, term and weather', () => {
    expect(situations({ ...ctx, hour: 7.9 })).toContain('morning');
    expect(situations({ ...ctx, hour: 23.5 })).toContain('lateNight');
    expect(situations({ ...ctx, phase: 'finals' })).toContain('finals');
    expect(situations({ ...ctx, weekday: 6 })).toContain('weekend');
    expect(situations({ ...ctx, weather: { condition: 'rain', precipMmH: 2 } })).toContain('rain');
    expect(situations({ ...ctx, weather: { condition: 'clear', precipMmH: 0, tempC: 33 } })).toContain('hot');
    expect(situations(ctx)).toEqual([]);
  });
  it('hurried NPCs only hurry; areas speak their own lines', () => {
    expect(bucketFor({ activity: 'late', area: 'humanities', role: 'student' }, [], 0.9)).toBe('hurry');
    expect(bucketFor({ activity: 'toClass', area: 'engineering', role: 'student' }, [], 0.5)).toBe('engineering');
    expect(bucketFor({ activity: 'skate', area: 'general', role: 'skater' }, [], 0.1)).toBe('skate');
    expect(bucketFor({ activity: 'tour', area: 'general', role: 'guide' }, [], 0.1)).toBe('tour');
    expect(bucketFor({ activity: 'study', area: 'music', role: 'student' }, ['rain'], 0.1)).toBe('music');
    expect(bucketFor({ activity: 'study', area: 'music', role: 'student' }, ['rain'], 0.95)).toBe('rain');
  });
});

describe('rate limiting', () => {
  it('at most one snippet per 7 s, never the same NPC within 60 s, nothing when disabled', () => {
    const c = new Chatter(3);
    const live = [npc(1, 2), npc(2, 3), npc(3, 4)];
    const times: number[] = []; const by = new Map<number, number[]>();
    for (let f = 0; f < 60 * 120; f++) {          // two minutes at 60 fps
      const u = c.update(1 / 60, live, ctx);
      if (u) { times.push(f / 60); by.set(u.key, [...(by.get(u.key) ?? []), f / 60]); }
    }
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(6.99);
    for (const ts of by.values()) for (let i = 1; i < ts.length; i++) expect(ts[i] - ts[i - 1]).toBeGreaterThanOrEqual(59.9);
    expect(times.length).toBeGreaterThanOrEqual(3); expect(times.length).toBeLessThanOrEqual(6);
    const off = new Chatter(3); off.enabled = false;
    for (let f = 0; f < 600; f++) expect(off.update(1 / 60, live, ctx)).toBeNull();
  });
  it('nobody speaks from afar; no repeats within a bucket for a long while', () => {
    const c = new Chatter(5);
    for (let f = 0; f < 1200; f++) expect(c.update(1 / 60, [npc(1, 30)], ctx)).toBeNull();
    const seen = new Set<string>(), n = Math.floor((LINES.engineering!.length) * 0.8);
    for (let i = 0; i < n; i++) { const l = c.pick('engineering')!; expect(seen.has(l)).toBe(false); seen.add(l); }
  });
  it('exchanges only for NPCs who are not hurrying', () => {
    const c = new Chatter(9);
    expect(c.exchange({ key: 1, activity: 'late', area: 'engineering' })).toBeNull();
    const u = c.exchange({ key: 2, activity: 'sitBench', area: 'medicine' })!;
    expect(EXCHANGES.medicine!.map((e) => e.npc)).toContain(u.text);
  });
});
