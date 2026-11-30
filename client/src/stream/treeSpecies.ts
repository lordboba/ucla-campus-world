// Original low-poly tree models, generated procedurally. Pure (typed arrays, no three.js).
// Every model is in UNIT space: trunk base at the origin, height 1 (y up), widest crown about 1 across.
// An instance scales y by the tree height and x / z by height * spread.
import { hash01 } from './geom2d.ts';
import { TREE_SPECIES_COUNT, TreeSpecies, type TreeSpeciesId } from './treeScatter.ts';

export interface TreeModel {
  species: TreeSpeciesId;
  /** Non-indexed, flat-shaded triangles. */
  position: Float32Array;
  normal: Float32Array;
  /** Linear RGB. */
  color: Float32Array;
  /** Wind sway weight per vertex (0 at the base, ~1 at the crown tips), in unit space. */
  sway: Float32Array;
  triangleCount: number;
}

/** Frame every model fits in (and every impostor card shows): x, z in [-HALF_W, HALF_W], y in [Y0, Y1]. */
export const TREE_FRAME = { halfWidth: 0.56, y0: -0.02, y1: 1.06 } as const;

type V3 = [number, number, number];
type RGB = readonly [number, number, number];

class Builder {
  pos: number[] = []; nor: number[] = []; col: number[] = []; sway: number[] = [];
  private swayOf: (x: number, y: number, z: number) => number = () => 0;
  setSway(f: (x: number, y: number, z: number) => number): void { this.swayOf = f; }

  /** Flat triangle; the winding is flipped when the normal does not agree with the reference direction. */
  tri(a: V3, b: V3, c: V3, color: RGB, rx: number, ry: number, rz: number, shade = true): void {
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz);
    if (!(l > 1e-12)) return;
    nx /= l; ny /= l; nz /= l;
    if (nx * rx + ny * ry + nz * rz < 0) { nx = -nx; ny = -ny; nz = -nz; const t = b; b = c; c = t; }
    // baked sky occlusion: faces looking down are darker
    const k = shade ? 0.72 + 0.28 * (ny * 0.5 + 0.5) : 1;
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]); this.nor.push(nx, ny, nz); this.col.push(color[0] * k, color[1] * k, color[2] * k);
      this.sway.push(this.swayOf(p[0], p[1], p[2]));
    }
  }

  /** Tapered n-gon tube along a poly-line of centres. */
  tube(path: V3[], r0: number, r1: number, sides: number, color: RGB): void {
    const ring = (c: V3, r: number): V3[] => {
      const out: V3[] = [];
      for (let i = 0; i < sides; i++) { const a = (i / sides) * Math.PI * 2; out.push([c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r]); }
      return out;
    };
    for (let s = 0; s + 1 < path.length; s++) {
      const t0 = s / (path.length - 1), t1 = (s + 1) / (path.length - 1);
      const a = ring(path[s], r0 + (r1 - r0) * t0), b = ring(path[s + 1], r0 + (r1 - r0) * t1);
      const mx = (path[s][0] + path[s + 1][0]) / 2, mz = (path[s][2] + path[s + 1][2]) / 2;
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        const ox = (a[i][0] + a[j][0]) / 2 - mx, oz = (a[i][2] + a[j][2]) / 2 - mz;
        this.tri(a[i], a[j], b[j], color, ox, 0, oz); this.tri(a[i], b[j], b[i], color, ox, 0, oz);
      }
    }
  }

  /** Lumpy ellipsoid: icosahedron (detail 0 = 20 faces, 1 = 80), vertices jittered by a seeded hash. */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, detail: 0 | 1, seed: number, jitter: number, colorOf: (face: number, ny: number) => RGB): void {
    const t = (1 + Math.sqrt(5)) / 2;
    let verts: V3[] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    let faces: number[][] = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
    verts = verts.map(norm);
    if (detail === 1) {
      const mid = new Map<string, number>();
      const m = (a: number, b: number): number => {
        const k = a < b ? `${a},${b}` : `${b},${a}`;
        let i = mid.get(k);
        if (i === undefined) { i = verts.length; verts.push(norm([(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2, (verts[a][2] + verts[b][2]) / 2])); mid.set(k, i); }
        return i;
      };
      const next: number[][] = [];
      for (const [a, b, c] of faces) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
      faces = next;
    }
    const pts: V3[] = verts.map((v, i) => {
      const k = 1 + (hash01(seed, i, 17) - 0.5) * 2 * jitter;
      return [cx + v[0] * rx * k, cy + v[1] * ry * k, cz + v[2] * rz * k];
    });
    faces.forEach((f, fi) => {
      const a = pts[f[0]], b = pts[f[1]], c = pts[f[2]];
      const ox = (a[0] + b[0] + c[0]) / 3 - cx, oy = (a[1] + b[1] + c[1]) / 3 - cy, oz = (a[2] + b[2] + c[2]) / 3 - cz;
      this.tri(a, b, c, colorOf(fi, oy / (ry || 1)), ox, oy, oz);
    });
  }

  build(species: TreeSpeciesId): TreeModel {
    return {
      species, position: new Float32Array(this.pos), normal: new Float32Array(this.nor), color: new Float32Array(this.col),
      sway: new Float32Array(this.sway), triangleCount: this.pos.length / 9,
    };
  }
}

