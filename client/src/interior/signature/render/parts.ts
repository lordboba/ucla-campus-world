// Renders the kit of parts (PartSpec) of a signature interior: columns and
// capitals, pilasters, arcades, domes, chandeliers and sconces, shelving, tables
// and lamps, theatre seating (instanced), proscenium and curtain, organ facade,
// counters, sofas, display cases, plaques, signs, artwork placeholders, rugs,
// plants, railings — all original procedural geometry.

import * as THREE from 'three';
import { KIT_THREE, type RenderKit } from './kit.ts';
import { seatingSegments } from '../author.ts';
import { boundsOf, dirVec, type Vec2 } from '../geom.ts';
import { spaceHeightAt } from '../nav.ts';
import type { ColumnOrder, PartSpec, SpaceRec } from '../types.ts';
import { disposeTree, signMesh, signTexture } from '../../signs.ts';
import { boxGeo, edgeMatrix, polyGeo, wallGeo, type Hole } from './batch.ts';
import { PAINT, shade } from './materials.ts';
import { balustrade, buildDome, type ShellCtx } from './shell.ts';

const M4 = (): THREE.Matrix4 => new THREE.Matrix4();
const WARM = '#ffe3ad';

/** Column pieces in local space (base at y = 0), radius r, height h. */
function columnPieces(order: ColumnOrder, r: number, h: number, color: string, cap: string): { geo: THREE.BufferGeometry; m: THREE.Matrix4; color: string }[] {
  const out: { geo: THREE.BufferGeometry; m: THREE.Matrix4; color: string }[] = [];
  const add = (geo: THREE.BufferGeometry, y: number, c = color, m = M4()): void => { out.push({ geo, m: m.setPosition(0, y, 0), color: c }); };
  if (order === 'square') {
    add(boxGeo(r * 2.3, 0.25, r * 2.3), 0.125);
    add(boxGeo(r * 2, h - 0.55, r * 2), 0.25 + (h - 0.55) / 2);
    add(boxGeo(r * 2.5, 0.3, r * 2.5), h - 0.15, cap);
    return out;
  }
  if (order === 'modern') { add(new THREE.CylinderGeometry(r, r, h, 20), h / 2); return out; }
  const plinth = order === 'romanesque' ? r * 0.5 : r * 0.35;
  add(boxGeo(r * 2.6, plinth, r * 2.6), plinth / 2);
  add(new THREE.TorusGeometry(r * 1.02, r * 0.16, 6, 20).rotateX(Math.PI / 2), plinth + r * 0.12);
  const capH = order === 'corinthian' ? r * 2.4 : order === 'ionic' ? r * 1.0 : r * 0.9;
  const shaftH = h - plinth - r * 0.25 - capH;
  add(new THREE.CylinderGeometry(r * 0.86, r, shaftH, order === 'doric' ? 20 : 16), plinth + r * 0.25 + shaftH / 2);
  const y = plinth + r * 0.25 + shaftH;
  add(new THREE.TorusGeometry(r * 0.88, r * 0.08, 5, 18).rotateX(Math.PI / 2), y);
  if (order === 'corinthian') {
    add(new THREE.CylinderGeometry(r * 1.3, r * 0.88, capH * 0.8, 16, 1, true), y + capH * 0.4, cap);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, m = M4().makeRotationY(-a);
      m.premultiply(M4().makeTranslation(Math.cos(a) * r * 0.98, 0, Math.sin(a) * r * 0.98));
      out.push({ geo: boxGeo(r * 0.55, capH * 0.45, r * 0.12), m: m.setPosition(Math.cos(a) * r * 0.98, y + capH * 0.25, Math.sin(a) * r * 0.98), color: shade(cap, 0.92) });
      const m2 = M4().makeRotationY(-a + Math.PI / 8);
      out.push({ geo: boxGeo(r * 0.5, capH * 0.35, r * 0.1), m: m2.setPosition(Math.cos(a + Math.PI / 8) * r * 1.12, y + capH * 0.55, Math.sin(a + Math.PI / 8) * r * 1.12), color: cap });
    }
    add(boxGeo(r * 2.9, capH * 0.2, r * 2.9), y + capH * 0.9, cap);
  } else if (order === 'ionic') {
    add(new THREE.CylinderGeometry(r * 1.1, r * 0.9, capH * 0.4, 16), y + capH * 0.2, cap);
    add(boxGeo(r * 2.7, capH * 0.25, r * 1.4), y + capH * 0.55, cap);
    for (const sx of [-1, 1]) out.push({ geo: new THREE.TorusGeometry(r * 0.32, r * 0.1, 6, 14), m: M4().makeRotationY(Math.PI / 2).setPosition(sx * r * 1.25, y + capH * 0.45, 0), color: cap });
    add(boxGeo(r * 2.4, capH * 0.18, r * 2.4), y + capH * 0.85, cap);
  } else if (order === 'romanesque') {
    add(new THREE.CylinderGeometry(r * 1.55, r * 0.9, capH * 0.75, 4, 1).rotateY(Math.PI / 4), y + capH * 0.37, cap);
    add(boxGeo(r * 2.4, capH * 0.25, r * 2.4), y + capH * 0.87, cap);
  } else {
    add(new THREE.CylinderGeometry(r * 1.25, r * 0.88, capH * 0.5, 18), y + capH * 0.25, cap);
    add(boxGeo(r * 2.6, capH * 0.45, r * 2.6), y + capH * 0.75, cap);
  }
  return out;
}

