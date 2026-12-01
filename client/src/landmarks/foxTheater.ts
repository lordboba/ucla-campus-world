// FOX WESTWOOD VILLAGE THEATER (Broxton Ave at Weyburn Ave) — exterior landmark.
// White stucco Spanish Mission / Art Deco cinema whose signature is the ~52 m (170 ft) white tower
// with a slender stepped upper stage carrying vertical "FOX" lettering on all four faces, a tiled
// lantern roof and a metal spire; a wraparound marquee with chasing bulbs and a ticket booth sit at
// the corner entrance. All geometry and the letterforms are original / procedural.
//
// PUBLIC API
//   buildFoxTheater(input: LandmarkInput, opts?: FoxTheaterOptions): TheaterModel   (a LandmarkFactory)
//   FOX_OSM_ID, FOX_TOWER_HEIGHT, FOX_CORNER_HINT, findFoxBuilding(buildings), placeFoxTower(ring, hint),
//   openEntranceCourt(ring, placement)
//
// INTEGRATION
//   const b = findFoxBuilding(zone.buildings);                      // way/425181752 in world/ucla.json
//   const fox = buildFoxTheater({ quality, buildings: b ? [b] : [], pois: [] });
//   - hide every generic building in fox.replaces; add fox.group + fox.lowGroup to the exterior scene,
//     seat both with position.y = terrain height at the building; show group within fox.lodDistance of
//     the camera, lowGroup beyond it;
//   - collision: for (const s of fox.solids) grid.add(s.ring, s.holes, s.bottom + baseY, s.top + baseY, ref);
//   - traversal: register fox.grapplePoints (first entry = tower top, y relative to the base);
//   - facts: put the fact marker at fox.plaque;
//   - per frame: fox.emissiveLevel = sky darkness (0 day .. 1 night); fox.update(dt, time);
//   - teardown: fox.dispose().
//   The OSM way is the whole block (theater + shops) tagged with the tower height, so the generic
//   extrusion is a 45 m slab: replacing it with this model (11 m body + tower) is the main visual win.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkInput, LandmarkSolid } from './types.ts';
import { GeoBatch, addGlyph, circleRing, countStats, disposeTree, distToRing, pointInRing, pushOutside, ringArea, yawToward } from './_rooms_util.ts';
import { BROXTON_WEYBURN, GlowSet, addFacade, buildBulbs, fallbackFootprint, finiteXZ, pickBuilding, samplePolyline, usableBuilding, type TheaterModel } from './_rooms_theater.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export const FOX_OSM_ID = 'way/425181752';
/** 170 ft. */
export const FOX_TOWER_HEIGHT = 51.8;
export const FOX_CORNER_HINT: XZ = BROXTON_WEYBURN;
/** A point inside the theater's footprint (where the tower stands) for the position-only lookup. */
const FOX_INSIDE_HINT: XZ = [-304, 919];
const NAME_RE = /fox|village theat/i;
const TOWER_HALF = 3.6;
const BODY_HEIGHT = 11;
const MARQUEE = { ext: 4.2, cut: 2.8, bottom: 4.2, top: 5.7 };

export interface FoxTheaterOptions {
  /** Street corner the entrance faces (zone xz). Default: Broxton / Weyburn intersection. */
  cornerHint?: XZ;
  /** Override the computed tower centre (zone xz). */
  towerCenter?: XZ;
  /** Override the tower orientation (rotation.y of the tower frame). */
  yaw?: number;
}

export function findFoxBuilding(buildings: Building[]): Building | undefined {
  return pickBuilding(buildings, FOX_OSM_ID, NAME_RE, FOX_INSIDE_HINT);
}

export interface TowerPlacement { center: XZ; yaw: number; }

function localToWorld(p: TowerPlacement, lx: number, lz: number): XZ {
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
  return [p.center[0] + lx * c + lz * s, p.center[1] - lx * s + lz * c];
}

