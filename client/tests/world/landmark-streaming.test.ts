// Distance streaming of building landmark models (world/landmarks.ts: the pure decisions the exterior scene runs
// every 0.5 s) and the load-time texture size cap.
import { describe, expect, it } from 'vitest';
import { presetSettings } from '../../src/perf/settings.ts';
import * as THREE from 'three';
import { loadZoneLandmarks, ByteCache, LANDMARKS, MAX_LANDMARK_LOADS, STREAM_HYSTERESIS, STRUCTURAL_EXTRA, cappedSize, edgeDistance, modelTextureBytes, planStreaming, streamRadii, streamWants, type StreamItem } from '../../src/world/landmarks.ts';
import { worldQuality } from '../../src/world/worldQuality.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const item = (key: string, dist: number, state: StreamItem<string>['state'] = 'unloaded', structural = false): StreamItem<string> => ({ key, dist, structural, state });

describe('landmark streaming radii', () => {
  it('follow the preset draw distance: phone 250 m, laptop 500 m, desktop capped at 700 m', () => {
    const load = (p: 'phone' | 'laptop' | 'desktop'): number => streamRadii(worldQuality(presetSettings(p)).drawDistance).load;
    expect([load('phone'), load('laptop'), load('desktop')]).toEqual([250, 500, 700]);
    expect(streamRadii(100).load).toBe(250);
  });
  it('free a model further out than they fetch it, and fetch structural models earlier', () => {
    for (const d of [300, 500, 1000, 2000, 5000]) {
      const r = streamRadii(d);
      expect(r.unload - r.load).toBe(STREAM_HYSTERESIS);
      expect(r.structuralLoad - r.load).toBe(STRUCTURAL_EXTRA);
      expect(r.structuralUnload - r.structuralLoad).toBe(STREAM_HYSTERESIS);
    }
  });
  it('measures from the edge of the building, not its centre', () => {
    expect(edgeDistance([10, 0], 30, 110, 0)).toBe(70);
    expect(edgeDistance([10, 0], 30, 10, 5)).toBeLessThan(0);
  });
});

describe('which landmark models are wanted', () => {
  const r = streamRadii(500); // load 250, unload 370, structural 400 / 520
  it('has hysteresis: a model between the two radii stays as it is', () => {
    expect(streamWants(249, false, false, r)).toBe(true);
    expect(streamWants(300, false, false, r)).toBe(false); // not fetched yet
    expect(streamWants(300, false, true, r)).toBe(true);   // but kept once there
    expect(streamWants(371, false, true, r)).toBe(false);
  });
  it('walking out and back along the boundary swaps the model once each way', () => {
    let held = false, swaps = 0;
    for (const d of [200, 260, 300, 255, 340, 365, 380, 300, 260, 251, 249, 255, 369, 371]) {
      const want = streamWants(d, false, held, r);
      if (want !== held) { held = want; swaps++; }
    }
    expect(swaps).toBe(4); // in at 200, out at 380, in at 249, out at 371
  });
  it('keeps structural models (parking decks, stadiums) for longer', () => {
    expect(streamWants(390, true, false, r)).toBe(true);
    expect(streamWants(390, false, false, r)).toBe(false);
    expect(streamWants(510, true, true, r)).toBe(true);
    expect(streamWants(521, true, true, r)).toBe(false);
  });
  it('never wants a model the settings switched off (infinitely far)', () => {
    expect(streamWants(Infinity, true, true, r)).toBe(false);
    expect(planStreaming([item('a', Infinity, 'loaded')], r)).toEqual({ load: [], unload: ['a'] });
  });
});

