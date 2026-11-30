// Tiny helper to merge many coloured primitives into one BufferGeometry
// (one draw call) without creating intermediate three.js geometries.

import * as THREE from 'three';

export class GeomBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  private c = new THREE.Color();

  get vertexCount(): number { return this.pos.length / 3; }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, r: number, g: number, b: number, u = 0, v = 0): void {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(r, g, b); this.uv.push(u, v);
  }

  /** Flat-shaded triangle; the normal is computed from the winding (counter-clockwise = front). */
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, r: number, g: number, b: number): void {
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.vertex(ax, ay, az, nx, ny, nz, r, g, b);
    this.vertex(bx, by, bz, nx, ny, nz, r, g, b);
    this.vertex(cx, cy, cz, nx, ny, nz, r, g, b);
  }

  /**
   * Axis-aligned box of size (sx, sy, sz) centred at the local offset (ox, oy, oz),
   * then rotated about Y by rotY and translated to (px, py, pz).
   */
  box(px: number, py: number, pz: number, rotY: number, ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation): void {
    const c = this.c.set(color);
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const P = (lx: number, ly: number, lz: number): [number, number, number] => {
      const x = ox + lx, y = oy + ly, z = oz + lz;
      return [px + x * cos + z * sin, py + y, pz - x * sin + z * cos];
    };
    const quad = (a: [number, number, number], b: [number, number, number], cc: [number, number, number], d: [number, number, number]): void => {
      this.tri(a[0], a[1], a[2], b[0], b[1], b[2], cc[0], cc[1], cc[2], c.r, c.g, c.b);
      this.tri(a[0], a[1], a[2], cc[0], cc[1], cc[2], d[0], d[1], d[2], c.r, c.g, c.b);
    };
    const v000 = P(-hx, -hy, -hz), v100 = P(hx, -hy, -hz), v110 = P(hx, hy, -hz), v010 = P(-hx, hy, -hz);
    const v001 = P(-hx, -hy, hz), v101 = P(hx, -hy, hz), v111 = P(hx, hy, hz), v011 = P(-hx, hy, hz);
    quad(v001, v101, v111, v011); // +z
    quad(v100, v000, v010, v110); // -z
    quad(v101, v100, v110, v111); // +x
    quad(v000, v001, v011, v010); // -x
    quad(v011, v111, v110, v010); // +y
    quad(v000, v100, v101, v001); // -y
  }

  build(withUv = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (withUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
