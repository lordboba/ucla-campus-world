import { describe, expect, it } from 'vitest';
import { paintStamp, rimLabel, STAMP_INKS, stampArt, type StampCtx } from '../../src/facts/stampArt.ts';
import { hash32, initialsOf, seededRandom, STAMP_CATEGORIES, stampKey } from '../../src/facts/types.ts';

const def = (category: (typeof STAMP_CATEGORIES)[number], id: string, name: string) => ({ key: stampKey(category, id), category, name });

describe('stamp art', () => {
  it('is a pure function of the stamp: same input, identical draw commands', () => {
    for (const c of STAMP_CATEGORIES) {
      const a = stampArt(def(c, 'way/422876632', 'Royce Hall'));
      const b = stampArt(def(c, 'way/422876632', 'Royce Hall'));
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(a.cmds.length).toBeGreaterThan(8);
      expect(STAMP_INKS[c]).toContain(a.ink);
    }
  });

  it('different stamps differ; every category has its own emblem', () => {
    const a = JSON.stringify(stampArt(def('building', 'way/1', 'Royce Hall')).cmds);
    const b = JSON.stringify(stampArt(def('building', 'way/2', 'Powell Library')).cmds);
    expect(a).not.toBe(b);
    const emblems = new Set(STAMP_CATEGORIES.map((c) => {
      const art = stampArt({ key: 'same', category: c, name: 'Same Name' });
      // strip colour so only shapes are compared
      return JSON.stringify(art.cmds).replaceAll(art.ink, 'INK');
    }));
    expect(emblems.size).toBe(STAMP_CATEGORIES.length);
  });

  it('carries the place initials and the name around the rim', () => {
    const art = stampArt(def('landmark', 'janss-steps', 'Janss Steps'));
    const texts = art.cmds.filter((c) => c.op === 'text').map((c) => (c.op === 'text' ? c.text : ''));
    expect(texts).toContain('JS');
    const rim = art.cmds.find((c) => c.op === 'arcText');
    expect(rim && rim.op === 'arcText' && rim.text).toBe('JANSS STEPS');
  });

  it('stays inside the unit circle with finite numbers and a small tilt', () => {
    for (let i = 0; i < 60; i++) {
      const c = STAMP_CATEGORIES[i % STAMP_CATEGORIES.length];
      const art = stampArt(def(c, `id/${i}`, `Place number ${i}`));
      expect(Math.abs(art.tilt)).toBeLessThanOrEqual(0.15);
      for (const cmd of art.cmds) {
        if (cmd.op === 'circle') { expect(Math.hypot(cmd.x, cmd.y) + cmd.r).toBeLessThanOrEqual(1.0001); expect(cmd.r).toBeGreaterThan(0); }
        if (cmd.op === 'poly') { expect(cmd.pts.length % 2).toBe(0); for (let k = 0; k < cmd.pts.length; k += 2) expect(Math.hypot(cmd.pts[k], cmd.pts[k + 1])).toBeLessThanOrEqual(1.0001); }
        if (cmd.op === 'text') expect(Math.hypot(cmd.x, cmd.y)).toBeLessThan(0.8);
        if (cmd.op === 'arcText') expect(cmd.r + cmd.size / 2).toBeLessThan(0.85);
        expect(JSON.stringify(cmd)).not.toMatch(/null|NaN/);
      }
    }
  });

  it('locked stamps are anonymous: same art for every id, no name, no initials', () => {
    const a = stampArt(def('fact', 'secret-fact', 'A Very Secret Title'), true);
    const b = stampArt(def('fact', 'other', 'Other'), true);
    expect(a.locked).toBe(true);
    expect(JSON.stringify(a.cmds)).toBe(JSON.stringify(b.cmds));
    expect(JSON.stringify(a.cmds)).not.toMatch(/SECRET|AVS/i);
  });

  it('paintStamp replays every command on a canvas-like context, balanced save/restore', () => {
    const calls: string[] = [];
    let depth = 0, maxDepth = 0;
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, p: string) => (p in t ? t[p] : (...args: unknown[]) => {
        calls.push(p);
        if (p === 'save') maxDepth = Math.max(maxDepth, ++depth);
        if (p === 'restore') depth--;
        if (p === 'fillText') calls.push(`text:${String(args[0])}`);
      }),
      set: (t, p: string, v) => { t[p] = v; return true; },
    }) as unknown as StampCtx;
    const art = stampArt(def('library', 'node/7', 'Powell Library'));
    paintStamp(ctx, art, 128);
    expect(depth).toBe(0);
    expect(maxDepth).toBe(2);
    expect(calls.filter((c) => c === 'arc').length).toBe(art.cmds.filter((c) => c.op === 'circle').length);
    expect(calls).toContain('text:PL');
    expect(calls.filter((c) => c.startsWith('text:')).map((c) => c.slice(5)).join('')).toContain('POWELL LIBRARY');
    expect(calls[0]).toBe('save');
    expect(calls[calls.length - 1]).toBe('restore');
  });
});

describe('deterministic helpers', () => {
  it('hash32 and seededRandom are stable', () => {
    expect(hash32('')).toBe(0x811c9dc5);
    expect(hash32('a')).toBe(0xe40c292c);
    expect(hash32('way/422876632')).toBe(hash32('way/422876632'));
    const r1 = seededRandom('x'), r2 = seededRandom('x');
    const seq = [r1(), r1(), r1()];
    expect([r2(), r2(), r2()]).toEqual(seq);
    expect(seq.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(seededRandom('y')()).not.toBe(seq[0]);
  });

  it('initialsOf skips filler words and handles numbers', () => {
    expect(initialsOf('Royce Hall')).toBe('RH');
    expect(initialsOf('Edwin W. Pauley Pavilion')).toBe('EWP');
    expect(initialsOf('Court of Sciences')).toBe('CS');
    expect(initialsOf('Powell')).toBe('PO');
    expect(initialsOf('Boelter Hall 3420')).toBe('BH3');
    expect(initialsOf('')).toBe('?');
    expect(initialsOf('<b>Bold</b> & "Quoted"')).toMatch(/^[A-Z]{1,3}$/);
  });

  it('rimLabel shortens long names at a word boundary', () => {
    expect(rimLabel('Janss Steps')).toBe('JANSS STEPS');
    const long = rimLabel('Mildred E. Mathias Botanical Garden');
    expect(long.length).toBeLessThanOrEqual(24);
    expect(long.endsWith('…')).toBe(true);
    expect(long).toBe('MILDRED E. MATHIAS…');
  });
});
