// Street furniture geometry: poles + mast arms + heads + sign posts (one merged mesh), lamps (one merged mesh whose
// vertex colours are switched by setLamps — no per-frame allocation), road paint (one draped mesh), sign faces (one
// mesh with uvs into a two-cell texture: STOP octagon | give-way triangle). Pure geometry (the texture is made by
// the caller), so it is unit tested.
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { GeomBuilder } from '../pois/geom.ts';
import type { PedHeadPlan, PolePlan, SignPlan, StripePlan } from './place.ts';

export type GroundFn = (x: number, z: number) => number;
const POLE = 0x3c4046, HEAD = 0x1d1f22, PAINT = 0xf1efe8;
const tmp = new THREE.Color();
const paint = (b: GeomBuilder, hex: number): void => { tmp.setHex(hex); b.rgb(tmp.r, tmp.g, tmp.b); };
const yawOf = (f: XZ): number => Math.atan2(f[0], f[1]);

/** Lamp slots: for every head, the first vertex of each lamp quad and its colour when lit. */
export interface LampSlots { start: number[]; lit: [number, number, number][] }
export const RED: [number, number, number] = [1, 0.08, 0.05], AMBER: [number, number, number] = [1, 0.62, 0.05], GREEN: [number, number, number] = [0.15, 1, 0.45];
export const WALK: [number, number, number] = [0.95, 0.95, 0.9], DONT: [number, number, number] = [1, 0.45, 0.08];
const DIM = 0.07;

function lampQuad(l: GeomBuilder, slots: LampSlots, cx: number, cy: number, cz: number, f: XZ, r: number, lit: [number, number, number]): void {
  const rx = -f[1] * r, rz = f[0] * r, fx = f[0] * 0.02, fz = f[1] * 0.02;
  slots.start.push(l.pos.length / 3); slots.lit.push(lit);
  l.rgb(lit[0] * DIM, lit[1] * DIM, lit[2] * DIM);
  l.quadN([cx - rx + fx, cy - r, cz - rz + fz], [cx + rx + fx, cy - r, cz + rz + fz], [cx + rx + fx, cy + r, cz + rz + fz], [cx - rx + fx, cy + r, cz - rz + fz], f[0], 0, f[1]);
}

/** A signal pole: post, mast arm over the road, a 3-lamp head facing the drivers. Returns the 3 lamp slot indices (R, Y, G). */
export function addPole(b: GeomBuilder, l: GeomBuilder, slots: LampSlots, p: PolePlan, ground: GroundFn, phone = false): number[] {
  const y0 = ground(p.pos[0], p.pos[1]);
  paint(b, POLE);
  b.cyl(p.pos[0], y0, p.pos[1], 0.13, 0.1, p.height, phone ? 6 : 8);
  b.beam(p.pos[0], y0 + p.height - 0.3, p.pos[1], p.armTo[0], y0 + p.height - 0.3, p.armTo[1], 0.12, 0.12);
  // the head hangs from the arm's end, its face towards the oncoming drivers
  paint(b, HEAD);
  const hy = y0 + p.height - 1.3;
  b.box(p.head[0], hy, p.head[1], 0.4, 1.15, 0.28, yawOf(p.faces));
  const first = slots.start.length;
  const fx = p.head[0] + p.faces[0] * 0.15, fz = p.head[1] + p.faces[1] * 0.15;
  lampQuad(l, slots, fx, hy + 0.36, fz, p.faces, 0.13, RED);
  lampQuad(l, slots, fx, hy, fz, p.faces, 0.13, AMBER);
  lampQuad(l, slots, fx, hy - 0.36, fz, p.faces, 0.13, GREEN);
  return [first, first + 1, first + 2];
}

/** A pedestrian head on a short post at the kerb: walk (top) / don't walk (bottom). Returns [walk, dont] slots. */
export function addPedHead(b: GeomBuilder, l: GeomBuilder, slots: LampSlots, p: PedHeadPlan, ground: GroundFn): number[] {
  const y0 = ground(p.pos[0], p.pos[1]);
  paint(b, POLE);
  b.cyl(p.pos[0], y0, p.pos[1], 0.07, 0.06, 2.9, 6);
  paint(b, HEAD);
  b.box(p.pos[0], y0 + 2.55, p.pos[1], 0.36, 0.62, 0.24, yawOf(p.faces));
  const first = slots.start.length, fx = p.pos[0] + p.faces[0] * 0.13, fz = p.pos[1] + p.faces[1] * 0.13;
  lampQuad(l, slots, fx, y0 + 2.7, fz, p.faces, 0.12, WALK);
  lampQuad(l, slots, fx, y0 + 2.4, fz, p.faces, 0.12, DONT);
  return [first, first + 1];
}

export function addStripe(b: GeomBuilder, s: StripePlan, ground: GroundFn): void {
  paint(b, PAINT);
  const hl = s.length / 2, hw = s.width / 2, c = s.center;
  const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([u, v]) => {
    const x = c[0] + s.along[0] * u + s.across[0] * v, z = c[1] + s.along[1] * u + s.across[1] * v;
    return [x, ground(x, z) + 0.045, z];
  });
  b.quadN(pts[0], pts[1], pts[2], pts[3], 0, 1, 0);
}

/** Sign post (merged mesh) + a face quad with uvs: STOP = left half of the texture, give-way = right half. */
export function addSign(b: GeomBuilder, faces: { pos: number[]; uv: number[] }, p: SignPlan, ground: GroundFn): void {
  const y0 = ground(p.pos[0], p.pos[1]);
  paint(b, 0x8a8f96);
  b.cyl(p.pos[0], y0, p.pos[1], 0.04, 0.04, 2.4, 6);
  const r = 0.38, rx = -p.faces[1] * r, rz = p.faces[0] * r, cx = p.pos[0] + p.faces[0] * 0.05, cz = p.pos[1] + p.faces[1] * 0.05, cy = y0 + 2.3;
  const u0 = p.kind === 'stop' ? 0 : 0.5, u1 = u0 + 0.5;
  // (rx, rz) = right of `faces` = the LEFT of a driver looking at the sign: texture u runs from there to the driver's right
  const A = [cx + rx, cy - r, cz + rz], B = [cx - rx, cy - r, cz - rz], C = [cx - rx, cy + r, cz - rz], D = [cx + rx, cy + r, cz + rz];
  // front faces the drivers: counter-clockwise seen from +faces
  for (const [q, uv] of [[A, [u0, 0]], [B, [u1, 0]], [C, [u1, 1]], [A, [u0, 0]], [C, [u1, 1]], [D, [u0, 1]]] as [number[], number[]][]) { faces.pos.push(...q); faces.uv.push(...uv); }
}

/** Switch lamp `slot` on / off in a built lamp geometry's colour attribute. */
export function setLamp(colors: Float32Array, slots: LampSlots, slot: number, on: boolean): void {
  const s = slots.start[slot], lit = slots.lit[slot], k = on ? 1 : DIM;
  for (let v = 0; v < 6; v++) { const i = (s + v) * 3; colors[i] = lit[0] * k; colors[i + 1] = lit[1] * k; colors[i + 2] = lit[2] * k; }
}