function addColumn(ctx: ShellCtx, at: Vec2, y: number, order: ColumnOrder, r: number, h: number, color: string, cap: string): void {
  const base = M4().setPosition(at[0], y, at[1]);
  for (const p of columnPieces(order, r, h, color, cap)) ctx.batch.add(ctx.kit.plain(), p.geo, { m: base.clone().multiply(p.m), color: p.color });
}

function planeUv(w: number, h: number, uMax: number, vMax = 1): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uMax, uv.getY(i) * vMax);
  return g;
}

/** Unlit textured sign / plaque mesh with tone mapping off (stays readable under AgX). */
function sign(ctx: ShellCtx, tex: THREE.Texture, w: number, h: number, at: Vec2, y: number, facing: Vec2, out = 0.03): THREE.Mesh {
  const m = signMesh(tex, w, h);
  (m.material as THREE.MeshBasicMaterial).toneMapped = false;
  m.position.set(at[0] + facing[0] * out, y, at[1] + facing[1] * out);
  m.rotation.y = Math.atan2(facing[0], facing[1]);
  ctx.root.add(m);
  return m;
}

let seatGeo: THREE.BufferGeometry | null = null;
function seatGeometry(color: string): THREE.BufferGeometry {
  const parts: { g: THREE.BufferGeometry; c: string }[] = [
    { g: boxGeo(0.5, 0.1, 0.46).translate(0, 0.44, -0.02), c: color },
    { g: boxGeo(0.5, 0.55, 0.08).translate(0, 0.74, 0.21), c: color },
    { g: boxGeo(0.06, 0.62, 0.5).translate(-0.27, 0.31, 0), c: '#3a2a1e' },
    { g: boxGeo(0.06, 0.62, 0.5).translate(0.27, 0.31, 0), c: '#3a2a1e' },
  ];
  const P: number[] = [], N: number[] = [], C: number[] = [], col = new THREE.Color();
  for (const { g, c } of parts) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    col.set(c);
    for (let i = 0; i < p.count; i++) { P.push(p.getX(i), p.getY(i), p.getZ(i)); N.push(n.getX(i), n.getY(i), n.getZ(i)); C.push(col.r, col.g, col.b); }
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  return g;
}
void seatGeo;

