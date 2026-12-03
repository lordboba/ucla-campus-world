// Rendering of the NPC students: ONE instanced draw for every figure (torso, head, hair, legs with
// knees, arms, backpack, umbrella all in one merged geometry animated in the vertex shader from a
// per-instance stride phase) + ONE instanced draw of blob shadows. No per-frame allocations.

import * as THREE from 'three';
import { hash01 } from './rng.ts';
import { PANTS_COLORS, S_FREE, SHIRT_COLORS, SKIN_TONES, type StudentSim } from './students.ts';

// ---------------------------------------------------------------- merged figure geometry

interface Acc { pos: number[]; nor: number[]; col: number[]; mat: number[]; rig: number[]; }

const M_FIXED = 0, M_SHIRT = 1, M_PANTS = 2, M_SKIN = 3, M_UMBRELLA = 4, M_PACK = 5;
const P_BODY = 0, P_LEG_L = 1, P_LEG_R = 2, P_ARM_L = 3, P_ARM_R = 4;

function add(acc: Acc, geo: THREE.BufferGeometry, m: THREE.Matrix4, color: number, mat: number, part: number, lower = 0): void {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.applyMatrix4(m);
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), c = new THREE.Color(color);
  for (let i = 0; i < p.count; i++) {
    acc.pos.push(p.getX(i), p.getY(i), p.getZ(i)); acc.nor.push(n.getX(i), n.getY(i), n.getZ(i));
    acc.col.push(c.r, c.g, c.b); acc.mat.push(mat); acc.rig.push(part, lower);
  }
  if (g !== geo) g.dispose();
  geo.dispose();
}

const T = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));

