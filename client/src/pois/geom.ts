// Tiny flat-shaded geometry accumulator: positions + vertex colours + a per-vertex `glow` scalar
// (emissive weight for props, wave weight for water, hoist-to-fly coordinate for flags).
// BufferGeometry only (no WebGL), so models can be built and measured in unit tests.
import * as THREE from 'three';

const _c = new THREE.Color();
const _v = new THREE.Vector3();

export class GeomBuilder {
  pos: number[] = [];
  col: number[] = [];
  glow: number[] = [];
  private r = 1; private g = 1; private b = 1; private gl = 0;
  private m: THREE.Matrix4 | null = null;

  color(hex: number): this { _c.setHex(hex, THREE.LinearSRGBColorSpace); this.r = _c.r; this.g = _c.g; this.b = _c.b; return this; }
  rgb(r: number, g: number, b: number): this { this.r = r; this.g = g; this.b = b; return this; }
  setGlow(v: number): this { this.gl = v; return this; }
  /** All following vertices are transformed by `m` (null = identity). */
  matrix(m: THREE.Matrix4 | null): this { this.m = m; return this; }
  get triangles(): number { return this.pos.length / 9; }

  private v(x: number, y: number, z: number, glow: number): void {
    if (this.m) { _v.set(x, y, z).applyMatrix4(this.m); x = _v.x; y = _v.y; z = _v.z; }
    this.pos.push(x, y, z); this.col.push(this.r, this.g, this.b); this.glow.push(glow);
  }

  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): void {
    this.v(ax, ay, az, this.gl); this.v(bx, by, bz, this.gl); this.v(cx, cy, cz, this.gl);
  }
  /** Triangle with per-vertex glow. */
  triG(a: number[], b: number[], c: number[], ga: number, gb: number, gc: number): void {
    this.v(a[0], a[1], a[2], ga); this.v(b[0], b[1], b[2], gb); this.v(c[0], c[1], c[2], gc);
  }
  /** Quad a, b, c, d counter-clockwise seen from its front. */
  quad(a: number[], b: number[], c: number[], d: number[]): void {
    this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
  }
  /** Quad whose winding is chosen so its normal points along (nx, ny, nz). */
  quadN(a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const dot = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
    if (dot >= 0) this.quad(a, b, c, d); else this.quad(a, d, c, b);
  }

  private frameBox(cx: number, cy: number, cz: number, x: number[], y: number[], z: number[], skipBottom: boolean): void {
    // x, y, z: half-extent vectors of a right-handed frame (x cross y = z)
    const P = (sx: number, sy: number, sz: number): number[] => [
      cx + x[0] * sx + y[0] * sy + z[0] * sz, cy + x[1] * sx + y[1] * sy + z[1] * sz, cz + x[2] * sx + y[2] * sy + z[2] * sz];
    this.quad(P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1));       // +x  (a = y, b = z)
    this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1));   // -x  (a = z, b = y)
    this.quad(P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1));       // +y  (a = z, b = x)
    if (!skipBottom) this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)); // -y (a = x, b = z)
    this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1));       // +z  (a = x, b = y)
    this.quad(P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), P(1, -1, -1));   // -z  (a = y, b = x)
  }

  /** Box centred at (cx, cy, cz) with full sizes (sx, sy, sz), rotated by yaw (three.js rotation.y). */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw = 0, skipBottom = false): void {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    this.frameBox(cx, cy, cz, [(c * sx) / 2, 0, (-s * sx) / 2], [0, sy / 2, 0], [(s * sz) / 2, 0, (c * sz) / 2], skipBottom);
  }

  /** Box of cross-section w (horizontal) x h running from point a to point b. */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number): void {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    dx /= len; dy /= len; dz /= len;
    // x = d cross up (horizontal), or world x for vertical beams
    let xx = -dz, xy = 0, xz = dx;
    const xl = Math.hypot(xx, xz);
    if (xl < 1e-5) { xx = 1; xz = 0; } else { xx /= xl; xz /= xl; }
    // z = x cross d
    const zx = xy * dz - xz * dy, zy = xz * dx - xx * dz, zz = xx * dy - xy * dx;
    this.frameBox((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2,
      [(xx * w) / 2, 0, (xz * w) / 2], [(dx * len) / 2, (dy * len) / 2, (dz * len) / 2], [(zx * h) / 2, (zy * h) / 2, (zz * h) / 2], false);
  }

  /** Vertical frustum: radius rBot at y0, rTop at y0 + h. glowTop/glowBot allow a glow gradient (water jets). */
  cyl(cx: number, y0: number, cz: number, rBot: number, rTop: number, h: number, seg: number, capTop = true, glowBot = this.gl, glowTop = this.gl): void {
    const y1 = y0 + h;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const b0 = [cx + c0 * rBot, y0, cz + s0 * rBot], b1 = [cx + c1 * rBot, y0, cz + s1 * rBot];
      const t0 = [cx + c0 * rTop, y1, cz + s0 * rTop], t1 = [cx + c1 * rTop, y1, cz + s1 * rTop];
      if (rTop > 1e-4) { this.triG(b0, t0, t1, glowBot, glowTop, glowTop); this.triG(b0, t1, b1, glowBot, glowTop, glowBot); }
      else this.triG(b0, [cx, y1, cz], b1, glowBot, glowTop, glowBot);
      if (capTop && rTop > 1e-4) this.triG([cx, y1, cz], t1, t0, glowTop, glowTop, glowTop);
    }
  }

  /** Horizontal disc facing up. */
  disc(cx: number, y: number, cz: number, r: number, seg: number): void {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      this.tri(cx, y, cz, cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r, cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(this.glow), 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
