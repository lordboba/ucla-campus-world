// StairSpec -> geometry. All flights of a 256 m chunk are merged into ONE mesh (vertex colours, flat shading), so a
// few hundred stairways cost a handful of draw calls. Per flight:
//   treads + risers (alternating tone), landings, cheek walls on paved flights / timber stringers on trail steps
//   (from below the ground up to just above the nosing line), handrails as posts + top rail (+ mid rail on 'pipe'
//   railings, not on the phone preset) on the sides the spec says, a side ramp strip, tactile strips.
import * as THREE from 'three';
import { GeomBuilder } from '../pois/geom.ts';
import { nosingAtS, pointAt, rampHeightAtS, type StairSpec, type StairSurface } from './spec.ts';
import { inGap, RAIL_END_GAP, RAIL_HEIGHT, railGaps, railOffsets } from './surface.ts';

export type GroundFn = (x: number, z: number) => number;
export interface BuildOptions { ground: GroundFn; phone?: boolean }

const TREAD: Record<StairSurface, [number, number, number]> = {
  // [tread A, tread B, riser]
  concrete: [0xbdb8ad, 0xb3ada1, 0x8f8a80],
  stone: [0xb9a58c, 0xae9a80, 0x857560],
  brick: [0xa0604a, 0x985a45, 0x7a4636],
  wood: [0x8a6040, 0x7d5536, 0x5d3f28],
  earth: [0x8f7a5c, 0x857155, 0x6a5a44],
  asphalt: [0x5f6166, 0x595b60, 0x4a4c50],
};
const CHEEK = 0xa9a398, STEEL = 0x55595e, TIMBER = 0x6b4a30, TACTILE = 0xd8b02a, RAMP = 0x9c978d;

/** Colours are authored in sRGB (GeomBuilder.color takes them as linear, which washes them out). */
const tmpC = new THREE.Color();
function paint(b: GeomBuilder, hex: number): void { tmpC.setHex(hex); b.rgb(tmpC.r, tmpC.g, tmpC.b); }

const P = { x: 0, z: 0, tx: 1, tz: 0 }, Q = { x: 0, z: 0, tx: 1, tz: 0 };

/** Corner of the flight at arc length s and lateral offset `off` (+ = right), height y. */
function at(spec: StairSpec, s: number, off: number, y: number, o = P): number[] {
  pointAt(spec.run, spec.cum, s, o);
  return [o.x - o.tz * off, y, o.z + o.tx * off];
}

/** Treads, risers and landings between lateral offsets l0 < l1. */
function addSteps(b: GeomBuilder, spec: StairSpec, l0: number, l1: number, cols: [number, number, number]): void {
  const pieces = spec.treads;
  let prev = spec.y0 - 0.05;
  pieces.forEach((p, i) => {
    // a tread is a quad per run segment it spans (bends of the OSM line)
    const cuts = [p.s0];
    for (const c of spec.cum) if (c > p.s0 + 1e-3 && c < p.s1 - 1e-3) cuts.push(c);
    cuts.push(p.s1);
    paint(b, i % 2 ? cols[1] : cols[0]);
    for (let k = 1; k < cuts.length; k++) {
      const a0 = at(spec, cuts[k - 1] + 1e-4, l0, p.y), a1 = at(spec, cuts[k - 1] + 1e-4, l1, p.y);
      const c1 = at(spec, cuts[k] - 1e-4, l1, p.y), c0 = at(spec, cuts[k] - 1e-4, l0, p.y);
      b.quadN(a0, a1, c1, c0, 0, 1, 0);
    }
    if (p.y - prev > 0.003) {
      paint(b, cols[2]);
      const a0 = at(spec, p.s0 + 1e-4, l0, prev), a1 = at(spec, p.s0 + 1e-4, l1, prev);
      b.quadN(a0, a1, [a1[0], p.y, a1[2]], [a0[0], p.y, a0[2]], -P.tx, 0, -P.tz);
    }
    prev = p.y;
  });
}