/** Low-poly person (~1.72 m, origin at the feet, facing -z). `detail` 0 = phone (boxes only). */
export function buildFigureGeometry(detail: 0 | 1 = 1): THREE.BufferGeometry {
  const a: Acc = { pos: [], nor: [], col: [], mat: [], rig: [] };
  const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
  const ball = (r: number): THREE.BufferGeometry => (detail ? new THREE.SphereGeometry(r, 8, 6) : new THREE.BoxGeometry(r * 1.7, r * 1.7, r * 1.7));
  // torso + hips
  add(a, box(0.42, 0.5, 0.24), T(0, 1.2, 0), 0xffffff, M_SHIRT, P_BODY);
  add(a, box(0.38, 0.14, 0.23), T(0, 0.9, 0), 0xffffff, M_PANTS, P_BODY);
  // head, hair, neck
  add(a, ball(0.135), T(0, 1.6, 0, 1, 1.08, 1), 0xffffff, M_SKIN, P_BODY);
  add(a, ball(0.142), T(0, 1.645, 0.03, 1.02, 0.78, 1.02), 0x2b2118, M_FIXED, P_BODY);
  add(a, box(0.1, 0.08, 0.1), T(0, 1.46, 0), 0xffffff, M_SKIN, P_BODY);
  // legs: thigh (hip 0.86 -> knee 0.46), shin + shoe (lower segment)
  for (const s of [-1, 1]) {
    const part = s < 0 ? P_LEG_L : P_LEG_R;
    add(a, box(0.16, 0.42, 0.18), T(s * 0.1, 0.66, 0), 0xffffff, M_PANTS, part, 0);
    add(a, box(0.14, 0.38, 0.16), T(s * 0.1, 0.28, 0), 0xffffff, M_PANTS, part, 1);
    add(a, box(0.15, 0.1, 0.27), T(s * 0.1, 0.05, -0.04), 0xe9e6df, M_FIXED, part, 1);
  }
  // arms: sleeve + forearm/hand, pivot at the shoulder (y 1.40)
  for (const s of [-1, 1]) {
    const part = s < 0 ? P_ARM_L : P_ARM_R;
    add(a, box(0.11, 0.3, 0.12), T(s * 0.27, 1.27, 0), 0xffffff, M_SHIRT, part);
    add(a, box(0.09, 0.28, 0.1), T(s * 0.27, 0.99, 0), 0xffffff, M_SKIN, part, 1);
  }
  // backpack (on the back = +z), hidden per instance
  add(a, box(0.3, 0.38, 0.15), T(0, 1.2, 0.195), 0x3a3f4a, M_PACK, P_BODY);
  add(a, box(0.22, 0.12, 0.04), T(0, 1.12, 0.285), 0x565d6b, M_PACK, P_BODY);
  // umbrella: pole in the right hand + canopy over the head, hidden per instance
  add(a, box(0.025, 0.95, 0.025), T(0.22, 1.72, -0.22), 0x30323a, M_UMBRELLA, P_BODY, 1);
  add(a, new THREE.ConeGeometry(0.62, 0.2, detail ? 10 : 6, 1, true), T(0.12, 2.24, -0.12), 0xffffff, M_UMBRELLA, P_BODY);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(a.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(a.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(a.col, 3));
  g.setAttribute('aMat', new THREE.Float32BufferAttribute(a.mat, 1));
  g.setAttribute('aRig', new THREE.Float32BufferAttribute(a.rig, 2));
  return g;
}

const FIGURE_PARS = /* glsl */`
attribute vec4 aPos;    // x y z yaw
attribute vec4 aAnim;   // stride phase, walk 0..1, sit 0..1, wave seconds left
attribute vec2 aLook;   // scale, flags (1 backpack + 2 umbrella)
attribute vec3 aShirt; attribute vec3 aPants; attribute vec3 aSkin;
attribute float aMat; attribute vec2 aRig;
uniform float uAmbTime;
#ifdef CHEER_FANS
uniform vec3 uLeftArm;
uniform vec3 uRightArm;
#endif
vec2 ambRot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
void ambFigure(inout vec3 p, inout vec3 n) {
  float phase = aAnim.x, walk = aAnim.y, sitRaw = aAnim.z;
  float sit = max(0.0, sitRaw), fall = max(0.0, -sitRaw);
  float wv = clamp(aAnim.w * 3.0, 0.0, 1.0);
  float pack = mod(aLook.y, 2.0), umb = step(1.5, aLook.y);
  if (aMat > 4.5) p = mix(vec3(0.0, 1.2, 0.0), p, pack);
  else if (aMat > 3.5) p = mix(vec3(0.0, 1.4, 0.0), p, umb);
  float part = aRig.x;
  if (part > 0.5 && part < 2.5) {
    float sgn = part < 1.5 ? 1.0 : -1.0;
    float swing = sin(phase) * 0.62 * walk * sgn + sit * 1.5;
    float knee = -max(0.0, -cos(phase) * sgn) * 1.0 * walk - sit * 1.5;
    if (aRig.y > 0.5) { vec2 q = ambRot(vec2(p.y - 0.46, p.z), knee); p.y = q.x + 0.46; p.z = q.y; n.yz = ambRot(n.yz, knee); }
    vec2 q2 = ambRot(vec2(p.y - 0.86, p.z), swing); p.y = q2.x + 0.86; p.z = q2.y; n.yz = ambRot(n.yz, swing);
  } else if (part > 2.5) {
    #ifdef CHEER_FANS
    bool left = part < 3.5;
    vec3 angles = left ? uLeftArm : uRightArm;
    vec3 shoulder = vec3(left ? -0.27 : 0.27, 1.42, 0.0);
    if (aRig.y > 0.5) {
      p.yz = ambRot(p.yz - vec2(1.13, 0.0), angles.z) + vec2(1.13, 0.0);
      n.yz = ambRot(n.yz, angles.z);
    }
    p -= shoulder;
    p.xy = ambRot(p.xy, angles.y); n.xy = ambRot(n.xy, angles.y);
    p.yz = ambRot(p.yz, angles.x); n.yz = ambRot(n.yz, angles.x);
    p += shoulder;
    #else
    float sgn = part < 3.5 ? 1.0 : -1.0;
    float right = part > 3.5 ? 1.0 : 0.0;
    float swing = -sin(phase) * 0.5 * walk * sgn + sit * 0.4;
    swing = mix(swing, 0.95, right * umb);
    swing *= 1.0 - wv * right;
    vec2 q = ambRot(vec2(p.y - 1.4, p.z), swing); p.y = q.x + 1.4; p.z = q.y; n.yz = ambRot(n.yz, swing);
    float lift = wv * right * (2.55 + sin(uAmbTime * 11.0) * 0.35);
    vec2 r = ambRot(vec2(p.x - 0.27, p.y - 1.4), lift); p.x = r.x + 0.27; p.y = r.y + 1.4; n.xy = ambRot(n.xy, lift);
    #endif
  }
  p.y += abs(cos(phase)) * 0.035 * walk - sit * 0.4;
  if (fall > 0.001) {
    float ang = fall * 1.48;
    vec2 fq = ambRot(vec2(p.y - 0.16, p.z), -ang);
    p.y = fq.x + 0.16; p.z = fq.y;
    n.yz = ambRot(n.yz, -ang);
  }
  p *= aLook.x;
  float cy = cos(aPos.w), sy = sin(aPos.w);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy) + aPos.xyz;
  n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);
}
vec3 ambFigureColor(vec3 base) {
  if (aMat < 0.5) return base;
  if (aMat < 1.5) return aShirt;
  if (aMat < 2.5) return aPants;
  if (aMat < 3.5) return aSkin;
  if (aMat < 4.5) return base.r > 0.5 ? mix(aShirt, vec3(0.08, 0.09, 0.12), 0.45) : base;
  return base;
}
`;

/**
 * Standard material (rough, non-metallic: scene lights, the HDR sky light and fog apply) with the figure rig patched into
 * the vertex stage. Not Lambert: the lit exterior lights shaded faces through scene.environment, which Lambert ignores.
 */
export function makeFigureMaterial(time: { value: number }, cheerArms?: { left: THREE.Vector3; right: THREE.Vector3 }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  if (cheerArms) m.defines.CHEER_FANS = 1;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uAmbTime = time;
    if (cheerArms) {
      sh.uniforms.uLeftArm = { value: cheerArms.left };
      sh.uniforms.uRightArm = { value: cheerArms.right };
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + FIGURE_PARS)
      .replace('#include <color_vertex>', '#include <color_vertex>\n vColor = ambFigureColor(color);')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal; vec3 ambP = position; ambFigure(ambP, objectNormal);')
      .replace('#include <begin_vertex>', 'vec3 transformed = ambP;');
  };
  m.customProgramCacheKey = () => 'ambient-figure';
  return m;
}

