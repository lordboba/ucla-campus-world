import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { estimate, groupKey, hideRenderables, median, profileFrame, resolvePath, rowsOf, significant, type RendererLike } from '../src/debug/profiler.ts';

const mesh = (name: string, visible = true): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  m.name = name; m.visible = visible;
  return m;
};
const group = (name: string, ...children: THREE.Object3D[]): THREE.Group => {
  const g = new THREE.Group();
  g.name = name;
  g.add(...children);
  return g;
};

/** A small campus-like scene: merged building chunks, two landmark models, trees by LOD, a light, an empty group. */
function scene(): THREE.Scene {
  const s = new THREE.Scene();
  s.add(group('buildings', mesh('chunk:0,0:walls'), mesh('chunk:0,0:roofs'), mesh('chunk:1,0:walls')));
  s.add(group('landmark:way/1', group('Scene', mesh('facade'))), group('landmark:way/2', mesh('roof')));
  s.add(group('greenery', mesh('california_sycamore_s1_lod0:bark'), mesh('california_sycamore_s1_lod2:cards'), mesh('canary_island_pine_s2_lod0:needles')));
  s.add(group('sky', new THREE.DirectionalLight(), mesh('shadow-catcher')));
  s.add(group('empty'));
  return s;
}

describe('microprofiler grouping', () => {
  it('keys objects by name without ids, and trees by detail level', () => {
    const k = (name: string): string => { const o = new THREE.Object3D(); o.name = name; return groupKey(o); };
    expect(k('chunk:3,-2:walls')).toBe('chunk walls');
    expect(k('landmark:relation/331542')).toBe('landmark');
    expect(k('terrain:4,7')).toBe('terrain');
    expect(k('terrain:apron')).toBe('terrain apron');
    expect(k('carpet:lawn')).toBe('carpet lawn');
    expect(k('moreton_bay_fig_s3_lod1:leaves')).toBe('LOD 1');
    expect(k('ground')).toBe('ground');
    expect(groupKey(new THREE.Sprite())).toBe('Sprite');
  });

  it('makes one row per key at the top, skipping lights-only and empty groups', () => {
    const rows = rowsOf([scene()]);
    expect(rows.map((r) => r.key).sort()).toEqual(['buildings', 'greenery', 'landmark', 'sky']);
    expect(rows.find((r) => r.key === 'landmark')!.objects).toHaveLength(2);
  });

  it('opens a group of a few objects into one row each, otherwise into its children', () => {
    const s = scene();
    expect(rowsOf(resolvePath(s, ['landmark'])!).map((r) => r.key)).toEqual(['landmark:way/1', 'landmark:way/2']);
    expect(rowsOf(resolvePath(s, ['buildings'])!).map((r) => [r.key, r.objects.length])).toEqual([['chunk walls', 2], ['chunk roofs', 1]]);
    expect(rowsOf(resolvePath(s, ['greenery'])!).map((r) => [r.key, r.objects.length])).toEqual([['LOD 0', 2], ['LOD 2', 1]]);
    expect(resolvePath(s, ['landmark', 'landmark:way/2'])).toHaveLength(1);
    expect(resolvePath(s, ['nope'])).toBeNull();
  });

  it('takes the median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNaN();
  });

  it('gives each cost a range, and calls it ≈0 while zero is inside it', () => {
    expect(estimate([1, 2])).toBeNull();
    // a cheap group under +-2 ms of scatter: the median dips below zero, but zero is inside the range
    const cheap = [-2.1, 1.8, 0.4, -1.5, 2.2, -0.9, 1.1, -1.8, 0.2, -0.3, 1.6];
    expect(estimate(cheap)!.value).toBeLessThan(0.5);
    expect(significant(estimate(cheap))).toBe(false);
    // the grass: 14 ms under the same scatter
    const grass = cheap.map((x) => x + 14);
    expect(significant(estimate(grass))).toBe(true);
    expect(estimate(grass)!.value).toBeCloseTo(14.2, 5);
    // identical samples: the range is never narrower than the timer's 0.1 ms
    expect(estimate([0.05, 0.05, 0.05])!.half).toBe(0.1);
    expect(significant(estimate([0.05, 0.05, 0.05]))).toBe(false);
    // more samples, narrower range
    expect(estimate([...cheap, ...cheap, ...cheap])!.half).toBeLessThan(estimate(cheap)!.half);
  });
});

