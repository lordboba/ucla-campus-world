// Shader-driven ambient particles. All motion happens in the vertex shader; the CPU only updates
// a few uniforms (and re-picks the nearest emitters about once a second).
//  * DriftView    - leaves / jacaranda petals drifting on the wind in a box that wraps around the camera.
//  * EmitterView  - particle fountains at up to MAX_EMITTERS points: lawn sprinklers or steam wisps.
//  * GameDayView  - crowd dots + pennants in stadium stands (integrator hook).

import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import type { GameDay } from './spots.ts';
import { hash01 } from './rng.ts';

const SOFT_DOT = /* glsl */`float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;`;

// ---------------------------------------------------------------- drifting leaves / petals

const DRIFT_VS = /* glsl */`
attribute vec4 aSeed;
uniform float uTime, uDensity, uScale; uniform vec3 uCam, uDrift;
uniform vec3 uColorA, uColorB;
varying vec3 vCol; varying float vA;
void main() {
  vec3 box = vec3(72.0, 24.0, 72.0);
  float sp = 0.55 + aSeed.w * 0.9;
  vec3 p = aSeed.xyz * box + uDrift * sp;
  p.y -= uTime * (0.35 + 0.5 * aSeed.w);
  p.x += sin(uTime * 1.3 + aSeed.w * 40.0) * 0.7; p.z += cos(uTime * 1.1 + aSeed.x * 40.0) * 0.7;
  p = mod(p - uCam, box) - box * 0.5 + uCam;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float flutter = 0.55 + 0.45 * sin(uTime * (5.0 + aSeed.y * 6.0) + aSeed.z * 30.0);
  gl_PointSize = clamp(uScale * (0.07 + 0.06 * aSeed.w) * flutter / max(dist, 0.5), 1.0, 9.0);
  vec2 e = abs(p.xz - uCam.xz) / (box.xz * 0.5);
  vA = (1.0 - smoothstep(0.75, 1.0, max(e.x, e.y))) * smoothstep(0.6, 2.5, dist);
  vCol = mix(uColorA, uColorB, fract(aSeed.w * 7.31));
  if (fract(aSeed.w * 3.77) > uDensity) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const DRIFT_FS = /* glsl */`
