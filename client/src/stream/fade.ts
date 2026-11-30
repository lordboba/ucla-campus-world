// Screen-door (ordered dither) fading for ANY three.js built-in material, injected through onBeforeCompile.
// A fading mesh gets its own material instance from a FadePool; all instances share one shader program and differ
// only in the uStreamFade uniform, so a cross-fade costs no shader compile after the first one.
//
// uStreamFade = (lo, hi): a fragment is kept when lo <= bayer(gl_FragCoord) < hi.
//   fade in  t: (0, t)      fade out t: (t, 2)      => an incoming and an outgoing mesh cover complementary pixels.
import * as THREE from 'three';

export const DITHER_PARS = /* glsl */ `
uniform vec2 uStreamFade;
const mat4 STREAM_BAYER = mat4(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
float streamBayer(vec2 p) { ivec2 i = ivec2(mod(p, 4.0)); return (STREAM_BAYER[i.x][i.y] + 0.5) / 16.0; }
`;
export const DITHER_MAIN = /* glsl */ `
{ float streamT = streamBayer(gl_FragCoord.xy); if (streamT < uStreamFade.x || streamT >= uStreamFade.y) discard; }
`;

export interface FadeMaterial { material: THREE.Material; fade: THREE.Vector2; }

/** A copy of `base` (same program features, same injected code) with the dither test added. */
export function createFadeMaterial(base: THREE.Material): FadeMaterial {
  const material = base.clone();
  const fade = new THREE.Vector2(0, 2);
  const uniform = { value: fade };
  // Material.clone() drops the custom defines of MeshStandardMaterial and both hooks: restore them
  material.defines = { ...(base.defines ?? {}), ...(material.defines ?? {}), STREAM_FADE: '' };
  material.name = `${base.name || base.type}:fade`;
  material.onBeforeCompile = (shader, renderer) => {
    base.onBeforeCompile(shader, renderer);
    shader.uniforms.uStreamFade = uniform;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${DITHER_PARS}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${DITHER_MAIN}`);
  };
  material.customProgramCacheKey = () => `${base.customProgramCacheKey()}|stream-fade`;
  return { material, fade };
}

/**
 * Recycles fade materials for one base material. At most `maxFree` idle materials are kept; the rest is disposed on
 * release, so a burst (the whole zone fading in at once from an overview) does not pin a hundred material clones.
 */
export class FadePool {
  private readonly free: FadeMaterial[] = [];
  private readonly all = new Set<FadeMaterial>();
  constructor(readonly base: THREE.Material, readonly maxFree = 24) {}

  acquire(): FadeMaterial {
    const m = this.free.pop() ?? this.create();
    m.fade.set(0, 2);
    return m;
  }
  release(m: FadeMaterial): void {
    if (!this.all.has(m) || this.free.includes(m)) return; // foreign or double release
    if (this.free.length >= this.maxFree) { this.all.delete(m); m.material.dispose(); return; }
    this.free.push(m);
  }
  /** Fade materials alive (in use + idle). */
  get size(): number { return this.all.size; }

  private create(): FadeMaterial {
    const m = createFadeMaterial(this.base);
    this.all.add(m);
    return m;
  }
  dispose(): void {
    for (const m of this.all) m.material.dispose();
    this.all.clear(); this.free.length = 0;
  }
}
