// Rendering of the campus-life crowd: the ambient module's merged low-poly figure + its vertex-shader rig
// (buildFigureGeometry / makeFigureMaterial, reused as-is) in ONE instanced draw, ONE instanced draw for every
// carried prop (all prop shapes merged; the vertex shader collapses the shapes an instance does not carry) and
// ONE instanced draw of blob shadows. 3 draw calls whatever the crowd size; no per-frame allocation.

import * as THREE from 'three';
import { buildFigureGeometry, makeFigureMaterial } from '../ambient/studentsView.ts';
import { PROPS, type Npc } from './crowd.ts';

type Inst = THREE.InstancedBufferAttribute;
const mk = (geo: THREE.InstancedBufferGeometry, name: string, cap: number, n: number): Inst => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n);
  a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a;
};

// ---------------------------------------------------------------- props

interface PAcc { pos: number[]; nor: number[]; col: number[]; id: number[] }
const M = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
function put(acc: PAcc, id: number, geo: THREE.BufferGeometry, m: THREE.Matrix4, color: number): void {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.applyMatrix4(m);
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), c = new THREE.Color(color);
  for (let i = 0; i < p.count; i++) { acc.pos.push(p.getX(i), p.getY(i), p.getZ(i)); acc.nor.push(n.getX(i), n.getY(i), n.getZ(i)); acc.col.push(c.r, c.g, c.b); acc.id.push(id); }
  if (g !== geo) g.dispose();
  geo.dispose();
}
const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);

/** All prop shapes in figure space (feet at the origin, facing -z, right hand at x +0.27), tagged with their PROPS id. */
export function buildPropGeometry(): THREE.BufferGeometry {
  const a: PAcc = { pos: [], nor: [], col: [], id: [] };
  const id = (p: typeof PROPS[number]): number => PROPS.indexOf(p);
  put(a, id('box'), box(0.46, 0.34, 0.36), M(0, 1.02, -0.32), 0xb58a57);
  put(a, id('box'), box(0.47, 0.04, 0.05), M(0, 1.15, -0.32), 0xd9c7a0);                 // tape
  put(a, id('laundry'), box(0.52, 0.28, 0.38), M(0, 0.95, -0.33), 0xdedad0);
  put(a, id('laundry'), box(0.46, 0.08, 0.32), M(0, 1.11, -0.33), 0x7fb4d9);
  put(a, id('case'), box(0.11, 0.72, 0.3), M(0.34, 0.6, 0), 0x1f2430);
  put(a, id('case'), box(0.12, 0.3, 0.36), M(0.34, 0.36, 0), 0x1f2430);
  put(a, id('portfolio'), box(0.04, 0.62, 0.82), M(0.33, 0.74, 0), 0x26262a);
  put(a, id('skateboard'), box(0.22, 0.035, 0.82), M(0, -0.06, 0), 0x8b5a2b);
  put(a, id('skateboard'), box(0.2, 0.05, 0.06), M(0, -0.1, -0.28), 0xe9e6df);
  put(a, id('skateboard'), box(0.2, 0.05, 0.06), M(0, -0.1, 0.28), 0xe9e6df);
  put(a, id('scooter'), box(0.14, 0.04, 0.62), M(0, -0.06, 0), 0x39404d);
  put(a, id('scooter'), box(0.04, 0.95, 0.04), M(0, 0.4, -0.32), 0x8a8f99);
  put(a, id('scooter'), box(0.46, 0.04, 0.04), M(0, 0.88, -0.32), 0x1f2430);
  put(a, id('coffee'), new THREE.CylinderGeometry(0.045, 0.038, 0.14, 8), M(0.3, 0.98, -0.12), 0xf2efe6);
  put(a, id('cart'), box(0.72, 0.5, 1.1), M(0, 0.55, -1.05), 0x4a4f57);
  put(a, id('cart'), box(0.7, 0.05, 0.05), M(0, 0.95, -0.45), 0x1f2430);
  put(a, id('cart'), box(0.6, 0.3, 0.5), M(0, 0.95, -1.2), 0x2f6f6a);
  put(a, id('flyers'), box(0.21, 0.012, 0.28), M(0.25, 1.0, -0.25), 0xfafafa);
  put(a, id('takeout'), box(0.22, 0.08, 0.2), M(0.3, 0.86, -0.12), 0xc9b98a);
  put(a, id('camera'), box(0.035, 1.3, 0.035), M(0.18, 0.65, -0.75, 0, 0, 0.12), 0x1f2430);
  put(a, id('camera'), box(0.035, 1.3, 0.035), M(-0.18, 0.65, -0.75, 0, 0, -0.12), 0x1f2430);
  put(a, id('camera'), box(0.035, 1.3, 0.035), M(0, 0.65, -0.95, 0.15, 0, 0), 0x1f2430);
  put(a, id('camera'), box(0.22, 0.18, 0.34), M(0, 1.38, -0.78), 0x101114);
  put(a, id('camera'), new THREE.CylinderGeometry(0.07, 0.07, 0.16, 10), M(0, 1.38, -1.0, Math.PI / 2, 0, 0), 0x30323a);
  put(a, id('book'), box(0.19, 0.045, 0.26), M(0, 1.0, -0.26), 0x8e3b3b);
  put(a, id('ball'), new THREE.SphereGeometry(0.12, 10, 8), M(0, 0, 0), 0xd9782f);
  put(a, id('clipboard'), box(0.23, 0.31, 0.02), M(0.12, 1.05, -0.26, -0.6, 0, 0), 0x9a6a45);
  put(a, id('table'), box(1.8, 0.05, 0.7), M(0, 0.74, -0.85), 0xf2f2ee);
  put(a, id('table'), box(1.78, 0.6, 0.02), M(0, 0.42, -1.18), 0x2774ae);                 // table skirt
  put(a, id('table'), box(0.3, 0.012, 0.22), M(-0.4, 0.775, -0.8), 0xffd100);              // flyer stacks
  put(a, id('table'), box(0.3, 0.012, 0.22), M(0.35, 0.775, -0.85), 0xfafafa);
  for (const [, geo, m, col] of rcPlaneParts(0.32, 1.05, -0.3)) put(a, id('rcplane'), geo, m, col);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(a.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(a.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(a.col, 3));
  g.setAttribute('aPropId', new THREE.Float32BufferAttribute(a.id, 1));
  return g;
}

/** A foam-and-carbon RC aircraft (about 1.4 m span), nose towards -z, centred at (x, y, z). Also used by the flying one. */
export function rcPlaneParts(x: number, y: number, z: number): Array<[number, THREE.BufferGeometry, THREE.Matrix4, number]> {
  return [
    [0, box(0.12, 0.12, 1.0), M(x, y, z), 0xf2f2ee],                 // fuselage
    [1, box(1.4, 0.025, 0.24), M(x, y + 0.05, z - 0.08), 0xf2f2ee],  // wing
    [2, box(1.4, 0.03, 0.03), M(x, y + 0.07, z - 0.12), 0x1f2430],   // carbon spar
    [3, box(0.5, 0.02, 0.14), M(x, y + 0.03, z + 0.45), 0xf2f2ee],   // tailplane
    [4, box(0.02, 0.2, 0.14), M(x, y + 0.13, z + 0.45), 0x2f5d8a],   // fin
    [5, box(0.2, 0.02, 0.02), M(x, y, z - 0.52), 0x1f2430],          // propeller
  ];
}

const PROP_PARS = /* glsl */`
attribute vec4 aPP;   // x y z yaw
attribute vec2 aPS;   // prop id, scale (0 hides)
attribute float aPropId;
void lifeProp(inout vec3 p, inout vec3 n) {
  float keep = 1.0 - step(0.5, abs(aPropId - aPS.x));
  p *= aPS.y * keep;
  float cy = cos(aPP.w), sy = sin(aPP.w);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy) + aPP.xyz;
  n = vec3(n.x * cy + n.z * sy, n.y, -n.x * sy + n.z * cy);
}`;
function makePropMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + PROP_PARS)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal; vec3 lifeP = position; lifeProp(lifeP, objectNormal);')
      .replace('#include <begin_vertex>', 'vec3 transformed = lifeP;');
  };
  m.customProgramCacheKey = () => 'life-props';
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