varying vec3 vCol; varying float vA;
void main() { ${SOFT_DOT} gl_FragColor = vec4(vCol, vA * 0.9); }`;

export class DriftView {
  readonly points: THREE.Points;
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private readonly drift = new THREE.Vector3();
  constructor(readonly count: number, time: { value: number }) {
    const seed = new Float32Array(Math.max(1, count) * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = hash01(i * 2 + 77);
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, count) * 3), 3));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: DRIFT_VS, fragmentShader: DRIFT_FS, transparent: true, depthWrite: false,
      uniforms: { uTime: time, uDensity: { value: 0 }, uScale: { value: 800 }, uCam: { value: new THREE.Vector3() }, uDrift: { value: this.drift },
        uColorA: { value: new THREE.Color() }, uColorB: { value: new THREE.Color() } },
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false; this.points.name = 'ambient-drift'; this.points.renderOrder = 4;
  }
  /** windX/windZ in m/s; scale = viewport height / (2 tan(fov/2)). */
  update(dt: number, cam: THREE.Vector3, windX: number, windZ: number, density: number, colorA: number, colorB: number, scale: number): void {
    const u = this.mat.uniforms;
    this.drift.x += windX * dt * 0.6; this.drift.z += windZ * dt * 0.6;
    (u.uCam.value as THREE.Vector3).copy(cam);
    u.uDensity.value = density; u.uScale.value = scale;
    (u.uColorA.value as THREE.Color).setHex(colorA); (u.uColorB.value as THREE.Color).setHex(colorB);
    this.points.visible = this.count > 0 && density > 0.01;
  }
  dispose(): void { this.points.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- emitters (sprinklers / steam)

export const MAX_EMITTERS = 6;

const EMIT_VS = /* glsl */`
attribute vec4 aSeed;   // emitter index, r1, r2, r3
uniform float uTime, uScale, uMode, uStrength; uniform vec4 uEm[${MAX_EMITTERS}]; uniform vec3 uWind;
varying float vA;
void main() {
  vec4 em = uEm[int(aSeed.x)];
  vec3 p = em.xyz; float size; 
  if (uMode < 0.5) {
    // sprinkler: a rotating jet, ballistic droplets
    float t = fract(uTime * 0.9 + aSeed.y);
    float ang = uTime * 1.6 + aSeed.x * 2.1 + aSeed.z * 0.5;
    float v = 5.5 + aSeed.w * 2.5, fl = t * 0.95;
    vec2 dir = vec2(cos(ang), sin(ang));
    p.xz += dir * v * 0.82 * fl; p.y += 0.25 + v * 0.57 * fl - 4.9 * fl * fl;
    p.xz += uWind.xz * fl * 0.25;
    size = 0.2; vA = 0.9 * (1.0 - t * 0.5);
  } else {
    // steam: slow rising, widening puffs pushed by the wind
    float t = fract(uTime * (0.1 + 0.06 * aSeed.w) + aSeed.y);
    p.x += (aSeed.z - 0.5) * 0.7 + sin(uTime * 0.7 + aSeed.y * 20.0) * 0.5 * t; p.z += (aSeed.w - 0.5) * 0.7;
    p.y += 0.2 + t * 4.5; p.xz += uWind.xz * t * t * 1.2;
    size = 0.5 + t * 2.2; vA = sin(t * 3.14159) * 0.16;
  }
  vA *= em.w * uStrength;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uScale * size / max(-mv.z, 0.5), 1.0, 96.0);
  if (em.w < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const EMIT_FS = /* glsl */`
uniform vec3 uColor; varying float vA;
void main() { ${SOFT_DOT} gl_FragColor = vec4(uColor, vA * (1.0 - d * d)); }`;

export class EmitterView {
  readonly points: THREE.Points;
  /** Emitters currently placed near the player. */
  activeEmitters = 0;
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private readonly em: THREE.Vector4[] = [];
  private readonly cand: Float32Array;      // candidate emitter points (x, z) pairs
  private readonly bestD = new Float32Array(MAX_EMITTERS); private readonly bestI = new Int32Array(MAX_EMITTERS);
  private clock = 0;

  /** mode 'sprinkler' | 'steam'; `candidates` are all possible emitter positions in the zone. */
  constructor(mode: 'sprinkler' | 'steam', perEmitter: number, candidates: readonly XZ[], time: { value: number }) {
    const n = Math.max(1, perEmitter * MAX_EMITTERS), seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { seed[i * 4] = i % MAX_EMITTERS; seed[i * 4 + 1] = hash01(i * 3 + 1); seed[i * 4 + 2] = hash01(i * 3 + 2); seed[i * 4 + 3] = hash01(i * 3 + 3); }
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    for (let i = 0; i < MAX_EMITTERS; i++) this.em.push(new THREE.Vector4());
    this.mat = new THREE.ShaderMaterial({
      vertexShader: EMIT_VS, fragmentShader: EMIT_FS, transparent: true, depthWrite: false,
      uniforms: { uTime: time, uScale: { value: 800 }, uMode: { value: mode === 'steam' ? 1 : 0 }, uStrength: { value: 0 }, uEm: { value: this.em },
        uWind: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color(mode === 'steam' ? 0xf2f4f6 : 0xdcefff) } },
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false; this.points.name = 'ambient-' + mode; this.points.renderOrder = 4; this.points.visible = false;
    this.cand = new Float32Array(candidates.length * 2);
    candidates.forEach((c, i) => { this.cand[i * 2] = c[0]; this.cand[i * 2 + 1] = c[1]; });
  }

  update(dt: number, px: number, pz: number, strength: number, windX: number, windZ: number, scale: number, groundAt: (x: number, z: number) => number, range = 110): void {
    const u = this.mat.uniforms;
    u.uStrength.value += (strength - u.uStrength.value) * Math.min(1, dt * 0.8);
    const on = u.uStrength.value > 0.02 && this.cand.length > 0;
    this.points.visible = on && this.activeEmitters > 0;
    if (!on && strength <= 0) { this.clock = 0; return; }
    u.uScale.value = scale; (u.uWind.value as THREE.Vector3).set(windX, 0, windZ);
    this.clock -= dt;
    if (this.clock > 0) return;
    this.clock = 1;
    // nearest MAX_EMITTERS candidates within range (insertion into a tiny fixed array)
    let count = 0;
    for (let i = 0; i < this.cand.length; i += 2) {
      const d = Math.hypot(this.cand[i] - px, this.cand[i + 1] - pz);
      if (d > range) continue;
      let k: number;
      if (count < MAX_EMITTERS) k = count++; else if (d < this.bestD[MAX_EMITTERS - 1]) k = MAX_EMITTERS - 1; else continue;
      while (k > 0 && this.bestD[k - 1] > d) { this.bestD[k] = this.bestD[k - 1]; this.bestI[k] = this.bestI[k - 1]; k--; }
      this.bestD[k] = d; this.bestI[k] = i;
    }
    for (let k = 0; k < MAX_EMITTERS; k++) {
      if (k < count) { const i = this.bestI[k], x = this.cand[i], z = this.cand[i + 1]; this.em[k].set(x, groundAt(x, z), z, 1); }
      else this.em[k].w = 0;
    }
    this.activeEmitters = count;
    this.points.visible = on && count > 0;
  }
  dispose(): void { this.points.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- game day (stadium stands)

const CROWD_VS = /* glsl */`
attribute vec4 aSeed;   // phase, colour pick, size, -
uniform float uTime, uScale; uniform vec3 uColorA, uColorB;
uniform vec3 uClap; // world x, z and strength of the nearest section's response
varying vec3 vCol;
void main() {
  vec3 p = position;
  // a cheer rolls around the stands; everybody bobs a little out of sync
  float cheer = max(0.0, sin(uTime * 1.3 - aSeed.x * 6.2832));
  p.y += 0.12 * abs(sin(uTime * 3.0 + aSeed.y * 40.0)) + 0.45 * cheer * cheer * cheer;
  float response = uClap.z * (1.0 - smoothstep(12.0, 48.0, distance(p.xz, uClap.xy)));
  p.y += 0.9 * response;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uScale * (0.42 + 0.16 * aSeed.z) / max(-mv.z, 0.5), 1.5, 22.0);
  vCol = aSeed.y < 0.42 ? uColorA : aSeed.y < 0.74 ? uColorB : mix(vec3(0.92), vec3(0.25, 0.27, 0.33), fract(aSeed.y * 9.0));
  vCol *= 0.8 + 0.2 * aSeed.z;
  vCol = mix(vCol, uColorB, 0.65 * response);
}`;
const CROWD_FS = /* glsl */`
varying vec3 vCol;
void main() { ${SOFT_DOT} gl_FragColor = vec4(vCol, 1.0); }`;

export class GameDayView {
  readonly group = new THREE.Group();
  crowd = 0; pennants = 0;
  private geo: THREE.BufferGeometry | null = null; private flagGeo: THREE.BufferGeometry | null = null;
  private readonly mat: THREE.ShaderMaterial; private readonly flagMat: THREE.MeshBasicMaterial;

  constructor(private readonly budget: number, private readonly time: { value: number }) {
    this.mat = new THREE.ShaderMaterial({ vertexShader: CROWD_VS, fragmentShader: CROWD_FS,
      uniforms: { uTime: time, uScale: { value: 800 }, uColorA: { value: new THREE.Color(0x2774ae) }, uColorB: { value: new THREE.Color(0xffd100) }, uClap: { value: new THREE.Vector3() } } });
    this.flagMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.flagMat.onBeforeCompile = (sh) => {
      sh.uniforms.uAmbTime = this.time;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aWave; uniform float uAmbTime;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n float w = sin(uAmbTime * 5.0 + aWave.y + aWave.x * 3.5) * 0.22 * aWave.x; transformed.x += w; transformed.z += w * 0.6; transformed.y += w * 0.25;');
    };
    this.flagMat.customProgramCacheKey = () => 'ambient-pennant';
    this.group.name = 'ambient-gameday'; this.group.visible = false;
  }

  /** Build (or clear, with null) the crowd + pennants. Allocates; called from a quest hook, never per frame. */
  set(day: GameDay | null): void {
    this.group.clear();
    this.geo?.dispose(); this.flagGeo?.dispose(); this.geo = this.flagGeo = null;
    this.crowd = this.pennants = 0;
    this.group.visible = false;
    if (!day || !day.stands.length) return;
    if (day.colors) { (this.mat.uniforms.uColorA.value as THREE.Color).setHex(day.colors[0]); (this.mat.uniforms.uColorB.value as THREE.Color).setHex(day.colors[1]); }
    const fill = day.fill ?? 0.8;
    let area = 0;
    for (const s of day.stands) area += Math.abs(s.a1 - s.a0) * (s.rx + s.rz) * 0.5 * s.depth;
    const n = Math.min(this.budget, Math.floor((area / 0.9) * fill));
    const pos = new Float32Array(n * 3), seed = new Float32Array(n * 4);
    let k = 0;
    for (const s of day.stands) {
      const share = (Math.abs(s.a1 - s.a0) * (s.rx + s.rz) * 0.5 * s.depth) / area, m = Math.min(n - k, Math.round(n * share));
      const rows = Math.max(1, Math.round(s.depth / 0.9));
      for (let i = 0; i < m; i++, k++) {
        const u = hash01(k * 5 + 1), row = Math.floor(hash01(k * 5 + 2) * rows), t = (row + 0.5) / rows, a = s.a0 + (s.a1 - s.a0) * u;
        const ex = Math.cos(a) * (s.rx + s.depth * t), ez = Math.sin(a) * (s.rz + s.depth * t), cy = Math.cos(s.yaw ?? 0), sy = Math.sin(s.yaw ?? 0);
        pos[k * 3] = s.cx + ex * cy - ez * sy; pos[k * 3 + 2] = s.cz + ex * sy + ez * cy;
        const real = day.heightAt?.(pos[k * 3]!, pos[k * 3 + 2]!);
        pos[k * 3 + 1] = (real !== undefined && Number.isFinite(real) ? real : s.y0 + s.rise * t) + 0.9;
        seed[k * 4] = a / 6.2832; seed[k * 4 + 1] = hash01(k * 5 + 3); seed[k * 4 + 2] = hash01(k * 5 + 4);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const pts = new THREE.Points(this.geo, this.mat); pts.frustumCulled = false; pts.name = 'ambient-crowd';
    this.crowd = k; this.geo.setDrawRange(0, k);
    // pennants on poles along the top rim: pole quad + triangular flag, alternating the two colours
    const P: number[] = [], C: number[] = [], W: number[] = [], ca = new THREE.Color(day.colors?.[0] ?? 0x2774ae), cb = new THREE.Color(day.colors?.[1] ?? 0xffd100), pole = new THREE.Color(0xd8d8d8);
    let flags = 0;
    for (const s of day.stands) {
      const arc = Math.abs(s.a1 - s.a0) * (s.rx + s.rz + 2 * s.depth) * 0.5, count = Math.max(2, Math.round(arc / (day.pennantSpacing ?? 9)));
      for (let i = 0; i < count; i++, flags++) {
        const a = s.a0 + (s.a1 - s.a0) * ((i + 0.5) / count), cy = Math.cos(s.yaw ?? 0), sy = Math.sin(s.yaw ?? 0);
        const ex = Math.cos(a) * (s.rx + s.depth + 0.6), ez = Math.sin(a) * (s.rz + s.depth + 0.6), x = s.cx + ex * cy - ez * sy, z = s.cz + ex * sy + ez * cy;
        const y = s.y0 + s.rise, top = y + 5, tx = -Math.sin(a) * cy - Math.cos(a) * sy, tz = -Math.sin(a) * sy + Math.cos(a) * cy, c = flags % 2 ? cb : ca, ph = flags * 1.3;
        const quad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, col: THREE.Color, w0: number, w1: number, w2: number): void => {
          P.push(ax, ay, az, bx, by, bz, cx, cy, cz); for (let q = 0; q < 3; q++) C.push(col.r, col.g, col.b); W.push(w0, ph, w1, ph, w2, ph);
        };
        quad(x - tx * 0.05, y, z - tz * 0.05, x + tx * 0.05, y, z + tz * 0.05, x, top, z, pole, 0, 0, 0);
        quad(x, top, z, x, top - 1.3, z, x + tx * 2.6, top - 0.65, z + tz * 2.6, c, 0, 0, 1);
      }
    }
    this.flagGeo = new THREE.BufferGeometry();
    this.flagGeo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); this.flagGeo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    this.flagGeo.setAttribute('aWave', new THREE.Float32BufferAttribute(W, 2));
    const fm = new THREE.Mesh(this.flagGeo, this.flagMat); fm.frustumCulled = false; fm.name = 'ambient-pennants';
    this.pennants = flags;
    this.group.add(pts, fm); this.group.visible = true;
  }
  setScale(scale: number): void { this.mat.uniforms.uScale.value = scale; }
  setClap(x: number, z: number, strength: number): void { (this.mat.uniforms.uClap.value as THREE.Vector3).set(x, z, strength); }
  dispose(): void { this.set(null); this.group.removeFromParent(); this.mat.dispose(); this.flagMat.dispose(); }
}
