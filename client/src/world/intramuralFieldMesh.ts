// The Intramural Field's meshes (world/intramuralField.ts plans them): the turf with its painted lines (one canvas
// texture), one merged mesh of solid parts (fence posts and rails, windscreen, netting poles, light towers, goals,
// bleachers, benches, the scaffold tower), one of lamp faces (they glow), and three textured meshes of mesh fabric
// (the black chain-link, the ball-stop netting, the goal nets). Six draw calls in all.
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { GeomBuilder } from './geomBuilder.ts';
import { IM_FENCE_H, IM_LIGHT_H, IM_NET_H, type ImPiece, type IntramuralField } from './intramuralField.ts';

type HeightAt = (x: number, z: number) => number;

const C = {
  post: '#1d2023', rail: '#25292c', screen: '#2774ae', gold: '#ffd100', pole: '#8d9296', lampBack: '#3a3d40',
  goal: '#f2f2ee', alu: '#b9bec3', aluDark: '#8e9499', bench: '#2a5d8f', canopy: '#1f4f7a', scaffold: '#a7acb0',
  plank: '#8a6a43', board: '#c9a15a',
};
const TURF_PX_PER_M = 8;
const TURF_LIFT = 0.05;

/** A box between two 3D points (thickness t), for braces, struts and stays GeomBuilder.box cannot tilt. */
function strut(gb: GeomBuilder, a: [number, number, number], b: [number, number, number], t: number, color: THREE.ColorRepresentation): void {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length();
  if (len < 1e-4) return;
  d.divideScalar(len);
  const up = Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(d, up).normalize().multiplyScalar(t / 2);
  const v = new THREE.Vector3().crossVectors(d, u).normalize().multiplyScalar(t / 2);
  const c = new THREE.Color(color);
  const P = (p: number[], su: number, sv: number): number[] => [p[0] + u.x * su + v.x * sv, p[1] + u.y * su + v.y * sv, p[2] + u.z * su + v.z * sv];
  const A = [P(a, -1, -1), P(a, 1, -1), P(a, 1, 1), P(a, -1, 1)], B = [P(b, -1, -1), P(b, 1, -1), P(b, 1, 1), P(b, -1, 1)];
  const q = (p: number[], r: number[], s: number[], w: number[]): void => {
    gb.tri(p[0], p[1], p[2], r[0], r[1], r[2], s[0], s[1], s[2], c.r, c.g, c.b);
    gb.tri(p[0], p[1], p[2], s[0], s[1], s[2], w[0], w[1], w[2], c.r, c.g, c.b);
  };
  for (let k = 0; k < 4; k++) { const k1 = (k + 1) % 4; q(A[k], A[k1], B[k1], B[k]); q(A[k], B[k], B[k1], A[k1]); }
  q(A[0], A[1], A[2], A[3]); q(A[0], A[3], A[2], A[1]); q(B[0], B[1], B[2], B[3]); q(B[0], B[3], B[2], B[1]);
}

/** Textured fabric (chain-link / netting) as quads with UVs in metres / tile. */
class Fabric {
  pos: number[] = []; uv: number[] = []; nor: number[] = []; idx: number[] = [];
  constructor(private tile: number) {}
  /** A quad p0 p1 p2 p3 (p0 -> p1 along the bottom, p3 above p0). */
  quad(p0: number[], p1: number[], p2: number[], p3: number[]): void {
    const n = this.pos.length / 3, t = this.tile;
    const w = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]), h = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
    this.pos.push(...p0, ...p1, ...p2, ...p3);
    this.uv.push(0, 0, w / t, 0, w / t, h / t, 0, h / t);
    const e1 = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]), e2 = new THREE.Vector3(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
    const nn = e1.cross(e2).normalize();
    for (let k = 0; k < 4; k++) this.nor.push(nn.x, nn.y, nn.z);
    this.idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  /** A vertical panel along the ground from a to b, from y0 to y1 above the ground (split every few metres to follow it). */
  wall(a: XZ, b: XZ, h: HeightAt, y0: number, y1: number): void {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / 4));
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      const pa: XZ = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0], pb: XZ = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
      const ha = h(pa[0], pa[1]), hb = h(pb[0], pb[1]);
      this.quad([pa[0], ha + y0, pa[1]], [pb[0], hb + y0, pb[1]], [pb[0], hb + y1, pb[1]], [pa[0], ha + y1, pa[1]]);
    }
  }
  mesh(map: THREE.Texture, name: string, color = '#ffffff', opacity = 1): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, color, transparent: true, opacity, alphaTest: 0.04, depthWrite: false, side: THREE.DoubleSide, roughness: 0.7, metalness: 0.2 }));
    m.name = name; m.matrixAutoUpdate = false; m.renderOrder = 3;
    return m;
  }
}

