// JANSS STEPS — the grand brick stairway from Wilson Plaza up to Dickson Court / Royce Quad.
// Built from the merged OSM stairs line (POI way/179397901: three flights, two landings) and the real
// terrain: the 87 risers are shared out over the flights so the total rise equals the terrain height
// difference between the bottom and top vertices. `surfaceAt` returns the exact step the player is on.
import * as THREE from 'three';
import type { Poi, XZ } from '../../../shared/types.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel, LandmarkSolid } from './types.ts';
import { buildJanssProfile, JANSS_STEP_COUNT, type JanssProfile, type JanssProfileOptions } from './_outdoor_janssProfile.ts';
import { Disposables, makeBrickTexture, makeMottleTexture, OutdoorMesh, PAL, texturedMaterial } from './_outdoor_mesh.ts';
import { byQuality, clamp, yawOf } from './_outdoor_util.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export const JANSS_POI_ID = 'way/179397901';
/** Real-geometry fallback (zone 'ucla') used when the POI is not supplied. */
export const JANSS_FALLBACK_LINE: XZ[] = [[42.7, -132.2], [57.2, -132.2], [76.3, -132.2], [88.3, -132.2], [92.4, -132.2], [104.4, -132.2]];
/** Nominal rise used only when no terrain sampler is supplied (87 risers of 15.4 cm). */
const FALLBACK_RISE = 13.4;

export interface JanssStepsModel extends LandmarkModel {
  /** Number of steps (87 on the real stairway). */
  stepCount: number;
  /** Pure geometry: flights, landings, riser height, local frame. */
  profile: JanssProfile;
  /** Terrain adjustment the ground mesh should apply so it does not poke through the steps. */
  carveGround(x: number, z: number, groundY: number): number;
  /** Triangles in the full-detail model (for budgets). */
  triangles: number;
}

export interface JanssStepsOptions extends JanssProfileOptions {
  /**
   * Draw the narrow grass shoulders beside the side walls (default true). They follow carveGround(), so they only
   * fit a terrain mesh that was carved with it: pass false when the stair stands on a terrain that cannot be
   * edited (the lit exterior's lidar ground) — otherwise the strips float over / cut into the real slope.
   */
  shoulders?: boolean;
}

/** A stair line the profile can be built from: finite vertices, at least 5 m between its ends. */
function usableLine(line: XZ[] | undefined): line is XZ[] {
  if (!line || line.length < 2) return false;
  for (const p of line) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false;
  const a = line[0]!, b = line[line.length - 1]!;
  return Math.hypot(b[0] - a[0], b[1] - a[1]) >= 5;
}

function findStairs(pois: Poi[]): Poi | undefined {
  // a degenerate line (collapsed, NaN) falls back to the built-in real geometry instead of throwing
  return pois.find((p) => p.id === JANSS_POI_ID && usableLine(p.line))
    ?? pois.find((p) => p.kind === 'stairs' && usableLine(p.line) && /janss/i.test(p.name ?? ''));
}

