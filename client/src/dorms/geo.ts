// Tiny merged-geometry writer: axis-aligned boxes and quads with baked vertex colours.
// Colours are RGBA floats: rgb = linear colour, a = "tint mask" (1 = multiplied by the instance colour).

import * as THREE from 'three';

const tmp = new THREE.Color();

export class Geo {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uv: number[] = []; idx: number[] = [];
  constructor(readonly withUv = false) {}
  get vertexCount(): number { return this.pos.length / 3; }

  private v(x: number, y: number, z: number, nx: number, ny: number, nz: number, r: number, g: number, b: number, a: number, u = 0, w = 0): void {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(r, g, b, a);
    if (this.withUv) this.uv.push(u, w);
  }

  /**
   * Quad a-b-c-d (counter-clockwise seen from the normal side). `shade` = per-corner multipliers.
   */
  quad(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number, color: number, mask = 0,
    sa = 1, sb = 1, sc = 1, sd = 1, uv?: [number, number, number, number],
  ): void {
    tmp.set(color);
    const i = this.vertexCount, r = tmp.r, g = tmp.g, b = tmp.b;
    const u0 = uv ? uv[0] : 0, v0 = uv ? uv[1] : 0, u1 = uv ? uv[2] : 0, v1 = uv ? uv[3] : 0;
    this.v(ax, ay, az, nx, ny, nz, r * sa, g * sa, b * sa, mask, u0, v0);
    this.v(bx, by, bz, nx, ny, nz, r * sb, g * sb, b * sb, mask, u1, v0);
    this.v(cx, cy, cz, nx, ny, nz, r * sc, g * sc, b * sc, mask, u1, v1);
    this.v(dx, dy, dz, nx, ny, nz, r * sd, g * sd, b * sd, mask, u0, v1);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /**
   * Box with baked face shading; faces touching the floor get a darker foot (cheap contact shadow).
   * `sides` overrides the mask (colour alpha) of the +x, −x, +z, −z faces (the dorm shell uses it as a light zone).
   */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, mask = 0, topColor?: number, sides?: [number, number, number, number]): void {
    const lo = y0 < 0.03 ? 0.72 : 0.9;
    const sx = 0.84, sz = 0.92;
    const [mpx, mnx, mpz, mnz] = sides ?? [mask, mask, mask, mask];
    this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, topColor ?? color, topColor === undefined ? mask : 0);
    if (y0 > 0.03) this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, color, mask, 0.55, 0.55, 0.55, 0.55);
    this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 1, 0, 0, color, mpx, sx * lo, sx * lo, sx, sx);
    this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, color, mnx, sx * lo, sx * lo, sx, sx);
    this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, color, mpz, sz * lo, sz * lo, sz, sz);
    this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, color, mnz, sz * lo, sz * lo, sz, sz);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4));
    if (this.withUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.vertexCount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}
