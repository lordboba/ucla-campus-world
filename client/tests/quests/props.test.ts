// World props: the carried item rides on the avatar and comes off again. (Mesh / triangle-count snapshots were removed.)
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { attachCarriedItem, CARRY_OFFSET, createCarriedItem } from '../../src/quests/world/props.ts';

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

});
