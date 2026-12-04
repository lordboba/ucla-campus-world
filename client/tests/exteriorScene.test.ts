import * as THREE from 'three';
import type { Building } from '../../shared/types.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EventBus, type GameEvents } from '../src/core/events.ts';
import { createState } from '../src/core/state.ts';
import { makeFixtureZone } from '../src/dev/fixtures.ts';
import { InteractionSystem } from '../src/player/interaction.ts';
import { ExteriorScene, footprintDistance, namedBuildingAt } from '../src/world/exteriorScene.ts';
import { LabelManager } from '../src/world/labels.ts';
import { loadZoneLandmarks } from '../src/world/landmarks.ts';
import { worldQuality } from '../src/world/worldQuality.ts';
import { presetSettings } from '../src/perf/settings.ts';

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

describe('HUD location line: the building the player is really at (playtest r1: "Parking 2" in front of a sorority house)', () => {
  const box = (id: string, name: string | undefined, x0: number, z0: number, x1: number, z1: number) => {
    const footprint: [number, number][] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    const centroid: [number, number] = [(x0 + x1) / 2, (z0 + z1) / 2];
    return { b: { id, name, kind: 'yes', footprint, height: 10, levels: 2, centroid, entrances: [] } as unknown as Building, r: Math.hypot(x1 - x0, z1 - z0) / 2 };
  };
  // a 160 m long parking structure and, 30 m across the street from its end, an unnamed house
  const list = [box('p2', 'Parking 2', 0, 0, 160, 40), box('house', undefined, 150, 70, 165, 85), box('royce', 'Royce Hall', 300, 0, 340, 60)];

  it('measures to the walls, not to the bounding circle', () => {
    expect(footprintDistance(80, 20, list[0].b.footprint)).toBe(0);
    expect(footprintDistance(80, 52, list[0].b.footprint)).toBeCloseTo(12, 6);
    expect(footprintDistance(170, 50, list[0].b.footprint)).toBeCloseTo(Math.hypot(10, 10), 6);
  });

  it('names a building only within reach of its walls and not past a nearer unnamed one', () => {
    expect(namedBuildingAt(80, 45, list)?.name).toBe('Parking 2');            // 5 m from its wall
    expect(namedBuildingAt(158, 66, list)).toBeNull();                         // in front of the house: 26 m from the structure (inside its bounding circle)
    expect(namedBuildingAt(158, 62, list)).toBeNull();                         // 22 m from the structure, 8 m from the house: the house is where you are
    expect(namedBuildingAt(60, 60, list)?.name).toBe('Parking 2');             // 20 m out on open ground: still the nearest thing
    expect(namedBuildingAt(158, 48, list)?.name).toBe('Parking 2');           // 8 m from the structure, 22 m from the house
    const shed = [...list, box('shed', undefined, 318, 68, 322, 72)];
    expect(namedBuildingAt(320, 78, shed)).toBeNull();                         // 6 m from an unnamed shed, 18 m from Royce
    expect(namedBuildingAt(320, 66, shed)?.name).toBe('Royce Hall');           // between them: the hall is as near as the shed
    expect(namedBuildingAt(320, 65, list)?.name).toBe('Royce Hall');
    expect(namedBuildingAt(500, 500, list)).toBeNull();
  });
});

describe('ExteriorScene on the phone preset (WorldQuality.lowMemory)', () => {
  /** A zone scene with one pretend streamed landmark model in it. */
  const withModel = (lowMemory: boolean) => {
    const bus = new EventBus<GameEvents>();
    const zone = makeFixtureZone('ucla');
    const ext = new ExteriorScene(zone, bus, createState(), new InteractionSystem(bus), { quality: { ...worldQuality(presetSettings(lowMemory ? 'phone' : 'laptop')) } });
    const model = new THREE.Group(); model.name = 'landmark:test';
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    model.add(mesh);
    ext.scene.add(model);
    const standIn = new THREE.Object3D(); standIn.visible = false;
    const lm = { buildingId: 'way/test', structural: false, url: 'models/test.glb' };
    (ext as unknown as { streamed: unknown[] }).streamed.push({ lm, center: [0, 0], radius: 10, standIn: [standIn], model, loading: false, failed: false, triangles: 12, textureBytes: 0 });
    let disposed = false;
    mesh.geometry.addEventListener('dispose', () => { disposed = true; });
    ext.enter();
    return { bus, ext, model, standIn, isDisposed: () => disposed };
  };

  it('frees its landmark models when another zone becomes the current scene, not for an interior', () => {
    const s = withModel(true);
    s.bus.emit('scene:changed', { id: 'interior:way/1', previous: s.ext.id });
    expect(s.model.parent).toBe(s.ext.scene);
    s.bus.emit('scene:changed', { id: 'exterior:rosebowl', previous: 'bus:ride' });
    expect(s.model.parent).toBeNull();
    expect(s.isDisposed()).toBe(true);
    expect(s.standIn.visible).toBe(true); // the plain extrusion until the model streams in again
  });

  it('keeps them on laptop and desktop', () => {
    const s = withModel(false);
    s.bus.emit('scene:changed', { id: 'exterior:rosebowl', previous: 'bus:ride' });
    expect(s.model.parent).toBe(s.ext.scene);
    expect(s.isDisposed()).toBe(false);
  });

  it('stops listening once disposed', () => {
    const s = withModel(true);
    s.ext.dispose();
    expect(() => s.bus.emit('scene:changed', { id: 'exterior:rosebowl', previous: null })).not.toThrow();
  });
});
