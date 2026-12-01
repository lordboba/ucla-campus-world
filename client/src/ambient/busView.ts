// Rendering of the ambient buses: one InstancedMesh for the bodies (vertex colours; windows,
// headlights and tail lights glow at night through a per-vertex glow weight) and one additive
// InstancedMesh for the headlight pools on the road. Original shuttle design.

import * as THREE from 'three';
import { busAlong, busPhase, routePose, type BusPose, type BusRoute } from './busTraffic.ts';
import { GeoAcc } from './geoUtil.ts';
import { angleDelta } from './rng.ts';

export const BUS_LENGTH = 10.6;

export function buildBusGeometry(): THREE.BufferGeometry {
  const a = new GeoAcc(), box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
  const WHITE = 0xf4f5f2, BLUE = 0x2f6ea5, GOLD = 0xf2c230, GLASS = 0x26323f, TYRE = 0x18181a, L = BUS_LENGTH, W = 2.55;
  a.add(box(W, 1.0, L), 0, 0.95, 0, BLUE);                          // lower body
  a.add(box(W + 0.02, 0.12, L + 0.02), 0, 1.5, 0, GOLD);            // stripe
  a.add(box(W, 1.45, L), 0, 2.28, 0, WHITE);                        // upper body
  a.add(box(W - 0.3, 0.14, L - 0.8), 0, 3.07, 0, 0xd9dbd6);         // roof unit
  a.add(box(W + 0.03, 0.8, L - 1.6), 0, 2.25, 0.2, GLASS, 0.35);    // side windows (lit inside at night)
  a.add(box(W - 0.2, 1.05, 0.06), 0, 2.15, -L / 2 - 0.01, GLASS, 0.2);   // windscreen
  a.add(box(1.5, 0.26, 0.07), 0, 2.84, -L / 2 - 0.02, 0xffb52e, 1);      // destination sign
  a.add(box(W - 0.4, 0.7, 0.06), 0, 2.3, L / 2 + 0.01, GLASS, 0.2);      // rear window
  for (const s of [-1, 1]) {
    a.add(box(0.34, 0.2, 0.08), s * 0.9, 0.95, -L / 2 - 0.02, 0xfff3c4, 2.2);  // headlights
    a.add(box(0.3, 0.16, 0.08), s * 0.95, 1.05, L / 2 + 0.02, 0xd22a1e, 1.2);  // tail lights
    for (const z of [-L / 2 + 2.1, L / 2 - 2.6]) {
      a.add(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 10), s * (W / 2 - 0.12), 0.5, z, TYRE, 0, [1, 1, 1], [0, 0, Math.PI / 2]);
    }
  }
  return a.build('aGlow');
}

function buildBeamGeometry(): THREE.BufferGeometry {
  // a trapezoid on the road in front of the bus, bright at the bumper and fading out
  const L = BUS_LENGTH / 2, g = new THREE.BufferGeometry();
  const pos = [-1.1, 0.12, -L, 1.1, 0.12, -L, 3.4, 0.12, -L - 13, -1.1, 0.12, -L, 3.4, 0.12, -L - 13, -3.4, 0.12, -L - 13];
  const col = [1, 0.93, 0.7, 1, 0.93, 0.7, 0, 0, 0, 1, 0.93, 0.7, 0, 0, 0, 0, 0, 0];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1);

export class BusView {
  readonly group = new THREE.Group();
  /** World poses of the buses after the last sync (x, z, yaw, atStop). */
  readonly poses: BusPose[] = [];
  private readonly body: THREE.InstancedMesh; private readonly beams: THREE.InstancedMesh;
  private readonly geo: THREE.BufferGeometry; private readonly beamGeo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshStandardMaterial; private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly night = { value: 0 };
  private readonly yaw: Float32Array;
  private first = true;

  constructor(readonly count: number) {
    this.geo = buildBusGeometry(); this.beamGeo = buildBeamGeometry();
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    this.mat.onBeforeCompile = (sh) => {
      sh.uniforms.uAmbNight = this.night;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aGlow; varying float vAmbGlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vAmbGlow = aGlow;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAmbGlow; uniform float uAmbNight;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vAmbGlow < 0.5 ? vec3(1.0, 0.84, 0.56) * 2.2 * vAmbGlow * uAmbNight : vColor.rgb * vAmbGlow * (0.15 + uAmbNight);');
    };
    this.mat.customProgramCacheKey = () => 'ambient-bus';
    this.beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0, fog: false });
    const n = Math.max(1, count);
    this.body = new THREE.InstancedMesh(this.geo, this.mat, n); this.beams = new THREE.InstancedMesh(this.beamGeo, this.beamMat, n);
    this.body.count = this.beams.count = count;
    this.body.frustumCulled = this.beams.frustumCulled = false;
    this.body.name = 'ambient-buses'; this.beams.name = 'ambient-bus-beams'; this.beams.renderOrder = 3;
    this.group.add(this.body, this.beams); this.group.name = 'ambient-bus-group';
    this.yaw = new Float32Array(n);
    for (let i = 0; i < count; i++) this.poses.push({ x: 0, z: 0, yaw: 0, atStop: -1, moving: 0, s: 0 });
  }

  sync(route: BusRoute, tSec: number, dt: number, night: number, groundAt: (x: number, z: number) => number): void {
    this.night.value = night;
    this.beamMat.opacity = night * 0.55; this.beams.visible = night > 0.05;
    for (let k = 0; k < this.count; k++) {
      const p = this.poses[k];
      busAlong(route, busPhase(route, k, this.count, tSec), p);
      routePose(route, p.s, 2.2, p);
      this.yaw[k] = this.first ? p.yaw : this.yaw[k] + angleDelta(this.yaw[k], p.yaw) * Math.min(1, dt * 2.5);
      const yaw = this.yaw[k], fx = -Math.sin(yaw), fz = -Math.cos(yaw), h = BUS_LENGTH * 0.4;
      const yf = groundAt(p.x + fx * h, p.z + fz * h), yb = groundAt(p.x - fx * h, p.z - fz * h);
      E.set(Math.atan2(yf - yb, h * 2), yaw, 0);
      M.compose(P.set(p.x, (yf + yb) * 0.5, p.z), Q.setFromEuler(E), S);
      this.body.setMatrixAt(k, M); this.beams.setMatrixAt(k, M);
    }
    this.first = false;
    this.body.instanceMatrix.needsUpdate = true; this.beams.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent(); this.geo.dispose(); this.beamGeo.dispose(); this.mat.dispose(); this.beamMat.dispose();
    this.body.dispose(); this.beams.dispose();
  }
}