export function createJanssSteps(input: LandmarkInput, opts: JanssStepsOptions = {}): JanssStepsModel {
  const q = input.quality;
  const poi = findStairs(input.pois);
  const line = poi?.line ?? JANSS_FALLBACK_LINE;
  const b = line[0]!, t = line[line.length - 1]!;
  const len = Math.hypot(t[0] - b[0], t[1] - b[1]) || 1;
  const nominal = (x: number, z: number): number => clamp(((x - b[0]) * (t[0] - b[0]) + (z - b[1]) * (t[1] - b[1])) / (len * len), 0, 1) * FALLBACK_RISE;
  const raw = input.groundAt;
  const groundAt = raw
    ? (x: number, z: number): number => { const y = raw(x, z); return Number.isFinite(y) ? y : nominal(x, z); }
    : nominal;
  const profile = buildJanssProfile(line, groundAt, { stepCount: JANSS_STEP_COUNT, ...opts });
  const { length, width, wallThickness: wt, wallHeight, riser } = profile;
  const half = width / 2;
  const P = (s: number, y: number, tt: number): [number, number, number] => { const p = profile.toZone(s, tt); return [p[0], y, p[1]]; };

  const res = new Disposables();
  const brick = new OutdoorMesh();
  const plain = new OutdoorMesh();
  plain.uvScaleU = plain.uvScaleV = 2.4;
  const glow = new OutdoorMesh();

  // ------------------------------------------------------------ steps and landings
  const nosing = q === 'phone' ? 0 : 0.07;
  const treadCols = [PAL.brick, PAL.brickLight, 0xa04e38];
  for (const sec of profile.sections) {
    if (sec.kind === 'landing') {
      const y = sec.y0;
      const band = q === 'phone' ? 0 : 0.35;
      if (band > 0) {
        plain.quad(P(sec.s0, y, half), P(sec.s0 + band, y, half), P(sec.s0 + band, y, -half), P(sec.s0, y, -half), PAL.concrete);
        plain.quad(P(sec.s1 - band, y, half), P(sec.s1, y, half), P(sec.s1, y, -half), P(sec.s1 - band, y, -half), PAL.concrete);
      }
      // brick field, split in bays with thin concrete joints for scale
      const bays = q === 'phone' ? 1 : Math.max(1, Math.round((sec.s1 - sec.s0 - 2 * band) / 4.6));
      const joint = bays > 1 ? 0.12 : 0;
      const a0 = sec.s0 + band, a1 = sec.s1 - band;
      const bl = (a1 - a0) / bays;
      for (let i = 0; i < bays; i++) {
        const s0 = a0 + i * bl + (i > 0 ? joint / 2 : 0), s1 = a0 + (i + 1) * bl - (i < bays - 1 ? joint / 2 : 0);
        brick.quad(P(s0, y, half), P(s1, y, half), P(s1, y, -half), P(s0, y, -half), treadCols[i % 2]!);
        if (i < bays - 1) plain.quad(P(s1, y, half), P(s1 + joint, y, half), P(s1 + joint, y, -half), P(s1, y, -half), PAL.concrete);
      }
      continue;
    }
    for (let k = 0; k < sec.steps; k++) {
      const s0 = sec.s0 + k * sec.tread, s1 = s0 + sec.tread;
      const yLo = sec.y0 + k * riser;
      const yHi = k === sec.steps - 1 ? sec.y1 : yLo + riser;
      // riser (faces down the hill)
      brick.quad(P(s0, yLo, half), P(s0, yHi, half), P(s0, yHi, -half), P(s0, yLo, -half), PAL.brickDark);
      if (nosing > 0) plain.quad(P(s0, yHi, half), P(s0 + nosing, yHi, half), P(s0 + nosing, yHi, -half), P(s0, yHi, -half), PAL.concrete);
      brick.quad(P(s0 + nosing, yHi, half), P(s1, yHi, half), P(s1, yHi, -half), P(s0 + nosing, yHi, -half), treadCols[(sec.firstStep + k) % treadCols.length]!);
    }
  }

  // close the uphill end below the top tread so nobody can see under the stair where the ground
  // behind it is lower than the top step (it is, by up to ~1.2 m at the south corner on the real terrain)
  brick.quad(P(length, profile.yTop - 1.6, -half), P(length, profile.yTop, -half), P(length, profile.yTop, half), P(length, profile.yTop - 1.6, half), PAL.brickDark);

  // ------------------------------------------------------------ raked side walls, piers, lamps
  const solids: LandmarkSolid[] = [];
  const grapplePoints: [number, number, number][] = [];
  const skirt = 1.6;
  const wallTop = (s: number): number => profile.rampAtS(s) + wallHeight;
  for (const side of [-1, 1]) {
    const tIn = side * half, tOut = side * (half + wt);
    for (const sec of profile.sections) {
      const ring: XZ[] = [profile.toZone(sec.s0, tIn), profile.toZone(sec.s1, tIn), profile.toZone(sec.s1, tOut), profile.toZone(sec.s0, tOut)];
      const sOf = (x: number, z: number): number => profile.toLocal(x, z)[0];
      brick.prism(ring, (x, z) => profile.rampAtS(sOf(x, z)) - skirt, (x, z) => wallTop(sOf(x, z)), PAL.brick, false);
      // concrete coping
      const o = 0.06;
      const cap: XZ[] = [profile.toZone(sec.s0, tIn - side * o), profile.toZone(sec.s1, tIn - side * o), profile.toZone(sec.s1, tOut + side * o), profile.toZone(sec.s0, tOut + side * o)];
      plain.prism(cap, (x, z) => wallTop(sOf(x, z)), (x, z) => wallTop(sOf(x, z)) + 0.09, PAL.concrete, true);
      // collision: flights in chunks of <= 2 m so the prism tops follow the rake. Each prism is as tall
      // as the coping at its UPPER end: a prism topped at its lower end would let a player standing on a
      // step near the upper end (feet above that top) walk straight through the visible wall.
      const chunks = sec.kind === 'landing' ? 1 : Math.max(1, Math.ceil((sec.s1 - sec.s0) / 2));
      for (let i = 0; i < chunks; i++) {
        const c0 = sec.s0 + ((sec.s1 - sec.s0) * i) / chunks, c1 = sec.s0 + ((sec.s1 - sec.s0) * (i + 1)) / chunks;
        solids.push({
          ring: [profile.toZone(c0, tIn), profile.toZone(c1, tIn), profile.toZone(c1, tOut), profile.toZone(c0, tOut)],
          bottom: Math.min(profile.rampAtS(c0), profile.rampAtS(c1)) - skirt, top: Math.max(wallTop(c0), wallTop(c1)) + 0.09,
        });
      }
    }
    // piers at every joint, lamp posts on top
    const joints = [0, ...profile.sections.map((sec) => sec.s1)];
    const pierSize = wt + 0.5, pierExtra = 0.55;
    joints.forEach((s, ji) => {
      const sc = clamp(s, pierSize / 2, length - pierSize / 2);
      const tc = side * (half + pierSize / 2);
      const c = profile.toZone(sc, tc);
      const yTopPier = profile.rampAtS(sc) + wallHeight + pierExtra;
      const yBase = profile.rampAtS(sc - pierSize / 2) - skirt;
      brick.box(c[0], yBase, c[1], pierSize, yTopPier - yBase, pierSize, PAL.brickDark, profile.ux, profile.uz);
      plain.box(c[0], yTopPier, c[1], pierSize + 0.16, 0.12, pierSize + 0.16, PAL.concrete, profile.ux, profile.uz);
      solids.push({
        ring: [profile.toZone(sc - pierSize / 2, tc - pierSize / 2), profile.toZone(sc + pierSize / 2, tc - pierSize / 2), profile.toZone(sc + pierSize / 2, tc + pierSize / 2), profile.toZone(sc - pierSize / 2, tc + pierSize / 2)],
        bottom: yBase, top: yTopPier + 0.12,
      });
      const lamp = q === 'phone' ? ji === 1 || ji === joints.length - 2 : true;
      if (!lamp) return;
      const y0 = yTopPier + 0.12;
      const postH = 2.7;
      const seg = byQuality(q, 5, 6, 8);
      const m = new THREE.Matrix4();
      const cyl = (rTop: number, rBot: number, h: number, y: number, target: OutdoorMesh, color: number, smooth = true): void => {
        const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, false);
        target.add(g, m.makeTranslation(c[0], y + h / 2, c[1]), color, smooth);
        g.dispose();
      };
      cyl(0.11, 0.16, 0.35, y0, plain, PAL.iron);
      cyl(0.055, 0.075, postH, y0 + 0.3, plain, PAL.iron);
      cyl(0.16, 0.07, 0.16, y0 + 0.3 + postH - 0.02, plain, PAL.iron);
      const globe = new THREE.SphereGeometry(0.27, byQuality(q, 6, 8, 12), byQuality(q, 4, 6, 8));
      glow.add(globe, m.makeTranslation(c[0], y0 + 0.3 + postH + 0.36, c[1]), PAL.lampGlass, true);
      globe.dispose();
      cyl(0.03, 0.1, 0.14, y0 + 0.3 + postH + 0.6, plain, PAL.iron);
      // a few grapple anchors: the lamps at the ends of the long middle landing
      if (ji === 1 || ji === joints.length - 2) grapplePoints.push([c[0], y0 + 0.3 + postH + 0.7, c[1]]);
    });
  }

  // ------------------------------------------------------------ flanking grass slopes
  // A narrow grass shoulder beside each wall: it follows the carved ground just above it and its outer
  // edge tucks under the terrain so there is no visible seam. (The integrator's ground mesh should apply
  // model.carveGround; the shoulder hides the coarse terrain grid right next to the brickwork.)
  if (opts.shoulders !== false) {
    const shoulder = Math.min(opts.blend ?? 9, 4.5);
    const flank = (x: number, z: number, lift: number): number => profile.carveGround(x, z, groundAt(x, z)) + lift;
    const nS = Math.max(4, Math.round(length / byQuality(q, 6, 3.5, 2.5)));
    const nT = byQuality(q, 2, 3, 4);
    for (const side of [-1, 1]) {
      for (let i = 0; i < nS; i++) {
        for (let j = 0; j < nT; j++) {
          const s0 = (length * i) / nS, s1 = (length * (i + 1)) / nS;
          const t0 = side * (half + wt + (shoulder * j) / nT), t1 = side * (half + wt + (shoulder * (j + 1)) / nT);
          const l0 = 0.12, l1 = j === nT - 1 ? -0.35 : 0.12;
          const a = profile.toZone(s0, t0), bb = profile.toZone(s1, t0), c = profile.toZone(s1, t1), d = profile.toZone(s0, t1);
          const A: [number, number, number] = [a[0], flank(a[0], a[1], l0), a[1]], B: [number, number, number] = [bb[0], flank(bb[0], bb[1], l0), bb[1]];
          const C: [number, number, number] = [c[0], flank(c[0], c[1], l1), c[1]], D: [number, number, number] = [d[0], flank(d[0], d[1], l1), d[1]];
          const col = (i * 3 + j) % 4 === 0 ? PAL.grassDark : PAL.grass;
          if (side > 0) plain.quad(A, D, C, B, col); else plain.quad(A, B, C, D, col);
        }
      }
    }
  }

  // ------------------------------------------------------------ assemble
  const triangles = brick.triangleCount + plain.triangleCount + glow.triangleCount;
  const brickMat = res.add(texturedMaterial(res.add(makeBrickTexture()), 0.92));
  const plainMat = res.add(texturedMaterial(res.add(makeMottleTexture(77, 0.16)), 0.88));
  const glowMat = res.add(new THREE.MeshBasicMaterial({ color: 0xfff3d2, vertexColors: true }));
  const group = new THREE.Group();
  group.name = 'landmark:janss-steps';
  for (const [mesh, mat, name] of [[brick, brickMat, 'brick'], [plain, plainMat, 'trim'], [glow, glowMat, 'lamps']] as const) {
    const m = new THREE.Mesh(res.add(mesh.build()), mat);
    m.name = `janss-${name}`;
    m.castShadow = name !== 'lamps';
    m.receiveShadow = name !== 'lamps';
    group.add(m);
  }

  // far LOD: ramps + wall slabs in one unlit-ish mesh
  const low = new OutdoorMesh();
  for (const sec of profile.sections) {
    low.quad(P(sec.s0, sec.y0, half), P(sec.s1, sec.y1, half), P(sec.s1, sec.y1, -half), P(sec.s0, sec.y0, -half), sec.kind === 'landing' ? PAL.brickLight : PAL.brick);
    for (const side of [-1, 1]) {
      const ring: XZ[] = [profile.toZone(sec.s0, side * half), profile.toZone(sec.s1, side * half), profile.toZone(sec.s1, side * (half + wt)), profile.toZone(sec.s0, side * (half + wt))];
      const sOf = (x: number, z: number): number => profile.toLocal(x, z)[0];
      low.prism(ring, (x, z) => profile.rampAtS(sOf(x, z)) - skirt, (x, z) => wallTop(sOf(x, z)), PAL.brickDark, true, PAL.concrete);
    }
  }
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:janss-steps:low';
  lowGroup.add(new THREE.Mesh(res.add(low.build()), res.add(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true }))));

  const plaquePos = profile.toZone(-1.6, half + wt / 2);
  return {
    id: 'janss-steps',
    name: poi?.name ?? 'Janss Steps',
    group, lowGroup,
    lodDistance: 260,
    solids,
    surfaceAt: profile.surfaceAt,
    grapplePoints,
    plaque: { pos: [plaquePos[0], profile.yBottom + 1.1, plaquePos[1]], facing: yawOf(-profile.ux, -profile.uz) },
    replaces: [],
    dispose: () => res.dispose(),
    stepCount: profile.stepCount,
    profile,
    carveGround: profile.carveGround,
    triangles,
  };
}

export const janssStepsFactory: LandmarkFactory = (input) => createJanssSteps(input);