const BARK: RGB = [0.13, 0.085, 0.05];
const PALM_BARK: RGB = [0.2, 0.15, 0.1];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function broadleaf(): TreeModel {
  const b = new Builder();
  b.setSway((x, y, z) => Math.max(0, y - 0.3) ** 1.5 * (0.6 + Math.hypot(x, z)));
  b.tube([[0, 0, 0], [0.01, 0.25, 0], [0, 0.5, 0.01]], 0.034, 0.02, 5, BARK);
  const dark: RGB = [0.06, 0.16, 0.035], light: RGB = [0.16, 0.33, 0.07];
  const leaf = (seed: number) => (f: number, ny: number): RGB => mix(dark, light, Math.min(1, Math.max(0, 0.5 + ny * 0.45 + (hash01(seed, f, 3) - 0.5) * 0.5)));
  b.blob(0, 0.7, 0, 0.33, 0.29, 0.33, 1, 11, 0.16, leaf(1));
  b.blob(0.2, 0.56, 0.1, 0.2, 0.17, 0.2, 0, 12, 0.14, leaf(2));
  b.blob(-0.18, 0.6, -0.14, 0.21, 0.18, 0.21, 0, 13, 0.14, leaf(3));
  return b.build(TreeSpecies.Broadleaf);
}

function palm(): TreeModel {
  const b = new Builder();
  const top: V3 = [0.05, 0.86, 0.02];
  b.setSway((x, y, z) => y * y * 0.5 + Math.max(0, Math.hypot(x - top[0], z - top[2]) - 0.02) * 2.2 * (y > 0.5 ? 1 : 0));
  b.tube([[0, 0, 0], [0.03, 0.3, 0.01], [0.05, 0.6, 0.02], top], 0.024, 0.014, 5, PALM_BARK);
  b.blob(top[0], top[1] + 0.005, top[2], 0.035, 0.03, 0.035, 0, 21, 0, () => [0.17, 0.13, 0.06]);
  const FRONDS = 9;
  for (let i = 0; i < FRONDS; i++) {
    const a = (i / FRONDS) * Math.PI * 2 + hash01(i, 5, 1) * 0.4;
    const len = 0.3 + hash01(i, 5, 2) * 0.08, lift = 0.1 + hash01(i, 5, 3) * 0.1;
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    const col: RGB = mix([0.07, 0.2, 0.05], [0.2, 0.36, 0.09], hash01(i, 5, 4));
    // spine: rises a little, then droops (3 segments), blade tapers to the tip
    const spine: V3[] = [], widths = [0.03, 0.07, 0.055, 0];
    for (let s = 0; s <= 3; s++) {
      const t = s / 3;
      spine.push([top[0] + dx * len * t, top[1] + lift * Math.sin(t * Math.PI * 0.9) - 0.16 * t * t, top[2] + dz * len * t]);
    }
    for (let s = 0; s < 3; s++) {
      const p0 = spine[s], p1 = spine[s + 1], w0 = widths[s], w1 = widths[s + 1];
      // shallow V: the edges hang 30 % of the width below the spine
      const l0: V3 = [p0[0] + px * w0, p0[1] - w0 * 0.3, p0[2] + pz * w0], r0: V3 = [p0[0] - px * w0, p0[1] - w0 * 0.3, p0[2] - pz * w0];
      const l1: V3 = [p1[0] + px * w1, p1[1] - w1 * 0.3, p1[2] + pz * w1], r1: V3 = [p1[0] - px * w1, p1[1] - w1 * 0.3, p1[2] - pz * w1];
      for (const side of [1, -1]) { // both faces: one material, no double-sided rendering needed
        const under = side < 0 ? mix(col, [0.03, 0.08, 0.02], 0.45) : col;
        b.tri(p0, l0, l1, under, 0, side, 0, false); b.tri(p0, l1, p1, under, 0, side, 0, false);
        b.tri(p0, p1, r1, under, 0, side, 0, false); b.tri(p0, r1, r0, under, 0, side, 0, false);
      }
    }
  }
  return b.build(TreeSpecies.Palm);
}