describe('microprofiler ablation', () => {
  it('hides only visible renderables and puts back exactly those', () => {
    const shown = mesh('a'), hidden = mesh('b', false), light = new THREE.PointLight();
    const g = group('g', shown, hidden, light);
    const undo = hideRenderables([g]);
    expect([shown.visible, hidden.visible, light.visible, g.visible]).toEqual([false, false, true, true]);
    undo();
    expect([shown.visible, hidden.visible, light.visible]).toEqual([true, false, true]);
  });

  /** Records what each render saw; every render costs 1 ms of CPU and 2 ms of GPU per visible mesh. */
  function fakeRenderer(): RendererLike & { seen: { meshes: string[]; shadow: boolean }[]; clock: { t: number } } {
    const clock = { t: 0 };
    const seen: { meshes: string[]; shadow: boolean }[] = [];
    const r = {
      seen, clock,
      info: { render: { calls: 0, triangles: 0 } },
      shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
      render(s: THREE.Object3D) {
        const meshes: string[] = [];
        s.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o.name); });
        seen.push({ meshes, shadow: r.shadowMap.autoUpdate });
        r.info.render.calls = meshes.length;
        clock.t += 1;
        pendingGpu += 2 * meshes.length;
      },
    };
    let pendingGpu = 0;
    (r as unknown as { sync: () => void }).sync = () => { clock.t += pendingGpu; pendingGpu = 0; };
    return r;
  }

  it('warms up, draws the scene without the group, then whole (the whole frame last, so it is the one on screen)', () => {
    const s = scene(), r = fakeRenderer();
    const sync = (r as unknown as { sync: () => void }).sync, now = () => r.clock.t;
    const landmarks = resolvePath(s, ['landmark'])!;
    const { full, without } = profileFrame(r, s, new THREE.PerspectiveCamera(), landmarks, sync, now);
    expect(r.seen).toHaveLength(3);
    expect(r.seen[0].meshes).toEqual(r.seen[2].meshes); // untimed warm-up: the whole scene
    expect(r.seen[1].meshes).not.toContain('facade');
    expect(r.seen[1].meshes).not.toContain('roof');
    expect(r.seen[2].meshes).toEqual(expect.arrayContaining(['facade', 'roof', 'shadow-catcher']));
    // 2 landmark meshes x 2 ms of GPU each (the warm-up's GPU time is not in either)
    expect(full.total - without!.total).toBe(4);
    expect(full.cpu - without!.cpu).toBe(0);
    expect(full.calls - without!.calls).toBe(2);
    let visible = 0;
    s.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) visible++; });
    expect(visible).toBe(9);
  });

  it('skips the shadow map pass for the shadow row and turns it back on', () => {
    const s = scene(), r = fakeRenderer();
    profileFrame(r, s, new THREE.PerspectiveCamera(), 'shadow', (r as unknown as { sync: () => void }).sync, () => r.clock.t);
    expect(r.seen.map((x) => x.shadow)).toEqual([true, false, true]);
    expect(r.shadowMap.autoUpdate).toBe(true);
  });

  it('restores the scene when a render throws', () => {
    const s = scene(), r = fakeRenderer();
    r.render = () => { throw new Error('context lost'); };
    expect(() => profileFrame(r, s, new THREE.PerspectiveCamera(), resolvePath(s, ['buildings'])!, () => {}, () => 0)).toThrow('context lost');
    s.traverse((o) => { if ((o as THREE.Mesh).isMesh) expect(o.visible).toBe(true); });
  });

  it('draws once when there is nothing to leave out', () => {
    const s = scene(), r = fakeRenderer();
    const { without } = profileFrame(r, s, new THREE.PerspectiveCamera(), null, () => {}, () => r.clock.t);
    expect(without).toBeNull();
    expect(r.seen).toHaveLength(1);
  });
});
