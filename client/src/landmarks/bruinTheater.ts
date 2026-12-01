// BRUIN THEATER (Broxton Ave, opposite the Fox) — exterior landmark.
// Streamline Moderne cinema: a rounded corner drum wrapped by a curved marquee with blue / yellow
// neon bands and chasing soffit bulbs, and the word "BRUIN" in vertical letters on a round-topped fin
// sign rising above it. All geometry and the letterforms are original / procedural.
//
// PUBLIC API
//   buildBruinTheater(input: LandmarkInput, opts?: BruinTheaterOptions): TheaterModel   (a LandmarkFactory)
//   BRUIN_OSM_ID, BRUIN_FIN_TOP, findBruinBuilding(buildings), locateBruinCorner(ring, hint)
//
// INTEGRATION — identical to foxTheater.ts:
//   const b = findBruinBuilding(zone.buildings);                    // way/425181743 in world/ucla.json
//   const bruin = buildBruinTheater({ quality, buildings: b ? [b] : [], pois: [] });
//   hide bruin.replaces, add group / lowGroup (swap at lodDistance), seat with position.y = terrain height,
//   add bruin.solids to the collision grid (heights relative to the base), register grapplePoints
//   (first entry = fin top), fact marker at bruin.plaque, per frame bruin.emissiveLevel = darkness and
//   bruin.update(dt, time), bruin.dispose() on teardown.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkInput, LandmarkSolid } from './types.ts';
import { GeoBatch, addGlyph, basisMatrix, circleRing, countStats, disposeTree, orientedRectRing, pushOutside, yawToward } from './_rooms_util.ts';
import { BROXTON_WEYBURN, GlowSet, addFacade, buildBulbs, fallbackFootprint, finiteXZ, fitCircle, pickBuilding, usableBuilding, type TheaterModel } from './_rooms_theater.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export const BRUIN_OSM_ID = 'way/425181743';
/** Top of the fin sign above the base, metres. */
export const BRUIN_FIN_TOP = 19.7;
const NAME_RE = /bruin theat/i;
const MARQUEE = { depth: 3.3, bottom: 3.9, top: 5.6 };
const FIN = { inner: -0.4, outer: 2.7, straightTop: 16.6, thick: 0.5 };

export interface BruinTheaterOptions {
  /** Street corner the rounded entrance faces (zone xz). Default: Broxton / Weyburn intersection. */
  cornerHint?: XZ;
  /** Override the fitted drum (centre xz, radius) and facing direction. */
  drum?: { center: XZ; radius: number; dir: XZ };
}

export function findBruinBuilding(buildings: Building[]): Building | undefined {
  return pickBuilding(buildings, BRUIN_OSM_ID, NAME_RE, [BROXTON_WEYBURN[0] + 14, BROXTON_WEYBURN[1] - 22]);
}

export interface BruinCorner { center: XZ; radius: number; dir: XZ; halfSpan: number; }

/**
 * Finds the rounded street corner of the footprint: the run of short edges around the vertex nearest
 * `hint`, least-squares fitted with a circle. Falls back to a synthetic corner when there is no curve.
 */
