// POWELL LIBRARY (1929, Romanesque Revival): procedural landmark model built in zone coordinates from
// the real OSM footprint. Public API of this file:
//
//   powellLibrary: LandmarkFactory                           — pass { quality, buildings: [the 'Powell Library' Building], pois: [] }
//   createPowellLibrary(input, options?): PowellLibraryModel — same, plus RPOptions { materials?, facing? }
//   createRPMaterials(quality): RPMaterials                  — the shared material set (same one as royce.ts)
//   TRIANGLE_BUDGET                                          — per-preset triangle ceilings asserted by the tests
//
// PowellLibraryModel = LandmarkModel (types.ts) + { frame, masses, triangles, lowTriangles, surfaceAt(x, z),
//                                                   tower: octagon centre / radius / heights }.
// Throws a labelled Error ("powell-library: ...") if the footprint is missing, non-finite or degenerate.
//
// INTEGRATION: identical to royce.ts (see the numbered steps in its header): find the building by name
// 'Powell Library' (id way/422876626), add group + lowGroup and seat both on the terrain, hide model.replaces,
// register model.solids with the CollisionGrid, feed grapplePoints / surfaceAt to the traversal system, put the
// plaque at model.plaque, dispose() on unload. Share ONE material set between the two landmarks:
//   const mats = createRPMaterials(quality);
//   createRoyceHall(inputR, { materials: mats }); createPowellLibrary(inputP, { materials: mats });
//   ... model.dispose() for both, then mats.dispose().
//
// The facade side is detected from the footprint (mirror symmetry x straight frontage, see _rp_frame.ts); for the
// real data it faces NORTH toward Royce Hall, with the octagonal tower over the centre of the front block.
// RPOptions.facing ('north' | 'east' | 'south' | 'west') overrides the detection if the data ever changes shape.
import type { LandmarkFactory, LandmarkInput } from './types.ts';
import { toZone, type FootprintFrame } from './_rp_frame.ts';
import { Geo, ngonRing, rectRing, type P2, type V3 } from './_rp_geom.ts';
import { DETAIL, assemble, landmarkFrame, normQuality, storeyWall, type Detail, type Mass, type RPModel, type RPOptions } from './_rp_build.ts';

export { createRPMaterials, type RPMaterials } from './_rp_materials.ts';
export { TRIANGLE_BUDGET, type RPModel, type RPOptions } from './_rp_build.ts';

export interface PowellLibraryModel extends RPModel {
  /** Octagonal tower: centre (zone x, z), circumradius, drum base / cornice / lantern-top heights above the base. */
  tower: { centre: [number, number]; radius: number; sides: 8; drumBase: number; cornice: number; top: number };
}

// ---- dimensions (metres, local frame) ----
const PAV_HALF = 9.1, PAV_EAVE = 18, PAV_RIDGE = 21.6, PAV_TURRET = 20, PAV_TURRET_TOP = 22.6, PAV_TURRET_R = 1.15;
const MAIN_FRONT = -1.6, MAIN_EAVE = 16, MAIN_RIDGE = 20;
const OCT_R = 8.1, OCT_BASE = 20.6, OCT_CORNICE = 30.6, OCT_ROOF = 34, OCT_TOP = 35.8;
const WING_EAVE = 14, WING_RIDGE = 17.6;
const REAR_EAVE = 13, REAR_RIDGE = 15.5;