function conifer(): TreeModel {
  const b = new Builder();
  b.setSway((x, y, z) => Math.max(0, y - 0.15) ** 2 * (0.5 + Math.hypot(x, z)));
  b.tube([[0, 0, 0], [0, 0.24, 0]], 0.03, 0.022, 5, BARK);
  const SIDES = 7;
  const tiers: [number, number, number][] = [[0.16, 0.27, 0.56], [0.4, 0.21, 0.8], [0.64, 0.14, 1.0]]; // base y, radius, apex y
  tiers.forEach(([y, r, apexY], ti) => {
    const apex: V3 = [0, apexY, 0], centre: V3 = [0, y + 0.03, 0];
    for (let i = 0; i < SIDES; i++) {
      const a0 = ((i + ti * 0.5) / SIDES) * Math.PI * 2, a1 = ((i + 1 + ti * 0.5) / SIDES) * Math.PI * 2;
      const k0 = 1 + (hash01(ti, i, 31) - 0.5) * 0.18, k1 = 1 + (hash01(ti, (i + 1) % SIDES, 31) - 0.5) * 0.18;
      const p0: V3 = [Math.cos(a0) * r * k0, y, Math.sin(a0) * r * k0], p1: V3 = [Math.cos(a1) * r * k1, y, Math.sin(a1) * r * k1];
      const col: RGB = mix([0.035, 0.11, 0.06], [0.08, 0.2, 0.09], hash01(ti, i, 32) * 0.7 + ti * 0.12);
      b.tri(p0, p1, apex, col, p0[0] + p1[0], 0.4, p0[2] + p1[2]);
      b.tri(p0, p1, centre, [0.03, 0.08, 0.045], 0, -1, 0);
    }
  });
  return b.build(TreeSpecies.Conifer);
}

function jacaranda(): TreeModel {
  const b = new Builder();
  b.setSway((x, y, z) => Math.max(0, y - 0.3) ** 1.5 * (0.6 + Math.hypot(x, z)));
  // forked trunk
  b.tube([[0, 0, 0], [0, 0.3, 0]], 0.036, 0.028, 5, BARK);
  b.tube([[0, 0.3, 0], [0.16, 0.56, 0.05]], 0.024, 0.014, 4, BARK);
  b.tube([[0, 0.3, 0], [-0.15, 0.58, -0.08]], 0.024, 0.014, 4, BARK);
  b.tube([[0, 0.3, 0], [0.01, 0.62, 0.15]], 0.022, 0.013, 4, BARK);
  const purple: RGB = [0.3, 0.14, 0.62], lilac: RGB = [0.5, 0.3, 0.8], green: RGB = [0.1, 0.24, 0.06];
  const bloom = (seed: number) => (f: number, ny: number): RGB => {
    const r = hash01(seed, f, 41);
    if (r < 0.22 && ny < 0.3) return green;
    return mix(purple, lilac, Math.min(1, Math.max(0, 0.4 + ny * 0.5 + (r - 0.5) * 0.5)));
  };
  // wide, flat-topped umbrella crown
  b.blob(0.22, 0.7, 0.06, 0.3, 0.16, 0.27, 0, 51, 0.14, bloom(1));
  b.blob(-0.22, 0.72, -0.12, 0.29, 0.16, 0.27, 0, 52, 0.14, bloom(2));
  b.blob(0.02, 0.76, 0.24, 0.27, 0.15, 0.26, 0, 53, 0.14, bloom(3));
  b.blob(0, 0.84, -0.02, 0.3, 0.16, 0.3, 1, 54, 0.14, bloom(4));
  return b.build(TreeSpecies.Jacaranda);
}

let cache: TreeModel[] | null = null;
/** The four species models (built once, cached; treat as read-only). */
export function treeModels(): readonly TreeModel[] {
  if (!cache) cache = [broadleaf(), palm(), conifer(), jacaranda()];
  return cache;
}
export function treeModel(species: TreeSpeciesId): TreeModel {
  return treeModels()[Math.min(TREE_SPECIES_COUNT - 1, Math.max(0, species))];
}
