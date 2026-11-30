// ROYCE HALL (1929, Lombard Romanesque): procedural landmark model built in zone coordinates from
// the real OSM footprint. Public API of this file:
//
//   royceHall: LandmarkFactory                       — pass { quality, buildings: [the 'Royce Hall' Building], pois: [] }
//   createRoyceHall(input, options?): RoyceHallModel — same, plus RPOptions { materials?, facing? }
//   royceAsymmetry                                   — tower-difference data for the plaque (also on model.asymmetry)
//   createRPMaterials(quality): RPMaterials          — the shared material set (re-exported; same one as powell.ts)
//
// RoyceHallModel = LandmarkModel (types.ts) + { frame, masses, triangles, lowTriangles, surfaceAt(x, z),
//                                               asymmetry, towers: { west, east } apex positions }.
// The factories throw a labelled Error ("royce-hall: ...") if the footprint is missing, non-finite or degenerate.
//
// INTEGRATION (after the core is finished; nothing here touches Game):
//   1. const b = zone.buildings.find(x => x.name === 'Royce Hall');               // id way/422876632
//      const mats = createRPMaterials(quality);                                   // one set for Royce AND Powell
//      const model = createRoyceHall({ quality, buildings: [b], pois: [] }, { materials: mats });
//   2. scene.add(model.group, model.lowGroup); seat BOTH on the terrain with group.position.y = base, where base is
//      the building's ground height (terrain-ucla.json per-building value, or heightfield.heightAt at
//      model.frame.origin). The model has a flat base at y = 0. Show `group` when the camera is nearer than
//      model.lodDistance, else `lowGroup` (never both). Child meshes have matrixAutoUpdate = false: move the groups.
//   3. Hide/skip the generic extruded buildings whose id is in model.replaces, and register model.solids instead of
//      their prism: collisionGrid.add(s.ring, s.holes, base + s.bottom, base + s.top, ref). The solids cover the
//      whole mass incl. towers; the loggia/portal are visual recesses, not walkable.
//   4. Feed model.grapplePoints (y + base) to the traversal system; model.surfaceAt(x, z) (+ base) gives the roof
//      height for landing on the roofs (undefined off the building).
//   5. Put the fact plaque / interaction marker at model.plaque.pos (y + base, yaw model.plaque.facing) and show
//      model.asymmetry.description there (fact id model.asymmetry.sourceFactId). The opening counts in
//      westTower/eastTower are flagged detailStatus 'interpretation' (NO source documents that Royce's own towers
//      differ — only that its model, Sant'Ambrogio, has unequal towers): show modelNote only as "in this model ...",
//      never as a sourced fact.
//   6. On zone unload / quality change: model.dispose() (idempotent), then mats.dispose() once all users are gone.
//   There is no update(): the model costs nothing per frame beyond its draw calls (6 full / 1 far).
//
// Layout is authored in the footprint's local frame (X along the facade, Z out of it; see _rp_frame.ts);
// the facade side is detected from the footprint itself (it comes out facing SOUTH for the real data).
import type { LandmarkFactory, LandmarkInput } from './types.ts';
import { toZone, type FootprintFrame } from './_rp_frame.ts';
import { Geo, ngonRing, rectRing, type P2, type V3 } from './_rp_geom.ts';
import { DETAIL, assemble, landmarkFrame, normQuality, storeyWall, type Detail, type Mass, type RPModel, type RPOptions } from './_rp_build.ts';

export { createRPMaterials, type RPMaterials } from './_rp_materials.ts';
export { TRIANGLE_BUDGET, type RPModel, type RPOptions } from './_rp_build.ts';

export interface RoyceBelfryTier {
  /** Round-arched openings per tower face in this tier. */
  openings: number;
  /** Opening width (m). */
  width: number;
  /** Tier height (m). */
  height: number;
}
export interface RoyceTowerSpec {
  /** Belfry tiers from the lower to the upper one. */
  tiers: RoyceBelfryTier[];
  /** Narrow shaft windows per level below the belfry. */
  shaftSlits: number;
  /** One-line description of this tower's upper stages for the plaque. */
  summary: string;
}
export interface RoyceAsymmetry {
  /** Plaque text: only what the sourced fact supports, plus where to look. */
  description: string;
  /** The sourced fact this is based on (data/facts/candidates/royce-powell-quad.json). */
  sourceFactId: string;
  sourceUrl: string;
  sourceQuote: string;
  /**
   * No verified source documents that Royce's own towers differ (only that Sant'Ambrogio's do).
   * The opening counts below are therefore purely this model's artistic interpretation
   * (same height, plan and cap; different arrangement of arched openings in the upper stages), not sourced counts.
   */
  detailStatus: 'interpretation' | 'sourced';
  /** One sentence the plaque may add to say what the in-game model shows. */
  modelNote: string;
  /** The LEFT tower as seen from the quad (geographic west on the real, south-facing footprint). */
  westTower: RoyceTowerSpec;
  /** The RIGHT tower as seen from the quad (geographic east). */
  eastTower: RoyceTowerSpec;
}

