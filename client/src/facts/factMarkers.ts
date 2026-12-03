// FactMarkers: the in-world plaques. Rendering only — all rules live in markerModel.ts (FactField).
//
// Two draw calls for every marker of a zone:
//   1. one InstancedMesh: bronze plaque on an iron post (merged geometry, vertex colours, one material);
//   2. one instanced "glow" mesh: per marker a flat ground ring and a camera-facing halo, drawn by a tiny
//      premultiplied-additive shader. Undiscovered = pulsing gold ring + twinkling sparkle; fully discovered =
//      dim blue ring + check mark. A short burst plays at the moment of discovery. Distance fade in the shader.
// Only the nearest `budget.maxVisible` markers inside the fade distance are uploaded (phone: 24); the set is
// re-selected when the player has moved ~1.5 m or the almanac changed. update() allocates nothing.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Fact, ZoneId } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Almanac } from './almanac.ts';
import type { FactIndex } from './factIndex.ts';
import {
  FactField, MARKER_BUDGET, selectVisible,
  type FactFieldOptions, type FactInteractable, type MarkerBudget, type PlaqueInfo, type ShowResult,
} from './markerModel.ts';

export interface FactMarkersOptions extends FactFieldOptions {
  index: FactIndex;
  zone: ZoneId;
  almanac: Almanac;
  quality?: QualityPreset;
  /** Newly discovered facts (proximity or interaction). The array is only valid during the call. */
  onDiscover?: (facts: readonly Fact[]) => void;
  /** The player used a plaque: show this fact (new or a re-read). */
  onShow?: (result: ShowResult) => void;
}

function tinted(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * The plaque model (about 1.5 m tall, origin at the ground, reading face towards -z at yaw 0):
 * stone foot, iron post, slanted bronze plaque with a raised rim and three engraved "text" bars.
 * Caller owns (and disposes) the returned geometry.
 */
export function createPlaqueGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const foot = tinted(new THREE.CylinderGeometry(0.2, 0.24, 0.08, 10), 0x8d8a82);
  foot.translate(0, 0.04, 0);
  parts.push(foot);
  const post = tinted(new THREE.CylinderGeometry(0.05, 0.065, 1.0, 8), 0x4a3a2c);
  post.translate(0, 0.08 + 0.5, 0);
  parts.push(post);

  // plaque assembled upright in the XY plane (face towards -z), then leaned back and lifted onto the post
  const tilt = new THREE.Matrix4().makeRotationX(0.42).setPosition(0, 1.22, -0.02);
  const add = (g: THREE.BufferGeometry, hex: number, x: number, y: number, z: number): void => {
    g.translate(x, y, z);
    g.applyMatrix4(tilt);
    parts.push(tinted(g, hex));
  };
  add(new THREE.BoxGeometry(0.84, 0.6, 0.05), 0x7a5527, 0, 0, 0);              // cast rim / body (bronze on both sides)
  add(new THREE.BoxGeometry(0.76, 0.52, 0.03), 0xc9994e, 0, 0, -0.022);        // polished face
  add(new THREE.BoxGeometry(0.76, 0.52, 0.03), 0xa67c3d, 0, 0, 0.022);         // plain back
  add(new THREE.BoxGeometry(0.46, 0.07, 0.012), 0xf6dc9a, 0, 0.15, -0.04);     // title bar
  add(new THREE.BoxGeometry(0.6, 0.032, 0.012), 0x6e4a1c, 0, 0.03, -0.04);     // engraved text lines
  add(new THREE.BoxGeometry(0.6, 0.032, 0.012), 0x6e4a1c, 0, -0.05, -0.04);
  add(new THREE.BoxGeometry(0.4, 0.032, 0.012), 0x6e4a1c, -0.1, -0.13, -0.04);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('facts: could not merge plaque geometry');
  merged.computeBoundingSphere();
  return merged;
}

export function createPlaqueMaterial(): THREE.Material {
  return new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x3a2810, emissiveIntensity: 0.7 });
}

