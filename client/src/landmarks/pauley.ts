// PAULEY PAVILION (zone 'ucla', building way/422876622 "Edwin W. Pauley Pavilion").
//
// Massing from the real footprint: a glass concourse (the 2012 renovation) wraps the whole mapped outline at
// ground level, a large windowless arena box rises from it, and the roof is carried by an exposed white steel
// frame - a Warren-truss band around the top of the box plus arched trusses across the roof - which gives the
// building its recognisable profile. The shell is not enterable (the interior is a separate scene), but every
// mapped entrance gets a blue portal and the widest north bay becomes the signed main entrance.
import type { Building, Poi, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel, LandmarkSolid } from './types.ts';
import { Frame, finiteRing, pointInRing, ringBBox, ringCentroid } from './_venue_math.ts';
import { assembleVenue, GeomBuilder, makeBuilders, type FlagSpec, type V3, type VenueStats } from './_venue_geom.ts';

export const PAULEY_ID = 'pauley-pavilion';
export const PAULEY_BUILDING_ID = 'way/422876622';

const PODIUM = 0.45, CONCOURSE_TOP = 6.4, CONCOURSE_ROOF = 7.0, BOX_INSET = 9, ROOF_OVERHANG = 2.2, TRUSS_OFFSET = 1.6;

export interface PauleyEntrance {
  /** Door position on the footprint edge (zone x, y above base, zone z). */
  pos: [number, number, number];
  /** three.js yaw looking OUT of the building through the door. */
  facing: number;
  main: boolean;
}

export interface PauleyLayout {
  /** Local frame aligned with the building's longest wall; +u east-ish, +v south-ish. */
  frame: Frame;
  footprint: XZ[];
  /** Local bounds of the footprint and of the upper arena box. */
  outer: { u0: number; u1: number; v0: number; v1: number };
  box: { u0: number; u1: number; v0: number; v1: number };
  /** Top of the roof slab / top chord of the roof frame / crown of the arched trusses (above base). */
  roofY: number; trussY: number; crownY: number;
  entrances: PauleyEntrance[];
}

const DEFAULT_RING: XZ[] = [[-64, -55], [64, -55], [64, 55], [-64, 55]];

function outwardNormal(ring: readonly XZ[], c: XZ, x: number, z: number): { n: XZ; edge: number } {
  let best = 0, bd = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
    const d = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
    if (d < bd) { bd = d; best = i; }
  }
  const a = ring[best], b = ring[(best + 1) % ring.length];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let n: XZ = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
  const mx = (a[0] + b[0]) / 2 - c[0], mz = (a[1] + b[1]) / 2 - c[1];
  if (n[0] * mx + n[1] * mz < 0) n = [-n[0], -n[1]];
  return { n, edge: best };
}