function powellMasses(frame: FootprintFrame): { masses: Mass[]; dims: Record<string, number> } {
  // Reference footprint (way/422876626): frontage 67.5 m, depth 76.0 m.
  const kx = (frame.xMax - frame.xMin) / 67.5, kz = frame.depth / 76.0;
  const X = (v: number): number => v * kx, Z = (v: number): number => v * kz;
  const dims = {
    half: X(33.7), mainBack: Z(-20.5), pavBack: Z(-9),
    wingIn: X(17.6), wingOut: X(32.9), wingBack: Z(-75.9), rearBack: Z(-56),
    octZ: Z(-13), baseHalf: 8.6,
  };
  const masses: Mass[] = [
    { t: 'gable', axis: 'x', x0: -dims.half, x1: dims.half, z0: dims.mainBack, z1: MAIN_FRONT, eave: MAIN_EAVE, ridge: MAIN_RIDGE },
    { t: 'gable', axis: 'z', x0: -PAV_HALF, x1: PAV_HALF, z0: dims.pavBack, z1: 0, eave: PAV_EAVE, ridge: PAV_RIDGE },
    { t: 'flat', x0: -dims.baseHalf, x1: dims.baseHalf, z0: dims.octZ - dims.baseHalf, z1: dims.octZ + dims.baseHalf, top: OCT_BASE },
    { t: 'ngon', cx: 0, cz: dims.octZ, r: OCT_R, n: 8, rot: Math.PI / 8, eave: OCT_CORNICE, apex: OCT_ROOF },
    { t: 'gable', axis: 'z', x0: -dims.wingIn, x1: dims.wingIn, z0: dims.rearBack, z1: dims.mainBack, eave: REAR_EAVE, ridge: REAR_RIDGE },
    { t: 'gable', axis: 'z', x0: -dims.wingOut, x1: -dims.wingIn, z0: dims.wingBack, z1: dims.mainBack, eave: WING_EAVE, ridge: WING_RIDGE },
    { t: 'gable', axis: 'z', x0: dims.wingIn, x1: dims.wingOut, z0: dims.wingBack, z1: dims.mainBack, eave: WING_EAVE, ridge: WING_RIDGE },
    // slim corner turrets of the entrance pavilion (they project ~1.2 m in front of the facade)
    { t: 'ngon', cx: -PAV_HALF, cz: 0, r: PAV_TURRET_R, n: 8, rot: Math.PI / 8, eave: PAV_TURRET, apex: PAV_TURRET_TOP },
    { t: 'ngon', cx: PAV_HALF, cz: 0, r: PAV_TURRET_R, n: 8, rot: Math.PI / 8, eave: PAV_TURRET, apex: PAV_TURRET_TOP },
  ];
  return { masses, dims };
}

