// Cheap game-feel effects for the traversal (three.js): landing dust puffs and wind streaks at speed.
// Two draw calls in total (one instanced mesh, one line mesh), fixed pools, no per-frame allocation.
import * as THREE from 'three';

const PUFFS = 28;
const STREAKS = 36;
const BOX = 9; // half size of the streak volume around the camera (m)

interface Puff { life: number; ttl: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; }

function puffTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)'); grad.addColorStop(0.55, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class TraversalFx {
  /** Add to the scene being rendered (re-parent on scene switch). */
  readonly group = new THREE.Group();
  private puffs: Puff[] = [];
  private puffMesh: THREE.InstancedMesh;
  private puffMat: THREE.MeshBasicMaterial;
  private puffTex: THREE.Texture;
  private streakGeo = new THREE.BufferGeometry();
  private streakMat: THREE.LineBasicMaterial;
  private streakPos = new Float32Array(STREAKS * 6);
  private seeds = new Float32Array(STREAKS * 3);
  private level = 0;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3();
  private seed = 1234567;

  constructor() {
    this.group.name = 'traversal-fx';
    this.puffTex = puffTexture();
    this.puffMat = new THREE.MeshBasicMaterial({ map: this.puffTex, color: 0xcfc6b4, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false });
    this.puffMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.puffMat, PUFFS);
    this.puffMesh.count = 0; this.puffMesh.frustumCulled = false; this.puffMesh.renderOrder = 4; this.puffMesh.name = 'dust-puffs';
    this.puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < PUFFS; i++) this.puffs.push({ life: 0, ttl: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0 });
    for (let i = 0; i < STREAKS * 3; i++) this.seeds[i] = (this.rnd() * 2 - 1) * BOX;
    this.streakGeo.setAttribute('position', new THREE.BufferAttribute(this.streakPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.streakMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const streaks = new THREE.LineSegments(this.streakGeo, this.streakMat);
    streaks.frustumCulled = false; streaks.renderOrder = 4; streaks.visible = false; streaks.name = 'wind-streaks';
    this.streaks = streaks;
    this.group.add(this.puffMesh, streaks);
  }
  private streaks: THREE.LineSegments;

  private rnd(): number { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 4294967296; }

  /** Dust at a touch-down: `strength` 0..1 (impact), (dx, dz) = horizontal travel direction (may be 0). */
  puff(x: number, y: number, z: number, strength: number, dx = 0, dz = 0): void {
    const k = strength < 0 ? 0 : strength > 1 ? 1 : strength;
    let n = 3 + Math.round(k * 7);
    for (let i = 0; i < PUFFS && n > 0; i++) {
      const p = this.puffs[i];
      if (p.life > 0) continue;
      const a = this.rnd() * Math.PI * 2, sp = 0.6 + this.rnd() * (1.2 + 2.2 * k);
      p.x = x + Math.cos(a) * 0.2; p.y = y + 0.12; p.z = z + Math.sin(a) * 0.2;
      p.vx = Math.cos(a) * sp + dx * 1.5; p.vz = Math.sin(a) * sp + dz * 1.5; p.vy = 0.35 + this.rnd() * 0.5 * (0.5 + k);
      p.ttl = p.life = 0.38 + this.rnd() * 0.3 + 0.25 * k;
      p.size = 0.45 + this.rnd() * 0.35 + 0.7 * k;
      n--;
    }
  }

  /** Number of live puffs / current streak level (tests, stats). */
  stats(): { puffs: number; streaks: number } {
    let n = 0;
    for (const p of this.puffs) if (p.life > 0) n++;
    return { puffs: n, streaks: this.level };
  }

  /**
   * Per frame. `wind` 0..1 (traversal speedFx; 0 hides the streaks), (vx, vy, vz) = player velocity.
   * Streaks hang in the air around the camera and are drawn along the motion, so they rush past.
   */
  update(dt: number, camera: THREE.Camera, wind: number, vx: number, vy: number, vz: number): void {
    // ---- puffs: camera-facing quads that swell and thin out
    let count = 0;
    this.q.copy(camera.quaternion);
    for (let i = 0; i < PUFFS; i++) {
      const p = this.puffs[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) continue;
      const f = Math.exp(-3 * dt);
      p.vx *= f; p.vz *= f;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const t = 1 - p.life / p.ttl;
      const size = p.size * (0.35 + 1.1 * t) * (t > 0.6 ? 1 - (t - 0.6) / 0.4 * 0.85 : 1);
      this.m.compose(this.v.set(p.x, p.y, p.z), this.q, this.s.set(size, size, size));
      this.puffMesh.setMatrixAt(count++, this.m);
    }
    if (count > 0 || this.puffMesh.count > 0) { this.puffMesh.count = count; this.puffMesh.instanceMatrix.needsUpdate = true; }
    this.puffMesh.visible = count > 0;

    // ---- wind streaks
    this.level += ((wind > 0.02 ? wind : 0) - this.level) * (1 - Math.exp(-6 * dt));
    const lv = this.level;
    if (lv < 0.02) { this.streaks.visible = false; this.streakMat.opacity = 0; return; }
    const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
    if (sp < 1) { this.streaks.visible = false; return; }
    this.streaks.visible = true;
    this.streakMat.opacity = 0.2 * lv;
    const ux = vx / sp, uy = vy / sp, uz = vz / sp, len = 0.4 + 1.7 * lv;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, pos = this.streakPos, seeds = this.seeds;
    const adv = sp * dt * 0.55; // they drift back slower than the player moves: reads as air, not as rain
    for (let i = 0; i < STREAKS; i++) {
      let x = seeds[i * 3] - ux * adv, y = seeds[i * 3 + 1] - uy * adv, z = seeds[i * 3 + 2] - uz * adv;
      // wrap inside the box around the camera
      if (x > BOX) x -= 2 * BOX; else if (x < -BOX) x += 2 * BOX;
      if (y > BOX) y -= 2 * BOX; else if (y < -BOX) y += 2 * BOX;
      if (z > BOX) z -= 2 * BOX; else if (z < -BOX) z += 2 * BOX;
      seeds[i * 3] = x; seeds[i * 3 + 1] = y; seeds[i * 3 + 2] = z;
      const o = i * 6;
      pos[o] = cx + x; pos[o + 1] = cy + y * 0.6; pos[o + 2] = cz + z;
      pos[o + 3] = cx + x - ux * len; pos[o + 4] = cy + y * 0.6 - uy * len; pos[o + 5] = cz + z - uz * len;
    }
    (this.streakGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.puffMesh.geometry.dispose(); this.puffMat.dispose(); this.puffTex.dispose();
    this.streakGeo.dispose(); this.streakMat.dispose();
  }
}