/** Orientation of the tower frame at `center`: aligned to the footprint, with the street corner in the local (+x, +z) quadrant. */
function frameYaw(ring: XZ[], center: XZ, hint: XZ): number {
  let best = 0, bestLen = -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > bestLen) { bestLen = len; best = Math.atan2(-(b[1] - a[1]), b[0] - a[0]); }
  }
  const dx = hint[0] - center[0], dz = hint[1] - center[1];
  for (let k = 0; k < 4; k++) {
    const yaw = best + (k * Math.PI) / 2;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;      // inverse rotation
    if (lx >= 0 && lz >= 0) return yaw;
  }
  return best;
}

/**
 * Picks where the tower stands: the spot nearest the street corner where the whole tower base is
 * inside the footprint while the marquee side looks out onto open ground. Deterministic.
 */
export function placeFoxTower(ring: XZ[], hint: XZ): TowerPlacement {
  if (ring.length < 3) return { center: [(ring[0] ?? hint)[0], (ring[0] ?? hint)[1]], yaw: 0 };
  let anchor = ring[0]!, ad = Infinity;
  for (const p of ring) { const d = Math.hypot(p[0] - hint[0], p[1] - hint[1]); if (d < ad) { ad = d; anchor = p; } }
  const a = TOWER_HALF;
  const inside: [number, number][] = [[-a, -a], [a, -a], [a, a], [-a, a], [0, -a], [a, 0], [0, a], [-a, 0], [0, 0]];
  const open: [number, number][] = [[a + 1.6, a + 1.6], [a + 1.6, 0], [0, a + 1.6]];
  let best: TowerPlacement | null = null, bestScore = Infinity;
  for (let pass = 0; pass < 3 && !best; pass++) {
    for (let ix = -30; ix <= 30; ix++) for (let iz = -30; iz <= 30; iz++) {
      const center: XZ = [Math.round(anchor[0]) + ix, Math.round(anchor[1]) + iz];
      const d = Math.hypot(center[0] - hint[0], center[1] - hint[1]);
      if (d >= bestScore) continue;
      const pl: TowerPlacement = { center, yaw: frameYaw(ring, center, hint) };
      let ok = true;
      for (const [lx, lz] of inside) { const w = localToWorld(pl, lx, lz); if (!pointInRing(w[0], w[1], ring)) { ok = false; break; } }
      if (!ok) continue;
      const need = pass === 0 ? 3 : pass === 1 ? 1 : 0;       // relax the "open side" requirement
      for (let k = 0; k < need; k++) { const w = localToWorld(pl, open[k]![0], open[k]![1]); if (pointInRing(w[0], w[1], ring)) { ok = false; break; } }
      if (!ok) continue;
      best = pl; bestScore = d;
    }
  }
  if (best) return best;
  // footprint too small for the base: stand on the vertex nearest the corner, pulled towards the middle
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p[0]; cz += p[1]; }
  cx /= ring.length; cz /= ring.length;
  const l = Math.hypot(cx - anchor[0], cz - anchor[1]) || 1;
  const t = Math.min(1, (a * 1.2) / l);
  const center: XZ = [anchor[0] + (cx - anchor[0]) * t, anchor[1] + (cz - anchor[1]) * t];
  return { center, yaw: frameYaw(ring, center, hint) };
}

// The stucco is over-bright (albedo > 1) on purpose: under the game's sun + hemisphere rig a plain white
// Lambert surface renders light grey, and this tower has to read as WHITE against its neighbours.
const bright = (hex: string, k: number): THREE.Color => new THREE.Color(hex).multiplyScalar(k);
/**
 * The OSM outline includes thin canopy tabs in front of the entrance; extruded to full height they
 * would wall off the marquee. Drops footprint vertices in the open quadrant in front of the tower's
 * street faces (kept only when that removes < 15 % of the area), so the corner reads as a forecourt.
 */
export function openEntranceCourt(ring: XZ[], place: TowerPlacement): XZ[] {
  const a = TOWER_HALF, c = Math.cos(place.yaw), s = Math.sin(place.yaw);
  const out = ring.filter((p) => {
    const dx = p[0] - place.center[0], dz = p[1] - place.center[1];
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    return !(lx > a - 0.5 && lz > -a && lx < a + 16 && lz < a + 16);
  });
  if (out.length < 3 || out.length === ring.length || Math.abs(ringArea(out)) < 0.85 * Math.abs(ringArea(ring))) return ring;
  return out;
}

