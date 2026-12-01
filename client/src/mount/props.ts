// Small visuals of the mount: dust puffs (summon poof, skid, heavy landing, dash) and the paw-print "bear stop" pads.
import * as THREE from 'three';

/** Pool of soft dust balls that expand, rise and fade. */
export class DustPuffs {
  readonly group = new THREE.Group();
  private items: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; life: number; vx: number; vy: number; vz: number; size: number }[] = [];
  private next = 0;
  constructor(count = 24) {
    const geo = new THREE.SphereGeometry(1, 8, 6);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xc9b48f, transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.items.push({ mesh, mat, age: 0, life: 1, vx: 0, vy: 0, vz: 0, size: 0.3 });
    }
    this.group.name = 'mount:dust';
  }
  /** n balls around (x, y, z), pushed outwards with `spread` m/s; color optional (gold sparkle for the summon). */
  puff(x: number, y: number, z: number, n: number, spread: number, color = 0xc9b48f): void {
    for (let k = 0; k < n; k++) {
      const it = this.items[this.next]; this.next = (this.next + 1) % this.items.length;
      const a = Math.random() * Math.PI * 2, r = 0.3 + Math.random() * 0.5;
      it.mesh.position.set(x + Math.cos(a) * r, y + 0.15 + Math.random() * 0.3, z + Math.sin(a) * r);
      it.vx = Math.cos(a) * spread * (0.5 + Math.random()); it.vz = Math.sin(a) * spread * (0.5 + Math.random()); it.vy = 0.6 + Math.random() * 0.8;
      it.age = 0; it.life = 0.6 + Math.random() * 0.4; it.size = 0.22 + Math.random() * 0.2;
      it.mat.color.setHex(color);
      it.mesh.visible = true;
    }
  }
  update(dt: number): void {
    for (const it of this.items) {
      if (!it.mesh.visible) continue;
      it.age += dt;
      const u = it.age / it.life;
      if (u >= 1) { it.mesh.visible = false; continue; }
      it.mesh.position.x += it.vx * dt; it.mesh.position.y += it.vy * dt; it.mesh.position.z += it.vz * dt;
      it.vx *= Math.exp(-3 * dt); it.vz *= Math.exp(-3 * dt);
      it.mesh.scale.setScalar(it.size * (1 + 2.2 * u));
      it.mat.opacity = 0.5 * (1 - u);
    }
  }
}

let padTex: THREE.Texture | null | undefined;
function pawTexture(): THREE.Texture | null {
  if (padTex !== undefined) return padTex;
  if (typeof document === 'undefined') return (padTex = null);
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  if (!g) return (padTex = null);
  // disc: UCLA blue ring, gold paw print
  g.fillStyle = 'rgba(39,116,174,0.85)'; g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(16,52,90,0.9)'; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffd100';
  g.beginPath(); g.ellipse(64, 76, 20, 16, 0, 0, Math.PI * 2); g.fill();
  for (const [x, y, r] of [[38, 54, 8], [52, 42, 8.5], [76, 42, 8.5], [90, 54, 8]] as const) { g.beginPath(); g.ellipse(x, y, r, r * 1.2, 0, 0, Math.PI * 2); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return (padTex = t);
}

/** A paw-print pad lying on the ground (2.4 m across), slightly raised so it does not z-fight. */
export function makeStopPad(): THREE.Mesh {
  const geo = new THREE.CircleGeometry(1.2, 32); geo.rotateX(-Math.PI / 2);
  const tex = pawTexture();
  const mat = new THREE.MeshBasicMaterial({ color: tex ? 0xffffff : 0x2774ae, map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const m = new THREE.Mesh(geo, mat);
  m.name = 'mount:stop';
  m.renderOrder = -4;
  return m;
}