export const royceAsymmetry: RoyceAsymmetry = {
  // Wording = the independently verified fact 'royce-model-santambrogio-unequal-towers' in world/facts.json.
  // Verification found NO documented source that Royce's OWN towers differ (and no "deliberate imperfection"
  // legend), so the plaque text only says what is sourced: Royce is modelled after Sant'Ambrogio, and THAT
  // basilica's two bell towers are unequal.
  description:
    "Royce Hall is described as modelled after the Basilica of Sant'Ambrogio in Milan. That basilica's two bell " +
    'towers are not a matched pair: the right one is from the 9th century, the left and higher one dates from 1144.',
  sourceFactId: 'royce-model-santambrogio-unequal-towers',
  sourceUrl: 'https://en.wikipedia.org/wiki/Royce_Hall',
  sourceQuote:
    "Wikipedia describes Royce Hall as modelled after the Basilica of Sant'Ambrogio in Milan. That basilica's two " +
    'bell towers are not a matched pair: the right one, "dei Monaci", is from the 9th century, while the left and ' +
    'higher one dates from 1144, with its last two floors added in 1889.',
  detailStatus: 'interpretation',
  modelNote:
    "In this model the two towers' upper arches are arranged differently. That is an artistic nod to Sant'Ambrogio's " +
    'unequal towers, not a documented feature of the real Royce Hall.',
  westTower: {
    tiers: [{ openings: 2, width: 1.9, height: 4.0 }, { openings: 3, width: 1.2, height: 4.2 }],
    shaftSlits: 1,
    summary: 'two wide arches below three narrower arches; single shaft windows',
  },
  eastTower: {
    tiers: [{ openings: 4, width: 0.9, height: 3.0 }, { openings: 2, width: 2.0, height: 5.2 }],
    shaftSlits: 2,
    summary: 'a low band of four small arches below two tall arches; paired shaft windows',
  },
};

export interface RoyceHallModel extends RPModel {
  asymmetry: RoyceAsymmetry;
  /** Tower apex positions (zone coordinates, y above base). `west` is the left tower seen from the front (geographic west for the real footprint). */
  towers: { west: [number, number, number]; east: [number, number, number] };
}

// ---- dimensions (metres, local frame: X along the facade, Z out of it, front wall at Z = 0) ----
const TOWER_IN = 7.75;          // inner face of each tower from the centre line
const TOWER_W = 8.4;            // tower plan (square)
const SHAFT_TOP = 26.5;         // belfry floor
const BELFRY_TOP = 35;          // cornice
const CAP_TOP = 40.2;           // pyramidal tile cap apex
const NAVE_HALF = 12, NAVE_EAVE = 18, NAVE_RIDGE = 22.5;
const WING_OUT = 37.85, WING_FRONT = -1.8, WING_EAVE = 12.5, WING_RIDGE = 16;
const CENTRE_Z = -0.5;

