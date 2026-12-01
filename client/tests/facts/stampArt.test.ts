import { describe, expect, it } from 'vitest';
import { paintStamp, rimLabel, STAMP_INKS, stampArt, type StampCtx } from '../../src/facts/stampArt.ts';
import { initialsOf, STAMP_CATEGORIES, stampKey } from '../../src/facts/types.ts';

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
