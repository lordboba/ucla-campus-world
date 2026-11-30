// Small helper to merge primitive geometries into one vertex-coloured BufferGeometry (build time only).

import * as THREE from 'three';

export class GeoAcc {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly col: number[] = []; readonly extra: number[] = [];
  private readonly c = new THREE.Color();
  private readonly m = new THREE.Matrix4(); private readonly q = new THREE.Quaternion(); private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3(); private readonly s = new THREE.Vector3();

  /** Append `geo` (consumed + disposed) at a position with a scale / rotation, one colour and one extra float per vertex. */
  add(geo: THREE.BufferGeometry, x: number, y: number, z: number, color: number, extra = 0,
    scale: [number, number, number] = [1, 1, 1], rot: [number, number, number] = [0, 0, 0]): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    this.m.compose(this.p.set(x, y, z), this.q.setFromEuler(this.e.set(rot[0], rot[1], rot[2])), this.s.set(scale[0], scale[1], scale[2]));
    g.applyMatrix4(this.m);
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    this.c.setHex(color);
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(this.c.r, this.c.g, this.c.b); this.extra.push(extra);
    }
    if (g !== geo) g.dispose();
    geo.dispose();
    return this;
  }

  build(extraName?: string): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (extraName) g.setAttribute(extraName, new THREE.Float32BufferAttribute(this.extra, 1));
    return g;
  }
}