/** Theatre seats as one InstancedMesh per block. Returns the seat count. */
function buildSeating(ctx: ShellCtx, s: SpaceRec, p: Extract<PartSpec, { type: 'seating' }>): number {
  const spec = p.spec, sw = spec.seatWidth ?? 0.55, aisleW = spec.aisleWidth ?? 1.3, first = spec.firstRow ?? 0;
  const items: { x: number; y: number; z: number; yaw: number }[] = [];
  for (let r = first; r < spec.rows; r++) {
    if (spec.kind === 'radial') {
      const rad = spec.r0 + (r + 0.55) * spec.rowDepth;
      const mid = spec.r0 + (r + 0.5) * spec.rowDepth;
      for (const [a0, a1] of seatingSegments(spec.a0, spec.a1, (spec.aisles ?? []).map((a) => [a, aisleW / mid]))) {
        const n = Math.floor(((a1 - a0) * rad) / sw);
        for (let i = 0; i < n; i++) {
          const a = a0 + ((i + 0.5) * (a1 - a0)) / n, x = spec.center[0] + rad * Math.cos(a), z = spec.center[1] + rad * Math.sin(a);
          items.push({ x, y: spaceHeightAt(s, x, z), z, yaw: Math.atan2(Math.cos(a), Math.sin(a)) });
        }
      }
    } else {
      const d = dirVec(spec.dir), nx = -d[1], nz = d[0], v = (r + 0.55) * spec.rowDepth;
      for (const [u0, u1] of seatingSegments(-spec.width / 2, spec.width / 2, (spec.aisles ?? []).map((u) => [u, aisleW]))) {
        const n = Math.floor((u1 - u0) / sw);
        for (let i = 0; i < n; i++) {
          const u = u0 + ((i + 0.5) * (u1 - u0)) / n, x = spec.origin[0] + nx * u + d[0] * v, z = spec.origin[1] + nz * u + d[1] * v;
          items.push({ x, y: spaceHeightAt(s, x, z), z, yaw: Math.atan2(d[0], d[1]) });
        }
      }
    }
  }
  if (!items.length) return 0;
  const mesh = new THREE.InstancedMesh(seatGeometry(p.color ?? '#7a1f2a'), new THREE.MeshLambertMaterial({ vertexColors: true }), items.length);
  const m = M4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
  items.forEach((it, i) => { q.setFromAxisAngle(up, it.yaw); m.compose(v.set(it.x, it.y, it.z), q, one); mesh.setMatrixAt(i, m); });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.name = 'seats';
  ctx.root.add(mesh);
  return items.length;
}

function chair(ctx: ShellCtx, x: number, y: number, z: number, yaw: number, color = '#5a3a22'): void {
  const base = M4().makeRotationY(yaw).setPosition(x, y, z), pm = ctx.kit.plain();
  ctx.batch.add(pm, boxGeo(0.44, 0.06, 0.42), { m: base.clone().multiply(M4().makeTranslation(0, 0.45, 0)), color });
  ctx.batch.add(pm, boxGeo(0.44, 0.5, 0.05), { m: base.clone().multiply(M4().makeTranslation(0, 0.72, 0.2)), color });
  for (const [lx, lz] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.18], [0.19, 0.18]]) ctx.batch.add(pm, boxGeo(0.04, 0.44, 0.04), { m: base.clone().multiply(M4().makeTranslation(lx, 0.22, lz)), color: shade(color, 0.8) });
}

