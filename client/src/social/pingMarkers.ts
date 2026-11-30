// World ping markers: a brief beacon (light column + expanding ground ring + floating diamond) per PingMarker.
// Pooled meshes, shared geometries, unlit additive materials; allocation-free update.
import * as THREE from 'three';
import type { PingMarker } from './pings.ts';

const MAX = 8;
interface Slot { group: THREE.Group; beam: THREE.Mesh; ring: THREE.Mesh; gem: THREE.Mesh; beamMat: THREE.MeshBasicMaterial; ringMat: THREE.MeshBasicMaterial; gemMat: THREE.MeshBasicMaterial; markerId: number }

export class PingMarkers {
  /** Add to the active scene (zone coordinates). */
  readonly group = new THREE.Group();
  private slots: Slot[] = [];
  private beamGeo: THREE.CylinderGeometry; private ringGeo: THREE.RingGeometry; private gemGeo: THREE.OctahedronGeometry;

  constructor(private beamHeight = 14) {
    this.group.name = 'social:pings';
    this.beamGeo = new THREE.CylinderGeometry(0.05, 0.16, 1, 10, 1, true);
    this.beamGeo.translate(0, 0.5, 0);
    this.ringGeo = new THREE.RingGeometry(0.88, 1, 28);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.gemGeo = new THREE.OctahedronGeometry(0.2);
  }

  private slot(i: number): Slot {
    let s = this.slots[i];
    if (!s) {
      const mk = (): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
      const beamMat = mk(), ringMat = mk(), gemMat = new THREE.MeshBasicMaterial({ transparent: true, fog: false });
      const group = new THREE.Group();
      const beam = new THREE.Mesh(this.beamGeo, beamMat), ring = new THREE.Mesh(this.ringGeo, ringMat), gem = new THREE.Mesh(this.gemGeo, gemMat);
      beam.scale.y = this.beamHeight; ring.position.y = 0.08; ring.renderOrder = 3; beam.renderOrder = 3;
      group.add(beam, ring, gem);
      group.visible = false;
      this.group.add(group);
      s = { group, beam, ring, gem, beamMat, ringMat, gemMat, markerId: -1 };
      this.slots[i] = s;
    }
    return s;
  }

  /** Sync with the model's live markers (PingModel.markers) and animate. */
  update(nowMs: number, markers: readonly PingMarker[]): void {
    const n = Math.min(MAX, markers.length);
    for (let i = 0; i < n; i++) {
      const m = markers[markers.length - n + i], s = this.slot(i);
      if (s.markerId !== m.id) {
        s.markerId = m.id;
        s.group.position.set(m.p[0], m.p[1], m.p[2]);
        s.beamMat.color.set(m.color); s.ringMat.color.set(m.color); s.gemMat.color.set(m.color);
      }
      const life = Math.max(0, Math.min(1, (nowMs - m.bornMs) / (m.dieMs - m.bornMs)));
      const alpha = Math.min(1, life * 12) * Math.min(1, (1 - life) * 4);
      const pulse = ((nowMs - m.bornMs) % 1200) / 1200;
      s.group.visible = alpha > 0.01;
      s.beamMat.opacity = 0.42 * alpha;
      s.ringMat.opacity = (1 - pulse) * 0.7 * alpha;
      const r = 0.5 + pulse * 2.4;
      s.ring.scale.set(r, 1, r);
      s.gem.position.y = 3.3 + Math.sin(nowMs * 0.004) * 0.15;
      s.gem.rotation.y = nowMs * 0.003;
      s.gemMat.opacity = alpha;
      const grow = Math.min(1, life * 10);
      s.beam.scale.set(1, this.beamHeight * grow, 1);
    }
    for (let i = n; i < this.slots.length; i++) { this.slots[i].group.visible = false; this.slots[i].markerId = -1; }
  }

  dispose(): void {
    for (const s of this.slots) { s.beamMat.dispose(); s.ringMat.dispose(); s.gemMat.dispose(); }
    this.slots.length = 0;
    this.beamGeo.dispose(); this.ringGeo.dispose(); this.gemGeo.dispose();
    this.group.removeFromParent(); this.group.clear();
  }
}
