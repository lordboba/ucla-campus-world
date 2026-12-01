// Shared toolkit for customPart() callbacks in buildings/*.ts: the plumbing that Powell,
// Royce and Kerckhoff each re-implemented (custom-part wrapper, painted materials,
// wall frames, raw geometry builders, canvas panels, outdoor backdrops, the
// "approximate layout" fact). Runtime code here only uses the `THREE` subset handed
// to the callback (render/kit.ts), so a building chunk never imports three.js itself.

import type * as THREE_NS from 'three';
import type { Author } from './author.ts';
import { inwardNormal, nearestEdge, type Vec2 } from './geom.ts';
import type { KitThree, RenderKit } from './render/kit.ts';
import type { Fact } from './types.ts';

export type { KitThree, RenderKit };
/** Canvas painter of a square texture: context, size in px, seeded random. */
export type Painter = (g: CanvasRenderingContext2D, n: number, r: () => number) => void;
export type V3 = [number, number, number];

/** customPart() with a typed kit; `fn` may add to k.batch and/or return an Object3D placed as-is. */
export function custom(b: Author, space: string, fn: (k: RenderKit) => THREE_NS.Object3D | void): void {
  b.customPart(space, (k) => fn(k as RenderKit) ?? undefined);
}

/** Painted (canvas) material cached in the interior's MaterialKit; lit and double-sided unless told otherwise. */
export function paint(k: RenderKit, key: string, p: Painter, o: { n?: number; unlit?: boolean; side?: 'front' | 'back' | 'double' } = {}): string {
  const T = k.THREE, side = o.side === 'front' ? T.FrontSide : o.side === 'back' ? T.BackSide : T.DoubleSide;
  return k.kit.painted(key, p, o.n ?? 256, { side, unlit: o.unlit });
}

/** Basis of a wall face: x along the wall (u), y up, z = inward normal (default: left of u, i.e. inside a CCW outline); origin `o` at floor y0. */
export function wallFrame(T: KitThree, o: Vec2, u: Vec2, y0: number, n: Vec2 = [-u[1], u[0]]): THREE_NS.Matrix4 {
  return new T.Matrix4().makeBasis(new T.Vector3(u[0], 0, u[1]), new T.Vector3(0, 1, 0), new T.Vector3(n[0], 0, n[1])).setPosition(o[0], y0, o[1]);
}
/** `M` translated by (x, y, z) in its own frame. */
export const offsetFrame = (T: KitThree, M: THREE_NS.Matrix4, x: number, y: number, z: number): THREE_NS.Matrix4 => M.clone().multiply(new T.Matrix4().makeTranslation(x, y, z));

export interface WallPoint { o: Vec2; u: Vec2; n: Vec2; wallT: number; y: number }
/** The wall of `space` nearest `at` (authoring time): point on the outline, unit vector along it, inward normal, wall thickness, floor y. */
export function wallAt(b: Author, space: string, at: Vec2): WallPoint {
  const s = b.get(space), e = nearestEdge(s.pts, at[0], at[1]);
  const a = s.pts[e.index], c = s.pts[(e.index + 1) % s.pts.length], len = e.len || 1;
  const u: Vec2 = [(c[0] - a[0]) / len, (c[1] - a[1]) / len];
  return { o: [a[0] + u[0] * e.s, a[1] + u[1] * e.s], u, n: inwardNormal(a, c), wallT: s.wallT, y: s.y };
}
/** Point `d` metres in front of the inner face of the wall of `space` nearest `at` (plaques, signs). */
export function onWall(b: Author, space: string, at: Vec2, d = 0.05): Vec2 {
  const w = wallAt(b, space, at);
  return [w.o[0] + w.n[0] * (w.wallT + d), w.o[1] + w.n[1] * (w.wallT + d)];
}

/** Non-indexed triangle soup (positions, uvs, optional vertex colours) → BufferGeometry with computed normals. */
export function meshGeo(T: KitThree, P: number[], U: number[], Col?: number[]): THREE_NS.BufferGeometry {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(U, 2));
  if (Col) g.setAttribute('color', new T.Float32BufferAttribute(Col, 3));
  g.computeVertexNormals();
  return g;
}
/** Append quad a b c d (two triangles a b c / a c d) with uvs to a triangle soup. */
export function pushQuad(P: number[], U: number[], a: V3, b: V3, c: V3, d: V3, ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number]): void {
  P.push(...a, ...b, ...c, ...a, ...c, ...d); U.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud);
}
/** Box with uv in metres on every face (use with batch.add(..., { uvScale })). */
export function boxGeoM(T: KitThree, sx: number, sy: number, sz: number): THREE_NS.BufferGeometry {
  const g = new T.BoxGeometry(sx, sy, sz), uv = g.getAttribute('uv'), nrm = g.getAttribute('normal');
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i));
    const [w, h] = ax > 0.5 ? [sz, sy] : ay > 0.5 ? [sx, sz] : [sx, sy];
    uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
  }
  return g;
}

