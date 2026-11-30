// GPU rain: instanced camera-facing streaks in a box that wraps around the camera. All motion is
// in the vertex shader; the CPU only advances one offset vector per frame.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { SKY_QUALITY, rainStreakCount } from './quality.ts';
import type { SkyState } from './skyState.ts';

const BOX_X = 36, BOX_Y = 22, BOX_Z = 36;
/** Terminal velocity of rain drops, m/s (drizzle is slower). */
const FALL_MIN = 5.5, FALL_MAX = 9.5;

const VERT = /* glsl */ `
  attribute vec4 aSeed;   // xyz: position in the unit box, w: random
  uniform vec3 uCamPos;
  uniform vec3 uOffset;   // accumulated fall + wind displacement (wrapped on the CPU)
  uniform vec3 uStreak;   // streak vector (direction * length), metres
  uniform vec3 uBox;
  uniform float uWidth;
  varying float vAlpha;
  varying float vSide;
  void main() {
    float k = 1.0 + 0.25 * floor(aSeed.w * 3.0);           // three speed classes, wrap-safe
    vec3 p = aSeed.xyz * uBox + uOffset * k;
    vec3 rel = mod(p - uCamPos + 0.5 * uBox, uBox) - 0.5 * uBox;
    vec3 base = uCamPos + rel;
    vec3 streak = uStreak * (0.7 + 0.6 * fract(aSeed.w * 7.3));
    vec3 view = normalize(rel + 1e-4);
    vec3 side = normalize(cross(streak, view));
    vec3 wp = base - streak * position.y + side * position.x * uWidth;
    float dist = length(rel);
    // Fade at the box boundary and right in front of the lens.
    vec3 e = abs(rel) / (0.5 * uBox);
    float edge = 1.0 - smoothstep(0.75, 1.0, max(e.x, max(e.y, e.z)));
    vAlpha = edge * smoothstep(0.8, 3.5, dist) * (0.55 + 0.45 * fract(aSeed.w * 13.7));
    vSide = position.x;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;
  varying float vSide;
  void main() {
    float a = vAlpha * uOpacity * (1.0 - abs(vSide));
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Rain {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly preset: QualityPreset;
  private readonly offset = new THREE.Vector3();
  /** False while the player is indoors / under cover: nothing is drawn. */
  enabled = true;

  constructor(preset: QualityPreset) {
    this.preset = preset;
    const max = SKY_QUALITY[preset].rainMaxStreaks;
    this.geo = new THREE.InstancedBufferGeometry();
    // One thin quad: x in -1..1 across, y in 0..1 along the streak.
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 2, 1, 3]);
    const seeds = new Float32Array(max * 4);
    let s = 0x2f6e2b1;
    const rnd = (): number => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
    this.geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      name: 'sky-rain',
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      uniforms: {
        uCamPos: { value: new THREE.Vector3() },
        uOffset: { value: this.offset },
        uStreak: { value: new THREE.Vector3(0, 1, 0) },
        uBox: { value: new THREE.Vector3(BOX_X, BOX_Y, BOX_Z) },
        uWidth: { value: 0.012 },
        uColor: { value: new THREE.Color(0.7, 0.75, 0.8) },
        uOpacity: { value: 0.4 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.name = 'sky-rain';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 900; // after other transparent objects
    this.mesh.visible = false;
  }

  /** Streaks currently drawn (for tests / perf overlays). */
  get count(): number { return this.mesh.visible ? this.geo.instanceCount : 0; }

  update(dt: number, s: SkyState, camera: THREE.Camera): void {
    const n = this.enabled ? rainStreakCount(this.preset, s.rainIntensity) : 0;
    this.mesh.visible = n > 0;
    if (n === 0) return;
    this.geo.instanceCount = n;
    const u = this.mat.uniforms;
    const fall = FALL_MIN + (FALL_MAX - FALL_MIN) * s.rainIntensity;
    // Drops are carried by most of the wind.
    const vx = s.wind.x * 0.7, vz = s.wind.z * 0.7;
    const o = this.offset;
    o.x += vx * dt; o.y -= fall * dt; o.z += vz * dt;
    // Wrap at 4 boxes so every speed class (1, 1.25, 1.5) stays continuous.
    o.x -= Math.floor(o.x / (BOX_X * 4)) * BOX_X * 4;
    o.y -= Math.floor(o.y / (BOX_Y * 4)) * BOX_Y * 4;
    o.z -= Math.floor(o.z / (BOX_Z * 4)) * BOX_Z * 4;
    // Streak = motion blur over ~1/22 s, pointing back along the velocity (so "up" the fall).
    const blur = 0.045 + 0.02 * s.rainIntensity;
    (u.uStreak.value as THREE.Vector3).set(vx * blur, -fall * blur, vz * blur);
    u.uWidth.value = 0.009 + 0.008 * s.rainIntensity;
    (u.uCamPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
    // Streaks pick up the ambient sky colour, and flash with lightning.
    const k = 0.55 * s.ambientIntensity + 0.25 + s.lightning;
    (u.uColor.value as THREE.Color).setRGB(
      Math.min(1, s.ambientSkyColor.r * k), Math.min(1, s.ambientSkyColor.g * k), Math.min(1, s.ambientSkyColor.b * k));
    u.uOpacity.value = 0.26 + 0.24 * s.rainIntensity;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.mesh.removeFromParent();
  }
}