export function buildPart(ctx: ShellCtx, s: SpaceRec, p: PartSpec): void {
  const { batch, kit } = ctx, pm = kit.plain();
  batch.group = `f${s.floor}`;
  switch (p.type) {
    case 'columns': {
      const o = p.opts, col = o.color ?? '#e6dcc6';
      for (const at of p.points) addColumn(ctx, at, p.y, o.order ?? 'doric', o.radius, o.height, col, o.capitalColor ?? col);
      return;
    }
    case 'pilasters': {
      const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
      for (let i = 0; i < p.count; i++) {
        const t = p.count === 1 ? 0.5 : i / (p.count - 1), at: Vec2 = [p.a[0] + (p.b[0] - p.a[0]) * t, p.a[1] + (p.b[1] - p.a[1]) * t];
        const yaw = -Math.atan2(p.b[1] - p.a[1], p.b[0] - p.a[0]), col = p.color ?? '#e3d8c2', base = M4().makeRotationY(yaw).setPosition(at[0], p.y, at[1]);
        batch.add(pm, boxGeo(p.width, p.height - 0.6, p.depth), { m: base.clone().multiply(M4().makeTranslation(0, 0.3 + (p.height - 0.6) / 2, 0)), color: col });
        batch.add(pm, boxGeo(p.width * 1.25, 0.3, p.depth * 1.8), { m: base.clone().multiply(M4().makeTranslation(0, 0.15, 0)), color: shade(col, 0.9) });
        batch.add(pm, boxGeo(p.width * 1.35, 0.35, p.depth * 2.2), { m: base.clone().multiply(M4().makeTranslation(0, p.height - 0.17, 0)), color: shade(col, 0.95) });
      }
      void len;
      return;
    }
    case 'arcade': {
      const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), bay = len / p.bays, cr = p.columnRadius;
      const holes: Hole[] = [];
      for (let i = 0; i < p.bays; i++) { const s0 = i * bay + cr * 1.2, s1 = (i + 1) * bay - cr * 1.2; holes.push({ s0, s1, bottom: 0, top: p.spring + (p.top === 'round' ? (s1 - s0) / 2 : (s1 - s0) * 0.75), shape: p.top }); }
      const h = p.spring + (bay - cr * 2.4) * (p.top === 'round' ? 0.5 : 0.75) + 0.45 + p.wallAbove;
      const wm = kit.wall({ kind: 'stone', color: p.color ?? '#d8ccb4' });
      batch.add(wm.key, wallGeo(len, h, p.depth, holes.map((x) => ({ ...x, s0: Math.max(0.03, x.s0), s1: Math.min(len - 0.03, x.s1) }))), { m: edgeMatrix(p.a, p.b, p.y).multiply(M4().makeTranslation(0, 0, -p.depth / 2)), uvScale: wm.size });
      for (let i = 0; i <= p.bays; i++) {
        const t = i / p.bays;
        addColumn(ctx, [p.a[0] + (p.b[0] - p.a[0]) * t, p.a[1] + (p.b[1] - p.a[1]) * t], p.y, p.order, cr, p.spring, p.color ?? '#ddd2bc', p.color ?? '#ddd2bc');
      }
      return;
    }
    case 'dome': {
      const pts: Vec2[] = p.outline ?? Array.from({ length: 40 }, (_, i) => [p.center[0] + p.radius * Math.cos((i / 40) * Math.PI * 2), p.center[1] + p.radius * Math.sin((i / 40) * Math.PI * 2)] as Vec2);
      buildDome(ctx, pts, p.center, p.springY, { rise: p.rise, drum: p.drum, drumWindows: p.drumWindows, lantern: p.lantern, oculus: p.oculus, ribs: p.ribs, coffered: p.coffered, color: p.color, accent: p.accent, pattern: p.pattern });
      return;
    }
    case 'chandelier': {
      const col = p.color ?? '#b8924a', g = kit.glow(), R = p.radius, x = p.at[0], z = p.at[1];
      batch.beam(pm, new THREE.Vector3(x, p.ceilY, z), new THREE.Vector3(x, p.y + (p.style === 'pendant' ? 0.25 : 0.5), z), 0.03, 0.03, '#3a3026');
      if (p.style === 'ring' || p.style === 'tiered') {
        const rings = p.style === 'tiered' ? [[R, 0], [R * 0.65, 0.55], [R * 0.35, 1.0]] : [[R, 0]];
        for (const [rr, dy] of rings) {
          batch.add(pm, new THREE.TorusGeometry(rr, 0.04, 6, 28).rotateX(Math.PI / 2), { m: M4().setPosition(x, p.y + dy, z), color: col });
          const n = Math.max(6, Math.round(rr * 9));
          for (let k = 0; k < n; k++) {
            const a = (k / n) * Math.PI * 2, cx = x + rr * Math.cos(a), cz = z + rr * Math.sin(a);
            batch.add(pm, boxGeo(0.035, 0.14, 0.035), { m: M4().setPosition(cx, p.y + dy + 0.09, cz), color: '#efe6d2' });
            batch.add(g, new THREE.SphereGeometry(0.045, 6, 4), { m: M4().setPosition(cx, p.y + dy + 0.2, cz), color: WARM });
          }
          for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2; batch.beam(pm, new THREE.Vector3(x, p.y + dy + 0.6, z), new THREE.Vector3(x + rr * Math.cos(a), p.y + dy, z + rr * Math.sin(a)), 0.02, 0.02, col); }
        }
        batch.add(pm, new THREE.SphereGeometry(0.14, 8, 6), { m: M4().setPosition(x, p.y - 0.15, z), color: col });
      } else if (p.style === 'lantern') {
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) batch.add(pm, boxGeo(0.04, R * 1.8, 0.04), { m: M4().setPosition(x + dx * R * 0.5, p.y, z + dz * R * 0.5), color: '#2f2a24' });
        batch.add(pm, boxGeo(R * 1.15, 0.08, R * 1.15), { m: M4().setPosition(x, p.y + R * 0.9, z), color: '#2f2a24' });
        batch.add(pm, boxGeo(R * 1.15, 0.06, R * 1.15), { m: M4().setPosition(x, p.y - R * 0.9, z), color: '#2f2a24' });
        batch.add(g, boxGeo(R * 0.9, R * 1.6, R * 0.9), { m: M4().setPosition(x, p.y, z), color: '#ffdca0' });
      } else if (p.style === 'globe') {
        batch.add(g, new THREE.SphereGeometry(R * 0.5, 16, 12), { m: M4().setPosition(x, p.y, z), color: '#fff0d0' });
        batch.add(pm, new THREE.CylinderGeometry(0.08, 0.12, 0.12, 10), { m: M4().setPosition(x, p.y + R * 0.5, z), color: col });
      } else {
        batch.add(pm, new THREE.CylinderGeometry(0.06, R, R * 0.6, 16, 1, true), { m: M4().setPosition(x, p.y, z), color: '#26422f' });
        batch.add(g, new THREE.CircleGeometry(R * 0.92, 16).rotateX(Math.PI / 2), { m: M4().setPosition(x, p.y - R * 0.28, z), color: '#fff1d2' });
      }
      return;
    }
    case 'sconce': {
      const yaw = Math.atan2(p.facing[0], p.facing[1]), base = M4().makeRotationY(yaw).setPosition(p.at[0], p.y, p.at[1]);
      batch.add(pm, boxGeo(0.16, 0.28, 0.04), { m: base.clone().multiply(M4().makeTranslation(0, 0, 0.02)), color: p.color ?? '#b8924a' });
      batch.add(pm, boxGeo(0.04, 0.04, 0.22), { m: base.clone().multiply(M4().makeTranslation(0, -0.04, 0.12)), color: p.color ?? '#b8924a' });
      batch.add(kit.glow(), new THREE.CylinderGeometry(0.09, 0.06, 0.2, 10), { m: base.clone().multiply(M4().makeTranslation(0, 0.06, 0.22)), color: '#ffe0a6' });
      return;
    }
    case 'bookshelf': {
      const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), yaw = -Math.atan2(p.b[1] - p.a[1], p.b[0] - p.a[0]);
      const c: Vec2 = [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2], base = M4().makeRotationY(yaw).setPosition(c[0], p.y, c[1]), wood = p.color ?? '#5a3a22';
      batch.add(pm, boxGeo(len, p.height, p.depth), { m: base.clone().multiply(M4().makeTranslation(0, p.height / 2, 0)), color: wood });
      batch.add(pm, boxGeo(len + 0.1, 0.1, p.depth + 0.08), { m: base.clone().multiply(M4().makeTranslation(0, p.height + 0.05, 0)), color: shade(wood, 0.85) });
      const books = kit.painted('books', PAINT.books, 256);
      for (const sg of p.doubleSided ? [1, -1] : [1]) {
        const m = base.clone().multiply(M4().makeTranslation(0, p.height / 2 + 0.02, sg * (p.depth / 2 + 0.005))).multiply(M4().makeRotationY(sg > 0 ? 0 : Math.PI));
        batch.add(books, planeUv(len - 0.06, p.height - 0.16, len / 1.1), { m, ao: null });
      }
      return;
    }
    case 'table': {
      const col = p.color ?? '#6b4528', base = M4().makeRotationY(p.rot).setPosition(p.at[0], p.y, p.at[1]);
      if (p.round) {
        batch.add(pm, new THREE.CylinderGeometry(p.length / 2, p.length / 2, 0.04, 20), { m: base.clone().multiply(M4().makeTranslation(0, p.height, 0)), color: col });
        batch.add(pm, new THREE.CylinderGeometry(0.05, 0.22, p.height, 8), { m: base.clone().multiply(M4().makeTranslation(0, p.height / 2, 0)), color: '#2b2622' });
        if (p.chairs) for (const a of [0, Math.PI]) { const cx = p.at[0] + Math.sin(a) * (p.length / 2 + 0.35), cz = p.at[1] + Math.cos(a) * (p.length / 2 + 0.35); chair(ctx, cx, p.y, cz, a, '#3d3a36'); }
        return;
      }
      batch.add(pm, boxGeo(p.length, 0.06, p.width), { m: base.clone().multiply(M4().makeTranslation(0, p.height, 0)), color: col });
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) batch.add(pm, boxGeo(0.08, p.height, 0.08), { m: base.clone().multiply(M4().makeTranslation(lx * (p.length / 2 - 0.12), p.height / 2, lz * (p.width / 2 - 0.1))), color: shade(col, 0.8) });
      if (p.chairs) {
        const n = Math.max(1, Math.floor(p.length / 0.85));
        for (let i = 0; i < n; i++) for (const sg of [-1, 1]) {
          const lx = -p.length / 2 + ((i + 0.5) * p.length) / n, lz = sg * (p.width / 2 + 0.32);
          const w = new THREE.Vector3(lx, 0, lz).applyMatrix4(base);
          chair(ctx, w.x, p.y, w.z, p.rot + (sg > 0 ? 0 : Math.PI), col);
        }
      }
      for (let i = 0; i < p.lamps; i++) {
        const lx = -p.length / 2 + ((i + 0.5) * p.length) / p.lamps, lm = base.clone().multiply(M4().makeTranslation(lx, p.height, 0));
        batch.add(pm, new THREE.CylinderGeometry(0.02, 0.07, 0.36, 8), { m: lm.clone().multiply(M4().makeTranslation(0, 0.18, 0)), color: '#b8924a' });
        batch.add(pm, boxGeo(0.42, 0.1, 0.18), { m: lm.clone().multiply(M4().makeTranslation(0, 0.4, 0)), color: p.lampColor ?? '#1f6b3a' });
        batch.add(kit.glow(), boxGeo(0.36, 0.015, 0.12), { m: lm.clone().multiply(M4().makeTranslation(0, 0.345, 0)), color: '#fff0c8' });
      }
      return;
    }
    case 'seating': buildSeating(ctx, s, p); return;
    case 'proscenium': {
      const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), ux = (p.b[0] - p.a[0]) / len, uz = (p.b[1] - p.a[1]) / len, ext = 1.2;
      const a: Vec2 = [p.a[0] - ux * ext, p.a[1] - uz * ext], b: Vec2 = [p.b[0] + ux * ext, p.b[1] + uz * ext];
      // round: a semicircular head springing at `height`
      const hole: Hole = { s0: ext, s1: ext + len, bottom: 0, top: p.height + (p.top === 'round' ? len / 2 : 0), shape: p.top === 'round' ? 'round' : 'flat' };
      const col = p.color ?? '#b89a5a';
      const top = hole.top + 1.2;
      batch.add(pm, wallGeo(len + 2 * ext, top, p.depth, [hole]), { m: edgeMatrix(a, b, p.y).multiply(M4().makeTranslation(0, 0, -p.depth / 2)), color: col });
      if (p.curtain) {
        const cm = kit.plain(THREE.DoubleSide), sp = p.height;
        const drape = (s0: number, s1: number, h: number, y0: number, folds: number): void => {
          const g = new THREE.PlaneGeometry(s1 - s0, h, folds * 4, 1);
          const pos = g.getAttribute('position') as THREE.BufferAttribute;
          for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin((pos.getX(i) / (s1 - s0)) * folds * Math.PI * 2) * 0.12);
          g.computeVertexNormals();
          batch.add(cm, g, { m: edgeMatrix(a, b, p.y).multiply(M4().makeTranslation((s0 + s1) / 2, y0 + h / 2, -p.depth / 2 - 0.3)), color: p.curtain, ao: (_x, y) => 0.7 + 0.3 * Math.min(1, (y - p.y) / 3) });
        };
        drape(ext, ext + len * 0.28, sp, 0, 6);
        drape(ext + len * 0.72, ext + len, sp, 0, 6);
        drape(ext, ext + len, 1.1, sp - 1.1, 14);
      }
      return;
    }
    case 'organ': {
      const yaw = Math.atan2(p.facing[0], p.facing[1]), base = M4().makeRotationY(yaw).setPosition(p.at[0], p.y, p.at[1]), wood = p.color ?? '#6b4528';
      batch.add(pm, boxGeo(p.width, p.height * 0.35, 1.0), { m: base.clone().multiply(M4().makeTranslation(0, p.height * 0.175, -0.6)), color: wood });
      batch.add(pm, boxGeo(p.width + 0.3, 0.2, 1.2), { m: base.clone().multiply(M4().makeTranslation(0, p.height * 0.35, -0.6)), color: shade(wood, 0.8) });
      const towers = [[-0.38, 0.75], [0, 1], [0.38, 0.75]], tw = p.width / 3.2;
      for (const [tx, th] of towers) {
        const n = 7;
        for (let i = 0; i < n; i++) {
          const fx = tx * p.width + (i - (n - 1) / 2) * (tw / n), len = (p.height * 0.62) * th * (1 - Math.abs(i - (n - 1) / 2) * 0.06), r = tw / n * 0.42;
          batch.add(pm, new THREE.CylinderGeometry(r, r, len, 10), { m: base.clone().multiply(M4().makeTranslation(fx, p.height * 0.36 + len / 2, -0.3)), color: '#cfc8b8' });
          batch.add(pm, new THREE.ConeGeometry(r, r * 2, 10).rotateX(Math.PI), { m: base.clone().multiply(M4().makeTranslation(fx, p.height * 0.36 - r, -0.3)), color: '#bfb8a8' });
          batch.add(pm, boxGeo(r * 1.1, r * 0.7, 0.02), { m: base.clone().multiply(M4().makeTranslation(fx, p.height * 0.36 + r * 3, -0.3 + r)), color: '#2a2622' });
        }
        batch.add(pm, boxGeo(tw * 1.1, 0.25, 0.9), { m: base.clone().multiply(M4().makeTranslation(tx * p.width, p.height * 0.36 + p.height * 0.62 * th + 0.15, -0.45)), color: wood });
      }
      return;
    }
    case 'counter': {
      const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), yaw = -Math.atan2(p.b[1] - p.a[1], p.b[0] - p.a[0]);
      const base = M4().makeRotationY(yaw).setPosition((p.a[0] + p.b[0]) / 2, p.y, (p.a[1] + p.b[1]) / 2), wm = kit.wall({ kind: 'panel', color: p.color ?? '#6b4528' });
      batch.add(wm.key, boxGeo(len, p.height - 0.05, p.depth), { m: base.clone().multiply(M4().makeTranslation(0, (p.height - 0.05) / 2, 0)), uvScale: wm.size });
      batch.add(pm, boxGeo(len + 0.08, 0.05, p.depth + 0.12), { m: base.clone().multiply(M4().makeTranslation(0, p.height - 0.025, 0)), color: p.top ?? '#2f2a26' });
      return;
    }
    case 'sofa': {
      const base = M4().makeRotationY(p.rot).setPosition(p.at[0], p.y, p.at[1]), col = p.color ?? '#6b2f35';
      batch.add(pm, boxGeo(p.length, 0.42, 0.9), { m: base.clone().multiply(M4().makeTranslation(0, 0.21, 0)), color: col });
      batch.add(pm, boxGeo(p.length, 0.5, 0.22), { m: base.clone().multiply(M4().makeTranslation(0, 0.62, 0.34)), color: shade(col, 0.9) });
      for (const sx of [-1, 1]) batch.add(pm, boxGeo(0.2, 0.62, 0.9), { m: base.clone().multiply(M4().makeTranslation(sx * (p.length / 2 - 0.1), 0.31, 0)), color: shade(col, 0.85) });
      return;
    }
    case 'displayCase': {
      const base = M4().makeRotationY(p.rot).setPosition(p.at[0], p.y, p.at[1]);
      batch.add(pm, boxGeo(p.w, 0.85, p.d), { m: base.clone().multiply(M4().makeTranslation(0, 0.425, 0)), color: p.color ?? '#4a3220' });
      batch.add(pm, boxGeo(p.w * 0.3, 0.2, p.d * 0.3), { m: base.clone().multiply(M4().makeTranslation(0, 0.95, 0)), color: '#c9b48a' });
      const glass = 'glass-case';
      kit.get(glass, () => ({ transparent: true, opacity: 0.22 }));
      batch.add(glass, boxGeo(p.w, p.h - 0.85, p.d), { m: base.clone().multiply(M4().makeTranslation(0, 0.85 + (p.h - 0.85) / 2, 0)), color: '#dfeef5', ao: null });
      return;
    }
    case 'plaque': {
      const yaw = Math.atan2(p.facing[0], p.facing[1]);
      batch.add(pm, boxGeo(p.w + 0.08, p.h + 0.08, 0.04), { m: M4().makeRotationY(yaw).setPosition(p.at[0], p.y, p.at[1]), color: '#6b5226', ao: null });
      const tex = signTexture([
        { text: p.fact.title, size: 40, weight: 800, color: '#f3e6c4' },
        { text: p.fact.text, size: 24, weight: 500, color: '#efe4c8', gap: 10 },
        ...(p.fact.source ? [{ text: `Source: ${p.fact.source.replace(/^https?:\/\//, '')}`, size: 17, weight: 500, color: '#c9b78e', gap: 10, wrap: false }] : []),
        { text: 'Press E to read', size: 18, weight: 700, color: '#d9b45a', gap: 8 },
      ], { width: 512, height: Math.round((512 * p.h) / p.w), background: '#4a3a1e', border: '#b8924a', padding: 26 });
      sign(ctx, tex, p.w, p.h, p.at, p.y, p.facing, 0.025);
      return;
    }
    case 'sign': {
      const tex = signTexture([
        { text: p.text, size: 56, weight: 800, color: p.color ?? '#ffffff', align: 'center', wrap: false },
        ...(p.sub ? [{ text: p.sub, size: 26, color: p.color ?? '#ffffff', align: 'center' as const, wrap: false, gap: 4 }] : []),
      ], { width: 512, height: Math.max(64, Math.round((512 * p.h) / p.w)), background: p.background ?? '#12304d', vcenter: true });
      sign(ctx, tex, p.w, p.h, p.at, p.y, p.facing, 0.02);
      return;
    }
    case 'artwork': {
      const yaw = Math.atan2(p.facing[0], p.facing[1]);
      batch.add(pm, boxGeo(p.w + 0.16, p.h + 0.16, 0.06), { m: M4().makeRotationY(yaw).setPosition(p.at[0], p.y, p.at[1]), color: '#3a2a18', ao: null });
      const pal = p.palette ?? ['#e9dcc0', '#b5442e', '#2f5f8a', '#d9a63a', '#3f6b45', '#2a2622'];
      const key = kit.painted(`art:${p.seed}:${pal.join(',')}`, PAINT.abstract(pal), 256);
      batch.add(key, new THREE.PlaneGeometry(p.w, p.h), { m: M4().makeRotationY(yaw).setPosition(p.at[0] + p.facing[0] * 0.035, p.y, p.at[1] + p.facing[1] * 0.035), ao: null });
      const label = signTexture([{ text: p.title, size: 26, weight: 700, color: '#1b2533' }, ...(p.credit ? [{ text: p.credit, size: 20, weight: 500, color: '#3a3f47', gap: 4 }] : [])], { width: 512, height: 110, background: '#f4f1e8', padding: 14 });
      sign(ctx, label, Math.min(1.4, p.w), Math.min(1.4, p.w) * 110 / 512, p.at, p.y - p.h / 2 - 0.3, p.facing, 0.03);
      return;
    }
    case 'box': {
      const m = M4().makeRotationY(p.rot).setPosition(p.at[0], p.y + p.h / 2, p.at[1]);
      const mat = p.mat === 'stone' || p.mat === 'plaster' ? kit.wall({ kind: p.mat, color: p.color }) : p.mat === 'wood' || p.mat === 'marble' ? kit.floor({ kind: p.mat, color: p.color }) : null;
      if (mat) batch.add(mat.key, boxGeo(p.w, p.h, p.d), { m, uvScale: mat.size });
      else batch.add(pm, boxGeo(p.w, p.h, p.d), { m, color: p.color });
      return;
    }
    case 'rug': {
      const b = boundsOf(p.shape), key = kit.painted(`rug:${p.color}:${p.color2}`, PAINT.rug(p.color, p.color2 ?? '#c9a55f'), 256);
      const g = polyGeo(p.shape, p.y + 0.012);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - b.minX) / (b.maxX - b.minX), (-uv.getY(i) - b.minZ) / (b.maxZ - b.minZ));
      batch.add(key, g, { ao: null });
      return;
    }
    case 'plant': {
      const k = p.size;
      batch.add(pm, new THREE.CylinderGeometry(0.28 * k, 0.2 * k, 0.5 * k, 12), { m: M4().setPosition(p.at[0], p.y + 0.25 * k, p.at[1]), color: '#8a5a3a' });
      for (let i = 0; i < 5; i++) {
        const a = i * 1.3;
        batch.add(pm, new THREE.IcosahedronGeometry(0.28 * k, 0), { m: M4().setPosition(p.at[0] + Math.cos(a) * 0.15 * k, p.y + (0.75 + (i % 3) * 0.22) * k, p.at[1] + Math.sin(a) * 0.15 * k), color: i % 2 ? '#3f6b35' : '#4f7d3f' });
      }
      return;
    }
    case 'rail': balustrade(ctx, new THREE.Vector3(p.a[0], p.y, p.a[1]), new THREE.Vector3(p.b[0], p.y, p.b[1]), p.height, p.style, p.color ?? '#d9cdb4'); return;
    case 'custom': {
      const fn = ctx.L.custom[p.id];
      const rk: RenderKit = { THREE: KIT_THREE, batch: ctx.batch, kit: ctx.kit, space: s };
      const obj = fn?.(rk) as THREE.Object3D | undefined;
      if (obj && (obj as THREE.Object3D).isObject3D) ctx.root.add(obj);
      return;
    }
  }
}

export { disposeTree };