describe('load plan', () => {
  const r = streamRadii(500);
  it('loads the nearest wanted models first, at most MAX_LANDMARK_LOADS at once', () => {
    const plan = planStreaming([item('far', 240), item('near', 10), item('mid', 120), item('out', 900), item('inside', -20)], r);
    expect(MAX_LANDMARK_LOADS).toBe(2);
    expect(plan).toEqual({ load: ['inside', 'near'], unload: [] });
  });
  it('counts the loads already running against the cap', () => {
    expect(planStreaming([item('a', 10, 'loading'), item('b', 20), item('c', 30)], r).load).toEqual(['b']);
    expect(planStreaming([item('a', 10, 'loading'), item('b', 20, 'loading'), item('c', 30)], r).load).toEqual([]);
    expect(planStreaming([item('a', 10, 'loading'), item('b', 20, 'loading'), item('c', 30)], r, 3).load).toEqual(['c']);
  });
  it('unloads what was left behind, whatever is loading', () => {
    const plan = planStreaming([item('gone', 400, 'loaded'), item('kept', 300, 'loaded'), item('deck', 500, 'loaded', true), item('deck2', 530, 'loaded', true), item('x', 5, 'loading'), item('y', 6, 'loading')], r);
    expect(plan).toEqual({ load: [], unload: ['gone', 'deck2'] });
  });
  it('drains a whole neighbourhood two at a time, nearest first, and is then stable', () => {
    const items = Array.from({ length: 7 }, (_, i) => item(`b${i}`, 30 * (7 - i)));
    const order: string[] = [];
    for (let tick = 0; tick < 10; tick++) {
      for (const it of items) if (it.state === 'loading') it.state = 'loaded'; // last tick's loads arrived
      const plan = planStreaming(items, r);
      expect(plan.load.length).toBeLessThanOrEqual(MAX_LANDMARK_LOADS);
      expect(plan.unload).toEqual([]);
      for (const k of plan.load) { items.find((it) => it.key === k)!.state = 'loading'; order.push(k); }
    }
    expect(order).toEqual(['b6', 'b5', 'b4', 'b3', 'b2', 'b1', 'b0']);
  });
  it('a ten-stop tour never holds more than what is in range of the current stop', () => {
    // 20 buildings on a line, 200 m apart; the player hops between far-apart stops
    const xs = Array.from({ length: 20 }, (_, i) => i * 200);
    const state = xs.map((): StreamItem<number>['state'] => 'unloaded');
    let peak = 0;
    for (const stop of [0, 3800, 1000, 2600, 200, 3000, 1800, 3400, 600, 0]) {
      for (let tick = 0; tick < 12; tick++) {
        for (let i = 0; i < state.length; i++) if (state[i] === 'loading') state[i] = 'loaded';
        const plan = planStreaming(xs.map((x, i) => ({ key: i, dist: Math.abs(x - stop) - 20, structural: false, state: state[i] })), r);
        for (const k of plan.unload) state[k] = 'unloaded';
        for (const k of plan.load) state[k] = 'loading';
      }
      const loaded = state.filter((s) => s !== 'unloaded').length;
      peak = Math.max(peak, loaded);
      // exactly the buildings within the load radius of where the player stands
      expect(state.map((s, i) => (s === 'loaded' ? i : -1)).filter((i) => i >= 0)).toEqual(xs.map((x, i) => (Math.abs(x - stop) - 20 < r.load ? i : -1)).filter((i) => i >= 0));
    }
    expect(peak).toBeLessThanOrEqual(3);
  });
});

describe('texture size cap', () => {
  it('per preset: phone 1024, laptop 2048, desktop as authored', () => {
    expect(worldQuality(presetSettings('phone')).landmarkTextureSize).toBe(1024);
    expect(worldQuality(presetSettings('laptop')).landmarkTextureSize).toBe(2048);
    expect(worldQuality(presetSettings('desktop')).landmarkTextureSize).toBe(Infinity);
  });
  it('draws only larger images down, keeping the aspect', () => {
    expect(cappedSize(4096, 4096, 1024)).toEqual([1024, 1024]);
    expect(cappedSize(4096, 2048, 1024)).toEqual([1024, 512]);
    expect(cappedSize(1000, 3000, 1024)).toEqual([341, 1024]);
    expect(cappedSize(1024, 512, 1024)).toBeNull();
    expect(cappedSize(64, 64, 2048)).toBeNull();
    expect(cappedSize(4096, 4096, Infinity)).toBeNull();
    expect(cappedSize(4096, 1, 1024)).toEqual([1024, 1]);
  });
});

describe('texture bytes of a model', () => {
  it('counts an image once however many Texture objects share it (one baked AO image, one Texture per material)', () => {
    const image = (w: number, h: number) => ({ width: w, height: h }) as unknown as HTMLImageElement;
    const ao = new THREE.Texture(image(2048, 2048));
    const root = new THREE.Group();
    for (let i = 0; i < 9; i++) {
      const m = new THREE.MeshStandardMaterial();
      m.aoMap = ao.clone();               // GLTFLoader: a Texture per material, the same Source
      m.map = new THREE.Texture(image(256, 256)); // each its own image
      root.add(new THREE.Mesh(new THREE.BufferGeometry(), m));
    }
    const mip = 4 / 3;
    expect(modelTextureBytes(root)).toBe(Math.round(2048 * 2048 * 4 * mip + 9 * 256 * 256 * 4 * mip)); // 25 MB, not 204 MB
    const flat = new THREE.Texture(image(64, 64)); flat.generateMipmaps = false;
    const one = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: flat }));
    expect(modelTextureBytes(one)).toBe(64 * 64 * 4);
  });
});

describe('model file cache', () => {
  const buf = (n: number): { byteLength: number } => ({ byteLength: n });
  it('keeps the most recently used files within its byte limit', () => {
    const c = new ByteCache<{ byteLength: number }>(100);
    c.set('a', buf(40)); c.set('b', buf(40));
    expect(c.get('a')).toBeDefined(); // a is now newer than b
    c.set('c', buf(40));               // 120 > 100: the oldest (b) goes
    expect([c.get('a') !== undefined, c.get('b') !== undefined, c.get('c') !== undefined]).toEqual([true, false, true]);
    expect(c.bytes).toBe(80);
    c.set('a', buf(10));
    expect(c.bytes).toBe(50);
    c.set('huge', buf(101));           // larger than the whole cache: not kept, nothing evicted for it
    expect(c.get('huge')).toBeUndefined();
    expect(c.size).toBe(2);
  });
});

describe('the shipped manifests', () => {
  it('structural landmarks are the walk-in ones (parking decks, stadiums); none has a far model yet', () => {
    const structural = LANDMARKS.filter((l) => l.structural).map((l) => l.url.replace(/^models\/|\.glb$/g, '')).sort();
    expect(structural).toEqual(['drake_stadium', 'parking_1', 'parking_2', 'parking_3', 'parking_8', 'parking_9', 'parking_dd', 'parking_rc', 'wallis_annenberg_stadium']);
  });
});