const C = {
  stucco: bright('#f8f5ee', 1.32), stuccoShade: bright('#ece7dc', 1.25), trim: bright('#fbf9f2', 1.4), tile: '#b5522f', tileDark: '#9a4326', roof: '#8d8477',
  dark: '#1f2226', signBack: '#14315e', metal: '#b9c0c4', fascia: '#8c1c22', soffit: '#f3e7c4', boothTile: '#1f6f6b',
};

export function buildFoxTheater(input: LandmarkInput, opts: FoxTheaterOptions = {}): TheaterModel {
  const q = input.quality;
  const phone = q === 'phone', desktop = q === 'desktop';
  const hint = finiteXZ(opts.cornerHint, FOX_CORNER_HINT);
  const found = findFoxBuilding(input.buildings) ?? input.buildings[0];
  // a missing or degenerate footprint (< 3 usable vertices, no area) is replaced by a plain block near the corner
  const building = usableBuilding(found) ?? { ...fallbackFootprint(hint[0] - 22, hint[1] - 22, 14, 14), id: found?.id ?? '' };
  const footprint = building.footprint;
  const towerCenter = opts.towerCenter && finiteXZ(opts.towerCenter, hint) === opts.towerCenter ? opts.towerCenter : undefined;
  const yawOpt = opts.yaw !== undefined && Number.isFinite(opts.yaw) ? opts.yaw : undefined;
  const place: TowerPlacement = towerCenter
    ? { center: [towerCenter[0], towerCenter[1]], yaw: yawOpt ?? frameYaw(footprint, towerCenter, hint) }
    : placeFoxTower(footprint, hint);
  if (yawOpt !== undefined) place.yaw = yawOpt;
  const ring = openEntranceCourt(footprint, place);
  const W = (lx: number, lz: number): XZ => localToWorld(place, lx, lz);
  const frame = new THREE.Matrix4().makeTranslation(place.center[0], 0, place.center[1]).multiply(new THREE.Matrix4().makeRotationY(place.yaw));
  const a = TOWER_HALF;

  const glow = new GlowSet();
  const body = new GeoBatch();      // vertex-coloured stucco / tile / metal
  const win = new GeoBatch();       // windows + lit lantern openings + booth glass
  const sign = new GeoBatch();      // FOX letters + lit reader boards
  const neon = new GeoBatch();      // sign borders

  // ---------------- body: the block footprint, stucco walls with a clay-tile parapet
  body.prism(ring, 0, BODY_HEIGHT - 0.7, C.stucco, C.roof, false, true);
  body.prism(ring, BODY_HEIGHT - 0.7, BODY_HEIGHT, C.tile, C.roof);
  if (!phone) {
    const r2 = (TOWER_HALF + 1.5) ** 2;
    addFacade(body, win, ring, {
      w: 1.3, h: 2.3, y: 5.4, spacing: desktop ? 4.6 : 7, shops: desktop, canopyColor: C.tileDark,
      skip: (x, z) => (x - place.center[0]) ** 2 + (z - place.center[1]) ** 2 < r2 * 1.6,
    });
  }

  // ---------------- tower (local frame: origin at the tower centre, street corner towards +x / +z)
  body.push(frame); win.push(frame); sign.push(frame); neon.push(frame);
  body.box(0, 6.5, 0, 2 * a, 13, 2 * a, C.stucco);                         // base stage
  body.box(0, 13.15, 0, 2 * a + 0.5, 0.3, 2 * a + 0.5, C.trim);
  body.box(0, 22.15, 0, 6.2, 17.7, 6.2, C.stucco);                         // shaft 13.3 .. 31
  if (!phone) for (const sx of [-1, 1]) for (const sz of [-1, 1]) body.box(sx * 3.0, 22.15, sz * 3.0, 0.7, 17.7, 0.7, C.stuccoShade);
  body.box(0, 31.25, 0, 7.0, 0.5, 7.0, C.trim);                            // cornice
  body.cyl(0, 32.1, 0, 3.25, 5.23, 1.2, 4, C.tile, Math.PI / 4);           // tiled skirt roof
  body.box(0, 36.95, 0, 4.2, 8.5, 4.2, C.stucco);                          // slender upper stage 32.7 .. 41.2
  body.box(0, 41.35, 0, 4.7, 0.3, 4.7, C.trim);
  body.box(0, 43.25, 0, 3.0, 3.5, 3.0, C.stucco);                          // belfry 41.5 .. 45
  body.box(0, 45.15, 0, 3.5, 0.3, 3.5, C.trim);
  body.cyl(0, 46.15, 0, 1.25, 1.25, 1.7, 8, C.stucco, Math.PI / 8);        // octagonal lantern
  body.cyl(0, 48.2, 0, 0.18, 1.55, 2.4, 8, C.tile, Math.PI / 8);           // tiled cone 47 .. 49.4
  body.cyl(0, 50.45, 0, 0.035, 0.13, 2.1, 6, C.metal);                     // spire 49.4 .. 51.5
  body.sphere(0, 49.9, 0, 0.28, C.metal, phone ? 0 : 1);
  body.sphere(0, FOX_TOWER_HEIGHT - 0.15, 0, 0.15, C.metal, 0);

  // is the point (lx, lz) of tower face k (given in the face's own frame, +z out) swallowed by the 11 m body?
  const buried = (k: number, lx: number, lz: number): boolean => {
    const fc = Math.cos((k * Math.PI) / 2), fs = Math.sin((k * Math.PI) / 2);
    const w = W(lx * fc + lz * fs, -lx * fs + lz * fc);
    return pointInRing(w[0], w[1], ring);
  };
  for (let k = 0; k < 4; k++) {
    const face = new THREE.Matrix4().makeRotationY((k * Math.PI) / 2);
    body.push(face); win.push(face); sign.push(face); neon.push(face);
    // the vertical FOX sign on the upper stage (face towards local +z before rotation)
    body.box(0, 36.95, 2.1 + 0.06, 3.0, 7.9, 0.12, C.signBack);
    const letters = 'FOX';
    for (let i = 0; i < 3; i++) {
      sign.push(new THREE.Matrix4().makeTranslation(0, 39.55 - i * 2.6, 2.1 + 0.12));
      addGlyph(sign, letters[i]!, 1.95, 0.14, '#ffffff', 1.0);
      sign.pop();
    }
    for (const sx of [-1, 1]) neon.box(sx * 1.42, 36.95, 2.1 + 0.15, 0.1, 7.8, 0.08, '#ffffff');
    for (const y of [33.1, 40.8]) neon.box(0, y, 2.1 + 0.15, 2.94, 0.1, 0.08, '#ffffff');
    // belfry opening, shaft slits, base windows
    win.box(0, 43.2, 1.5 + 0.02, 1.0, 2.2, 0.04, '#ffffff');
    if (!phone) {
      for (const sx of [-1, 1]) win.box(sx * 1.1, 24.5, 3.1 + 0.02, 0.5, 6.0, 0.04, '#ffffff');
      win.box(0, 17.2, 3.1 + 0.02, 0.5, 3.0, 0.04, '#ffffff');
      // base windows only where the face is in the open (elsewhere they would poke through the body wall)
      for (const sx of [-1.7, 0, 1.7]) if (!buried(k, sx - 0.4, a + 0.3) && !buried(k, sx + 0.4, a + 0.3)) win.box(sx, 9.4, a + 0.02, 0.8, 2.4, 0.04, '#ffffff');
    }
    // arched entrance on the two street faces (+z and +x  ->  k = 0 and k = 1)
    if (k < 2 && !buried(k, -1.5, a + 0.3) && !buried(k, 1.5, a + 0.3)) {
      body.box(0, 1.35, a + 0.03, 3.0, 2.7, 0.06, C.dark);
      body.addGeometry(new THREE.CylinderGeometry(1.5, 1.5, 0.06, phone ? 10 : 18, 1, false, 0, Math.PI), C.dark,
        new THREE.Matrix4().makeTranslation(0, 2.7, a + 0.03).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)));
      for (const sx of [-0.75, 0.75]) body.box(sx, 1.2, a + 0.07, 1.3, 2.4, 0.04, '#5a3a22');   // doors
    }
    body.pop(); win.pop(); sign.pop(); neon.pop();
  }

  // ---------------- wraparound marquee over the corner entrance + ticket booth
  const e = a + MARQUEE.ext;
  const marqueeLocal: XZ[] = [[a, -a], [e, -a], [e, e - MARQUEE.cut], [e - MARQUEE.cut, e], [-a, e], [-a, a], [a, a]];
  body.prism(marqueeLocal, MARQUEE.bottom, MARQUEE.top, C.fascia, C.roof);
  body.prism(marqueeLocal, MARQUEE.bottom - 0.04, MARQUEE.bottom, C.soffit, C.soffit, true, true);
  const outer: XZ[] = [[e, -a], [e, e - MARQUEE.cut], [e - MARQUEE.cut, e], [-a, e]];
  for (let i = 0; i + 1 < outer.length; i++) {                             // lit reader boards on the fascia
    const p = outer[i]!, p2 = outer[i + 1]!;
    const len = Math.hypot(p2[0] - p[0], p2[1] - p[1]);
    const nx = (p2[1] - p[1]) / len, nz = -(p2[0] - p[0]) / len;           // outward (away from the tower)
    sign.box((p[0] + p2[0]) / 2 + nx * 0.03, (MARQUEE.bottom + MARQUEE.top) / 2, (p[1] + p2[1]) / 2 + nz * 0.03, len - 0.7, 0.95, 0.06, '#ffffff', Math.atan2(-(p2[1] - p[1]), p2[0] - p[0]));
  }
  const bulbPts: number[] = [];
  const id = (x: number, z: number): XZ => [x, z];
  const sp = desktop ? 0.36 : phone ? 0.9 : 0.55;
  samplePolyline(bulbPts, outer, MARQUEE.bottom + 0.1, sp, -0.09, id);
  samplePolyline(bulbPts, outer, MARQUEE.top - 0.1, sp, -0.09, id);
  if (!phone) for (const off of desktop ? [0.9, 1.8, 2.7] : [1.4]) samplePolyline(bulbPts, outer, MARQUEE.bottom - 0.08, sp * 1.6, off, id);
  const BOOTH: XZ = [a + 1.7, a + 1.7];
  body.cyl(BOOTH[0], 0.55, BOOTH[1], 0.95, 0.95, 1.1, 8, C.boothTile, Math.PI / 8);
  body.cyl(BOOTH[0], 1.14, BOOTH[1], 1.0, 1.0, 0.08, 8, C.trim, Math.PI / 8);
  win.cyl(BOOTH[0], 1.75, BOOTH[1], 0.88, 0.88, 1.14, 8, '#ffffff', Math.PI / 8, true);
  body.cyl(BOOTH[0], 2.42, BOOTH[1], 1.05, 1.05, 0.2, 8, C.fascia, Math.PI / 8);
  body.cyl(BOOTH[0], 2.67, BOOTH[1], 0.2, 0.9, 0.3, 8, C.tile, Math.PI / 8);
  body.pop(); win.pop(); sign.pop(); neon.pop();

  // ---------------- meshes
  const group = new THREE.Group(); group.name = 'fox-theater';
  const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true });
  group.add(new THREE.Mesh(body.build(), bodyMat));
  group.add(new THREE.Mesh(win.build(), glow.material('#2a3440', '#ffc978', 0, 0.95)));
  group.add(new THREE.Mesh(sign.build(), glow.material('#fff4d6', '#ffe2a0', 0.3, 1.5)));
  group.add(new THREE.Mesh(neon.build(), glow.material('#ff6a4a', '#ff4a2e', 0.2, 1.8)));
  const bulbs = buildBulbs(bulbPts, phone ? 0.07 : 0.055, glow);
  bulbs.applyMatrix4(frame);
  group.add(bulbs);
  const halo = glow.halo('#ffd9a0', place.center[0], 37, place.center[1], 17, 22, 0.42);
  if (halo) group.add(halo);

  // ---------------- far LOD: body + tower silhouette, one mesh
  const low = new GeoBatch();
  low.prism(ring, 0, BODY_HEIGHT, C.stucco, C.roof);
  low.push(frame);
  low.box(0, 15.5, 0, 6.6, 31, 6.6, C.stucco);
  low.cyl(0, 32.1, 0, 3.25, 5.0, 1.2, 4, C.tile, Math.PI / 4);
  low.box(0, 37, 0, 4.2, 8.6, 4.2, C.stucco);
  for (let k = 0; k < 4; k++) low.box(Math.sin((k * Math.PI) / 2) * 2.12, 37, Math.cos((k * Math.PI) / 2) * 2.12, k % 2 ? 0.08 : 3.0, 7.9, k % 2 ? 3.0 : 0.08, C.signBack);
  low.box(0, 43.3, 0, 3.0, 4.0, 3.0, C.stucco);
  low.cyl(0, 48.5, 0, 0.05, 1.5, 6.6, 4, C.tile, Math.PI / 4);
  low.pop();
  const lowGroup = new THREE.Group(); lowGroup.name = 'fox-theater-low';
  lowGroup.add(new THREE.Mesh(low.build(), bodyMat));

  // ---------------- collision, grapple points, plaque
  const sq = (h: number): XZ[] => [W(-h, -h), W(-h, h), W(h, h), W(h, -h)];
  const boothW = W(BOOTH[0], BOOTH[1]);
  const solids: LandmarkSolid[] = [
    { ring: ring.map((p) => [p[0], p[1]] as XZ), holes: building.holes, bottom: 0, top: BODY_HEIGHT },
    { ring: sq(a), bottom: 0, top: 31.5 },
    { ring: sq(2.1), bottom: 31.5, top: 45.3 },
    { ring: circleRing(place.center[0], place.center[1], 1.3, 8), bottom: 45.3, top: FOX_TOWER_HEIGHT },
    { ring: marqueeLocal.map((p) => W(p[0], p[1])), bottom: MARQUEE.bottom - 0.04, top: MARQUEE.top },
    { ring: circleRing(boothW[0], boothW[1], 0.95, 8), bottom: 0, top: 2.8 },
  ];
  const gp = (lx: number, y: number, lz: number): [number, number, number] => { const w = W(lx, lz); return [w[0], y, w[1]]; };
  const grapplePoints: [number, number, number][] = [gp(0, FOX_TOWER_HEIGHT, 0)];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    grapplePoints.push(gp(sx * 1.75, 45.3, sz * 1.75), gp(sx * 2.35, 41.5, sz * 2.35), gp(sx * 3.5, 31.5, sz * 3.5));
  }
  grapplePoints.push(gp(e - MARQUEE.cut / 2, MARQUEE.top, e - MARQUEE.cut / 2), gp(e, MARQUEE.top, 0), gp(0, MARQUEE.top, e));
  // plaque on the pavement beyond the chamfered marquee corner, pushed out until it is clear of the footprint
  let pl = W(e + 0.4, e + 0.4);
  for (let i = 1; i < 8 && (pointInRing(pl[0], pl[1], ring) || distToRing(pl[0], pl[1], ring) < 0.8); i++) pl = W(e + 0.4 + i, e + 0.4 + i);
  pl = pushOutside(pl[0], pl[1], ring, 0.8);            // tower deep inside a huge block: nearest pavement instead
  const out = W(1, 1);
  const facing = yawToward(out[0] - place.center[0], out[1] - place.center[1]);

  glow.apply(0);
  const stats = { high: countStats(group), low: countStats(lowGroup) };
  let disposed = false;
  return {
    id: 'fox-theater', name: 'Fox Westwood Village Theater',
    group, lowGroup, lodDistance: 320, solids, grapplePoints,
    plaque: { pos: [pl[0], 0, pl[1]], facing },
    replaces: building.id ? [building.id] : [],
    height: FOX_TOWER_HEIGHT, stats,
    get emissiveLevel(): number { return glow.level; },
    set emissiveLevel(v: number) { if (glow.setLevel(v)) glow.refresh(); },
    update(_dt: number, time: number): void { glow.apply(time); },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      disposeTree(group); disposeTree(lowGroup);      // bodyMat is shared; disposing twice is harmless
      group.removeFromParent(); lowGroup.removeFromParent();
    },
  };
}