export function locateBruinCorner(ring: XZ[], hint: XZ): BruinCorner {
  const n = ring.length;
  if (n < 3) { const c = ring[0] ?? hint; return { center: [c[0], c[1]], radius: 5.5, dir: [-Math.SQRT1_2, Math.SQRT1_2], halfSpan: 1.3 }; }
  let i0 = 0, best = Infinity;
  for (let i = 0; i < n; i++) { const d = Math.hypot(ring[i]![0] - hint[0], ring[i]![1] - hint[1]); if (d < best) { best = d; i0 = i; } }
  const edge = (i: number): number => { const p = ring[((i % n) + n) % n]!, q = ring[(((i + 1) % n) + n) % n]!; return Math.hypot(q[0] - p[0], q[1] - p[1]); };
  let lo = i0, hi = i0;
  while (hi - lo < n - 1 && edge(hi) < 4.6) hi++;
  while (hi - lo < n - 1 && edge(lo - 1) < 4.6) lo--;
  const pts: XZ[] = [];
  for (let i = lo; i <= hi; i++) pts.push(ring[((i % n) + n) % n]!);
  const fit = pts.length >= 4 ? fitCircle(pts) : null;
  if (fit && fit.r > 3 && fit.r < 14) {
    let dx = 0, dz = 0;
    for (const p of pts) { const l = Math.hypot(p[0] - fit.cx, p[1] - fit.cz) || 1; dx += (p[0] - fit.cx) / l; dz += (p[1] - fit.cz) / l; }
    const l = Math.hypot(dx, dz);
    if (l > 1e-3) {
      dx /= l; dz /= l;
      let span = 0;
      for (const p of pts) {
        const ang = Math.acos(Math.max(-1, Math.min(1, ((p[0] - fit.cx) * dx + (p[1] - fit.cz) * dz) / (Math.hypot(p[0] - fit.cx, p[1] - fit.cz) || 1))));
        if (ang > span) span = ang;
      }
      return { center: [fit.cx, fit.cz], radius: fit.r, dir: [dx, dz], halfSpan: Math.min(1.85, Math.max(1.0, span)) };
    }
  }
  // no curve in the data: put a drum just inside the corner vertex, facing the hint
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p[0]; cz += p[1]; }
  cx /= n; cz /= n;
  const v = ring[i0]!;
  const l = Math.hypot(cx - v[0], cz - v[1]) || 1;
  const center: XZ = [v[0] + ((cx - v[0]) / l) * 4, v[1] + ((cz - v[1]) / l) * 4];
  const hl = Math.hypot(hint[0] - center[0], hint[1] - center[1]);
  const dir: XZ = hl > 1e-6 ? [(hint[0] - center[0]) / hl, (hint[1] - center[1]) / hl] : [-Math.SQRT1_2, Math.SQRT1_2];
  return { center, radius: 5.5, dir, halfSpan: 1.3 };
}

const bright = (hex: string, k: number): THREE.Color => new THREE.Color(hex).multiplyScalar(k);   // see foxTheater.ts
const C = {
  cream: bright('#f4ecd6', 1.22), creamShade: '#e6dcc2', roof: '#878b8d', coping: '#2b5aa8', dark: '#1d2228', fin: '#17408b',
  fascia: bright('#f4f1e6', 1.25), boothBlue: '#1f4f9c', yellow: '#f6cf3a',
};