// ---------------------------------------------------------------- view

const TMP = new THREE.Color();

export class LifeView {
  readonly group = new THREE.Group();
  drawn = 0; props = 0;
  /** Draw calls issued last frame (0..3). */
  drawCalls = 0;
  private readonly cap: number;
  private readonly fig: { geo: THREE.InstancedBufferGeometry; pos: Inst; anim: Inst; look: Inst; shirt: Inst; pants: Inst; skin: Inst };
  private readonly prop: { geo: THREE.InstancedBufferGeometry; pp: Inst; ps: Inst };
  private readonly figBase: THREE.BufferGeometry; private readonly propBase: THREE.BufferGeometry;
  private readonly figMat: THREE.MeshStandardMaterial; private readonly propMat: THREE.MeshStandardMaterial;
  private readonly shadowGeo: THREE.InstancedBufferGeometry; private readonly shadowMat: THREE.ShaderMaterial;
  private readonly figMesh: THREE.Mesh; private readonly propMesh: THREE.Mesh; private readonly shadowMesh: THREE.Mesh;

  constructor(cap: number, time: { value: number }, detail: 0 | 1) {
    this.cap = Math.max(1, cap);
    this.figBase = buildFigureGeometry(detail);
    const geo = new THREE.InstancedBufferGeometry();
    for (const k of Object.keys(this.figBase.attributes)) geo.setAttribute(k, this.figBase.attributes[k]);
    this.fig = { geo, pos: mk(geo, 'aPos', this.cap, 4), anim: mk(geo, 'aAnim', this.cap, 4), look: mk(geo, 'aLook', this.cap, 2),
      shirt: mk(geo, 'aShirt', this.cap, 3), pants: mk(geo, 'aPants', this.cap, 3), skin: mk(geo, 'aSkin', this.cap, 3) };
    geo.instanceCount = 0;
    this.figMat = makeFigureMaterial(time);
    this.figMesh = new THREE.Mesh(geo, this.figMat);
    this.figMesh.frustumCulled = false; this.figMesh.name = 'life-figures';

    this.propBase = buildPropGeometry();
    const pg = new THREE.InstancedBufferGeometry();
    for (const k of Object.keys(this.propBase.attributes)) pg.setAttribute(k, this.propBase.attributes[k]);
    this.prop = { geo: pg, pp: mk(pg, 'aPP', this.cap, 4), ps: mk(pg, 'aPS', this.cap, 2) };
    pg.instanceCount = 0;
    this.propMat = makePropMaterial();
    this.propMesh = new THREE.Mesh(pg, this.propMat);
    this.propMesh.frustumCulled = false; this.propMesh.name = 'life-props';

    const quad = new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2);
    this.shadowGeo = new THREE.InstancedBufferGeometry();
    this.shadowGeo.setAttribute('position', quad.getAttribute('position')); this.shadowGeo.setAttribute('uv', quad.getAttribute('uv'));
    this.shadowGeo.setIndex(quad.getIndex());
    this.shadowGeo.setAttribute('aPos', this.fig.pos); this.shadowGeo.setAttribute('aLook', this.fig.look);
    this.shadowGeo.instanceCount = 0;
    this.shadowMat = new THREE.ShaderMaterial({ vertexShader: SHADOW_VS, fragmentShader: SHADOW_FS, uniforms: { uOpacity: { value: 0.3 } },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.shadowMesh = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    this.shadowMesh.frustumCulled = false; this.shadowMesh.renderOrder = -4; this.shadowMesh.name = 'life-shadows';
    this.group.add(this.shadowMesh, this.figMesh, this.propMesh);
    this.group.name = 'campus-life';
  }

  sync(live: readonly Npc[], shadowOpacity: number): void {
    const F = this.fig, pos = F.pos.array as Float32Array, anim = F.anim.array as Float32Array, look = F.look.array as Float32Array;
    const sh = F.shirt.array as Float32Array, pa = F.pants.array as Float32Array, sk = F.skin.array as Float32Array;
    const pp = this.prop.pp.array as Float32Array, ps = this.prop.ps.array as Float32Array;
    let n = 0, m = 0;
    for (let i = 0; i < live.length && n < this.cap; i++) {
      const c = live[i];
      if (c.fade <= 0.001) continue;
      const f = c.fade, s = c.height * f * f * (3 - 2 * f);
      pos[n * 4] = c.x; pos[n * 4 + 1] = c.y; pos[n * 4 + 2] = c.z; pos[n * 4 + 3] = c.yaw;
      anim[n * 4] = c.phase; anim[n * 4 + 1] = c.walk; anim[n * 4 + 2] = c.sit; anim[n * 4 + 3] = c.wave;
      look[n * 2] = s; look[n * 2 + 1] = c.pack ? 1 : 0;
      TMP.setHex(c.shirt); sh[n * 3] = TMP.r; sh[n * 3 + 1] = TMP.g; sh[n * 3 + 2] = TMP.b;
      TMP.setHex(c.pants); pa[n * 3] = TMP.r; pa[n * 3 + 1] = TMP.g; pa[n * 3 + 2] = TMP.b;
      TMP.setHex(c.skin); sk[n * 3] = TMP.r; sk[n * 3 + 1] = TMP.g; sk[n * 3 + 2] = TMP.b;
      n++;
      if (c.prop > 0) {
        if (c.propFree) { pp[m * 4] = c.propX; pp[m * 4 + 1] = c.y + c.propY; pp[m * 4 + 2] = c.propZ; pp[m * 4 + 3] = 0; ps[m * 2 + 1] = f; }
        else {
          // carried props follow the figure (sitting lowers the hands with the body, as the rig does)
          pp[m * 4] = c.x; pp[m * 4 + 1] = c.y - 0.4 * c.sit * s; pp[m * 4 + 2] = c.z; pp[m * 4 + 3] = c.yaw; ps[m * 2 + 1] = s;
        }
        ps[m * 2] = c.prop;
        m++;
      }
    }
    this.drawn = n; this.props = m;
    F.geo.instanceCount = n; this.shadowGeo.instanceCount = n; this.prop.geo.instanceCount = m;
    this.figMesh.visible = this.shadowMesh.visible = n > 0; this.propMesh.visible = m > 0;
    if (n > 0) F.pos.needsUpdate = F.anim.needsUpdate = F.look.needsUpdate = F.shirt.needsUpdate = F.pants.needsUpdate = F.skin.needsUpdate = true;
    if (m > 0) this.prop.pp.needsUpdate = this.prop.ps.needsUpdate = true;
    this.shadowMat.uniforms.uOpacity.value = shadowOpacity;
    this.drawCalls = (n > 0 ? 2 : 0) + (m > 0 ? 1 : 0);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.figBase.dispose(); this.fig.geo.dispose(); this.figMat.dispose();
    this.propBase.dispose(); this.prop.geo.dispose(); this.propMat.dispose();
    this.shadowGeo.dispose(); this.shadowMat.dispose();
  }
}
