// Small three.js helpers shared by the presenters: pooled particles, camera shake, camera placement in a
// group's local frame, resource tracking. No per-frame allocations.
import * as THREE from 'three';

/** Tracks geometries / materials / textures so a presenter can free everything it made with one call. */
export class Disposer {
  private readonly items: { dispose(): void }[] = [];
  add<T extends { dispose(): void }>(x: T): T { this.items.push(x); return x; }
  dispose(): void { for (const i of this.items) i.dispose(); this.items.length = 0; }
}

const _c = new THREE.Color();

/** A fixed pool of point sprites for bursts (confetti, dust, sparks). */
export class Particles {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly max: number;
  private cursor = 0;
  private alive = 0;
  gravity = 9.81;

  constructor(disposer: Disposer, max = 160, size = 0.14) {
    this.max = max;
    this.pos = new Float32Array(max * 3).fill(-9999);
    this.col = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    const geo = disposer.add(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);    // never culled, never recomputed
    const mat = disposer.add(new THREE.PointsMaterial({ size, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }));
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  /** `seed` makes the spread deterministic without Math.random (keeps replays / screenshots stable). */
  burst(x: number, y: number, z: number, color: number, count: number, speed: number, up = 1, seed = 1): void {
    _c.setHex(color);
    let s = (seed * 2654435761) >>> 0;
    const rnd = (): number => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let n = 0; n < count; n++) {
      const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
      const a = rnd() * Math.PI * 2, e = rnd() * Math.PI - Math.PI / 2, v = speed * (0.4 + rnd() * 0.6);
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
      this.vel[i * 3] = Math.cos(a) * Math.cos(e) * v; this.vel[i * 3 + 1] = Math.abs(Math.sin(e)) * v * up + v * 0.3 * up; this.vel[i * 3 + 2] = Math.sin(a) * Math.cos(e) * v;
      const k = 0.75 + rnd() * 0.25;
      this.col[i * 3] = _c.r * k; this.col[i * 3 + 1] = _c.g * k; this.col[i * 3 + 2] = _c.b * k;
      this.life[i] = 0.7 + rnd() * 0.7;
    }
    this.alive = Math.min(this.max, this.alive + count);
    (this.points.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dt: number): void {
    if (this.alive === 0) return;
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i]! -= dt;
      if (this.life[i]! <= 0) { this.pos[i * 3 + 1] = -9999; continue; }
      alive++;
      this.vel[i * 3 + 1]! -= this.gravity * dt;
      this.pos[i * 3]! += this.vel[i * 3]! * dt; this.pos[i * 3 + 1]! += this.vel[i * 3 + 1]! * dt; this.pos[i * 3 + 2]! += this.vel[i * 3 + 2]! * dt;
    }
    this.alive = alive;
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Trauma-style camera shake: add() on impacts, apply() after the camera has been placed each frame. */
export class Shaker {
  private trauma = 0;
  private t = 0;
  add(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }
  apply(camera: THREE.Camera, dt: number): void {
    if (this.trauma <= 0) return;
    this.t += dt;
    const k = this.trauma * this.trauma * 0.35;
    camera.position.x += Math.sin(this.t * 71.3) * k;
    camera.position.y += Math.sin(this.t * 93.7 + 1.3) * k;
    camera.rotation.z += Math.sin(this.t * 57.1 + 2.1) * k * 0.04;
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
  }
}

const _p = new THREE.Vector3(), _l = new THREE.Vector3();
/** Places the camera at a position / look-at target given in `group`'s local frame. */
export function setCameraLocal(camera: THREE.PerspectiveCamera, group: THREE.Object3D, px: number, py: number, pz: number, lx: number, ly: number, lz: number): void {
  group.updateWorldMatrix(true, false);
  _p.set(px, py, pz).applyMatrix4(group.matrixWorld);
  _l.set(lx, ly, lz).applyMatrix4(group.matrixWorld);
  camera.position.copy(_p);
  camera.up.set(0, 1, 0);
  camera.lookAt(_l);
}

const _s = new THREE.Vector3();
/** Projects a point in `group`'s local frame to HUD fractions (x right, y down). Returns false when behind the camera. */
export function toScreen(camera: THREE.PerspectiveCamera, group: THREE.Object3D, x: number, y: number, z: number, out: { x: number; y: number }): boolean {
  _s.set(x, y, z).applyMatrix4(group.matrixWorld).project(camera);
  out.x = _s.x * 0.5 + 0.5; out.y = -_s.y * 0.5 + 0.5;
  return _s.z < 1;
}

/** Wider field of view on portrait screens so the play area stays in frame. */
export function fitFov(camera: THREE.PerspectiveCamera, landscapeFov: number): void {
  const fov = camera.aspect >= 1 ? landscapeFov : Math.min(100, (2 * Math.atan(Math.tan((landscapeFov * Math.PI) / 360) / Math.max(0.45, camera.aspect)) * 180) / Math.PI * 0.82);
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
}

/** A polyline with a fixed vertex budget that can be rewritten every frame (aim arcs, ball trails, ghost lines). */
export class DynamicLine {
  readonly line: THREE.Line;
  readonly positions: Float32Array;
  private readonly attr: THREE.BufferAttribute;
  constructor(disposer: Disposer, maxPoints: number, color: number, opacity = 1) {
    this.positions = new Float32Array(maxPoints * 3);
    const geo = disposer.add(new THREE.BufferGeometry());
    this.attr = new THREE.BufferAttribute(this.positions, 3);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.attr);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = disposer.add(new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    this.line = new THREE.Line(geo, mat);
    this.line.frustumCulled = false;
    geo.setDrawRange(0, 0);
  }
  /** Call after writing `count` points into `positions`. */
  commit(count: number): void {
    this.line.geometry.setDrawRange(0, count);
    this.attr.needsUpdate = true;
  }
  set opacity(v: number) { (this.line.material as THREE.Material).opacity = v; }
}

/** Reads xyz triple `i` (fractional) from a sampled path into `out` with linear interpolation. */
export function samplePath(path: Float32Array, i: number, out: THREE.Vector3): THREE.Vector3 {
  const n = path.length / 3;
  if (n === 0) return out.set(0, 0, 0);
  const f = Math.max(0, Math.min(n - 1, i));
  const a = Math.floor(f), b = Math.min(n - 1, a + 1), k = f - a;
  return out.set(path[a * 3]! + (path[b * 3]! - path[a * 3]!) * k, path[a * 3 + 1]! + (path[b * 3 + 1]! - path[a * 3 + 1]!) * k, path[a * 3 + 2]! + (path[b * 3 + 2]! - path[a * 3 + 2]!) * k);
}
