// Interior lighting rig: a soft hemisphere ambient (warm ceiling bounce, darker
// floor), one cool "daylight" directional light, and a small fixed pool of point
// lights that follows the player — every frame budget sees the same number of
// lights (no shader recompiles); the pool is re-assigned a few times per second
// to the authored lights (chandeliers, lamps) and implicit ones (windows,
// lanterns) that matter most near the player.

import * as THREE from 'three';

export interface RigLight { x: number; y: number; z: number; color: string; intensity: number; range: number; kind: 'warm' | 'cool' }

export class LightRig {
  readonly group = new THREE.Group();
  private pool: THREE.PointLight[] = [];
  private timer = 0;
  /** Indices of the candidates currently assigned (tests / debugging). */
  assigned: number[] = [];

  constructor(private candidates: RigLight[], poolSize: number, ambient = 1) {
    this.group.name = 'lights';
    const hemi = new THREE.HemisphereLight('#ffe6c8', '#4a3c30', 0.95 * ambient);
    const sky = new THREE.DirectionalLight('#d6e4ff', 0.45);
    sky.position.set(0.35, 1, 0.55);
    const fill = new THREE.AmbientLight('#fff3e2', 0.15 * ambient);
    this.group.add(hemi, sky, sky.target, fill);
    for (let i = 0; i < poolSize; i++) {
      const l = new THREE.PointLight('#ffd9a8', 0, 10, 2);
      l.name = `pool${i}`;
      this.pool.push(l); this.group.add(l);
    }
  }

  get size(): number { return this.pool.length; }

  /** Re-assign the pool around (x, y, z); `force` skips the throttle. */
  update(dt: number, x: number, y: number, z: number, force = false): void {
    this.timer -= dt;
    if (!force && this.timer > 0) return;
    this.timer = 0.35;
    const scored = this.candidates.map((c, i) => {
      const dy = Math.abs(c.y - (y + 1.6)), d2 = (c.x - x) ** 2 + (c.z - z) ** 2 + (dy * 2.2) ** 2;
      return { i, s: c.intensity / (d2 + 9) * (d2 < (c.range * 1.6) ** 2 ? 1 : 0.05) };
    }).sort((a, b) => b.s - a.s);
    this.assigned = [];
    this.pool.forEach((l, k) => {
      const c = scored[k] ? this.candidates[scored[k].i] : null;
      if (!c || scored[k].s <= 0) { l.intensity = 0; return; }
      this.assigned.push(scored[k].i);
      l.position.set(c.x, c.y, c.z);
      l.color.set(c.color);
      l.intensity = c.intensity;
      l.distance = c.range;
    });
  }
}