function meshTexture(stroke: string, width: number, cell: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = stroke; g.lineWidth = width;
  for (let k = -128; k <= 256; k += cell) {
    g.beginPath(); g.moveTo(k, 0); g.lineTo(k + 128, 128); g.stroke();
    g.beginPath(); g.moveTo(k, 128); g.lineTo(k + 128, 0); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** The turf: base colour, mowing-style stripes along each field, white soccer lines, darker run-off round the fields. */
function turfTexture(f: IntramuralField): THREE.CanvasTexture {
  const { turf } = f, S = TURF_PX_PER_M;
  const W = turf.x1 - turf.x0, L = turf.z1 - turf.z0;
  const c = document.createElement('canvas');
  c.width = Math.ceil(W * S); c.height = Math.ceil(L * S);
  const g = c.getContext('2d')!;
  const X = (x: number): number => (x - turf.x0) * S, Z = (z: number): number => (z - turf.z0) * S;
  g.fillStyle = '#3d7d3f'; g.fillRect(0, 0, c.width, c.height);
  for (const fd of f.fields) {
    const x0 = fd.c[0] - fd.len / 2, z0 = fd.c[1] - fd.wid / 2;
    const stripes = Math.round(fd.len / 5);
    for (let k = 0; k < stripes; k++) {
      g.fillStyle = k % 2 ? '#4a9446' : '#43893f';
      g.fillRect(X(x0 - 3 + ((fd.len + 6) * k) / stripes), Z(z0 - 2), ((fd.len + 6) / stripes) * S + 1, (fd.wid + 4) * S);
    }
  }
  g.strokeStyle = '#f4f4ee'; g.lineWidth = Math.max(1.6, 0.12 * S); g.lineCap = 'butt';
  const rect = (x0: number, z0: number, x1: number, z1: number): void => { g.strokeRect(X(x0), Z(z0), (x1 - x0) * S, (z1 - z0) * S); };
  const arc = (x: number, z: number, r: number, a0: number, a1: number): void => { g.beginPath(); g.arc(X(x), Z(z), r * S, a0, a1); g.stroke(); };
  const spot = (x: number, z: number): void => { g.beginPath(); g.arc(X(x), Z(z), 0.15 * S, 0, Math.PI * 2); g.fillStyle = '#f4f4ee'; g.fill(); };
  for (const fd of f.fields) {
    const [cx, cz] = fd.c, hl = fd.len / 2, hw = fd.wid / 2;
    rect(cx - hl, cz - hw, cx + hl, cz + hw);
    g.beginPath(); g.moveTo(X(cx), Z(cz - hw)); g.lineTo(X(cx), Z(cz + hw)); g.stroke();
    arc(cx, cz, 9.15, 0, Math.PI * 2); spot(cx, cz);
    const pa = Math.min(20.16, hw - 2);
    for (const s of [-1, 1]) {
      const gx = cx + s * hl;
      rect(Math.min(gx, gx - s * 16.5), cz - pa, Math.max(gx, gx - s * 16.5), cz + pa);
      rect(Math.min(gx, gx - s * 5.5), cz - 9.16, Math.max(gx, gx - s * 5.5), cz + 9.16);
      spot(gx - s * 11, cz);
      // the arc of the penalty area: the part of the 9.15 m circle round the spot outside the box
      const off = Math.acos(5.5 / 9.15);
      if (s < 0) arc(gx + 11, cz, 9.15, -off, off); else arc(gx - 11, cz, 9.15, Math.PI - off, Math.PI + off);
      for (const t of [-1, 1]) {
        // corner arc: a quarter circle of 1 m round the corner, bisected by the direction into the field
        const phi = Math.atan2(-t, -s);
        arc(gx, cz + t * hw, 1, phi - Math.PI / 4, phi + Math.PI / 4);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function turfMesh(f: IntramuralField, h: HeightAt): THREE.Mesh {
  const { turf } = f, W = turf.x1 - turf.x0, L = turf.z1 - turf.z0;
  const nx = Math.ceil(W / 3), nz = Math.ceil(L / 3);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = turf.x0 + (W * i) / nx, z = turf.z0 + (L * j) / nz;
      pos.push(x, h(x, z) + TURF_LIFT, z);
      uv.push(i / nx, 1 - j / nz);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, d = a + nx + 1, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: turfTexture(f), roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.name = 'intramural:turf'; m.receiveShadow = true; m.matrixAutoUpdate = false;
  return m;
}

const yawOf = (a: XZ, b: XZ): number => Math.atan2(b[0] - a[0], b[1] - a[1]);

function bleacher(gb: GeomBuilder, p: ImPiece, h: HeightAt): void {
  // rows rise away from the field: back of the bank at the fence
  const rows = 5, depth = 0.7, rise = 0.45, base = h(p.c[0], p.c[1]);
  const fx = p.facing[0], fz = p.facing[1], yaw = Math.atan2(fx, fz);
  const back = 1.75;
  for (let r = 0; r < rows; r++) {
    const d = back - depth * (r + 0.5);           // distance behind the centre along -facing
    const cx = p.c[0] - fx * d, cz = p.c[1] - fz * d, top = rise * (r + 1);
    gb.box(cx, base, cz, yaw, 0, top - 0.03, 0.12, p.len, 0.06, 0.32, C.alu);          // seat plank
    gb.box(cx, base, cz, yaw, 0, top - rise + 0.2, -0.2, p.len, 0.04, 0.26, C.aluDark); // foot plank
  }
  // frames every 2.5 m: a sloping stringer and legs
  const n = Math.max(2, Math.round(p.len / 2.5));
  const sx = -fz, sz = fx;  // along the bank
  for (let k = 0; k <= n; k++) {
    const s = -p.len / 2 + (p.len * k) / n;
    const fxp = p.c[0] + sx * s, fzp = p.c[1] + sz * s;
    const front: [number, number, number] = [fxp + fx * back, base, fzp + fz * back];
    const rear: [number, number, number] = [fxp - fx * back, base + rise * rows, fzp - fz * back];
    strut(gb, front, rear, 0.07, C.aluDark);
    strut(gb, [rear[0], base, rear[2]], rear, 0.07, C.aluDark);
    strut(gb, [fxp, base, fzp], [fxp, base + rise * rows / 2, fzp], 0.06, C.aluDark);
    strut(gb, rear, [rear[0], rear[1] + 1.0, rear[2]], 0.05, C.aluDark);          // back guardrail posts
  }
  const ry = base + rise * rows + 1.0, rb: XZ = [p.c[0] - fx * back, p.c[1] - fz * back];
  strut(gb, [rb[0] - sx * p.len / 2, ry, rb[1] - sz * p.len / 2], [rb[0] + sx * p.len / 2, ry, rb[1] + sz * p.len / 2], 0.05, C.aluDark);
  strut(gb, [rb[0] - sx * p.len / 2, ry - 0.5, rb[1] - sz * p.len / 2], [rb[0] + sx * p.len / 2, ry - 0.5, rb[1] + sz * p.len / 2], 0.04, C.aluDark);
}

function teamBench(gb: GeomBuilder, p: ImPiece, h: HeightAt): void {
  const base = h(p.c[0], p.c[1]), yaw = Math.atan2(p.facing[0], p.facing[1]);
  gb.box(p.c[0], base, p.c[1], yaw, 0, 0.45, 0, p.len, 0.06, 0.4, C.bench);
  gb.box(p.c[0], base, p.c[1], yaw, 0, 0.75, -0.3, p.len, 0.4, 0.05, C.bench);
  const sx = -p.facing[1], sz = p.facing[0];
  for (const s of [-p.len / 2, 0, p.len / 2]) {
    const x = p.c[0] + sx * s, z = p.c[1] + sz * s;
    gb.box(x, base, z, yaw, 0, 0.22, 0, 0.06, 0.44, 0.35, C.post);
    gb.box(x, base, z, yaw, 0, 1.15, -0.55, 0.07, 2.3, 0.07, C.post);   // canopy frame
  }
  gb.box(p.c[0], base, p.c[1], yaw, 0, 2.32, -0.1, p.len + 0.4, 0.06, 1.5, C.canopy);   // canopy roof
  gb.box(p.c[0], base, p.c[1], yaw, 0, 1.5, -0.6, p.len + 0.4, 1.6, 0.03, C.canopy);     // back panel
}

/** A pipe-frame scaffold tower (filming platform): 3 x 3 m, lifts every 2 m, deck at 6.5 m with guardrails, a ladder. */
function scaffoldTower(gb: GeomBuilder, p: ImPiece, h: HeightAt): void {
  const base = h(p.c[0], p.c[1]), half = 1.5, deck = 6.5, lift = 2.1667;
  const cs: XZ[] = [[-half, -half], [half, -half], [half, half], [-half, half]].map(([dx, dz]) => [p.c[0] + dx, p.c[1] + dz]);
  for (const [x, z] of cs) {
    strut(gb, [x, base, z], [x, base + deck + 1.1, z], 0.06, C.scaffold);
    gb.box(x, base, z, 0, 0, 0.05, 0, 0.25, 0.1, 0.25, C.post);    // base plate / jack
  }
  for (let l = 1; l <= 3; l++) {
    const y = base + Math.min(deck, l * lift);
    for (let k = 0; k < 4; k++) {
      const a = cs[k], b = cs[(k + 1) % 4];
      strut(gb, [a[0], y, a[1]], [b[0], y, b[1]], 0.05, C.scaffold);
      // a diagonal brace per face per lift, alternating
      const y0 = base + (l - 1) * lift;
      if ((k + l) % 2) strut(gb, [a[0], y0, a[1]], [b[0], y, b[1]], 0.045, C.scaffold);
      else strut(gb, [b[0], y0, b[1]], [a[0], y, a[1]], 0.045, C.scaffold);
    }
  }
  gb.box(p.c[0], base + deck, p.c[1], 0, 0, 0.04, 0, half * 2, 0.06, half * 2, C.plank);          // deck boards
  for (let k = 0; k < 4; k++) {
    const a = cs[k], b = cs[(k + 1) % 4];
    strut(gb, [a[0], base + deck + 1.05, a[1]], [b[0], base + deck + 1.05, b[1]], 0.05, C.gold);    // guardrail
    strut(gb, [a[0], base + deck + 0.55, a[1]], [b[0], base + deck + 0.55, b[1]], 0.04, C.scaffold); // mid rail
    const yaw = yawOf(a, b), m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    gb.box(m[0], base + deck, m[1], yaw, 0, 0.12, 0, 0.03, 0.15, half * 2, C.board);                 // toe board
  }
  // ladder up the back face (away from the field)
  const bx = p.c[0] - p.facing[0] * (half + 0.05), bz = p.c[1] - p.facing[1] * (half + 0.05), lx = -p.facing[1], lz = p.facing[0];
  for (const s of [-0.22, 0.22]) strut(gb, [bx + lx * s, base, bz + lz * s], [bx + lx * s, base + deck + 1, bz + lz * s], 0.04, C.scaffold);
  for (let y = 0.3; y < deck + 0.9; y += 0.3) strut(gb, [bx - lx * 0.22, base + y, bz - lz * 0.22], [bx + lx * 0.22, base + y, bz + lz * 0.22], 0.03, C.scaffold);
  // a camera on a tripod and a small sunshade at the front edge
  const fx = p.c[0] + p.facing[0] * 0.8, fz = p.c[1] + p.facing[1] * 0.8, top = base + deck + 0.07;
  for (const [dx, dz] of [[0.3, 0], [-0.15, 0.26], [-0.15, -0.26]]) strut(gb, [fx + dx, top, fz + dz], [fx, top + 1.3, fz], 0.025, C.post);
  gb.box(fx, top + 1.42, fz, Math.atan2(p.facing[0], p.facing[1]), 0, 0, 0, 0.18, 0.22, 0.4, C.post);
  for (const [dx, dz] of [[-half + 0.1, -half + 0.1], [half - 0.1, -half + 0.1], [half - 0.1, half - 0.1], [-half + 0.1, half - 0.1]]) {
    strut(gb, [p.c[0] + dx, top, p.c[1] + dz], [p.c[0] + dx, top + 2.4, p.c[1] + dz], 0.04, C.scaffold);
  }
  gb.box(p.c[0], top + 2.45, p.c[1], 0, 0, 0, 0, half * 2, 0.05, half * 2, C.screen);   // shade canopy
}

export function buildIntramuralField(f: IntramuralField, h: HeightAt): THREE.Group {
  const group = new THREE.Group();
  group.name = 'intramural-field';
  group.add(turfMesh(f, h));
  const gb = new GeomBuilder(), lamps = new GeomBuilder();
  const chain = new Fabric(0.4), netting = new Fabric(0.6), goalNet = new Fabric(0.25);

  // perimeter fence: posts every 3 m, top and bottom rails, chain-link; windscreen on the short ends; netting on the long sides
  for (const r of f.runs) {
    const len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
    const yaw = yawOf(r.a, r.b), n = Math.max(1, Math.round(len / 3));
    for (let k = 0; k <= n; k++) {
      const t = k / n, x = r.a[0] + (r.b[0] - r.a[0]) * t, z = r.a[1] + (r.b[1] - r.a[1]) * t, y = h(x, z);
      const s = k === 0 || k === n ? 0.1 : 0.065;
      gb.box(x, y, z, yaw, 0, IM_FENCE_H / 2, 0, s, IM_FENCE_H + 0.05, s, C.post);
    }
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      const pa: XZ = [r.a[0] + (r.b[0] - r.a[0]) * t0, r.a[1] + (r.b[1] - r.a[1]) * t0], pb: XZ = [r.a[0] + (r.b[0] - r.a[0]) * t1, r.a[1] + (r.b[1] - r.a[1]) * t1];
      const ya = h(pa[0], pa[1]), yb = h(pb[0], pb[1]);
      strut(gb, [pa[0], ya + IM_FENCE_H, pa[1]], [pb[0], yb + IM_FENCE_H, pb[1]], 0.05, C.rail);
      strut(gb, [pa[0], ya + 0.08, pa[1]], [pb[0], yb + 0.08, pb[1]], 0.04, C.rail);
      if (r.screen) {
        // windscreen fabric just on the field side of the chain-link, gold band along its top
        const nx = -(pb[1] - pa[1]) / (len / n), nz = (pb[0] - pa[0]) / (len / n), side = r.a[1] < (f.fence.z0 + f.fence.z1) / 2 ? 1 : -1;
        const o = 0.04 * side;
        gb.box((pa[0] + pb[0]) / 2 + nx * o, (ya + yb) / 2, (pa[1] + pb[1]) / 2 + nz * o, yaw, 0, 1.0, 0, 0.02, 1.7, len / n + 0.01, C.screen);
        gb.box((pa[0] + pb[0]) / 2 + nx * o * 1.3, (ya + yb) / 2, (pa[1] + pb[1]) / 2 + nz * o * 1.3, yaw, 0, 1.78, 0, 0.02, 0.12, len / n + 0.01, C.gold);
      }
    }
    chain.wall(r.a, r.b, h, 0.04, IM_FENCE_H - 0.02);
    if (r.net) netting.wall(r.a, r.b, h, IM_FENCE_H, IM_NET_H - 0.1);
  }
  // netting poles, a top cable between them
  for (const p of f.netPoles) {
    const y = h(p[0], p[1]);
    gb.box(p[0], y, p[1], 0, 0, IM_NET_H / 2, 0, 0.16, IM_NET_H, 0.16, C.post);
  }
  for (const r of f.runs.filter((q) => q.net)) {
    strut(gb, [r.a[0], h(r.a[0], r.a[1]) + IM_NET_H - 0.05, r.a[1]], [r.b[0], h(r.b[0], r.b[1]) + IM_NET_H - 0.05, r.b[1]], 0.03, C.post);
    strut(gb, [r.a[0], h(r.a[0], r.a[1]) + IM_FENCE_H + 0.02, r.a[1]], [r.b[0], h(r.b[0], r.b[1]) + IM_FENCE_H + 0.02, r.b[1]], 0.03, C.post);
  }
  // gate jambs: heavier posts with a cross brace overhead on the netting sides
  for (const g of f.gates) {
    const dx = g.along === 'x' ? g.width / 2 : 0, dz = g.along === 'z' ? g.width / 2 : 0;
    for (const s of [-1, 1]) { const x = g.c[0] + s * dx, z = g.c[1] + s * dz; gb.box(x, h(x, z), z, 0, 0, IM_FENCE_H / 2 + 0.05, 0, 0.12, IM_FENCE_H + 0.15, 0.12, C.post); }
  }

  // light towers: tapered steel pole, a head frame of 2 x 4 lamps aimed at the field, a ladder cage and a service box
  for (const l of f.lights) {
    const y = h(l.c[0], l.c[1]), yaw = Math.atan2(l.facing[0], l.facing[1]);
    gb.box(l.c[0], y, l.c[1], 0, 0, 0.4, 0, 0.9, 0.8, 0.9, '#9a9690');                       // footing
    gb.box(l.c[0], y, l.c[1], 0, 0, IM_LIGHT_H * 0.3, 0, 0.42, IM_LIGHT_H * 0.6, 0.42, C.pole);
    gb.box(l.c[0], y, l.c[1], 0, 0, IM_LIGHT_H * 0.8, 0, 0.3, IM_LIGHT_H * 0.4 + 0.1, 0.3, C.pole);
    gb.box(l.c[0], y, l.c[1], yaw, -0.45, 1.2, 0, 0.4, 0.7, 0.25, '#55595c');                // service box
    const hy = y + IM_LIGHT_H;
    gb.box(l.c[0], hy, l.c[1], yaw, 0, 0, 0.2, 4.2, 0.12, 0.12, C.pole);                       // lower cross-arm
    gb.box(l.c[0], hy, l.c[1], yaw, 0, 1.2, 0.2, 4.2, 0.12, 0.12, C.pole);                     // upper cross-arm
    for (let row = 0; row < 2; row++) {
      for (let k = 0; k < 4; k++) {
        const ox = -1.5 + k, oy = 0.35 + row * 1.2;
        gb.box(l.c[0], hy, l.c[1], yaw, ox, oy, 0.35, 0.7, 0.5, 0.3, C.lampBack);
        lamps.box(l.c[0], hy, l.c[1], yaw, ox, oy - 0.02, 0.52, 0.6, 0.4, 0.03, '#fff6dc');
      }
    }
  }

  // goals: white posts and crossbar, back stays, nets
  for (const g of f.goals) {
    const y = h(g.c[0], g.c[1]), hw = 3.66, gh = 2.44, depth = 2;
    const back = g.c[0] - g.dir * depth;
    for (const s of [-1, 1]) {
      const z = g.c[1] + s * hw;
      strut(gb, [g.c[0], y, z], [g.c[0], y + gh, z], 0.12, C.goal);
      strut(gb, [g.c[0], y + gh, z], [back, y + 1.2, z], 0.05, C.goal);
      strut(gb, [back, y + 1.2, z], [back, y, z], 0.05, C.goal);
      strut(gb, [g.c[0], y + 0.03, z], [back, y + 0.03, z], 0.05, C.goal);
      goalNet.quad([g.c[0], y, z], [back, y, z], [back, y + 1.2, z], [g.c[0], y + gh, z]);
    }
    strut(gb, [g.c[0], y + gh, g.c[1] - hw - 0.06], [g.c[0], y + gh, g.c[1] + hw + 0.06], 0.12, C.goal);
    strut(gb, [back, y + 0.03, g.c[1] - hw], [back, y + 0.03, g.c[1] + hw], 0.05, C.goal);
    strut(gb, [back, y + 1.2, g.c[1] - hw], [back, y + 1.2, g.c[1] + hw], 0.05, C.goal);
    goalNet.quad([back, y, g.c[1] - hw], [back, y, g.c[1] + hw], [back, y + 1.2, g.c[1] + hw], [back, y + 1.2, g.c[1] - hw]);
    goalNet.quad([back, y + 1.2, g.c[1] - hw], [back, y + 1.2, g.c[1] + hw], [g.c[0], y + gh, g.c[1] + hw], [g.c[0], y + gh, g.c[1] - hw]);
  }

  // corner flags
  for (const fd of f.fields) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = fd.c[0] + sx * fd.len / 2, z = fd.c[1] + sz * fd.wid / 2, y = h(x, z);
      gb.box(x, y, z, 0, 0, 0.75, 0, 0.03, 1.5, 0.03, '#f0f0ea');
      gb.box(x, y, z, 0, 0.18, 1.32, 0, 0.36, 0.28, 0.01, C.gold);
    }
  }

  for (const b of f.bleachers) bleacher(gb, b, h);
  for (const b of f.benches) teamBench(gb, b, h);
  scaffoldTower(gb, f.tower, h);

  const solid = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.25 }));
  solid.name = 'intramural:structures'; solid.castShadow = true; solid.receiveShadow = true; solid.matrixAutoUpdate = false;
  group.add(solid);
  const lampMesh = new THREE.Mesh(lamps.build(), new THREE.MeshStandardMaterial({ vertexColors: true, emissive: new THREE.Color('#ffe9b8'), emissiveIntensity: 0.9, roughness: 0.3 }));
  lampMesh.name = 'intramural:lamps'; lampMesh.matrixAutoUpdate = false;
  group.add(lampMesh);
  group.add(chain.mesh(meshTexture('rgba(30, 33, 35, 1)', 2.4, 16), 'intramural:chainlink'));
  group.add(netting.mesh(meshTexture('rgba(25, 27, 29, 1)', 1.1, 26), 'intramural:netting', '#ffffff', 0.7));
  group.add(goalNet.mesh(meshTexture('rgba(245, 245, 240, 1)', 2, 16), 'intramural:goal-nets'));
  return group;
}