const SHADOW_VS = /* glsl */`
attribute vec4 aPos; attribute vec2 aLook; varying vec2 vUv;
void main() { vUv = uv * 2.0 - 1.0;
  vec3 p = aPos.xyz + vec3(position.x, 0.05, position.z) * aLook.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`;
const SHADOW_FS = /* glsl */`
varying vec2 vUv; uniform float uOpacity;
void main() { float d = length(vUv); gl_FragColor = vec4(0.0, 0.0, 0.0, uOpacity * (1.0 - smoothstep(0.25, 1.0, d))); }`;

function palette(list: readonly number[]): Float32Array {
  const out = new Float32Array(list.length * 3), c = new THREE.Color();
  list.forEach((hex, i) => { c.setHex(hex); out[i * 3] = c.r; out[i * 3 + 1] = c.g; out[i * 3 + 2] = c.b; });
  return out;
}
const SHIRTS = palette(SHIRT_COLORS), PANTS = palette(PANTS_COLORS), SKINS = palette(SKIN_TONES);

export function instancedFigures(base: THREE.BufferGeometry, capacity: number): { geo: THREE.InstancedBufferGeometry; pos: THREE.InstancedBufferAttribute;
  anim: THREE.InstancedBufferAttribute; look: THREE.InstancedBufferAttribute; shirt: THREE.InstancedBufferAttribute; pants: THREE.InstancedBufferAttribute; skin: THREE.InstancedBufferAttribute } {
  const geo = new THREE.InstancedBufferGeometry();
  for (const k of Object.keys(base.attributes)) geo.setAttribute(k, base.attributes[k]);
  const mk = (n: number): THREE.InstancedBufferAttribute => { const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const pos = mk(4), anim = mk(4), look = mk(2), shirt = mk(3), pants = mk(3), skin = mk(3);
  geo.setAttribute('aPos', pos); geo.setAttribute('aAnim', anim); geo.setAttribute('aLook', look);
  geo.setAttribute('aShirt', shirt); geo.setAttribute('aPants', pants); geo.setAttribute('aSkin', skin);
  geo.instanceCount = 0;
  return { geo, pos, anim, look, shirt, pants, skin };
}

export class StudentsView {
  readonly group = new THREE.Group();
  /** Instances drawn last frame. */
  drawn = 0;
  private readonly base: THREE.BufferGeometry;
  private readonly inst: ReturnType<typeof instancedFigures>;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly shadowGeo: THREE.InstancedBufferGeometry;
  private readonly shadowMat: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh; private readonly shadows: THREE.Mesh;

  constructor(capacity: number, time: { value: number }, detail: 0 | 1 = 1) {
    this.base = buildFigureGeometry(detail);
    this.inst = instancedFigures(this.base, Math.max(1, capacity));
    this.mat = makeFigureMaterial(time);
    this.mesh = new THREE.Mesh(this.inst.geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.name = 'ambient-students';
    const quad = new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2);
    this.shadowGeo = new THREE.InstancedBufferGeometry();
    this.shadowGeo.setAttribute('position', quad.getAttribute('position')); this.shadowGeo.setAttribute('uv', quad.getAttribute('uv'));
    this.shadowGeo.setIndex(quad.getIndex());
    this.shadowGeo.setAttribute('aPos', this.inst.pos); this.shadowGeo.setAttribute('aLook', this.inst.look);
    this.shadowGeo.instanceCount = 0;
    this.shadowMat = new THREE.ShaderMaterial({ vertexShader: SHADOW_VS, fragmentShader: SHADOW_FS, uniforms: { uOpacity: { value: 0.32 } },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.shadows = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    this.shadows.frustumCulled = false; this.shadows.renderOrder = -4; this.shadows.name = 'ambient-student-shadows';
    this.group.add(this.shadows, this.mesh);
    this.group.name = 'ambient-students-group';
  }

  /** Copy the simulation into the instance buffers (compacted to the active walkers). */
  sync(sim: StudentSim, groundAt: (x: number, z: number) => number, shadowOpacity = 0.32): void {
    const I = this.inst, pos = I.pos.array as Float32Array, anim = I.anim.array as Float32Array, look = I.look.array as Float32Array;
    const shirt = I.shirt.array as Float32Array, pants = I.pants.array as Float32Array, skin = I.skin.array as Float32Array;
    let n = 0;
    for (let i = 0; i < sim.capacity; i++) {
      if (sim.state[i] === S_FREE) continue;
      const x = sim.x[i], z = sim.z[i];
      pos[n * 4] = x; pos[n * 4 + 1] = groundAt(x, z); pos[n * 4 + 2] = z; pos[n * 4 + 3] = sim.yaw[i];
      anim[n * 4] = sim.phase[i]; anim[n * 4 + 1] = sim.walkAmt[i]; anim[n * 4 + 2] = sim.sitAmt[i]; anim[n * 4 + 3] = sim.waveT[i];
      const f = sim.fade[i];
      look[n * 2] = sim.height[i] * f * f * (3 - 2 * f); look[n * 2 + 1] = sim.backpack[i] + 2 * sim.umbrella[i];
      const a = sim.shirt[i] * 3, b = sim.pants[i] * 3, c = sim.skin[i] * 3;
      shirt[n * 3] = SHIRTS[a]; shirt[n * 3 + 1] = SHIRTS[a + 1]; shirt[n * 3 + 2] = SHIRTS[a + 2];
      pants[n * 3] = PANTS[b]; pants[n * 3 + 1] = PANTS[b + 1]; pants[n * 3 + 2] = PANTS[b + 2];
      skin[n * 3] = SKINS[c]; skin[n * 3 + 1] = SKINS[c + 1]; skin[n * 3 + 2] = SKINS[c + 2];
      n++;
    }
    this.drawn = n;
    I.geo.instanceCount = n; this.shadowGeo.instanceCount = n;
    this.group.visible = n > 0;
    if (n > 0) { I.pos.needsUpdate = I.anim.needsUpdate = I.look.needsUpdate = I.shirt.needsUpdate = I.pants.needsUpdate = I.skin.needsUpdate = true; }
    this.shadowMat.uniforms.uOpacity.value = shadowOpacity;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.base.dispose(); this.inst.geo.dispose(); this.shadowGeo.dispose(); this.mat.dispose(); this.shadowMat.dispose();
  }
}

// ---------------------------------------------------------------- seated NPCs for interiors

export interface SeatDescriptor { x: number; y: number; z: number; /** three.js rotation.y the sitter faces (0 = north / -z). */ yaw: number; }
export interface RoomCrowd { object: THREE.Object3D; count: number; dispose(): void; }

/**
 * Static seated figures for a classroom / dining hall: one draw call, built once, no update needed.
 * `seats[i].y` is the FLOOR height at the chair (the pose puts the hips ~0.46 m above it).
 * A deterministic subset of `count` seats is filled (same seed => same seats).
 */
export function buildRoomCrowd(seats: readonly SeatDescriptor[], count: number, time: { value: number }, seed = 1): RoomCrowd {
  const n = Math.max(0, Math.min(count, seats.length));
  const base = buildFigureGeometry(1), I = instancedFigures(base, Math.max(1, n)), mat = makeFigureMaterial(time);
  // deterministic choice: order the seats by a hash and take the first n
  const order = seats.map((_, i) => i).sort((a, b) => hash01(seed * 7919 + a) - hash01(seed * 7919 + b)).slice(0, n);
  order.forEach((si, k) => {
    const s = seats[si], h = (m: number): number => hash01(seed * 31 + si * 131 + m);
    I.pos.setXYZW(k, s.x, s.y, s.z, s.yaw + (h(1) - 0.5) * 0.3);
    I.anim.setXYZW(k, 0, 0, 1, 0);
    I.look.setXY(k, 0.94 + h(2) * 0.12, 0);
    const a = Math.floor(h(3) * SHIRT_COLORS.length) * 3, b = Math.floor(h(4) * PANTS_COLORS.length) * 3, c = Math.floor(h(5) * SKIN_TONES.length) * 3;
    I.shirt.setXYZ(k, SHIRTS[a], SHIRTS[a + 1], SHIRTS[a + 2]); I.pants.setXYZ(k, PANTS[b], PANTS[b + 1], PANTS[b + 2]); I.skin.setXYZ(k, SKINS[c], SKINS[c + 1], SKINS[c + 2]);
  });
  I.geo.instanceCount = n;
  const mesh = new THREE.Mesh(I.geo, mat);
  mesh.frustumCulled = false; mesh.name = 'ambient-room-crowd'; mesh.visible = n > 0;
  return { object: mesh, count: n, dispose: () => { mesh.removeFromParent(); base.dispose(); I.geo.dispose(); mat.dispose(); } };
}