const GLOW_VS = /* glsl */ `
uniform float uTime;
uniform vec2 uFade;
attribute vec3 iPos;
attribute vec2 iSlope;  // ground slope (dy/dx, dy/dz) so the ring hugs a hillside instead of cutting into it
attribute vec4 iParams; // x: state (0 undiscovered, 1 complete), y: phase 0..1, z: time of discovery burst, w: unused
varying vec2 vUv;
varying float vLayer;
varying float vState;
varying float vFade;
varying float vPhase;
varying float vBurst;
void main() {
  vUv = position.xy;
  vLayer = position.z;
  vState = iParams.x;
  vPhase = iParams.y * 6.2831853;
  float since = uTime - iParams.z;
  vBurst = (since >= 0.0 && since < 1.4) ? since / 1.4 : -1.0;
  float pulse = 0.5 + 0.5 * sin(uTime * 2.1 + vPhase);
  vec4 mv;
  if (position.z < 0.5) {
    float r = mix(1.15, 0.85, iParams.x) * (1.0 + 0.05 * pulse * (1.0 - iParams.x));
    if (vBurst >= 0.0) r *= 1.0 + 1.6 * vBurst;
    vec2 o = position.xy * r;
    mv = modelViewMatrix * vec4(iPos + vec3(o.x, 0.06 + dot(o, iSlope), o.y), 1.0);
  } else {
    float bob = 0.05 * sin(uTime * 1.3 + vPhase);
    mv = modelViewMatrix * vec4(iPos + vec3(0.0, 2.02 + bob, 0.0), 1.0);
    float s = mix(0.46, 0.23, iParams.x);
    if (vBurst >= 0.0) s *= 1.0 + 0.9 * (1.0 - vBurst);
    mv.xy += position.xy * s;
  }
  vFade = 1.0 - smoothstep(uFade.x, uFade.y, length(mv.xyz));
  gl_Position = projectionMatrix * mv;
}`;

