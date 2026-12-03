import { describe, expect, it } from 'vitest';
import {
  COOKIE_FLAVORS,
  DIDDY_RIESE_PAYOUT,
  DIDDY_RIESE_POS,
  buildDiddyRieseStorefront,
} from '../src/landmarks/diddyRiese.ts';

describe('Diddy Riese Cookies (Westwood Village)', () => {
  it('places the storefront on Broxton Ave in Westwood Village and pays $10 per cookie', () => {
    expect(DIDDY_RIESE_POS[0]).toBeLessThan(-250);
    expect(DIDDY_RIESE_POS[1]).toBeGreaterThan(800);
    expect(DIDDY_RIESE_PAYOUT).toBe(10);
    expect(COOKIE_FLAVORS.length).toBeGreaterThanOrEqual(5);
  });

  it('builds and disposes the 3D Diddy Riese storefront cleanly', () => {
    const sf = buildDiddyRieseStorefront(() => 10.2);
    expect(sf.group.position.x).toBe(DIDDY_RIESE_POS[0]);
    expect(sf.group.position.y).toBe(10.2);
    expect(sf.group.position.z).toBe(DIDDY_RIESE_POS[1]);
    expect(sf.group.children.length).toBeGreaterThan(8);
    sf.dispose();
  });
});
