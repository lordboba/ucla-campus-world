// World props: geometry sanity (finite, small, one solid draw call), degenerate arguments, dispose.
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  attachCarriedItem, CARRY_OFFSET, createCarriedItem, createCheckpointRing, createObjectiveBeacon, createQuestBoardProp, QUEST_BOARD_INTERACT,
} from '../../src/quests/world/props.ts';
import type { QuestProp } from '../../src/quests/world/props.ts';

function stats(p: QuestProp): { meshes: number; tris: number; finite: boolean; box: THREE.Box3 } {
  let meshes = 0, tris = 0, finite = true;
  p.object.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    tris += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    for (const name of ['position', 'color', 'normal']) {
      const a = g.getAttribute(name);
      if (!a) continue;
      for (let i = 0; i < a.array.length; i++) if (!Number.isFinite(a.array[i])) { finite = false; break; }
    }
  });
  return { meshes, tris, finite, box: new THREE.Box3().setFromObject(p.object) };
}
function disposals(p: QuestProp): number {
  let n = 0;
  p.object.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.addEventListener('dispose', () => { n++; });
    (m.material as THREE.Material).addEventListener('dispose', () => { n++; });
  });
  return (p.dispose(), n);
}

describe('quest props', () => {
  const ITEMS = ['moving-box', 'coffee', 'tea', 'bagels', 'blue-books', 'pencils', 'reserve-readings', 'something-new', ''];

  it('quest board: one merged solid mesh, stands on the ground, human sized', () => {
    const p = createQuestBoardProp({ sign: false });
    const s = stats(p);
    expect(s.meshes).toBe(1);
    expect(s.finite).toBe(true);
    expect(s.tris).toBeLessThan(400);
    expect(s.box.min.y).toBeCloseTo(0, 5);
    expect(s.box.max.y).toBeGreaterThan(2.2); expect(s.box.max.y).toBeLessThan(3.2);
    expect(QUEST_BOARD_INTERACT.kind).toBe('questBoard');
    expect(disposals(p)).toBe(2);
  });

  it.each(['phone', 'laptop', 'desktop'] as const)('checkpoint ring (%s): two draw calls, radius respected, states', (q) => {
    const p = createCheckpointRing(5, q);
    const s = stats(p);
    expect(s.meshes).toBe(2);
    expect(s.finite).toBe(true);
    expect(s.tris).toBeLessThan(q === 'phone' ? 500 : 1500);
    expect(s.box.max.x).toBeGreaterThan(5); expect(s.box.max.x).toBeLessThan(6.2);
    for (const st of ['next', 'upcoming', 'passed'] as const) { p.setState(st); p.update(1.25); p.update(NaN); }
    p.setHeading(1);
    expect(p.object.rotation.y).toBe(1);
    expect(Number.isFinite(p.object.children[0]!.scale.x)).toBe(true);
    expect(disposals(p)).toBe(4);
  });

  it.each(ITEMS)('carried item "%s": one draw call, fits in the arms, any count', (id) => {
    for (const count of [1, 2, 3, 99, 0, -4, NaN, Infinity]) {
      const p = createCarriedItem(id, count);
      const s = stats(p);
      expect(s.meshes).toBe(1);
      expect(s.finite).toBe(true);
      expect(s.tris).toBeLessThan(400);
      const size = s.box.getSize(new THREE.Vector3());
      expect(size.x).toBeLessThan(0.8); expect(size.z).toBeLessThan(0.8); expect(size.y).toBeLessThan(1.3);
      expect(disposals(p)).toBe(2);
    }
  });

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

  it('beacon: two draw calls, degenerate options never produce NaN geometry', () => {
    for (const opts of [{}, { quality: 'phone' as const }, { radius: NaN, height: NaN }, { radius: -3, height: 0 }, { radius: 1e-9, height: -5 }]) {
      const p = createObjectiveBeacon(opts);
      const s = stats(p);
      expect(s.meshes).toBe(2);
      expect(s.finite).toBe(true);
      expect(s.tris).toBeLessThan(200);
      p.update(3); p.update(NaN); p.setColor('#8bb8e8');
      const mat = (p.object.children[0] as THREE.Mesh).material as THREE.Material;
      expect(Number.isFinite(mat.opacity)).toBe(true);
      expect(disposals(p)).toBe(4);
    }
  });

  it('degenerate ring radii fall back to something visible', () => {
    for (const r of [NaN, -5, 0, Infinity]) {
      const p = createCheckpointRing(r);
      const s = stats(p);
      expect(s.finite).toBe(true);
      expect(s.box.max.x).toBeGreaterThan(0.9);
      p.dispose();
    }
  });

  it('update() does not allocate objects it keeps (smoke: no growth in children)', () => {
    const spy = vi.fn();
    const p = createCheckpointRing(3);
    p.setState('next');
    const n = p.object.children.length;
    for (let i = 0; i < 1000; i++) { p.update(i * 0.016); spy(); }
    expect(p.object.children.length).toBe(n);
    p.dispose();
  });
});