/** Cheek wall / stringer along one side (lateral offset `off`, outward sign `side`), from below the ground to the nosing line + lip. */
function addCheek(b: GeomBuilder, spec: StairSpec, off: number, side: number, ground: GroundFn, timber: boolean): void {
  const thick = timber ? 0.08 : 0.16, lip = timber ? 0.04 : 0.1;
  paint(b, timber ? TIMBER : CHEEK);
  const n = Math.max(1, Math.ceil(spec.length / 1.0));
  for (let i = 0; i < n; i++) {
    const s0 = (spec.length * i) / n, s1 = (spec.length * (i + 1)) / n;
    const t0 = nosingAtS(spec, s0) + lip, t1 = nosingAtS(spec, s1) + lip;
    const oIn = off, oOut = off + side * thick;
    const g0 = Math.min(ground(...xz(at(spec, s0, oOut, 0))), t0 - 0.3) - 0.25, g1 = Math.min(ground(...xz(at(spec, s1, oOut, 0))), t1 - 0.3) - 0.25;
    const o0 = at(spec, s0, oOut, 0), o1 = at(spec, s1, oOut, 0, Q), i0 = at(spec, s0, oIn, 0), i1 = at(spec, s1, oIn, 0, Q);
    const nx = -P.tz * side, nz = P.tx * side;
    // outer face, top, inner face (above the treads only: the inside below is hidden by the treads)
    b.quadN([o0[0], g0, o0[2]], [o1[0], g1, o1[2]], [o1[0], t1, o1[2]], [o0[0], t0, o0[2]], nx, 0, nz);
    b.quadN([o0[0], t0, o0[2]], [o1[0], t1, o1[2]], [i1[0], t1, i1[2]], [i0[0], t0, i0[2]], 0, 1, 0);
    const y0 = nosingAtS(spec, s0) - spec.maxRiser - 0.02, y1 = nosingAtS(spec, s1) - spec.maxRiser - 0.02;
    b.quadN([i0[0], y0, i0[2]], [i1[0], y1, i1[2]], [i1[0], t1, i1[2]], [i0[0], t0, i0[2]], -nx, 0, -nz);
    if (i === 0) b.quadN([o0[0], g0, o0[2]], [i0[0], g0, i0[2]], [i0[0], t0, i0[2]], [o0[0], t0, o0[2]], -P.tx, 0, -P.tz);
    if (i === n - 1) b.quadN([o1[0], g1, o1[2]], [i1[0], g1, i1[2]], [i1[0], t1, i1[2]], [o1[0], t1, o1[2]], Q.tx, 0, Q.tz);
  }
}
const xz = (p: number[]): [number, number] => [p[0], p[2]];

/** Handrail along lateral offset `off`: posts every ~1.8 m (at every flight / landing end) + top rail (+ mid rail). */
function addRail(b: GeomBuilder, spec: StairSpec, off: number, phone: boolean): void {
  const timber = spec.railing.style === 'timber';
  const sA = RAIL_END_GAP, sB = spec.length - RAIL_END_GAP;
  if (sB - sA < 0.3) return;
  const stops = new Set<number>([sA, sB]);
  for (const f of spec.flights) for (const s of [f.s0, f.s1]) if (s > sA && s < sB) stops.add(s);
  const sorted = [...stops].sort((a, c) => a - c);
  const posts: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], c = sorted[i], n = Math.max(1, Math.round((c - a) / (phone ? 3 : 1.8)));
    for (let k = 0; k < n; k++) posts.push(a + ((c - a) * k) / n);
  }
  posts.push(sB);
  const gaps = railGaps(spec);
  for (const g of gaps) for (const e of g) if (e > sA && e < sB) posts.push(e);
  posts.sort((x, y) => x - y);
  const postW = timber ? 0.1 : 0.05;
  paint(b, timber ? TIMBER : STEEL);
  for (const s of posts) {
    if (gaps.some(([g0, g1]) => s > g0 + 1e-3 && s < g1 - 1e-3)) continue;
    const y = nosingAtS(spec, s), p = at(spec, s, off, y);
    b.box(p[0], y + RAIL_HEIGHT / 2, p[2], postW, RAIL_HEIGHT, postW, 0, true);
  }
  // rails: a beam per post interval (follows bends, pitch and landings)
  for (let i = 1; i < posts.length; i++) {
    const s0 = posts[i - 1], s1 = posts[i];
    if (s1 - s0 < 1e-3 || inGap(gaps, s0 + 1e-3, s1 - 1e-3)) continue;
    const y0 = nosingAtS(spec, s0), y1 = nosingAtS(spec, s1);
    // a landing edge inside the interval: break the rail there so it stays level over the landing
    const mids = spec.landings.flatMap((l) => [l.s0, l.s1]).filter((s) => s > s0 + 0.05 && s < s1 - 0.05);
    const pts = [s0, ...mids, s1];
    for (let k = 1; k < pts.length; k++) {
      const ya = k === 1 ? y0 : nosingAtS(spec, pts[k - 1]), yb = k === pts.length - 1 ? y1 : nosingAtS(spec, pts[k]);
      const a = at(spec, pts[k - 1], off, 0), c = at(spec, pts[k], off, 0, Q);
      b.beam(a[0], ya + RAIL_HEIGHT, a[2], c[0], yb + RAIL_HEIGHT, c[2], timber ? 0.09 : 0.05, timber ? 0.07 : 0.05);
      if (!phone && !timber) b.beam(a[0], ya + RAIL_HEIGHT * 0.5, a[2], c[0], yb + RAIL_HEIGHT * 0.5, c[2], 0.035, 0.035);
    }
  }
}