/** Pure: massing and entrances from the mapped building (or a default 128 x 110 m box at the origin). */
export function pauleyLayout(input: Pick<LandmarkInput, 'buildings' | 'pois'>): PauleyLayout {
  const b: Building | undefined = input.buildings.find(x => x.id === PAULEY_BUILDING_ID) ?? input.buildings[0];
  const footprint = (b && finiteRing(b.footprint, 4)) || DEFAULT_RING;
  const c = ringCentroid(footprint);
  // Align with the longest wall, snapped so that +u stays within 45 degrees of east.
  let ex = 1, ez = 0, el = 0;
  for (let i = 0; i < footprint.length; i++) {
    const p = footprint[i], q = footprint[(i + 1) % footprint.length];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > el) { el = l; ex = (q[0] - p[0]) / l; ez = (q[1] - p[1]) / l; }
  }
  if (Math.abs(ez) > Math.abs(ex)) { const t = ex; ex = ez; ez = -t; }
  if (ex < 0) { ex = -ex; ez = -ez; }
  const frame = new Frame(c[0], c[1], ex, ez);
  const lb = ringBBox(footprint.map(p => frame.toLocal(p[0], p[1])));
  const outer = { u0: lb.minX, u1: lb.maxX, v0: lb.minZ, v1: lb.maxZ };
  const inset = Math.min(BOX_INSET, (outer.u1 - outer.u0) * 0.12, (outer.v1 - outer.v0) * 0.12);
  const box = { u0: outer.u0 + inset, u1: outer.u1 - inset, v0: outer.v0 + inset, v1: outer.v1 - inset };
  const height = b?.height && b.height > 12 ? b.height : 20.4;
  const trussY = height, roofY = height - 2.1, crownY = height + 3.8;

  const entrances: PauleyEntrance[] = [];
  const yawOf = (n: XZ): number => Math.atan2(-n[0], -n[1]);
  // main entrance: middle of the northernmost wall that is at least 10 m long
  let mi = -1, mv = Infinity;
  for (let i = 0; i < footprint.length; i++) {
    const p = footprint[i], q = footprint[(i + 1) % footprint.length];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 10) continue;
    const v = frame.v((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    const along = Math.abs((q[0] - p[0]) * frame.ux + (q[1] - p[1]) * frame.uz);
    if (along > 8 && v < mv) { mv = v; mi = i; }
  }
  if (mi >= 0) {
    const p = footprint[mi], q = footprint[(mi + 1) % footprint.length];
    const m: XZ = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    entrances.push({ pos: [m[0], PODIUM, m[1]], facing: yawOf(outwardNormal(footprint, c, m[0], m[1]).n), main: true });
  }
  for (const e of b?.entrances ?? []) {
    if (!Number.isFinite(e[0]) || !Number.isFinite(e[1])) continue;
    if (entrances.some(o => Math.hypot(o.pos[0] - e[0], o.pos[2] - e[1]) < 9)) continue;
    entrances.push({ pos: [e[0], PODIUM, e[1]], facing: yawOf(outwardNormal(footprint, c, e[0], e[1]).n), main: false });
  }
  return { frame, footprint, outer, box, roofY, trussY, crownY, entrances };
}

/** Roof heights for players who grapple up: arena roof, concourse roof, undefined off the building. */
export function pauleySurfaceAt(L: PauleyLayout, x: number, z: number): number | undefined {
  const u = L.frame.u(x, z), v = L.frame.v(x, z);
  if (u >= L.box.u0 - ROOF_OVERHANG && u <= L.box.u1 + ROOF_OVERHANG && v >= L.box.v0 - ROOF_OVERHANG && v <= L.box.v1 + ROOF_OVERHANG) return L.roofY;
  return pointInRing(x, z, L.footprint) ? CONCOURSE_ROOF : undefined;
}

export interface PauleyModel extends LandmarkModel {
  layout: PauleyLayout;
  entrances: PauleyEntrance[];
  stats: VenueStats;
}

interface Detail { mullion: number; trussBay: number; roofTrusses: number; archSeg: number; ribs: number; diagonals: boolean; flags: number; }
const DETAIL: Record<QualityPreset, Detail> = {
  phone: { mullion: 9, trussBay: 14, roofTrusses: 4, archSeg: 4, ribs: 0, diagonals: false, flags: 2 },
  laptop: { mullion: 6, trussBay: 9, roofTrusses: 5, archSeg: 6, ribs: 14, diagonals: true, flags: 4 },
  desktop: { mullion: 4.2, trussBay: 7, roofTrusses: 7, archSeg: 8, ribs: 7, diagonals: true, flags: 4 },
};
export const PAULEY_TRIANGLE_BUDGET: Record<QualityPreset, number> = { phone: 3500, laptop: 8000, desktop: 20000 };

const C = {
  podium: 0x9d9a92, glass: 0x79c2e2, core: 0xf3e6c9, mullion: 0xe9ecee, roofEdge: 0xf0ede6, roofTop: 0xa9a8a2, box: 0xcdbfae, rib: 0xdccfbf,
  band: 0x2774ae, steel: 0xf4f4f0, portal: 0x2774ae, door: 0x15202c, gold: 0xf2c81e, slab: 0xe6e3dc,
};