function buildPavilion(g: Geo, d: Detail, back: number): void {
  const A = PAV_HALF, side = 4.2;
  // ground storey: grand recessed portal between two smaller arched doors
  for (const s of [-1, 1]) {
    const a: P2 = s < 0 ? [-A, 0] : [side, 0], b: P2 = s < 0 ? [-side, 0] : [A, 0];
    g.archWall('band', a, b, 0, 9.5, { count: 1, w: 2.2, sill: 0, spring: 3.8, segs: d.segs, depth: 0.5, back: 'glass', flat: !d.glazedDeep, trim: d.trim ? 0.25 : 0, m0: 0.8, m1: 0.8 });
  }
  g.archWall('stone', [-side, 0], [side, 0], 0, 9.5, { count: 1, w: 5.6, sill: 0, spring: 5.0, segs: d.segs + 2, depth: 0.8, reveal: 'stone', trim: d.trim ? 0.4 : 0 });
  g.archWall('stone', [-2.8, -0.8], [2.8, -0.8], 0, 8.2, { count: 1, w: 4.2, sill: 0, spring: 5.0, segs: d.segs + 2, depth: 0.8, reveal: 'band', back: 'shadow' });
  // doors inside the portal
  g.archWall('shadow', [-2.1, -1.55], [2.1, -1.55], 0, 7.2, { count: 1, w: 2.6, sill: 0, spring: 3.6, segs: d.segs, back: 'glass', flat: true });
  g.wall('stone', [-A, 0], [A, 0], 9.5, 9.95, 0.12);
  // gallery of arched windows on patterned brick
  g.archWall('band', [-A, 0], [A, 0], 9.95, 15.5, { count: 5, w: 1.6, sill: 11, spring: 13.3, segs: d.segs, depth: 0.4, back: 'glass', flat: !d.glazedDeep, trim: d.trim ? 0.2 : 0, m0: 1.6, m1: 1.6 });
  g.wall('stone', [-A, 0], [A, 0], 15.5, 15.8, 0.1);
  g.wall('brick', [-A, 0], [A, 0], 15.8, PAV_EAVE);
  g.band('corbel', [-A, 0], [A, 0], 15.8, 16.7, 0.06);
  // side walls
  g.wall('brick', [A, 0], [A, back], 0, PAV_EAVE);
  g.wall('brick', [-A, back], [-A, 0], 0, PAV_EAVE);
  g.gable('tile', 'brick', -A, A, back, 0, PAV_EAVE, PAV_RIDGE, 'z', [false, true]);
  g.rose([-A, 0], [A, 0], A, 18.6, 1.15, d.segs + 6, d.trim ? 8 : 0);
  // raking stone cornice
  const slope = (PAV_RIDGE - PAV_EAVE) / A;
  for (const s of [-1, 1]) {
    g.quad('stone', [s * A, PAV_EAVE - 0.5, 0.08], [0, PAV_RIDGE - 0.5, 0.08], [0, PAV_RIDGE, 0.08], [s * A, PAV_RIDGE - A * slope, 0.08], [0, 0, 1]);
  }
  // slim octagonal corner turrets with tiled caps
  for (const s of [-1, 1]) {
    const cx = s * A, n = d.round >= 12 ? 8 : 6;
    g.prism('band', ngonRing(cx, 0, PAV_TURRET_R, n, Math.PI / n), 0, PAV_TURRET);
    g.prism('stone', ngonRing(cx, 0, 1.3, n, Math.PI / n), PAV_TURRET - 0.5, PAV_TURRET);
    g.cone('tile', ngonRing(cx, 0, 1.5, n, Math.PI / n), PAV_TURRET, [cx, PAV_TURRET_TOP, 0]);
  }
}

function buildOctagon(g: Geo, d: Detail, cz: number, baseHalf: number): void {
  // square base rising through the roofs
  const base = rectRing(-baseHalf, baseHalf, cz - baseHalf, cz + baseHalf);
  for (let f = 0; f < 4; f++) {
    g.wall('brick', base[f], base[(f + 1) % 4], MAIN_EAVE - 3, OCT_BASE);
    g.band('corbel', base[f], base[(f + 1) % 4], OCT_BASE - 0.9, OCT_BASE, 0.06);
  }
  g.box('stone', -baseHalf - 0.25, baseHalf + 0.25, OCT_BASE, OCT_BASE + 0.35, cz - baseHalf - 0.25, cz + baseHalf + 0.25, 't');
  g.quad('tile', [-baseHalf - 0.25, OCT_BASE + 0.35, cz + baseHalf + 0.25], [baseHalf + 0.25, OCT_BASE + 0.35, cz + baseHalf + 0.25], [baseHalf + 0.25, OCT_BASE + 0.35, cz - baseHalf - 0.25], [-baseHalf - 0.25, OCT_BASE + 0.35, cz - baseHalf - 0.25], [0, 1, 0]);
  // drum: patterned brick, two arched windows per face
  const rot = Math.PI / 8;
  const ring = ngonRing(0, cz, OCT_R, 8, rot);
  const y0 = OCT_BASE + 0.35;
  for (let f = 0; f < 8; f++) {
    const p0 = ring[f], p1 = ring[(f + 1) % 8];
    g.archWall('band', p0, p1, y0, OCT_CORNICE, { count: 2, w: 1.5, sill: y0 + 1.6, spring: OCT_CORNICE - 3.2, segs: d.segs, depth: 0.45, back: 'glass', flat: !d.glazedDeep, trim: d.trim ? 0.2 : 0, m0: 0.7, m1: 0.7 });
    g.band('corbel', p0, p1, OCT_CORNICE - 0.85, OCT_CORNICE, 0.06);
    if (d.trim) {
      // stone quoin strip at each corner
      const dx = p1[0] - p0[0], dz = p1[1] - p0[1], l = Math.hypot(dx, dz), k = 0.45 / l;
      g.wall('stone', p0, [p0[0] + dx * k, p0[1] + dz * k], y0, OCT_CORNICE - 0.85, 0.07);
      g.wall('stone', [p1[0] - dx * k, p1[1] - dz * k], p1, y0, OCT_CORNICE - 0.85, 0.07);
    }
  }
  const corn = ngonRing(0, cz, OCT_R + 0.55, 8, rot);
  g.prism('stone', corn, OCT_CORNICE, OCT_CORNICE + 0.4);
  g.cap('stone', corn, OCT_CORNICE, false);
  g.cap('stone', corn, OCT_CORNICE + 0.4, true);
  // low tiled octagonal roof + lantern
  g.cone('tile', ngonRing(0, cz, OCT_R + 0.9, 8, rot), OCT_CORNICE + 0.4, [0, OCT_ROOF, cz]);
  const lr = 1.5;
  const lan = ngonRing(0, cz, lr, 8, rot);
  for (let f = 0; f < 8; f++) {
    g.archWall('stone', lan[f], lan[(f + 1) % 8], OCT_ROOF - 0.9, OCT_ROOF + 0.8, { count: 1, w: 0.6, sill: OCT_ROOF - 0.5, spring: OCT_ROOF + 0.15, segs: 4, back: 'glass', flat: true });
  }
  g.cone('tile', ngonRing(0, cz, lr + 0.4, 8, rot), OCT_ROOF + 0.8, [0, OCT_TOP, cz]);
}