/** A w × h plane with its own canvas texture of px × py (inscriptions, signs). The mesh owns the texture (disposed with the scene). */
export function canvasMesh(k: RenderKit, w: number, h: number, px: number, py: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, lit = true): THREE_NS.Mesh {
  const T = k.THREE, c = document.createElement('canvas');
  c.width = px; c.height = py;
  draw(c.getContext('2d')!, px, py);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
  const mat = lit ? new T.MeshLambertMaterial({ map: tex }) : new T.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false });
  return new T.Mesh(new T.PlaneGeometry(w, h), mat);
}

/** Default outdoor painter: sky, a band of distant tree canopies, lawn below the horizon (eye height 1.5 m above the ground). */
export const outdoorPainter = (y0: number, y1: number) => (g: CanvasRenderingContext2D, W: number, H: number, r: () => number): void => {
  const hz = H * (1 - (1.5 - y0) / (y1 - y0)); // canvas row of the horizon (canvas y runs top-down)
  const sky = g.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, '#6a98cf'); sky.addColorStop(0.8, '#b3cde6'); sky.addColorStop(1, '#e2e8e4');
  g.fillStyle = sky; g.fillRect(0, 0, W, hz);
  const lawn = g.createLinearGradient(0, hz, 0, H);
  lawn.addColorStop(0, '#8fae6a'); lawn.addColorStop(1, '#5a7a3c');
  g.fillStyle = lawn; g.fillRect(0, hz, W, H - hz);
  for (let i = 0; i < 70; i++) {
    const x = r() * W, rr = H * (0.015 + r() * 0.03);
    g.fillStyle = ['#3f5f34', '#4b6e3a', '#365430'][(r() * 3) | 0];
    g.beginPath(); g.arc(x, hz - rr * 0.6, rr, 0, 7); g.fill();
  }
  g.fillStyle = 'rgba(200,190,170,0.9)'; g.fillRect(0, hz + H * 0.004, W, H * 0.006); // a paved path
};

export interface BackdropOpts {
  /** Vertical planes from a to b (plan points), from y0 to y1. */
  walls: [Vec2, Vec2][];
  y0: number; y1: number;
  /** Optional sky ceiling [x0, z0, x1, z1] at y1 and lawn floors at groundY (default -0.04). */
  top?: [number, number, number, number];
  ground?: [number, number, number, number][];
  groundY?: number;
  /** Canvas painter (default outdoorPainter(y0, y1)) and its size in px (default 512 × 512). */
  painter?: (g: CanvasRenderingContext2D, W: number, H: number, r: () => number) => void;
  px?: [number, number];
  /** Texture repeat: 'tile' keeps the canvas aspect and repeats along long walls (default); 'stretch' spans each wall once. */
  fit?: 'tile' | 'stretch';
  /** Cache key; give one per distinct painter / height range. */
  key?: string;
}
/**
 * Outdoor view seen through open arcades, porches and from open-air courts: unlit painted planes kept local
 * to the space (not a sky sphere) so it never shows through seams of the closed rooms. Original artwork only.
 */
export function backdrop(b: Author, space: string, o: BackdropOpts): void {
  custom(b, space, (k) => {
    const T = k.THREE, [W, H] = o.px ?? [512, 512], key = `backdrop:${o.key ?? `${o.y0}:${o.y1}`}`;
    const paintFn = o.painter ?? outdoorPainter(o.y0, o.y1);
    const map = k.kit.tex(key, () => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      let s = 1234567;
      paintFn(c.getContext('2d')!, W, H, () => ((s = (s * 16807) % 2147483647) / 2147483647));
      const t = new T.CanvasTexture(c);
      t.colorSpace = T.SRGBColorSpace; t.wrapS = T.RepeatWrapping; t.anisotropy = 4;
      return t;
    });
    k.kit.get(key, () => ({ map, unlit: true, side: T.DoubleSide }));
    const tileW = (o.y1 - o.y0) * (W / H);
    const P: number[] = [], U: number[] = [];
    for (const [a, c] of o.walls) {
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]), u1 = o.fit === 'stretch' ? 1 : len / tileW;
      pushQuad(P, U, [a[0], o.y0, a[1]], [c[0], o.y0, c[1]], [c[0], o.y1, c[1]], [a[0], o.y1, a[1]], [0, 0], [u1, 0], [u1, 1], [0, 1]);
    }
    if (o.top) { const [x0, z0, x1, z1] = o.top, y = o.y1, v: [number, number] = [0.5, 0.995]; pushQuad(P, U, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], v, v, v, v); }
    for (const [x0, z0, x1, z1] of o.ground ?? []) { const y = o.groundY ?? -0.04, v: [number, number] = [0.3, 0.01]; pushQuad(P, U, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], v, v, v, v); }
    k.batch.add(key, meshGeo(T, P, U), { color: '#ffffff', ao: null });
  });
}

/** The fact attached to spaces built without a plan or photo of the real room. */
export function approxFact(what: string, source: string, o: { building?: string; title?: string; tail?: string } = {}): Fact {
  return {
    title: o.title ?? 'Approximate layout',
    text: `${what} ${o.tail ?? `No floor plan of this part of ${o.building ?? 'the building'} was found, so this room is a plausible reconstruction, not a survey.`}`,
    source,
  };
}
