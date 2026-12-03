import { describe, expect, it } from 'vitest';
import {
  SQUIRREL_SNACKS,
  loadSquirrelFeed,
  recordSquirrelFeed,
} from '../src/mount/squirrelFeed.ts';

describe('Pokemon-style UCLA Squirrel Feeding', () => {
  it('provides 4 campus snack options with reactions', () => {
    expect(SQUIRREL_SNACKS.length).toBe(4);
    for (const s of SQUIRREL_SNACKS) {
      expect(s.name.length).toBeGreaterThan(2);
      expect(s.reaction.length).toBeGreaterThan(10);
    }
  });

  it('tracks squirrels fed and levels up friendship every 3 feedings', () => {
    const st = loadSquirrelFeed();
    expect(st.fedCount).toBe(0);
    expect(st.friendshipLevel).toBe(1);

    recordSquirrelFeed(st);
    recordSquirrelFeed(st);
    expect(st.fedCount).toBe(2);
    expect(st.friendshipLevel).toBe(1);

    recordSquirrelFeed(st);
    expect(st.fedCount).toBe(3);
    expect(st.friendshipLevel).toBe(2);
  });
});