function addRamp(b: GeomBuilder, spec: StairSpec, l0: number, l1: number): void {
  paint(b, RAMP);
  const n = Math.max(1, Math.ceil(spec.length / 1.0));
  for (let i = 0; i < n; i++) {
    const s0 = (spec.length * i) / n, s1 = (spec.length * (i + 1)) / n;
    const y0 = rampHeightAtS(spec, s0) + 0.01, y1 = rampHeightAtS(spec, s1) + 0.01;
    b.quadN(at(spec, s0, l0, y0), at(spec, s0, l1, y0), at(spec, s1, l1, y1, Q), at(spec, s1, l0, y1, Q), 0, 1, 0);
    // the stepped side of the channel
    const ys = Math.min(y0, y1) - 0.4;
    const inner = spec.ramp!.side === 'right' ? l0 : l1;
    b.quadN(at(spec, s0, inner, ys), at(spec, s1, inner, ys, Q), at(spec, s1, inner, y1, Q), at(spec, s0, inner, y0), 0, 0, 1);
  }
}

function addTactile(b: GeomBuilder, spec: StairSpec, l0: number, l1: number, ground: GroundFn): void {
  paint(b, TACTILE);
  const strip = (s0: number, s1: number, y: number): void => b.quadN(at(spec, s0, l0, y), at(spec, s0, l1, y), at(spec, s1, l1, y, Q), at(spec, s1, l0, y, Q), 0, 1, 0);
  // bottom: on the ground just before the first riser; top: on the top tread / upper ground
  const pb = at(spec, -0.3, 0, 0);
  strip(-0.6, -0.02, Math.max(spec.y0, ground(pb[0], pb[2])) + 0.015);
  strip(Math.max(spec.length - 0.6, spec.length - spec.tread + 0.02), spec.length - 0.02, spec.y1 + 0.012);
}

/** Append one flight to a builder. */
export function addStair(b: GeomBuilder, spec: StairSpec, o: BuildOptions): void {
  const hw = spec.width / 2, phone = !!o.phone;
  const cols = TREAD[spec.surface];
  let l0 = -hw, l1 = hw;
  if (spec.ramp && !spec.railsOnly) {
    if (spec.ramp.side === 'right') { addRamp(b, spec, hw - spec.ramp.width, hw); l1 = hw - spec.ramp.width; }
    else { addRamp(b, spec, -hw, -hw + spec.ramp.width); l0 = -hw + spec.ramp.width; }
  }
  const timber = spec.surface === 'wood' || spec.surface === 'earth';
  if (!spec.railsOnly) {
    addSteps(b, spec, l0, l1, cols);
    if (spec.rise > 0.12 && (!phone || spec.rise > 0.6)) { addCheek(b, spec, -hw, -1, o.ground, timber); addCheek(b, spec, hw, 1, o.ground, timber); }
  }
  for (const off of railOffsets(spec)) addRail(b, spec, off, phone);
  if (spec.tactile) addTactile(b, spec, l0, l1, o.ground);
}

export const CHUNK = 256;

/** All flights -> one mesh per 256 m chunk (shared material). */
export function buildStairMeshes(specs: readonly StairSpec[], o: BuildOptions): { group: THREE.Group; triangles: number; meshes: number; dispose(): void } {
  const chunks = new Map<string, GeomBuilder>();
  for (const s of specs) {
    const m = s.run[Math.floor(s.run.length / 2)];
    const key = `${Math.floor(m[0] / CHUNK)},${Math.floor(m[1] / CHUNK)}`;
    let b = chunks.get(key);
    if (!b) chunks.set(key, b = new GeomBuilder());
    addStair(b, s, o);
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  const group = new THREE.Group();
  group.name = 'osm-stairs';
  let triangles = 0;
  const geoms: THREE.BufferGeometry[] = [];
  for (const [key, b] of chunks) {
    if (!b.pos.length) continue;
    const g = b.build();
    geoms.push(g);
    triangles += b.triangles;
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = `stairs:${key}`;
    mesh.receiveShadow = true; mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return { group, triangles, meshes: geoms.length, dispose() { for (const g of geoms) g.dispose(); mat.dispose(); } };
}