function buildTower(g: Geo, d: Detail, x0: number, x1: number, spec: RoyceTowerSpec): void {
  const z1 = 0, z0 = -TOWER_W;
  const ring = rectRing(x0, x1, z0, z1);
  g.box('stone', x0 - 0.2, x1 + 0.2, 0, 1.2, z0 - 0.2, z1 + 0.2);
  // shaft: three stages separated by stone belt courses; slit windows on every face of the top stage,
  // and on the front face of the lower stages
  const stages: [number, number][] = [[1.2, 9.4], [9.4, 17.9], [17.9, SHAFT_TOP]];
  for (let s = 0; s < stages.length; s++) {
    const [ya, yb] = stages[s];
    for (let f = 0; f < 4; f++) {
      const p0 = ring[f], p1 = ring[(f + 1) % 4];
      if (s === 2 || f === 0) {
        g.archWall('brick', p0, p1, ya, yb, {
          count: spec.shaftSlits, w: 0.7, sill: ya + 2.6, spring: yb - 2.6, segs: Math.min(d.segs, 6),
          depth: 0.35, back: 'glass', flat: !d.glazedDeep, m0: 2.2, m1: 2.2,
        });
      } else g.wall('brick', p0, p1, ya, yb);
    }
    g.box('stone', x0 - 0.28, x1 + 0.28, yb - 0.2, yb + 0.2, z0 - 0.28, z1 + 0.28, '');
  }
  if (d.trim) {
    // Lombard lesenes: shallow corner strips up the shaft
    const lw = 1.0, pr = 0.16;
    for (const [cx, cz] of [[x0, z1], [x1, z1], [x1, z0], [x0, z0]] as const) {
      const sx = cx === x0 ? 1 : -1, sz = cz === z0 ? 1 : -1;
      const ax = cx - sx * pr, bx = cx + sx * lw, az = cz - sz * pr, bz = cz + sz * lw;
      g.box('brick', Math.min(ax, bx), Math.max(ax, bx), 1.2, SHAFT_TOP - 0.2, Math.min(az, bz), Math.max(az, bz), 'bt');
    }
  }
  // belfry: open arcaded tiers around a dark core
  g.box('shadow', x0 + 0.8, x1 - 0.8, SHAFT_TOP, BELFRY_TOP - 0.5, z0 + 0.8, z1 - 0.8, 'b');
  let y = SHAFT_TOP + 0.2;
  for (let t = 0; t < spec.tiers.length; t++) {
    const tier = spec.tiers[t];
    const last = t === spec.tiers.length - 1;
    const top = last ? BELFRY_TOP : y + tier.height;
    const head = last ? top - 1.25 : top - 0.55;      // leave room for the corbel table under the cornice
    for (let f = 0; f < 4; f++) {
      g.archWall('brick', ring[f], ring[(f + 1) % 4], y, top, {
        count: tier.openings, w: tier.width, sill: y + 0.55, spring: head - tier.width / 2, segs: d.segs,
        depth: 0.8, reveal: 'stone', m0: 0.9, m1: 0.9, trim: d.trim ? 0.22 : 0,
      });
    }
    if (!last) g.box('stone', x0 - 0.12, x1 + 0.12, top - 0.15, top + 0.15, z0 - 0.12, z1 + 0.12, '');
    y = top;
  }
  for (let f = 0; f < 4; f++) g.band('corbel', ring[f], ring[(f + 1) % 4], BELFRY_TOP - 0.9, BELFRY_TOP, 0.06);
  g.box('stone', x0 - 0.45, x1 + 0.45, BELFRY_TOP, BELFRY_TOP + 0.45, z0 - 0.45, z1 + 0.45, '');
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  g.cone('tile', rectRing(x0 - 0.7, x1 + 0.7, z0 - 0.7, z1 + 0.7), BELFRY_TOP + 0.45, [cx, CAP_TOP, cz]);
  if (d.trim) g.cone('stone', ngonRing(cx, cz, 0.28, 4), CAP_TOP - 0.5, [cx, CAP_TOP + 0.9, cz]);
}