export function createPauleyPavilion(input: LandmarkInput): PauleyModel {
  const L = pauleyLayout(input);
  const D = DETAIL[input.quality];
  const f = L.frame;
  const B = makeBuilders(f, 1024);
  const sb = B.solid, lb = B.line, gb = B.glass, tb = B.sign, atlas = B.atlas;
  const ring = L.footprint.map(p => f.toLocal(p[0], p[1]));
  const { box, outer } = L;
  const grapple: [number, number, number][] = [];
  const G = (p: V3): void => { grapple.push([f.x(p[0], p[2]), p[1], f.z(p[0], p[2])]); };
  const cu = (box.u0 + box.u1) / 2, cv = (box.v0 + box.v1) / 2, bw = box.u1 - box.u0, bd = box.v1 - box.v0;

  // ---- podium, glass concourse and its roof ------------------------------------------------------------
  sb.prism(ring, 0, PODIUM, C.podium);
  sb.box((outer.u0 + outer.u1) / 2, PODIUM, (outer.v0 + outer.v1) / 2, outer.u1 - outer.u0 - 11, CONCOURSE_TOP - PODIUM, outer.v1 - outer.v0 - 11, C.core);
  gb.wall(ring, PODIUM, CONCOURSE_TOP, C.glass);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.min(40, Math.max(1, Math.round(len / D.mullion)));   // capped so a bogus huge footprint cannot blow the budget
    for (let k = 0; k < n; k++) {
      const t = k / n, u = a[0] + (b[0] - a[0]) * t, v = a[1] + (b[1] - a[1]) * t;
      sb.beam([u, PODIUM, v], [u, CONCOURSE_TOP, v], k === 0 ? 0.34 : 0.16, C.mullion);
    }
    if (len > 3) sb.beam([a[0], 3.5, a[1]], [b[0], 3.5, b[1]], 0.14, C.mullion);
  }
  sb.prism(ring, CONCOURSE_TOP, CONCOURSE_ROOF, C.roofEdge, C.roofTop);
  ring.forEach((p, i) => { if (i % 3 === 0) G([p[0], CONCOURSE_ROOF, p[1]]); });

  // ---- arena box -----------------------------------------------------------------------------------------
  const y0 = CONCOURSE_ROOF, y1 = L.roofY - 0.7;
  sb.box(cu, y0, cv, bw, y1 - y0, bd, C.box);
  if (D.ribs > 0) {
    for (const [len, fixed, alongU] of [[bw, box.v0, true], [bw, box.v1, true], [bd, box.u0, false], [bd, box.u1, false]] as const) {
      const n = Math.max(2, Math.round(len / D.ribs));
      for (let k = 1; k < n; k++) {
        const t = -len / 2 + (len * k) / n;
        if (alongU) sb.box(cu + t, y0, fixed, 0.7, y1 - y0, 0.9, C.rib); else sb.box(fixed, y0, cv + t, 0.9, y1 - y0, 0.7, C.rib);
      }
    }
  }
  // blue band with lettering under the eaves
  const by0 = y1 - 4.6, by1 = y1 - 0.9;
  const nameCell = atlas.text('PAULEY PAVILION', 900, 96, { color: '#ffffff', bg: '#2774ae', font: '700 %px "Helvetica Neue", Arial, sans-serif' });
  const bruinCell = atlas.text('UCLA  BRUINS', 760, 96, { color: '#f2c81e', bg: '#2774ae', font: '700 %px "Helvetica Neue", Arial, sans-serif' });
  for (const [pu, pv, nu, nv, w, cell] of [
    [cu, box.v0, 0, -1, bw, nameCell], [cu, box.v1, 0, 1, bw, nameCell], [box.u0, cv, -1, 0, bd, bruinCell], [box.u1, cv, 1, 0, bd, bruinCell],
  ] as const) {
    lb.panel(pu, pv, by0, by1, w, nu, nv, C.band, undefined, 0.5);
    tb.panel(pu, pv, by0 + 0.25, by1 - 0.25, (by1 - by0 - 0.5) * (cell === nameCell ? 900 / 96 : 760 / 96), nu, nv, 0xffffff, cell, 0.56);
  }
  // roof slab
  sb.box(cu, y1, cv, bw + ROOF_OVERHANG * 2, 0.7, bd + ROOF_OVERHANG * 2, C.slab, 0, true, C.roofTop);

  // ---- exposed roof frame: perimeter Warren truss + arched trusses over the roof ----------------------
  const tu0 = box.u0 - TRUSS_OFFSET, tu1 = box.u1 + TRUSS_OFFSET, tv0 = box.v0 - TRUSS_OFFSET, tv1 = box.v1 + TRUSS_OFFSET;
  const lowY = y1 - 4.6, topY = L.trussY;
  const corners: XZ[] = [[tu0, tv0], [tu1, tv0], [tu1, tv1], [tu0, tv1]];
  for (let s = 0; s < 4; s++) {
    const a = corners[s], b = corners[(s + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    sb.beam([a[0], topY, a[1]], [b[0], topY, b[1]], 0.42, C.steel);
    sb.beam([a[0], lowY, a[1]], [b[0], lowY, b[1]], 0.36, C.steel);
    sb.beam([a[0], CONCOURSE_ROOF, a[1]], [a[0], topY, a[1]], 0.5, C.steel);
    const n = Math.max(2, Math.round(len / D.trussBay));
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n, tm = (t0 + t1) / 2;
      const P = (t: number, y: number): V3 => [a[0] + (b[0] - a[0]) * t, y, a[1] + (b[1] - a[1]) * t];
      sb.beam(P(t0, lowY), P(tm, topY), 0.26, C.steel);
      sb.beam(P(tm, topY), P(t1, lowY), 0.26, C.steel);
    }
    G([a[0], topY, a[1]]);
  }
  const span = tv1 - tv0, mid = (tv0 + tv1) / 2;
  const archY = (t: number): number => topY + (L.crownY - topY) * (1 - (2 * t - 1) ** 2);
  for (let i = 1; i <= D.roofTrusses; i++) {
    const u = tu0 + ((tu1 - tu0) * i) / (D.roofTrusses + 1);
    const baseY = L.roofY + 0.25;
    for (let k = 0; k < D.archSeg; k++) {
      const t0 = k / D.archSeg, t1 = (k + 1) / D.archSeg;
      const va = tv0 + span * t0, vb = tv0 + span * t1;
      sb.beam([u, archY(t0), va], [u, archY(t1), vb], 0.4, C.steel);
      if (k > 0) sb.beam([u, baseY, va], [u, archY(t0), va], 0.22, C.steel);
      if (D.diagonals) {
        if (t1 <= 0.5 + 1e-6) sb.beam([u, baseY, va], [u, archY(t1), vb], 0.2, C.steel);
        else sb.beam([u, archY(t0), va], [u, baseY, vb], 0.2, C.steel);
      }
    }
    G([u, L.crownY, mid]);
  }
  // ridge + quarter-point purlins tie the arches together
  for (const t of [0.25, 0.5, 0.75]) sb.beam([tu0, archY(t), tv0 + span * t], [tu1, archY(t), tv0 + span * t], 0.24, C.steel);

  // ---- entrances ------------------------------------------------------------------------------------------
  const flags: FlagSpec[] = [];
  let plaque: { pos: [number, number, number]; facing: number } = { pos: [f.x(0, outer.v0 - 5), 0, f.z(0, outer.v0 - 5)], facing: f.yaw };
  for (const e of L.entrances) {
    const eu = f.u(e.pos[0], e.pos[2]), ev = f.v(e.pos[0], e.pos[2]);
    // outward normal in local coordinates (facing yaw -> zone direction -> local)
    const zx = -Math.sin(e.facing), zz = -Math.cos(e.facing);
    const nu = zx * f.ux + zz * f.uz, nv = -zx * f.uz + zz * f.ux;
    const w = e.main ? 16 : 5.5, hgt = e.main ? 5.2 : 4.2, dep = 2.4;
    const rot = Math.atan2(nv, nu) + Math.PI / 2;
    const ou = eu + nu * (dep / 2 - 0.3), ov = ev + nv * (dep / 2 - 0.3);
    const ru = Math.cos(rot), rv = Math.sin(rot);
    for (const s of [-1, 1]) sb.box(ou + ru * s * (w / 2 - 0.35), 0, ov + rv * s * (w / 2 - 0.35), 0.7, hgt, dep, C.portal, rot);
    sb.box(ou, hgt, ov, w, 0.7, dep, C.portal, rot, true);
    sb.box(ou + nu * 0.9, hgt + 0.7, ov + nv * 0.9, w + 1.6, 0.22, dep + 2.2, C.gold, rot, true);
    lb.panel(eu, ev, PODIUM, hgt, w - 1.4, nu, nv, C.door, undefined, 0.12);
    const doors = e.main ? 6 : 2;
    for (let k = 1; k < doors; k++) {
      const o = -(w - 1.4) / 2 + ((w - 1.4) * k) / doors;
      sb.beam([eu + nu * 0.2 + ru * o, PODIUM, ev + nv * 0.2 + rv * o], [eu + nu * 0.2 + ru * o, hgt, ev + nv * 0.2 + rv * o], 0.12, C.mullion);
    }
    // steps down from the podium
    sb.box(eu + nu * (dep + 0.2), 0, ev + nv * (dep + 0.2), w + 1, PODIUM * 0.5, 1.6, C.podium, rot);
    if (e.main) {
      tb.panel(eu + nu * dep, ev + nv * dep, hgt + 1.1, hgt + 3.5, 22, nu, nv, 0xffffff, nameCell, 0.1);
      sb.box(eu + nu * (dep - 0.1), hgt + 0.9, ev + nv * (dep - 0.1), 22.6, 2.8, 0.3, C.band, rot, true);
      const px = eu + nu * (dep + 6) + ru * 4, pv = ev + nv * (dep + 6) + rv * 4;
      plaque = { pos: [f.x(px, pv), 0, f.z(px, pv)], facing: e.facing };
      for (let k = 0; k < D.flags; k++) {
        const o = (k % 2 ? 1 : -1) * (14 + 5 * Math.floor(k / 2)), fu = eu + nu * (dep + 9) + ru * o, fv = ev + nv * (dep + 9) + rv * o;
        sb.cyl(fu, fv, 0, 9, 0.1, 0.06, 5, 0xd8dade);
        flags.push({ x: f.x(fu, fv), y: 9, z: f.z(fu, fv), w: 2.6, h: 1.6, color: k & 1 ? C.gold : C.band });
      }
    }
  }

  // ---- low LOD ---------------------------------------------------------------------------------------------
  const low = new GeomBuilder(); low.frame = f;
  low.prism(ring, 0, CONCOURSE_ROOF, C.glass, C.roofTop);
  low.box(cu, y0, cv, bw, y1 - y0, bd, C.box);
  low.box(cu, y1, cv, bw + ROOF_OVERHANG * 2, 0.7, bd + ROOF_OVERHANG * 2, C.slab);
  for (let s = 0; s < 4; s++) {
    const a = corners[s], b = corners[(s + 1) % 4];
    low.beam([a[0], topY, a[1]], [b[0], topY, b[1]], 0.6, C.steel);
  }

  // Two prisms: the concourse (whole footprint, up to its roof) and the arena box incl. the roof overhang above
  // it. The concourse roof and the arena roof stay free so a player who grapples up can stand on either
  // (surfaceAt returns those two levels); the upper prism's edge is exactly where surfaceAt steps up.
  const o = ROOF_OVERHANG;
  const solids: LandmarkSolid[] = [
    { ring: L.footprint.map(p => [p[0], p[1]] as XZ), bottom: 0, top: CONCOURSE_ROOF },
    { ring: [f.toZone(box.u0 - o, box.v0 - o), f.toZone(box.u1 + o, box.v0 - o), f.toZone(box.u1 + o, box.v1 + o), f.toZone(box.u0 - o, box.v1 + o)], bottom: CONCOURSE_ROOF, top: L.roofY },
  ];
  const model = assembleVenue({
    id: PAULEY_ID, name: 'Pauley Pavilion', builders: B, low, lodDistance: 420, solids,
    surfaceAt: (x, z) => pauleySurfaceAt(L, x, z),
    grapplePoints: grapple, plaque,
    replaces: input.buildings.map(b => b.id),
    flags,
  });
  return Object.assign(model, { layout: L, entrances: L.entrances });
}

export const pauleyPavilion: LandmarkFactory = input => createPauleyPavilion(input);

/** Pick the inputs the factory needs out of the full zone data (convenience for the integrator / harness). */
export function pauleyInputFrom(buildings: Building[], pois: Poi[], quality: QualityPreset): LandmarkInput {
  return { quality, buildings: buildings.filter(b => b.id === PAULEY_BUILDING_ID), pois: pois.filter(p => p.id === PAULEY_BUILDING_ID || p.buildingId === PAULEY_BUILDING_ID) };
}
