// World props: the carried item rides on the avatar and comes off again. (Mesh / triangle-count snapshots were removed.)
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { attachCarriedItem, CARRY_OFFSET, createCarriedItem, createCheckpointRing } from '../../src/quests/world/props.ts';

describe('quest props', () => {
  it('attachCarriedItem parents at CARRY_OFFSET, bounces around it without drifting, and detaches', () => {
    const avatar = new THREE.Group();
    const p = createCarriedItem('coffee');
    const detach = attachCarriedItem(avatar, p);
    expect(p.object.parent).toBe(avatar);
    for (let t = 0; t < 600; t += 0.016) p.update(t);
    p.update(NaN);
    expect(Math.abs(p.object.position.y - CARRY_OFFSET[1])).toBeLessThan(0.02);
    expect(p.object.position.x).toBe(CARRY_OFFSET[0]);
    detach();
    expect(p.object.parent).toBeNull();
    p.dispose();
  });

  it('degenerate ring radii fall back to something visible', () => {
    for (const r of [NaN, -5, 0, Infinity]) {
      const p = createCheckpointRing(r);
      const box = new THREE.Box3().setFromObject(p.object);
      expect(Number.isFinite(box.max.x + box.min.x)).toBe(true);
      expect(box.max.x).toBeGreaterThan(0.9);
      p.dispose();
    }
  });
});