function buildMainFront(g: Geo, d: Detail, half: number, back: number): void {
  for (const s of [-1, 1]) {
    const a: P2 = s < 0 ? [-half, MAIN_FRONT] : [PAV_HALF, MAIN_FRONT], b: P2 = s < 0 ? [-PAV_HALF, MAIN_FRONT] : [half, MAIN_FRONT];
    // ground storey of small arched windows, then the tall reading-room windows
    g.archWall('brick', a, b, 1.1, 7, { count: 6, w: 1.3, sill: 2.4, spring: 4.6, segs: d.segs, depth: 0.3, back: 'glass', flat: !d.glazedDeep, m0: 1.2, m1: 1.2 });
    g.wall('stone', a, b, 0, 1.1, 0.12);
    g.wall('stone', a, b, 7, 7.4, 0.1);
    g.archWall('brick', a, b, 7.4, MAIN_EAVE, { count: 6, w: 2.3, sill: 8.6, spring: 12.2, segs: d.segs, depth: 0.45, back: 'glass', flat: !d.glazedDeep, trim: d.trim ? 0.22 : 0, m0: 1.2, m1: 1.2 });
    g.band('corbel', a, b, MAIN_EAVE - 0.85, MAIN_EAVE, 0.06);
    // end wall
    const e0: P2 = s < 0 ? [-half, back] : [half, MAIN_FRONT], e1: P2 = s < 0 ? [-half, MAIN_FRONT] : [half, back];
    storeyWall(g, d, 'brick', e0, e1, { belt: 7.2, top: MAIN_EAVE, count: 3, w: 1.4 });
  }
  g.wall('brick', [half, back], [-half, back], REAR_EAVE - 1, MAIN_EAVE);
  g.gable('tile', 'brick', -half, half, back, MAIN_FRONT, MAIN_EAVE, MAIN_RIDGE, 'x', [true, true]);
}

