import { describe, expect, it } from 'vitest';
import {
  BLACK_MARKET_ITEMS,
  BLACK_MARKET_POS,
  bananaSalePayout,
  buildBananaMesh,
  buildBananaSuit,
  buildBlackMarketStall,
  buyBlackMarketItem,
  defaultBlackMarketState,
  hasBlackMarketHyper,
  isInQuad,
  quadSwipeCooldown,
  recordBananaSale,
  recordQuadSwipe,
  stepBananaProjectile,
} from '../src/mount/blackMarket.ts';

describe('Scooter Black Market economy & locations', () => {
  it('places the Black Market between Southern Regional Library Facility, the Hill tennis courts, and Centennial Hall', () => {
    const [x, z] = BLACK_MARKET_POS;
    expect(x).toBeGreaterThan(-985);
    expect(x).toBeLessThan(-900);
    expect(z).toBeGreaterThan(-102);
    expect(z).toBeLessThan(-56);
  });

  it('correctly identifies the Royce-Powell Quad bounds', () => {
    expect(isInQuad(166, -138)).toBe(true);
    expect(isInQuad(BLACK_MARKET_POS[0], BLACK_MARKET_POS[1])).toBe(false);
  });

  it('awards BruinBucks for banana sales and doubles payouts with Golden Banana Suit', () => {
    const st = defaultBlackMarketState();
    expect(bananaSalePayout(st)).toBe(15);
    expect(recordBananaSale(st)).toBe(15);
    expect(st.bucks).toBe(15);
    expect(st.bananaSales).toBe(1);

    st.bucks = 100;
    const bought = buyBlackMarketItem(st, 'banana-gold');
    expect(bought.ok).toBe(true);
    expect(st.bucks).toBe(10);
    expect(bananaSalePayout(st)).toBe(30);
    expect(recordBananaSale(st)).toBe(30);
    expect(st.bucks).toBe(40);
  });

  it('awards BruinBucks for Quad student swipes and upgrades with Sleight-of-Hand Gloves', () => {
    const st = defaultBlackMarketState();
    const baseCd = quadSwipeCooldown(st);
    const minSwipe = recordQuadSwipe(st, 0);
    const maxSwipe = recordQuadSwipe(st, 0.999);
    expect(minSwipe).toBe(20);
    expect(maxSwipe).toBe(40);
    expect(st.quadSwipes).toBe(2);

    st.bucks = 150;
    expect(buyBlackMarketItem(st, 'quad-gloves').ok).toBe(true);
    expect(quadSwipeCooldown(st)).toBeLessThan(baseCd);
    expect(recordQuadSwipe(st, 0)).toBe(40);
    expect(recordQuadSwipe(st, 0.999)).toBe(65);
  });

  it('rejects unaffordable or duplicate purchases and unlocks 40 m/s HYPER mode via ECU or Midnight Scooter', () => {
    const st = defaultBlackMarketState();
    expect(hasBlackMarketHyper(st)).toBe(false);
    expect(buyBlackMarketItem(st, 'hyper-ecu').reason).toBe('insufficient_funds');

    const ecu = BLACK_MARKET_ITEMS.find((i) => i.id === 'hyper-ecu')!;
    st.bucks = ecu.price;
    expect(buyBlackMarketItem(st, 'hyper-ecu').ok).toBe(true);
    expect(hasBlackMarketHyper(st)).toBe(true);
    expect(buyBlackMarketItem(st, 'hyper-ecu').reason).toBe('already_owned');
  });
});

describe('Black Market 3D stall, Banana Man costume & thrown banana physics', () => {
  it('builds and disposes the 3D Black Market stall and Banana Man suit cleanly', () => {
    const stall = buildBlackMarketStall(() => 12.5);
    expect(stall.group.position.x).toBe(BLACK_MARKET_POS[0]);
    expect(stall.group.position.y).toBe(12.5);
    expect(stall.group.position.z).toBe(BLACK_MARKET_POS[1]);
    expect(stall.group.children.length).toBeGreaterThan(8);
    stall.dispose();

    const suit = buildBananaSuit();
    expect(suit.group.children.length).toBeGreaterThan(6);
    suit.setGolden(true);
    suit.setGolden(false);
    suit.dispose();
  });

  it('arcs a thrown banana forward and lands on the ground', () => {
    const mesh = buildBananaMesh();
    const b = { x: 0, y: 1.4, z: 0, vx: 10, vy: 4, vz: 0, age: 0, mesh };
    let landed = false;
    for (let i = 0; i < 60; i++) {
      if (stepBananaProjectile(b, 0.05, () => 0)) {
        landed = true;
        break;
      }
    }
    expect(landed).toBe(true);
    expect(b.x).toBeGreaterThan(3);
    mesh.dispose();
  });
});