const GLOW_FS = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vLayer;
varying float vState;
varying float vFade;
varying float vPhase;
varying float vBurst;
float seg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
void main() {
  if (vFade <= 0.003) discard;
  float d = length(vUv);
  vec3 gold = vec3(1.0, 0.74, 0.16);
  vec3 blue = vec3(0.36, 0.64, 0.95);
  vec3 col;
  float a;    // brightness
  float body; // how much the pixel covers what is behind it (0 = purely additive)
  if (vLayer < 0.5) {
    float pulse = 0.5 + 0.5 * sin(uTime * 2.1 + vPhase);
    float ring = smoothstep(0.16, 0.02, abs(d - 0.78));
    float fill = (1.0 - smoothstep(0.0, 0.8, d)) * 0.16;
    float ripT = fract(uTime * 0.45 + vPhase * 0.159);
    float ripple = smoothstep(0.06, 0.0, abs(d - ripT * 0.8)) * (1.0 - ripT) * 0.7;
    if (vState < 0.5) { col = gold; a = ring * (0.75 + 0.35 * pulse) + fill + ripple; body = 0.7; }
    else { col = blue; a = ring * 0.5 + fill * 0.4; body = 0.3; }
    if (vBurst >= 0.0) { col = mix(vec3(1.0, 0.95, 0.7), col, vBurst); a = ring * (1.0 - vBurst) * 1.4 + fill; }
  } else {
    if (vState < 0.5) {
      float tw = 0.75 + 0.25 * sin(uTime * 3.3 + vPhase * 1.7);
      float core = smoothstep(0.34, 0.0, d);
      float rays = smoothstep(0.05, 0.0, abs(vUv.x) * abs(vUv.y) * 6.0 + d * d * 0.045) * smoothstep(1.0, 0.25, d);
      float halo = (1.0 - smoothstep(0.0, 1.0, d)) * 0.35;
      a = (core + rays * tw) + halo;
      col = mix(gold, vec3(1.0, 0.95, 0.72), clamp(core * 0.8 + rays * 0.4, 0.0, 1.0));
      body = 0.6;
    } else {
      float disc = smoothstep(0.86, 0.78, d);
      float rim = smoothstep(0.08, 0.0, abs(d - 0.8));
      float tick = min(seg(vUv, vec2(-0.38, 0.0), vec2(-0.1, -0.3)), seg(vUv, vec2(-0.1, -0.3), vec2(0.42, 0.32)));
      float check = smoothstep(0.13, 0.07, tick);
      col = mix(blue * 0.55, vec3(0.92, 0.97, 1.0), max(check, rim * 0.7));
      a = disc * 0.8 + rim * 0.2;
      body = 0.85;
    }
    if (vBurst >= 0.0) a *= 1.0 + (1.0 - vBurst);
  }
  a = clamp(a, 0.0, 1.6) * vFade;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(col * a, min(1.0, a) * body);
}`;

function createGlowGeometry(capacity: number): { geo: THREE.InstancedBufferGeometry; pos: THREE.InstancedBufferAttribute; params: THREE.InstancedBufferAttribute; slope: THREE.InstancedBufferAttribute } {
  const geo = new THREE.InstancedBufferGeometry();
  // two quads; position.z selects the layer (0 = ground ring, 1 = billboard halo)
  const verts = new Float32Array([
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
    -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7]);
  const pos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const params = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const slope = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  pos.setUsage(THREE.DynamicDrawUsage);
  params.setUsage(THREE.DynamicDrawUsage);
  slope.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', pos);
  geo.setAttribute('iParams', params);
  geo.setAttribute('iSlope', slope);
  geo.instanceCount = 0;
  return { geo, pos, params, slope };
}

export class FactMarkers {
  /** Add this to the zone's scene. Contains exactly two meshes. */
  readonly object = new THREE.Group();
  readonly field: FactField;
  /** Markers currently uploaded to the GPU. */
  visibleCount = 0;

  private budget: MarkerBudget;
  private plaques!: THREE.InstancedMesh;
  private glow!: THREE.Mesh;
  private glowGeo!: THREE.InstancedBufferGeometry;
  private glowPos!: THREE.InstancedBufferAttribute;
  private glowParams!: THREE.InstancedBufferAttribute;
  private glowSlope!: THREE.InstancedBufferAttribute;
  private readonly plaqueGeo: THREE.BufferGeometry;
  private readonly plaqueMat: THREE.Material;
  private readonly glowMat: THREE.ShaderMaterial;
  private slots!: Uint16Array;
  private scratch!: Float32Array;
  private readonly burstAt: Float32Array;
  private time = 0;
  private dirty = true;
  private lastX = Infinity;
  private lastZ = Infinity;
  private readonly unsub: () => void;
  private readonly onDiscover?: (facts: readonly Fact[]) => void;
  private readonly onShow?: (result: ShowResult) => void;
  private readonly single: Fact[] = [];
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private disposed = false;

  constructor(opts: FactMarkersOptions) {
    this.field = new FactField(opts.index, opts.zone, opts.almanac, opts);
    this.onDiscover = opts.onDiscover;
    this.onShow = opts.onShow;
    this.budget = MARKER_BUDGET[opts.quality ?? 'laptop'];
    this.object.name = `fact-markers:${opts.zone}`;
    this.burstAt = new Float32Array(this.field.markers.length).fill(-100);
    this.plaqueGeo = createPlaqueGeometry();
    this.plaqueMat = createPlaqueMaterial();
    this.glowMat = new THREE.ShaderMaterial({
      vertexShader: GLOW_VS, fragmentShader: GLOW_FS,
      uniforms: { uTime: { value: 0 }, uFade: { value: new THREE.Vector2(this.budget.fadeStart, this.budget.fadeEnd) } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.build();
    // any almanac change (discovery here, import, reset, another tab's merge) refreshes marker states
    this.unsub = opts.almanac.onChange(() => { this.dirty = true; });
  }

  private build(): void {
    const cap = Math.max(1, Math.min(this.budget.maxVisible, this.field.markers.length));
    this.slots = new Uint16Array(cap);
    this.scratch = new Float32Array(cap);
    this.plaques = new THREE.InstancedMesh(this.plaqueGeo, this.plaqueMat, cap);
    this.plaques.name = 'fact-plaques';
    this.plaques.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.plaques.frustumCulled = false; // instances move between slots; ≤ 160 tiny meshes
    this.plaques.count = 0; this.plaques.visible = false;
    this.plaques.castShadow = false;
    const g = createGlowGeometry(cap);
    this.glowGeo = g.geo; this.glowPos = g.pos; this.glowParams = g.params; this.glowSlope = g.slope;
    this.glow = new THREE.Mesh(this.glowGeo, this.glowMat);
    this.glow.name = 'fact-glow';
    this.glow.frustumCulled = false; this.glow.visible = false;
    this.glow.renderOrder = 5;
    this.object.add(this.plaques, this.glow);
    this.dirty = true;
  }

  /** Switch preset at runtime (rebuilds the two small instance buffers). */
  setQuality(q: QualityPreset): void {
    if (this.budget === MARKER_BUDGET[q]) return;
    this.budget = MARKER_BUDGET[q];
    (this.glowMat.uniforms.uFade.value as THREE.Vector2).set(this.budget.fadeStart, this.budget.fadeEnd);
    this.object.remove(this.plaques, this.glow);
    this.plaques.dispose();
    this.glowGeo.dispose();
    this.build();
  }

  /**
   * Per frame: advances the glow animation, runs proximity discovery for the player at (x, z) and
   * refreshes the visible set when needed. Pass `discover = false` while the player should not collect
   * (cut-scenes, bus rides).
   */
  update(dt: number, x: number, z: number, discover = true): void {
    if (this.disposed) return;
    if (dt > 0 && dt < 1e6) this.time += Math.min(dt, 1); // NaN / negative / absurd frame times never poison the clock
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    this.glowMat.uniforms.uTime.value = this.time;
    if (discover) {
      const found = this.field.update(x, z);
      if (found.length) {
        for (let i = 0; i < found.length; i++) this.markBurst(found[i].placeId);
        this.dirty = true;
        this.onDiscover?.(found);
      }
    }
    const dx = x - this.lastX, dz = z - this.lastZ;
    if (this.dirty || dx * dx + dz * dz > 2.25) this.reselect(x, z);
  }

  private markBurst(placeId: string): void {
    const m = this.field.marker(placeId);
    if (m) this.burstAt[m.index] = this.time;
  }

  private reselect(x: number, z: number): void {
    this.dirty = false;
    this.lastX = x; this.lastZ = z;
    const ms = this.field.markers;
    const n = selectVisible(ms, x, z, this.slots.length, this.budget.fadeEnd + 4, this.slots, this.scratch);
    const pos = this.glowPos.array as Float32Array, par = this.glowParams.array as Float32Array;
    const slo = this.glowSlope.array as Float32Array;
    for (let s = 0; s < n; s++) {
      const m = ms[this.slots[s]];
      this.q.setFromAxisAngle(this.up, m.yaw);
      this.m4.compose(this.v.set(m.x, m.y, m.z), this.q, this.one);
      this.plaques.setMatrixAt(s, this.m4);
      pos[s * 3] = m.x; pos[s * 3 + 1] = m.y; pos[s * 3 + 2] = m.z;
      slo[s * 2] = m.sx; slo[s * 2 + 1] = m.sz;
      par[s * 4] = this.field.state(m.index); par[s * 4 + 1] = m.phase; par[s * 4 + 2] = this.burstAt[m.index]; par[s * 4 + 3] = 0;
    }
    this.plaques.count = n;
    this.plaques.visible = this.glow.visible = n > 0; // (a zero-instance draw still costs the renderer its work)
    this.plaques.instanceMatrix.needsUpdate = true;
    this.glowGeo.instanceCount = n;
    this.glowPos.needsUpdate = true;
    this.glowParams.needsUpdate = true;
    this.glowSlope.needsUpdate = true;
    this.visibleCount = n;
  }

  /**
   * The player pressed "use" on a plaque. Accepts a place id or an interactable id ("fact:<placeId>").
   * Cycles through the place's facts; calls onDiscover (when new) and onShow.
   */
  interact(id: string): ShowResult | null {
    const placeId = id.startsWith('fact:') ? id.slice(5) : id;
    const r = this.field.interact(placeId);
    if (!r) return null;
    if (r.isNew) {
      this.markBurst(placeId);
      this.dirty = true;
      this.single.length = 0;
      this.single.push(r.fact);
      this.onDiscover?.(this.single);
    }
    this.onShow?.(r);
    return r;
  }

  /** `{ id: 'fact:<placeId>', kind: 'fact', x, z, radius, prompt, owner, data }` for game.interactions.add(). */
  interactables(owner: string): FactInteractable[] { return this.field.interactables(owner); }
  /** Fresh descriptor for one place (the prompt changes as facts are found). */
  interactable(placeId: string, owner: string): FactInteractable | null { return this.field.interactable(placeId, owner); }
  /** Places + facts attached to a building / dorm / classroom id, for plaques inside interiors. */
  plaquesFor(refId: string): PlaqueInfo[] { return this.field.plaquesFor(refId); }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsub();
    this.object.remove(this.plaques, this.glow);
    this.object.removeFromParent();
    this.plaques.dispose();
    this.glowGeo.dispose();
    this.plaqueGeo.dispose();
    this.plaqueMat.dispose();
    this.glowMat.dispose();
  }
}