export function buildBruinTheater(input: LandmarkInput, opts: BruinTheaterOptions = {}): TheaterModel {
  const q = input.quality;
  const phone = q === 'phone', desktop = q === 'desktop';
  const hint = finiteXZ(opts.cornerHint, BROXTON_WEYBURN);
  const found = findBruinBuilding(input.buildings) ?? input.buildings[0];
  // a missing or degenerate footprint (< 3 usable vertices, no area) is replaced by a plain block near the corner
  const building = usableBuilding(found) ?? { ...fallbackFootprint(hint[0] + 22, hint[1] - 30, 14, 20), id: found?.id ?? '' };
  const ring = building.footprint;
  const H = Math.min(13, Math.max(8, building.height || 10));
  // an explicit drum is used only when it is sane (finite centre, non-zero direction); its radius is clamped to 3..14 m
  const od = opts.drum;
  const odLen = od ? Math.hypot(od.dir[0], od.dir[1]) : 0;
  const corner: BruinCorner = od && finiteXZ(od.center, hint) === od.center && Number.isFinite(od.radius) && od.radius > 0 && odLen > 1e-6 && Number.isFinite(odLen)
    ? { center: [od.center[0], od.center[1]], radius: Math.min(14, Math.max(3, od.radius)), dir: [od.dir[0] / odLen, od.dir[1] / odLen], halfSpan: 1.75 }
    : locateBruinCorner(ring, hint);
  const [cx, cz] = corner.center;
  const R = corner.radius;
  const [dx, dz] = corner.dir;
  const theta = Math.atan2(dz, dx);
  const span = corner.halfSpan;
  const DRUM_TOP = H + 2.8;
  const Ro = R + MARQUEE.depth;

  const glow = new GlowSet();
  const body = new GeoBatch();
  const win = new GeoBatch();
  const sign = new GeoBatch();     // BRUIN letters (yellow)
  const blue = new GeoBatch();     // blue neon bands
  const yellow = new GeoBatch();   // yellow neon bands

  // ---------------- body: cream stucco block with a blue coping
  body.prism(ring, 0, H - 0.5, C.cream, C.roof, false, true);
  body.prism(ring, H - 0.5, H, C.coping, C.roof);
  if (!phone) {
    addFacade(body, win, ring, {
      w: 3.0, h: 1.0, y: 6.0, spacing: desktop ? 5 : 8, shops: desktop, canopyColor: C.coping,
      skip: (x, z) => (x - cx) ** 2 + (z - cz) ** 2 < (R + 2.5) ** 2,
    });
  }

  // ---------------- corner drum
  const seg = phone ? 14 : desktop ? 32 : 22;
  body.cyl(cx, DRUM_TOP / 2, cz, R + 0.15, R + 0.15, DRUM_TOP, seg, C.cream);
  body.cyl(cx, DRUM_TOP + 0.12, cz, R + 0.32, R + 0.32, 0.24, seg, C.coping);
  body.cyl(cx, DRUM_TOP + 0.25, cz, R - 0.1, R - 0.1, 0.02, seg, C.roof);
  const arcSeg = phone ? 8 : desktop ? 22 : 14;
  for (const y of [7.4, 8.3, 9.2]) blue.arcTube(cx, y, cz, R + 0.2, theta - span, theta + span, arcSeg, 0.14, 0.24, '#ffffff');
  yellow.arcTube(cx, DRUM_TOP - 1.1, cz, R + 0.2, theta - span, theta + span, arcSeg, 0.14, 0.2, '#ffffff');
  // entrance doors and lit poster cases around the drum at street level
  const doors = phone ? 3 : 5;
  for (let i = 0; i < doors; i++) {
    const u = theta + (i - (doors - 1) / 2) * 0.3;
    body.box(cx + Math.cos(u) * (R + 0.17), 1.3, cz + Math.sin(u) * (R + 0.17), 1.5, 2.6, 0.08, C.dark, Math.atan2(-Math.cos(u), -Math.sin(u)));
  }
  for (const s of [-1, 1]) {
    const u = theta + s * Math.min(span - 0.2, 1.15);
    win.box(cx + Math.cos(u) * (R + 0.18), 1.9, cz + Math.sin(u) * (R + 0.18), 1.3, 1.9, 0.08, '#ffffff', Math.atan2(-Math.cos(u), -Math.sin(u)));
  }

  // ---------------- curved wraparound marquee
  const mSpan = Math.min(span, 1.75);
  const mSeg = phone ? 10 : desktop ? 26 : 16;
  const marqueeRing: XZ[] = [];
  for (let i = 0; i <= mSeg; i++) { const u = theta - mSpan + (2 * mSpan * i) / mSeg; marqueeRing.push([cx + Math.cos(u) * Ro, cz + Math.sin(u) * Ro]); }
  for (let i = mSeg; i >= 0; i--) { const u = theta - mSpan + (2 * mSpan * i) / mSeg; marqueeRing.push([cx + Math.cos(u) * (R - 0.2), cz + Math.sin(u) * (R - 0.2)]); }
  body.prism(marqueeRing, MARQUEE.bottom, MARQUEE.top, C.fascia, C.roof, true);
  blue.arcTube(cx, MARQUEE.top - 0.09, cz, Ro + 0.05, theta - mSpan, theta + mSpan, mSeg, 0.12, 0.18, '#ffffff');
  blue.arcTube(cx, MARQUEE.bottom + 0.09, cz, Ro + 0.05, theta - mSpan, theta + mSpan, mSeg, 0.12, 0.18, '#ffffff');
  yellow.arcTube(cx, MARQUEE.bottom + 0.36, cz, Ro + 0.05, theta - mSpan, theta + mSpan, mSeg, 0.1, 0.1, '#ffffff');
  yellow.arcTube(cx, MARQUEE.top - 0.36, cz, Ro + 0.05, theta - mSpan, theta + mSpan, mSeg, 0.1, 0.1, '#ffffff');
  blue.arcTube(cx, MARQUEE.top + 0.14, cz, Ro - 0.35, theta - mSpan, theta + mSpan, mSeg, 0.12, 0.28, '#ffffff');
  const bulbPts: number[] = [];
  const rows = phone ? [1.6] : desktop ? [0.8, 1.6, 2.4] : [1.0, 2.2];
  for (const off of rows) {
    const rr = R + off;
    const count = Math.max(3, Math.round((2 * mSpan * rr) / (phone ? 0.9 : desktop ? 0.42 : 0.6)));
    for (let i = 0; i < count; i++) { const u = theta - mSpan + (2 * mSpan * (i + 0.5)) / count; bulbPts.push(cx + Math.cos(u) * rr, MARQUEE.bottom - 0.05, cz + Math.sin(u) * rr); }
  }

  // ---------------- fin sign with vertical BRUIN lettering (plane through the drum axis, towards the corner)
  const X: [number, number, number] = [dx, 0, dz], Y: [number, number, number] = [0, 1, 0], Z: [number, number, number] = [-dz, 0, dx];
  const finShape = new THREE.Shape();
  const fr = FIN.outer - FIN.inner;
  finShape.moveTo(R + FIN.inner, MARQUEE.top);
  finShape.lineTo(R + FIN.outer, MARQUEE.top);
  finShape.lineTo(R + FIN.outer, FIN.straightTop);
  finShape.absarc(R + FIN.inner, FIN.straightTop, fr, 0, Math.PI / 2, false);
  finShape.lineTo(R + FIN.inner, MARQUEE.top);
  body.addGeometry(new THREE.ExtrudeGeometry(finShape, { depth: FIN.thick, bevelEnabled: false, curveSegments: phone ? 5 : 10 }), C.fin,
    basisMatrix(X, Y, Z, [cx - Z[0] * FIN.thick / 2, 0, cz - Z[2] * FIN.thick / 2]));
  // neon edge: straight outer edge + rounded top
  const finFrame = basisMatrix(X, Y, Z, [cx, 0, cz]);
  yellow.push(finFrame);
  yellow.box(R + FIN.outer + 0.03, (MARQUEE.top + FIN.straightTop) / 2, 0, 0.14, FIN.straightTop - MARQUEE.top, FIN.thick + 0.12, '#ffffff');
  const capSeg = phone ? 4 : 8;
  for (let i = 0; i < capSeg; i++) {
    const u = ((i + 0.5) / capSeg) * (Math.PI / 2);
    yellow.box(R + FIN.inner + Math.cos(u) * (fr + 0.03), FIN.straightTop + Math.sin(u) * (fr + 0.03), 0, 0.14, ((fr * Math.PI) / 2 / capSeg) * 1.08, FIN.thick + 0.12, '#ffffff', 0, 0, u);
  }
  yellow.pop();
  const word = 'BRUIN';
  const rc = R + 1.42;
  for (const side of [1, -1]) {
    for (let i = 0; i < word.length; i++) {
      const y = 15.45 - i * 2.15;
      const o: [number, number, number] = [cx + X[0] * rc + Z[0] * side * FIN.thick / 2, y, cz + X[2] * rc + Z[2] * side * FIN.thick / 2];
      sign.push(basisMatrix([X[0] * side, 0, X[2] * side], Y, [Z[0] * side, 0, Z[2] * side], o));
      addGlyph(sign, word[i]!, 1.75, 0.12, '#ffffff', 1.0);
      sign.pop();
    }
  }

  // ---------------- ticket booth under the marquee
  const bx = cx + dx * (R + 1.75), bz = cz + dz * (R + 1.75);
  body.cyl(bx, 0.5, bz, 0.85, 0.85, 1.0, phone ? 8 : 14, C.boothBlue);
  win.cyl(bx, 1.6, bz, 0.8, 0.8, 1.2, phone ? 8 : 14, '#ffffff', 0, true);
  body.cyl(bx, 2.3, bz, 1.0, 1.0, 0.2, phone ? 8 : 14, C.yellow);

  // ---------------- meshes
  const group = new THREE.Group(); group.name = 'bruin-theater';
  const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true });
  group.add(new THREE.Mesh(body.build(), bodyMat));
  group.add(new THREE.Mesh(win.build(), glow.material('#2a3440', '#ffc978', 0, 0.95)));
  group.add(new THREE.Mesh(sign.build(), glow.material('#ffd94a', '#ffc830', 0.4, 1.6)));
  group.add(new THREE.Mesh(blue.build(), glow.material('#2f7bff', '#1f6bff', 0.2, 2.0)));
  group.add(new THREE.Mesh(yellow.build(), glow.material('#ffd94a', '#ffbf2e', 0.2, 1.8)));
  group.add(buildBulbs(bulbPts, phone ? 0.07 : 0.055, glow));
  const halo = glow.halo('#8fb6ff', cx + dx * (R + 1.4), 11, cz + dz * (R + 1.4), 12, 18, 0.38);
  if (halo) group.add(halo);

  // ---------------- far LOD
  const low = new GeoBatch();
  low.prism(ring, 0, H, C.cream, C.roof);
  low.cyl(cx, DRUM_TOP / 2, cz, R + 0.15, R + 0.15, DRUM_TOP, 10, C.cream);
  low.cyl(cx + dx * 1.2, (MARQUEE.bottom + MARQUEE.top) / 2, cz + dz * 1.2, Ro - 0.6, Ro - 0.6, MARQUEE.top - MARQUEE.bottom, 10, C.fascia);
  const finMidR = R + (FIN.inner + FIN.outer) / 2;
  const finYaw = Math.atan2(-dz, dx);
  low.box(cx + dx * finMidR, (MARQUEE.top + BRUIN_FIN_TOP - 1) / 2, cz + dz * finMidR, fr, BRUIN_FIN_TOP - 1 - MARQUEE.top, FIN.thick, C.fin, finYaw);
  const lowGroup = new THREE.Group(); lowGroup.name = 'bruin-theater-low';
  lowGroup.add(new THREE.Mesh(low.build(), bodyMat));

  // ---------------- collision, grapple points, plaque
  const solids: LandmarkSolid[] = [
    { ring: ring.map((p) => [p[0], p[1]] as XZ), holes: building.holes, bottom: 0, top: H },
    { ring: circleRing(cx, cz, R + 0.15, 14), bottom: 0, top: DRUM_TOP + 0.24 },
    { ring: marqueeRing, bottom: MARQUEE.bottom, top: MARQUEE.top + 0.28 },
    { ring: orientedRectRing(cx + dx * finMidR, cz + dz * finMidR, fr / 2, FIN.thick / 2, finYaw), bottom: MARQUEE.top, top: BRUIN_FIN_TOP },
    { ring: circleRing(bx, bz, 0.9, 8), bottom: 0, top: 2.4 },
  ];
  const grapplePoints: [number, number, number][] = [
    [cx + dx * (R + FIN.inner), BRUIN_FIN_TOP, cz + dz * (R + FIN.inner)],      // apex of the rounded fin top
    [cx + dx * (R + FIN.outer), FIN.straightTop, cz + dz * (R + FIN.outer)],
    [cx + dx * R, DRUM_TOP + 0.24, cz + dz * R],
    [cx + dx * Ro, MARQUEE.top, cz + dz * Ro],
  ];
  for (const s of [-1, 1]) {
    const u = theta + s * mSpan * 0.7;
    grapplePoints.push([cx + Math.cos(u) * Ro, MARQUEE.top, cz + Math.sin(u) * Ro], [cx + Math.cos(u) * R, DRUM_TOP + 0.24, cz + Math.sin(u) * R]);
  }
  // plaque on the pavement in front of the marquee, a little to one side of the booth axis
  const pu = theta + 0.55;
  const pp = pushOutside(cx + Math.cos(pu) * (Ro + 1.3), cz + Math.sin(pu) * (Ro + 1.3), ring, 0.8);   // never inside the block
  const plaquePos: [number, number, number] = [pp[0], 0, pp[1]];

  glow.apply(0);
  const stats = { high: countStats(group), low: countStats(lowGroup) };
  let disposed = false;
  return {
    id: 'bruin-theater', name: 'Bruin Theater',
    group, lowGroup, lodDistance: 220, solids, grapplePoints,
    plaque: { pos: plaquePos, facing: yawToward(Math.cos(pu), Math.sin(pu)) },
    replaces: building.id ? [building.id] : [],
    height: BRUIN_FIN_TOP, stats,
    get emissiveLevel(): number { return glow.level; },
    set emissiveLevel(v: number) { if (glow.setLevel(v)) glow.refresh(); },
    update(_dt: number, time: number): void { glow.apply(time); },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      disposeTree(group); disposeTree(lowGroup);
      group.removeFromParent(); lowGroup.removeFromParent();
    },
  };
}
