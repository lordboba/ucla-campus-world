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

  /** Two flat-shaded triangles (a, b, c) and (a, c, d). */
  private quad(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, r: number, g: number, b: number,
  ): void {
    this.tri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b);
    this.tri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b);
  }

  /**
   * Axis-aligned box of size (sx, sy, sz) centred at the local offset (ox, oy, oz),
   * then rotated about Y by rotY and translated to (px, py, pz).
   */
  box(px: number, py: number, pz: number, rotY: number, ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation): void {
    const c = this.c.set(color), r = c.r, g = c.g, b = c.b;
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    // local corner coordinates before the rotation (0 = min side, 1 = max side); plain numbers, no
    // per-box arrays or closures: interiors and props emit thousands of boxes per scene build
    const x0 = ox - sx / 2, x1 = ox + sx / 2, z0 = oz - sz / 2, z1 = oz + sz / 2;
    const y0 = py + (oy - sy / 2), y1 = py + (oy + sy / 2);
    // rotated xz of the four footprint corners (named <x side><z side>)
    const x00 = px + x0 * cos + z0 * sin, z00 = pz - x0 * sin + z0 * cos;
    const x10 = px + x1 * cos + z0 * sin, z10 = pz - x1 * sin + z0 * cos;
    const x01 = px + x0 * cos + z1 * sin, z01 = pz - x0 * sin + z1 * cos;
    const x11 = px + x1 * cos + z1 * sin, z11 = pz - x1 * sin + z1 * cos;
    this.quad(x01, y0, z01, x11, y0, z11, x11, y1, z11, x01, y1, z01, r, g, b); // +z
    this.quad(x10, y0, z10, x00, y0, z00, x00, y1, z00, x10, y1, z10, r, g, b); // -z
    this.quad(x11, y0, z11, x10, y0, z10, x10, y1, z10, x11, y1, z11, r, g, b); // +x
    this.quad(x00, y0, z00, x01, y0, z01, x01, y1, z01, x00, y1, z00, r, g, b); // -x
    this.quad(x01, y1, z01, x11, y1, z11, x10, y1, z10, x00, y1, z00, r, g, b); // +y
    this.quad(x00, y0, z00, x10, y0, z10, x11, y0, z11, x01, y0, z01, r, g, b); // -y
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
