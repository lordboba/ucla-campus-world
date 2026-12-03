import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/events.ts';
import { InteractionSystem } from '../src/player/interaction.ts';
import {
  GamingLoungeScene,
  HILL_VENUES,
  HillShopScene,
  buildHillStorefronts,
} from '../src/hill/venues.ts';

describe('UCLA Hill venues, storefronts & walk-in interiors', () => {
  it('includes Hill Top Shop, Eclipse Gaming Lounge (RH145), FEAST at Rieber, and all Hill dining hubs', () => {
    const ids = new Set(HILL_VENUES.map((v) => v.id));
    expect(ids.has('hill-top-shop')).toBe(true);
    expect(ids.has('gaming-lounge')).toBe(true);
    expect(ids.has('feast-rieber')).toBe(true);
    expect(ids.has('bruin-plate')).toBe(true);
    expect(ids.has('cafe-1919')).toBe(true);
    expect(ids.has('rendezvous')).toBe(true);
    expect(ids.has('the-study')).toBe(true);
    expect(ids.has('the-drey')).toBe(true);
    for (const v of HILL_VENUES) {
      expect(v.pos[0]).toBeLessThan(-500);
    }
  });

  it('builds and disposes all 3D Hill storefronts cleanly', () => {
    const handle = buildHillStorefronts(() => 24.0);
    expect(handle.group.children.length).toBe(HILL_VENUES.length);
    for (const child of handle.group.children) {
      expect(child.position.y).toBe(24.0);
    }
    handle.dispose();
  });

  it('builds Hill Top Shop interior and handles interactive props', () => {
    const interactions = new InteractionSystem(new EventBus());
    let exited = false;
    const toasts: string[] = [];
    const shop = new HillShopScene(interactions, () => { exited = true; }, (m) => toasts.push(m));
    shop.enter();
    expect(shop.scene.children.length).toBeGreaterThan(15);

    const snacks = interactions.nearest(7.0, 5.1);
    expect(snacks?.id).toBe('hill-shop:snacks');
    expect(shop.handleInteract(snacks!)).toBe(true);
    expect(toasts.length).toBe(1);

    const exit = interactions.nearest(7.0, 10.2);
    expect(exit?.id).toBe('hill-shop:exit');
    expect(shop.handleInteract(exit!)).toBe(true);
    expect(exited).toBe(true);

    shop.dispose();
  });

  it('builds Eclipse Gaming & Dev Lounge (RH145) interior and handles PC/sim/exit interactions', () => {
    const interactions = new InteractionSystem(new EventBus());
    let exited = false;
    const toasts: string[] = [];
    const lounge = new GamingLoungeScene(interactions, () => { exited = true; }, (m) => toasts.push(m));
    lounge.enter();
    expect(lounge.scene.children.length).toBeGreaterThan(30);

    const pc = interactions.nearest(4.5, 4.6);
    expect(pc?.id).toBe('hill-gaming:pc');
    expect(lounge.handleInteract(pc!)).toBe(true);
    expect(toasts[0]).toContain('240 FPS');

    const exit = interactions.nearest(8.0, 11.2);
    expect(exit?.id).toBe('hill-gaming:exit');
    expect(lounge.handleInteract(exit!)).toBe(true);
    expect(exited).toBe(true);

    lounge.dispose();
  });
});
