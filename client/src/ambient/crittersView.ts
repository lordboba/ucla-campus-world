// Rendering of squirrels (one InstancedMesh) and birds (one InstancedMesh with a wing-flap in the
// vertex shader). Matrices are composed on the CPU from the pure sims with shared scratch objects.

import * as THREE from 'three';
import { birdAt, type BirdSim } from './birds.ts';
import { GeoAcc } from './geoUtil.ts';
import type { SquirrelSim } from './squirrels.ts';

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), P = new THREE.Vector3(), S = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/** Original stylised squirrel (~0.3 m body, big upright tail), origin at the feet, facing -z. */
export function buildSquirrelGeometry(): THREE.BufferGeometry {
  const a = new GeoAcc(), ball = (): THREE.BufferGeometry => new THREE.SphereGeometry(1, 7, 5);
  const FUR = 0x8c6a48, BELLY = 0xd49a5c, TAIL = 0xa37a50, TIP = 0xd9b98c, DARK = 0x1c1612;
  a.add(ball(), 0, 0.11, 0.02, FUR, 0, [0.075, 0.085, 0.15]);                 // body
  a.add(ball(), 0, 0.085, -0.02, BELLY, 0, [0.06, 0.06, 0.1]);                // belly
  a.add(ball(), 0, 0.17, -0.15, FUR, 0, [0.055, 0.055, 0.07]);                // head
  a.add(ball(), 0, 0.16, -0.215, DARK, 0, [0.014, 0.014, 0.014]);             // nose
  a.add(new THREE.ConeGeometry(0.02, 0.05, 4), -0.035, 0.235, -0.13, FUR);    // ears
  a.add(new THREE.ConeGeometry(0.02, 0.05, 4), 0.035, 0.235, -0.13, FUR);
  a.add(ball(), 0, 0.16, 0.19, TAIL, 0, [0.05, 0.07, 0.06]);                  // tail: an S curling up and forward
  a.add(ball(), 0, 0.27, 0.22, TAIL, 0, [0.06, 0.08, 0.06]);
  a.add(ball(), 0, 0.37, 0.18, TIP, 0, [0.055, 0.06, 0.055]);
  for (const s of [-1, 1]) {
    a.add(new THREE.BoxGeometry(0.03, 0.06, 0.05), s * 0.05, 0.03, 0.08, FUR);  // haunches / paws
    a.add(new THREE.BoxGeometry(0.025, 0.05, 0.03), s * 0.04, 0.025, -0.09, FUR);
  }
  return a.build();
}

export class SquirrelsView {
  readonly mesh: THREE.InstancedMesh;
  private readonly geo: THREE.BufferGeometry; private readonly mat: THREE.MeshStandardMaterial;
  constructor(capacity: number, scale = 1.5) {
    this.geo = buildSquirrelGeometry(); this.geo.scale(scale, scale, scale);
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, Math.max(1, capacity));
    this.mesh.frustumCulled = false; this.mesh.name = 'ambient-squirrels'; this.mesh.count = capacity;
    for (let i = 0; i < capacity; i++) this.mesh.setMatrixAt(i, ZERO);
  }
  sync(sim: SquirrelSim, groundAt: (x: number, z: number) => number): void {
    const n = sim.pool.length;
    for (let i = 0; i < n; i++) {
      const q = sim.pool[i];
      if (!sim.isActive(i)) { this.mesh.setMatrixAt(i, ZERO); continue; }
      const onTrunk = q.h > 0.01, hop = onTrunk ? 0 : Math.abs(Math.sin(q.hop)) * (q.state === 'forage' || q.state === 'alert' ? 0 : 0.09);
      // alert: sit up on the haunches; on the trunk: nose up (down when descending)
      const pitch = onTrunk ? (q.state === 'descend' ? -1.45 : 1.45) : q.state === 'alert' ? 0.7 : q.state === 'forage' ? Math.sin(q.timer * 9) * 0.06 : 0;
      E.set(pitch, q.yaw, 0);
      M.compose(P.set(q.x, groundAt(q.x, q.z) + q.h + hop + (onTrunk ? 0.1 : 0), q.z), Q.setFromEuler(E), S.set(1, 1, 1));
      this.mesh.setMatrixAt(i, M);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = sim.active > 0;
  }
  dispose(): void { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}

/** A bird is three triangles: body + two wings whose tips flap in the vertex shader. */
export function buildBirdGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  //                 body (nose -z)                  left wing                        right wing
  const pos = [0, 0, -0.16, -0.045, 0, 0.14, 0.045, 0, 0.14, -0.03, 0.005, -0.06, -0.34, 0.005, 0.06, -0.03, 0.005, 0.1, 0.03, 0.005, -0.06, 0.03, 0.005, 0.1, 0.34, 0.005, 0.06];
  const wing = [0, 0, 0, 0, 1, 0, 0, 0, 1];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.computeVertexNormals();
  return g;
}

export class BirdsView {
  readonly mesh: THREE.InstancedMesh;
  private readonly geo: THREE.BufferGeometry; private readonly mat: THREE.MeshBasicMaterial;
  private readonly flap: THREE.InstancedBufferAttribute;
  private readonly pose = { x: 0, y: 0, z: 0, yaw: 0, flap: 0 };
  constructor(capacity: number, time: { value: number }, scale = 1.7) {
    this.geo = buildBirdGeometry(); this.geo.scale(scale, scale, scale);
    this.flap = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity) * 2), 2);
    this.flap.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aFlap', this.flap);
    this.mat = new THREE.MeshBasicMaterial({ color: 0x2b2d33, side: THREE.DoubleSide });
    this.mat.onBeforeCompile = (sh) => {
      sh.uniforms.uAmbTime = time;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aWing; attribute vec2 aFlap; uniform float uAmbTime;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.y += aWing * (sin(uAmbTime * (9.0 + aFlap.y * 9.0) + aFlap.x) * 0.3 * (0.12 + aFlap.y) + 0.05);');
    };
    this.mat.customProgramCacheKey = () => 'ambient-bird';
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, Math.max(1, capacity));
    this.mesh.frustumCulled = false; this.mesh.name = 'ambient-birds'; this.mesh.count = capacity;
    for (let i = 0; i < capacity; i++) { this.mesh.setMatrixAt(i, ZERO); this.flap.setXY(i, i * 1.7, 0); }
  }
  sync(sim: BirdSim): void {
    let k = 0, any = false;
    for (let f = 0; f < sim.flocks.length; f++) {
      const fl = sim.flocks[f];
      for (let b = 0; b < sim.perFlock; b++, k++) {
        if (!fl.on) { this.mesh.setMatrixAt(k, ZERO); continue; }
        const p = birdAt(fl, b, this.pose);
        E.set(0, p.yaw, fl.air > 0.05 ? -0.35 : 0);   // bank into the turn
        M.compose(P.set(p.x, p.y, p.z), Q.setFromEuler(E), S.set(1, 1, 1));
        this.mesh.setMatrixAt(k, M);
        this.flap.setY(k, p.flap);
        any = true;
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true; this.flap.needsUpdate = true;
    this.mesh.visible = any;
  }
  dispose(): void { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}