function buildCentre(g: Geo, d: Detail): void {
  const p0: P2 = [-TOWER_IN, CENTRE_Z], p1: P2 = [TOWER_IN, CENTRE_Z];
  // triple portal: open arches into a shaded porch
  g.archWall('stone', p0, p1, 0, 7.5, { count: 3, w: 3.4, sill: 0, spring: 4.2, segs: d.segs, depth: 0.9, reveal: 'stone', m0: 0.5, m1: 0.5, trim: d.trim ? 0.3 : 0 });
  g.quad('shadow', [-TOWER_IN, 7.4, CENTRE_Z], [TOWER_IN, 7.4, CENTRE_Z], [TOWER_IN, 7.4, CENTRE_Z - 3.2], [-TOWER_IN, 7.4, CENTRE_Z - 3.2], [0, -1, 0]);
  // doors glimpsed at the back of the porch
  g.archWall('shadow', [-TOWER_IN, CENTRE_Z - 3.15], [TOWER_IN, CENTRE_Z - 3.15], 0, 7, { count: 3, w: 2.2, sill: 0, spring: 3.4, segs: d.segs, back: 'glass', flat: true, m0: 0.5, m1: 0.5 });
  g.wall('stone', p0, p1, 7.5, 7.9, 0.1);
  // gallery of five arched windows
  g.archWall('brick', p0, p1, 7.9, 12.2, { count: 5, w: 1.4, sill: 8.8, spring: 10.6, segs: d.segs, depth: 0.4, back: 'glass', flat: !d.glazedDeep, m0: 0.8, m1: 0.8, trim: d.trim ? 0.18 : 0 });
  g.wall('stone', p0, p1, 12.2, 12.5, 0.1);
  // rose window under the gable
  g.wall('brick', p0, p1, 12.5, NAVE_EAVE);
  g.rose(p0, p1, TOWER_IN, 15.6, 2.0, d.segs * 2 + 4, d.trim ? 12 : d.segs >= 6 ? 8 : 0);
  // stone raking cornice under the gable roof edge
  const slope = (NAVE_RIDGE - NAVE_EAVE) / NAVE_HALF;
  for (const s of [-1, 1]) {
    const xa = s * TOWER_IN, ya = NAVE_RIDGE - TOWER_IN * slope;
    g.quad('stone', [xa, ya - 0.55, CENTRE_Z + 0.08], [0, NAVE_RIDGE - 0.55, CENTRE_Z + 0.08], [0, NAVE_RIDGE, CENTRE_Z + 0.08], [xa, ya, CENTRE_Z + 0.08], [0, 0, 1]);
  }
}

function buildFrontWing(g: Geo, d: Detail, side: -1 | 1, back: number): void {
  const xin = side * (TOWER_IN + TOWER_W), xout = side * WING_OUT;
  const xa = Math.min(xin, xout), xb = Math.max(xin, xout);
  const f0: P2 = [xa, WING_FRONT], f1: P2 = [xb, WING_FRONT];
  // ground-floor loggia of round arches
  g.archWall('brick', f0, f1, 0, 6.2, { count: 5, w: 3.0, sill: 0, spring: 3.4, segs: d.segs, depth: 0.8, reveal: 'stone', m0: 0.4, m1: 0.4, trim: d.trim ? 0.26 : 0 });
  g.wall('shadow', [xa, WING_FRONT - 3.6], [xb, WING_FRONT - 3.6], 0, 6.2);
  g.quad('shadow', [xa, 6.1, WING_FRONT], [xb, 6.1, WING_FRONT], [xb, 6.1, WING_FRONT - 3.6], [xa, 6.1, WING_FRONT - 3.6], [0, -1, 0]);
  g.wall('stone', f0, f1, 6.2, 6.55, 0.1);
  // upper storey: paired windows above each arch, corbel table under the eave
  g.archWall('brick', f0, f1, 6.55, WING_EAVE, { count: 10, w: 1.0, sill: 7.7, spring: 9.6, segs: d.segs, depth: 0.3, back: 'glass', flat: !d.glazedDeep, m0: 0.4, m1: 0.4 });
  g.band('corbel', f0, f1, WING_EAVE - 0.8, WING_EAVE, 0.06);
  // outer end + back walls
  const outer0: P2 = side > 0 ? [xb, WING_FRONT] : [xa, back];
  const outer1: P2 = side > 0 ? [xb, back] : [xa, WING_FRONT];
  g.wall('brick', outer0, outer1, 0, WING_EAVE);
  g.wall('brick', [xb, back], [xa, back], 0, WING_EAVE);
  g.gable('tile', 'brick', xa, xb, back, WING_FRONT, WING_EAVE, WING_RIDGE, 'x', [side < 0, side > 0]);
}

function buildTurret(g: Geo, d: Detail, cx: number, cz: number, r: number, eave: number, apex: number): void {
  const ring = ngonRing(cx, cz, r, d.round);
  g.prism('brick', ring, 0, eave);
  g.prism('stone', ngonRing(cx, cz, r + 0.12, d.round), eave - 0.5, eave);
  g.cone('tile', ngonRing(cx, cz, r + 0.5, d.round), eave, [cx, apex, cz]);
}

function grid(lo: number, hi: number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(lo + ((hi - lo) * i) / n);
  return out;
}

