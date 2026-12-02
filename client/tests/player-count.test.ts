import { describe, expect, it } from 'vitest';
import { Minimap } from '../src/ui/minimap.ts';

describe('player count chip', () => {
  it('counts you plus the others, singular for one', () => {
    expect(Minimap.playersText(1)).toBe('1 player online');
    expect(Minimap.playersText(3)).toBe('3 players online');
  });
});
