import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  StatusLookLayer,
  buildUnderglow,
  hasStatusCos,
  localStatusIds,
  mergeStatusCos,
  parseRemoteCos,
} from '../src/mount/remoteSync.ts';

describe('remoteSync: local status ids', () => {
  it('maps the costume and HYPER ride to status ids (gold replaces the plain suit)', () => {
    expect(localStatusIds({ banana: null, hyperGlow: false })).toEqual([]);
    expect(localStatusIds({ banana: 'plain', hyperGlow: false })).toEqual(['banana-suit']);
    expect(localStatusIds({ banana: 'gold', hyperGlow: true })).toEqual(['banana-gold', 'hyper-glow']);
    expect(localStatusIds({ banana: null, hyperGlow: true })).toEqual(['hyper-glow']);
  });

  it('merges status ids after the quest cosmetics without displacing or duplicating anything', () => {
    const quest = ['title-punctual', 'trail-honey-paws', 'hat-a', 'line-b', 'stamp-c'];
    expect(mergeStatusCos(quest, ['banana-suit', 'hyper-glow'])).toEqual([...quest, 'banana-suit', 'hyper-glow']);
    expect(mergeStatusCos(undefined, ['hyper-glow'])).toEqual(['hyper-glow']);
    expect(mergeStatusCos(['banana-suit', 'title-punctual', 'hyper-glow'], ['banana-gold'])).toEqual(['title-punctual', 'banana-gold']);
    expect(mergeStatusCos(['title-punctual', 'banana-suit'], [])).toEqual(['title-punctual']);
    expect(mergeStatusCos(null, [])).toEqual([]);
  });

  it('knows when cos already carries exactly the wanted status ids', () => {
    expect(hasStatusCos(undefined, [])).toBe(true);
    expect(hasStatusCos(['title-punctual'], [])).toBe(true);
    expect(hasStatusCos(['title-punctual'], ['hyper-glow'])).toBe(false);
    expect(hasStatusCos(['title-punctual', 'banana-suit', 'hyper-glow'], ['banana-suit', 'hyper-glow'])).toBe(true);
    expect(hasStatusCos(['banana-suit', 'hyper-glow'], ['banana-suit'])).toBe(false);
    expect(hasStatusCos(['banana-suit'], ['banana-gold'])).toBe(false);
  });
});

describe('remoteSync: remote flags', () => {
  it('parses costume and underglow from a remote cos (gold wins)', () => {
    expect(parseRemoteCos(undefined)).toEqual({ banana: null, hyperGlow: false });
    expect(parseRemoteCos(['title-punctual'])).toEqual({ banana: null, hyperGlow: false });
    expect(parseRemoteCos(['banana-suit'])).toEqual({ banana: 'plain', hyperGlow: false });
    expect(parseRemoteCos(['banana-suit', 'banana-gold', 'hyper-glow'])).toEqual({ banana: 'gold', hyperGlow: true });
    expect(parseRemoteCos(['banana-gold', 'banana-suit'])).toEqual({ banana: 'gold', hyperGlow: false });
    expect(parseRemoteCos([3, null, 'hyper-glow'])).toEqual({ banana: null, hyperGlow: true });
  });
});

describe('remoteSync: avatar layer', () => {
  const find = (g: THREE.Object3D, name: string): THREE.Object3D[] => g.children.filter((c) => c.name === name);

  it('builds an additive pulsing underglow and disposes it', () => {
    const glow = buildUnderglow();
    const meshes = glow.group.children as THREE.Mesh[];
    expect(meshes.length).toBe(2);
    for (const m of meshes) expect((m.material as THREE.MeshBasicMaterial).blending).toBe(THREE.AdditiveBlending);
    glow.update(0.1);
    const a = (meshes[0].material as THREE.MeshBasicMaterial).opacity;
    glow.update(0.3);
    expect((meshes[0].material as THREE.MeshBasicMaterial).opacity).not.toBe(a);
    const parent = new THREE.Group();
    parent.add(glow.group);
    glow.dispose();
    expect(parent.children.length).toBe(0);
  });

  it('adds, swaps and removes the costume and underglow as the look changes', () => {
    const layer = new StatusLookLayer();
    const avatar = new THREE.Group();
    layer.apply('p1', avatar, { banana: null, hyperGlow: false }, 0);
    expect(layer.count).toBe(0);

    layer.apply('p1', avatar, { banana: 'plain', hyperGlow: true }, 0, -0.2);
    expect(find(avatar, 'banana-man-suit').length).toBe(1);
    expect(find(avatar, 'hyper-underglow').length).toBe(1);
    expect(find(avatar, 'hyper-underglow')[0].position.y).toBeCloseTo(-0.2);
    expect(layer.describe('p1')).toEqual({ banana: 'plain', hyperGlow: true });

    layer.apply('p1', avatar, { banana: 'gold', hyperGlow: false }, 0.1);
    expect(find(avatar, 'banana-man-suit').length).toBe(1);
    expect(find(avatar, 'hyper-underglow').length).toBe(0);
    expect(layer.describe('p1')).toEqual({ banana: 'gold', hyperGlow: false });

    layer.apply('p1', avatar, { banana: null, hyperGlow: false }, 0.2);
    expect(avatar.children.length).toBe(0);
    expect(layer.describe('p1')).toBeNull();
  });

  it('sweeps players that were not applied this frame (they left)', () => {
    const layer = new StatusLookLayer();
    const a = new THREE.Group(), b = new THREE.Group();
    layer.beginFrame();
    layer.apply('a', a, { banana: 'plain', hyperGlow: false }, 0);
    layer.apply('b', b, { banana: null, hyperGlow: true }, 0);
    layer.sweep();
    expect(layer.count).toBe(2);
    layer.beginFrame();
    layer.apply('a', a, { banana: 'plain', hyperGlow: false }, 0.1);
    layer.sweep();
    expect(layer.count).toBe(1);
    expect(b.children.length).toBe(0);
    expect(a.children.length).toBe(1);
  });

  it('moves the meshes to a new avatar when the remote is recreated', () => {
    const layer = new StatusLookLayer();
    const a = new THREE.Group(), a2 = new THREE.Group();
    layer.apply('p', a, { banana: 'gold', hyperGlow: true }, 0);
    layer.apply('p', a2, { banana: 'gold', hyperGlow: true }, 0);
    expect(a.children.length).toBe(0);
    expect(a2.children.length).toBe(2);
  });
});