/** Masses (local frame). `depth` is the footprint depth; the block layout scales with the footprint extents. */
function royceMasses(frame: FootprintFrame): { masses: Mass[]; dims: Record<string, number> } {
  // Reference footprint (way/422876632): half frontage 37.85, depth 92.9, xMin -46.55, xMax 45.15.
  const kx = (frame.xMax - frame.xMin) / 91.7, kz = frame.depth / 92.9;
  const X = (v: number): number => v * kx, Z = (v: number): number => v * kz;
  const dims = {
    westBack: Z(-22.7), eastBack: Z(-18.6), bodyBack: Z(-73.5),
    wwX0: X(-43.5), wwX1: X(-30), eaX1: X(27.3),
    neX0: X(33.55), neX1: X(45.15), neZ0: Z(-89.9), neZ1: Z(-57.4),
    stX0: X(-11.25), stX1: X(9.05), stZ0: Z(-81.6),
    wtX: X(-38.1), wtZ: Z(-12.7), etX: X(38.1), etZ: Z(-13.0), tR: 4.8,
  };
  const masses: Mass[] = [
    // towers (west = -X when the facade faces south)
    { t: 'pyr', x0: -TOWER_IN - TOWER_W, x1: -TOWER_IN, z0: -TOWER_W, z1: 0, eave: BELFRY_TOP, apex: CAP_TOP },
    { t: 'pyr', x0: TOWER_IN, x1: TOWER_IN + TOWER_W, z0: -TOWER_W, z1: 0, eave: BELFRY_TOP, apex: CAP_TOP },
    // nave / auditorium
    { t: 'gable', axis: 'z', x0: -NAVE_HALF, x1: NAVE_HALF, z0: dims.bodyBack, z1: CENTRE_Z, eave: NAVE_EAVE, ridge: NAVE_RIDGE },
    // front (loggia) wings
    { t: 'gable', axis: 'x', x0: -WING_OUT, x1: -TOWER_IN - TOWER_W, z0: dims.westBack, z1: WING_FRONT, eave: WING_EAVE, ridge: WING_RIDGE },
    { t: 'gable', axis: 'x', x0: TOWER_IN + TOWER_W, x1: WING_OUT, z0: dims.eastBack, z1: WING_FRONT, eave: WING_EAVE, ridge: WING_RIDGE },
    // aisles either side of the nave
    { t: 'gable', axis: 'z', x0: dims.wwX1, x1: -NAVE_HALF, z0: dims.bodyBack, z1: dims.westBack, eave: 11.5, ridge: 13.3 },
    { t: 'gable', axis: 'z', x0: NAVE_HALF, x1: dims.eaX1, z0: dims.bodyBack, z1: dims.eastBack, eave: 11.5, ridge: 13.3 },
    // west classroom wing, north-east block
    { t: 'gable', axis: 'z', x0: dims.wwX0, x1: dims.wwX1, z0: dims.bodyBack, z1: dims.westBack, eave: WING_EAVE, ridge: WING_RIDGE },
    { t: 'gable', axis: 'z', x0: dims.neX0, x1: dims.neX1, z0: dims.neZ0, z1: dims.neZ1, eave: WING_EAVE, ridge: WING_RIDGE },
    // link between the east aisle and the north-east block
    { t: 'gable', axis: 'x', x0: dims.eaX1, x1: dims.neX0, z0: dims.bodyBack, z1: dims.neZ1, eave: 11.5, ridge: 13.3 },
    // stage house
    { t: 'pyr', x0: dims.stX0, x1: dims.stX1, z0: dims.stZ0, z1: dims.bodyBack, eave: 23.5, apex: 25.6 },
    // stair turrets at the ends of the front block
    { t: 'ngon', cx: dims.wtX, cz: dims.wtZ, r: dims.tR, n: 16, rot: 0, eave: 14, apex: 18.5 },
    { t: 'ngon', cx: dims.etX, cz: dims.etZ, r: dims.tR, n: 16, rot: 0, eave: 14, apex: 18.5 },
  ];
  return { masses, dims };
}

