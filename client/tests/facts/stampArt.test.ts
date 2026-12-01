import { describe, expect, it } from 'vitest';
import { rimLabel, stampArt } from '../../src/facts/stampArt.ts';
import { initialsOf, STAMP_CATEGORIES, stampKey } from '../../src/facts/types.ts';

const def = (category: (typeof STAMP_CATEGORIES)[number], id: string, name: string) => ({ key: stampKey(category, id), category, name });

describe('stamp art', () => {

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
