import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EventBus, type GameEvents } from '../src/core/events.ts';
import { createState } from '../src/core/state.ts';
import { makeFixtureZone } from '../src/dev/fixtures.ts';
import { InteractionSystem } from '../src/player/interaction.ts';
import { ExteriorScene } from '../src/world/exteriorScene.ts';
import { LabelManager } from '../src/world/labels.ts';
import { loadZoneLandmarks } from '../src/world/landmarks.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

// textures.ts / textSprite.ts draw on canvases: a no-op 2D context is enough to build the scene in node
const ctx = new Proxy({}, {
  get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}),
  set: () => true,
});
beforeAll(() => { vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) }); });
afterAll(() => { vi.unstubAllGlobals(); });

describe('ExteriorScene.dispose', () => {
  it('releases every geometry and material of the scene (the Rose Bowl swap disposes a built exterior)', () => {
    const bus = new EventBus<GameEvents>();
    const zone = makeFixtureZone('ucla');
    const ext = new ExteriorScene(zone, bus, createState(), new InteractionSystem(bus));
    ext.update(0.5, new THREE.PerspectiveCamera(), zone.spawn[0], zone.spawn[1]); // creates label sprites
    const live = new Set<THREE.EventDispatcher<{ dispose: object }>>();
    ext.scene.traverse((o) => {
      if (o instanceof THREE.Sprite) return; // label sprites share three's one sprite quad; LabelManager disposes their materials
      const m = o as THREE.Mesh;
      for (const r of [m.geometry, ...(Array.isArray(m.material) ? m.material : [m.material])]) {
        if (!r || live.has(r)) continue;
        live.add(r);
        r.addEventListener('dispose', () => live.delete(r));
      }
    });
    expect(live.size).toBeGreaterThan(10);
    ext.dispose();
    expect([...live].map((r) => (r as { type?: string }).type)).toEqual([]);
  });
});

describe('LabelManager line of sight', () => {
  it('fades a label out when the camera cannot see its spot, and back in when it can', () => {
    const labels = new LabelManager();
    labels.setItems([{ id: 'a', text: 'Royce Hall', x: 0, y: 20, z: -50 }]);
    let seen = false;
    labels.setSight(() => seen);
    const cam = new THREE.PerspectiveCamera();
    const sprite = (): THREE.Sprite => labels.group.children[0] as THREE.Sprite;
    labels.update(0.5, 0, 0, cam);
    expect(sprite().visible).toBe(false);
    seen = true;
    labels.update(0.5, 0, 0, cam);
    expect(sprite().visible).toBe(true);
    expect(sprite().material.opacity).toBe(1);
    seen = false;
    labels.update(0.5, 0, 0, cam);
    expect(sprite().visible).toBe(false);
    labels.dispose();
  });
});