export function createRoyceHall(input: LandmarkInput, options?: RPOptions): RoyceHallModel {
  const quality = normQuality(input.quality);
  const { frame } = landmarkFrame(input, /royce/i, 'royce-hall', options);
  const d = DETAIL[quality];
  const g = new Geo(frame);
  const { masses, dims } = royceMasses(frame);

  // Local -X is always the viewer's LEFT when looking at the facade (along = out rotated, see _rp_frame.ts),
  // which is geographic WEST for the real south-facing footprint. Tying the specs to left/right rather than to
  // the compass keeps the building from turning into its mirror image if the footprint is ever rotated.
  const specMinus = royceAsymmetry.westTower;
  const specPlus = royceAsymmetry.eastTower;

  buildTower(g, d, -TOWER_IN - TOWER_W, -TOWER_IN, specMinus);
  buildTower(g, d, TOWER_IN, TOWER_IN + TOWER_W, specPlus);
  buildCentre(g, d);
  buildFrontWing(g, d, -1, dims.westBack);
  buildFrontWing(g, d, 1, dims.eastBack);
  buildTurret(g, d, dims.wtX, dims.wtZ, dims.tR, 14, 18.5);
  buildTurret(g, d, dims.etX, dims.etZ, dims.tR, 14, 18.5);

  // nave: gabled roof, clerestory above the aisle roofs
  g.gable('tile', 'brick', -NAVE_HALF, NAVE_HALF, dims.bodyBack, CENTRE_Z, NAVE_EAVE, NAVE_RIDGE, 'z', [true, true]);
  for (const s of [-1, 1] as const) {
    const a: P2 = [s * NAVE_HALF, s > 0 ? -TOWER_W : dims.bodyBack], b: P2 = [s * NAVE_HALF, s > 0 ? dims.bodyBack : -TOWER_W];
    g.wall('brick', a, b, 0, 11);
    g.archWall('brick', a, b, 11, NAVE_EAVE, { count: 12, w: 1.3, sill: 13.4, spring: 15.4, segs: d.segs, depth: 0.3, back: 'glass', flat: !d.minorDeep, m0: s > 0 ? 12 : 2, m1: s > 0 ? 2 : 12 });
    g.band('corbel', a, b, NAVE_EAVE - 0.8, NAVE_EAVE, 0.06);
  }
  g.wall('brick', [NAVE_HALF, dims.bodyBack], [-NAVE_HALF, dims.bodyBack], 0, NAVE_EAVE);

  // aisles
  const aisleEave = 11.5, aisleRidge = 13.3;
  g.gable('tile', 'brick', dims.wwX1, -NAVE_HALF, dims.bodyBack, dims.westBack, aisleEave, aisleRidge, 'z', [true, true]);
  g.gable('tile', 'brick', NAVE_HALF, dims.eaX1, dims.bodyBack, dims.eastBack, aisleEave, aisleRidge, 'z', [true, true]);
  storeyWall(g, d, 'brick', [-NAVE_HALF, dims.bodyBack], [dims.wwX1, dims.bodyBack], { belt: 5.8, top: aisleEave, count: 5 });
  storeyWall(g, d, 'brick', [dims.eaX1, dims.bodyBack], [NAVE_HALF, dims.bodyBack], { belt: 5.8, top: aisleEave, count: 4 });
  storeyWall(g, d, 'brick', [dims.eaX1, dims.eastBack], [dims.eaX1, dims.bodyBack], { belt: 5.8, top: aisleEave, count: 12 });

  // west classroom wing
  g.gable('tile', 'brick', dims.wwX0, dims.wwX1, dims.bodyBack, dims.westBack, WING_EAVE, WING_RIDGE, 'z', [true, true]);
  storeyWall(g, d, 'brick', [dims.wwX0, dims.bodyBack], [dims.wwX0, dims.westBack], { belt: 6.2, top: WING_EAVE, count: 13 });
  storeyWall(g, d, 'brick', [dims.wwX1, dims.bodyBack], [dims.wwX0, dims.bodyBack], { belt: 6.2, top: WING_EAVE, count: 4 });
  storeyWall(g, d, 'brick', [dims.wwX0, dims.westBack], [dims.wwX1, dims.westBack], { belt: 6.2, top: WING_EAVE, count: 2 });
  g.wall('brick', [dims.wwX1, dims.westBack], [dims.wwX1, dims.bodyBack], aisleEave, WING_EAVE);

  // north-east block
  g.gable('tile', 'brick', dims.neX0, dims.neX1, dims.neZ0, dims.neZ1, WING_EAVE, WING_RIDGE, 'z', [true, true]);
  const ne = rectRing(dims.neX0, dims.neX1, dims.neZ0, dims.neZ1);
  const neCounts = [3, 8, 3, 8];
  g.gable('tile', 'brick', dims.eaX1, dims.neX0, dims.bodyBack, dims.neZ1, aisleEave, aisleRidge, 'x', [false, false]);
  storeyWall(g, d, 'brick', [dims.eaX1, dims.neZ1], [dims.neX0, dims.neZ1], { belt: 5.8, top: aisleEave, count: 2 });
  storeyWall(g, d, 'brick', [dims.neX0, dims.bodyBack], [dims.eaX1, dims.bodyBack], { belt: 5.8, top: aisleEave, count: 2 });
  for (let f = 0; f < 4; f++) storeyWall(g, d, 'brick', ne[f], ne[(f + 1) % 4], { belt: 6.2, top: WING_EAVE, count: neCounts[f] });

  // stage house (fly tower) behind the auditorium
  const st = rectRing(dims.stX0, dims.stX1, dims.stZ0, dims.bodyBack);
  for (let f = 0; f < 4; f++) {
    g.wall('brick', st[f], st[(f + 1) % 4], 0, 23.5);
    g.band('corbel', st[f], st[(f + 1) % 4], 22.6, 23.5, 0.06);
    g.wall('stone', st[f], st[(f + 1) % 4], 11.3, 11.7, 0.08);
  }
  g.cone('tile', rectRing(dims.stX0 - 0.5, dims.stX1 + 0.5, dims.stZ0 - 0.5, dims.bodyBack + 0.5), 23.5, [(dims.stX0 + dims.stX1) / 2, 25.6, (dims.stZ0 + dims.bodyBack) / 2]);

  // ---- grapple points (local) ----
  const grapple: V3[] = [];
  for (const s of [-1, 1]) {
    const xa = s * TOWER_IN, xb = s * (TOWER_IN + TOWER_W);
    grapple.push([(xa + xb) / 2, CAP_TOP, -TOWER_W / 2]);
    for (const x of [xa, xb]) for (const z of [0, -TOWER_W]) grapple.push([x, BELFRY_TOP + 0.45, z]);
    // front wing ridge + eave corner, turret tip
    const xo = s * WING_OUT, zm = ((s < 0 ? dims.westBack : dims.eastBack) + WING_FRONT) / 2;
    grapple.push([xo - s * 6, WING_RIDGE, zm], [(xo + xb) / 2 - s * 4, WING_RIDGE, zm], [xo, WING_EAVE, WING_FRONT]);
  }
  grapple.push([dims.wtX, 18.5, dims.wtZ], [dims.etX, 18.5, dims.etZ]);
  for (const z of grid(CENTRE_Z, dims.bodyBack + 4, 4)) grapple.push([0, NAVE_RIDGE, z]);
  const wwM = (dims.wwX0 + dims.wwX1) / 2, neM = (dims.neX0 + dims.neX1) / 2;
  grapple.push([wwM, WING_RIDGE, dims.westBack], [wwM, WING_RIDGE, dims.bodyBack], [dims.wwX0, WING_EAVE, dims.bodyBack], [dims.wwX0, WING_EAVE, dims.westBack]);
  grapple.push([neM, WING_RIDGE, dims.neZ1], [neM, WING_RIDGE, dims.neZ0], [dims.neX1, WING_EAVE, dims.neZ0], [dims.neX1, WING_EAVE, dims.neZ1]);
  grapple.push([(dims.stX0 + dims.stX1) / 2, 25.6, (dims.stZ0 + dims.bodyBack) / 2], [dims.stX0, 23.5, dims.stZ0], [dims.stX1, 23.5, dims.stZ0]);

  const base = assemble({
    id: 'royce-hall', name: 'Royce Hall', quality, frame, geo: g, masses, grapple,
    plaque: [TOWER_IN + TOWER_W + 2.2, 0, WING_FRONT + 3.0],
    replaces: input.buildings.map(b => b.id), options,
  });
  const apex = (s: number): [number, number, number] => {
    const p = toZone(frame, s * (TOWER_IN + TOWER_W / 2), -TOWER_W / 2);
    return [p[0], CAP_TOP, p[1]];
  };
  return Object.assign(base, {
    asymmetry: royceAsymmetry,
    towers: { west: apex(-1), east: apex(1) },
  });
}

export const royceHall: LandmarkFactory = input => createRoyceHall(input);