export function createPowellLibrary(input: LandmarkInput, options?: RPOptions): PowellLibraryModel {
  const quality = normQuality(input.quality);
  const { frame } = landmarkFrame(input, /powell/i, 'powell-library', options);
  const d = DETAIL[quality];
  const g = new Geo(frame);
  const { masses, dims } = powellMasses(frame);

  buildMainFront(g, d, dims.half, dims.mainBack);
  buildPavilion(g, d, dims.pavBack);
  buildOctagon(g, d, dims.octZ, dims.baseHalf);

  // rear centre block
  g.gable('tile', 'brick', -dims.wingIn, dims.wingIn, dims.rearBack, dims.mainBack, REAR_EAVE, REAR_RIDGE, 'z', [true, false]);
  storeyWall(g, d, 'brick', [dims.wingIn, dims.rearBack], [-dims.wingIn, dims.rearBack], { belt: 6.4, top: REAR_EAVE, count: 9 });
  // side wings running back from the main block
  for (const s of [-1, 1] as const) {
    const xi = s * dims.wingIn, xo = s * dims.wingOut;
    const x0 = Math.min(xi, xo), x1 = Math.max(xi, xo);
    g.gable('tile', 'brick', x0, x1, dims.wingBack, dims.mainBack, WING_EAVE, WING_RIDGE, 'z', [true, false]);
    const ring = rectRing(x0, x1, dims.wingBack, dims.mainBack);
    // faces: 0 front (hidden in the main block), 1 +x, 2 back, 3 -x
    const outer = s > 0 ? 1 : 3;
    storeyWall(g, d, 'brick', ring[outer], ring[(outer + 1) % 4], { belt: 6.8, top: WING_EAVE, count: 13 });
    storeyWall(g, d, 'brick', ring[2], ring[3], { belt: 6.8, top: WING_EAVE, count: 4 });
    // inner face: only the part beyond the rear centre block is exposed, the rest shows above its roof
    const ia: P2 = [xi, s > 0 ? dims.wingBack : dims.rearBack], ib: P2 = [xi, s > 0 ? dims.rearBack : dims.wingBack];
    storeyWall(g, d, 'brick', ia, ib, { belt: 6.8, top: WING_EAVE, count: 5 });
    const ja: P2 = [xi, s > 0 ? dims.rearBack : dims.mainBack], jb: P2 = [xi, s > 0 ? dims.mainBack : dims.rearBack];
    g.wall('brick', ja, jb, REAR_EAVE, WING_EAVE);
  }

  // ---- grapple points (local) ----
  const grapple: V3[] = [[0, OCT_TOP, dims.octZ]];
  for (const p of ngonRing(0, dims.octZ, OCT_R + 0.55, 8, Math.PI / 8)) grapple.push([p[0], OCT_CORNICE + 0.4, p[1]]);
  grapple.push([0, PAV_RIDGE, 0], [-PAV_HALF, PAV_TURRET_TOP, 0], [PAV_HALF, PAV_TURRET_TOP, 0]);
  const zm = (MAIN_FRONT + dims.mainBack) / 2;
  for (const s of [-1, 1]) {
    grapple.push([s * dims.half, MAIN_RIDGE, zm], [s * dims.half * 0.55, MAIN_RIDGE, zm], [s * dims.half, MAIN_EAVE, MAIN_FRONT]);
    const xm = s * (dims.wingIn + dims.wingOut) / 2;
    grapple.push([xm, WING_RIDGE, dims.wingBack], [xm, WING_RIDGE, (dims.wingBack + dims.mainBack) / 2], [s * dims.wingOut, WING_EAVE, dims.wingBack]);
    grapple.push([s * dims.baseHalf, OCT_BASE + 0.35, dims.octZ + dims.baseHalf]);
  }
  grapple.push([0, REAR_RIDGE, dims.rearBack]);

  const base = assemble({
    id: 'powell-library', name: 'Powell Library', quality, frame, geo: g, masses, grapple,
    plaque: [PAV_HALF + 3.2, 0, 2.2],
    replaces: input.buildings.map(b => b.id), options,
  });
  const c = toZone(frame, 0, dims.octZ);
  return Object.assign(base, {
    tower: { centre: [c[0], c[1]] as [number, number], radius: OCT_R, sides: 8 as const, drumBase: OCT_BASE, cornice: OCT_CORNICE, top: OCT_TOP },
  });
}

export const powellLibrary: LandmarkFactory = input => createPowellLibrary(input);
