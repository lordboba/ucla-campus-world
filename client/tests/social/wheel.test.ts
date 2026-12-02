// Radial wheel keyboard navigation (social/wheel.ts wheelNavigate): arrows round the emote / quick-chat wheels.
import { describe, expect, it } from 'vitest';
import { wheelItemOffset, wheelNavigate } from '../../src/social/wheel.ts';
import { EMOTES } from '../../src/social/emotes.ts';

describe('wheel keyboard navigation', () => {
  it('with nothing highlighted, an arrow picks the slot furthest that way', () => {
    expect(wheelNavigate(-1, 'ArrowUp', 8)).toBe(0);
    expect(wheelNavigate(-1, 'ArrowRight', 8)).toBe(2);
    expect(wheelNavigate(-1, 'ArrowDown', 8)).toBe(4);
    expect(wheelNavigate(-1, 'ArrowLeft', 8)).toBe(6);
  });

  it('Left / Right step round the ring and wrap', () => {
    expect(wheelNavigate(0, 'ArrowRight', 8)).toBe(1);
    expect(wheelNavigate(0, 'ArrowLeft', 8)).toBe(7);
    expect(wheelNavigate(7, 'ArrowRight', 8)).toBe(0);
    let i = 0; for (let k = 0; k < 10; k++) i = wheelNavigate(i, 'ArrowRight', 10);
    expect(i).toBe(0);                                                 // a full lap of the emote wheel
  });

  it('Up / Down jump to the nearest slot in that direction, in the same column where there is one', () => {
    expect(wheelNavigate(0, 'ArrowDown', 8)).toBe(4);                  // top -> bottom
    expect(wheelNavigate(4, 'ArrowUp', 8)).toBe(0);
    expect(wheelNavigate(1, 'ArrowDown', 8)).toBe(3);                  // upper right -> lower right
    expect(wheelNavigate(2, 'ArrowDown', 8)).toBe(3);                  // right -> one down the side
    expect(wheelNavigate(0, 'ArrowUp', 8)).toBe(0);                    // at the edge: stays
    expect(wheelNavigate(4, 'ArrowDown', 8)).toBe(4);
    // whatever the slot count, Up / Down always move up / down on screen (or stay at the top / bottom)
    for (let n = 3; n <= 12; n++) for (let i = 0; i < n; i++) {
      const y = wheelItemOffset(i, n, 1).y;
      const up = wheelNavigate(i, 'ArrowUp', n), dn = wheelNavigate(i, 'ArrowDown', n);
      expect(up === i || wheelItemOffset(up, n, 1).y < y - 1e-9, `${n}:${i} up`).toBe(true);
      expect(dn === i || wheelItemOffset(dn, n, 1).y > y + 1e-9, `${n}:${i} down`).toBe(true);
    }
  });

  it('every emote is reachable from the keyboard alone', () => {
    const n = EMOTES.length, seen = new Set<number>();
    let i = wheelNavigate(-1, 'ArrowUp', n);
    for (let k = 0; k < n; k++) { seen.add(i); i = wheelNavigate(i, 'ArrowRight', n); }
    expect(seen.size).toBe(n);
  });

  it('skips disabled slots, and gives -1 when there is nothing to pick', () => {
    const off = (i: number): boolean => i === 1 || i === 2;
    expect(wheelNavigate(0, 'ArrowRight', 8, off)).toBe(3);
    expect(wheelNavigate(3, 'ArrowLeft', 8, off)).toBe(0);
    expect(wheelNavigate(-1, 'ArrowRight', 8, off)).not.toBe(2);
    expect(wheelNavigate(-1, 'ArrowUp', 4, () => true)).toBe(-1);
    expect(wheelNavigate(-1, 'ArrowUp', 0)).toBe(-1);
  });
});
