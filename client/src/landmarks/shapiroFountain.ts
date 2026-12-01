// SHAPIRO FOUNTAIN — the formal brick fountain at the top of Janss Steps (POI way/44653986).
// The OSM outline is a round basin built against a long low north-south wall, with a small bay on
// the wall's far (west, steps-facing) side. Modelled as: brick wall with a raised centre panel and
// three wall spouts, a brick-kerbed round basin with a two-tier centre piece and a vertical jet, and a
// small trough in the bay. Water: rippled surface shader, scrolling-alpha curtains / arcs, GPU droplets.
import * as THREE from 'three';
import type { Poi, XZ } from '../../../shared/types.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel, LandmarkSolid } from './types.ts';
import { SHAPIRO_FALLBACK_RING, SHAPIRO_POI_ID, shapiroFountainGeom, usableFountainRing, type ShapiroGeom } from './_outdoor_fountainGeom.ts';
import { Disposables, makeBrickTexture, makeMottleTexture, OutdoorMesh, PAL, texturedMaterial } from './_outdoor_mesh.ts';
import { arcStripGeometry, createSpray, createWaterMaterial, type SprayEmitter } from './_outdoor_water.ts';
import { byQuality, circleRing, finiteGround, pointInRing, rectRing, yawOf } from './_outdoor_util.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export interface ShapiroFountainModel extends LandmarkModel {
  geom: ShapiroGeom;
  baseY: number;
  /** Height of the top of the central jet above the base. */
  jetTop: number;
  triangles: number;
}

function findRing(pois: Poi[]): Poi | undefined {
  // a degenerate ring (collapsed, NaN, tiny) falls back to the built-in real outline
  return pois.find((p) => p.id === SHAPIRO_POI_ID && usableFountainRing(p.ring))
    ?? pois.find((p) => p.kind === 'fountain' && usableFountainRing(p.ring) && /shapiro/i.test(p.name ?? ''));
}

export function createShapiroFountain(input: LandmarkInput): ShapiroFountainModel {
  const q = input.quality;
  const poi = findRing(input.pois);
  let ring = poi?.ring ?? SHAPIRO_FALLBACK_RING;
  let geom = shapiroFountainGeom(ring);
  // the consensus fit can still find a useless basin in an odd outline: use the real one instead
  if (!(geom.basin.r >= 1.5 && geom.basin.r <= 40)) { ring = SHAPIRO_FALLBACK_RING; geom = shapiroFountainGeom(ring); }
  const { basin, wall, bay } = geom;
  const { cx, cz, r } = basin;

  let baseY = 0;
  const ground = finiteGround(input.groundAt);
  if (ground) {
    baseY = ground(cx, cz);
    for (const p of ring) baseY = Math.max(baseY, ground(p[0], p[1]));
  }

  const res = new Disposables();
  const brick = new OutdoorMesh();
  const plain = new OutdoorMesh();
  plain.uvScaleU = plain.uvScaleV = 1.6;
  const solids: LandmarkSolid[] = [];
  const skirt = 1.2;
  const kerbH = 0.5, kerbW = 0.45, waterY = 0.36;
  const arcSeg = byQuality(q, 14, 22, 32);
  const m4 = new THREE.Matrix4();
  // everything is built in fountain-local coordinates (origin = basin centre at base height)
  const L = (p: XZ): XZ => [p[0] - cx, p[1] - cz];

  // ------------------------------------------------------------ basin kerb
  const outer = geom.basinRing(arcSeg).map(L);
  const inner = geom.basinRing(arcSeg, kerbW).map(L);
  const open = !!wall && outer.length === arcSeg + 1; // clipped circle: polyline from wall to wall
  const nSeg = open ? arcSeg : outer.length;
  for (let i = 0; i < nSeg; i++) {
    const j = open ? i + 1 : (i + 1) % outer.length;
    const quadRing: XZ[] = [outer[i]!, outer[j]!, inner[j]!, inner[i]!];
    brick.prism(quadRing, -skirt, kerbH - 0.08, i % 2 ? PAL.brick : PAL.brickDark, false);
    const k = 0.04;
    const s = (p: XZ, f: number): XZ => [p[0] * f, p[1] * f];
    const fo = 1 + k / r, fi = 1 - k / (r - kerbW);
    plain.prism([s(outer[i]!, fo), s(outer[j]!, fo), s(inner[j]!, fi), s(inner[i]!, fi)], kerbH - 0.08, kerbH, PAL.concrete, true);
  }
  // tiled floor
  plain.prism(inner, 0.0, 0.05, 0x2f5560, true);
  solids.push({ ring: outer.map((p) => [p[0] + cx, p[1] + cz] as XZ), bottom: baseY - skirt, top: baseY + kerbH });

  // ------------------------------------------------------------ wall with raised centre panel + bay
  const wallH = 1.05, panelH = 1.95, panelHalf = Math.min(2.6, r * 0.6);
  const spoutEmitters: SprayEmitter[] = [];
  let bayZone: XZ[] | null = null;
  const strips: THREE.BufferGeometry[] = [];
  if (wall) {
    const wcx = wall.cx - cx, wcz = wall.cz - cz;
    const sideLen = wall.halfLength - panelHalf;
    for (const s of [-1, 1]) {
      const mid = s * (panelHalf + sideLen / 2);
      brick.box(wcx + wall.ux * mid, -skirt, wcz + wall.uz * mid, sideLen, wallH + skirt - 0.1, wall.halfThickness * 2, PAL.brick, wall.ux, wall.uz);
      plain.box(wcx + wall.ux * mid, wallH - 0.1, wcz + wall.uz * mid, sideLen + 0.1, 0.1, wall.halfThickness * 2 + 0.12, PAL.concrete, wall.ux, wall.uz);
      // end pier
      const end = s * (wall.halfLength - 0.35);
      brick.box(wcx + wall.ux * end, -skirt, wcz + wall.uz * end, 0.9, wallH + skirt + 0.25, wall.halfThickness * 2 + 0.3, PAL.brickDark, wall.ux, wall.uz);
      plain.box(wcx + wall.ux * end, wallH + 0.25, wcz + wall.uz * end, 1.02, 0.1, wall.halfThickness * 2 + 0.42, PAL.concrete, wall.ux, wall.uz);
    }
    brick.box(wcx, -skirt, wcz, panelHalf * 2, panelH + skirt - 0.12, wall.halfThickness * 2 + 0.2, PAL.brickDark, wall.ux, wall.uz);
    plain.box(wcx, panelH - 0.12, wcz, panelHalf * 2 + 0.16, 0.12, wall.halfThickness * 2 + 0.36, PAL.concrete, wall.ux, wall.uz);
    solids.push({ ring: rectRing(wall.cx, wall.cz, wall.halfLength, wall.halfThickness + 0.1, wall.ux, wall.uz), bottom: baseY - skirt, top: baseY + wallH });
    solids.push({ ring: rectRing(wall.cx, wall.cz, panelHalf, wall.halfThickness + 0.15, wall.ux, wall.uz), bottom: baseY - skirt, top: baseY + panelH });

    // three bronze spouts on the basin face of the panel, each throwing an arc into the basin
    const face = wall.halfThickness + 0.1;
    const spoutY = 1.25;
    const spoutGeo = new THREE.CylinderGeometry(0.07, 0.1, 0.3, byQuality(q, 5, 6, 8));
    spoutGeo.rotateZ(-Math.PI / 2);
    for (const k of [-1, 0, 1]) {
      const along = k * panelHalf * 0.55;
      const ox = wcx + wall.ux * along + wall.nx * face, oz = wcz + wall.uz * along + wall.nz * face;
      m4.makeRotationY(Math.atan2(-wall.nz, wall.nx)).setPosition(ox + wall.nx * 0.12, spoutY, oz + wall.nz * 0.12);
      plain.add(spoutGeo, m4, PAL.bronze, true);
      plain.box(ox + wall.nx * 0.02, spoutY - 0.22, oz + wall.nz * 0.02, 0.44, 0.44, 0.06, PAL.concrete, wall.ux, wall.uz);
      const from = new THREE.Vector3(ox + wall.nx * 0.28, spoutY, oz + wall.nz * 0.28);
      const speed = k === 0 ? 2.5 : 2.0;
      const vel = new THREE.Vector3(wall.nx * speed, 1.3, wall.nz * speed);
      strips.push(arcStripGeometry(from, vel, waterY, 0.14, byQuality(q, 6, 9, 12)));
      spoutEmitters.push({ origin: [from.x, from.y, from.z], velocity: [vel.x, vel.y, vel.z], spread: 0.12, count: byQuality(q, 0, 6, 10), life: 0.72 });
    }
    spoutGeo.dispose();

    // bay on the far side: a small brick trough fed by one spout
    if (bay && bay.length >= 3) {
      const b = bay.map(L);
      // close the bay against the wall face
      const backA: XZ = [wcx - wall.nx * wall.halfThickness + wall.ux * 1.7, wcz - wall.nz * wall.halfThickness + wall.uz * 1.7];
      const backB: XZ = [wcx - wall.nx * wall.halfThickness - wall.ux * 1.7, wcz - wall.nz * wall.halfThickness - wall.uz * 1.7];
      const along = (p: XZ): number => (p[0] - wcx) * wall.ux + (p[1] - wcz) * wall.uz;
      const sorted = [...b].sort((p, pp) => along(pp) - along(p));
      const bayRing: XZ[] = [backA, ...sorted, backB];
      let mx = 0, mz = 0;
      for (const p of bayRing) { mx += p[0]; mz += p[1]; }
      mx /= bayRing.length; mz /= bayRing.length;
      brick.prism(bayRing, -skirt, 0.4, PAL.brick, false);
      plain.prism(bayRing.map((p) => [mx + (p[0] - mx) * 1.03, mz + (p[1] - mz) * 1.03] as XZ), 0.4, 0.47, PAL.concrete, true);
      const waterRing = bayRing.map((p) => [mx + (p[0] - mx) * 0.66, mz + (p[1] - mz) * 0.66] as XZ);
      plain.prism(waterRing, 0.47, 0.475, 0x2f6f7c, true);
      bayZone = bayRing.map((p) => [p[0] + cx, p[1] + cz] as XZ);
      solids.push({ ring: bayZone, bottom: baseY - skirt, top: baseY + 0.47 });
      const from = new THREE.Vector3(wcx - wall.nx * (face + 0.05), 1.0, wcz - wall.nz * (face + 0.05));
      const vel = new THREE.Vector3(-wall.nx * 1.2, 0.6, -wall.nz * 1.2);
      strips.push(arcStripGeometry(from, vel, 0.48, 0.12, byQuality(q, 5, 7, 9)));
      plain.box(from.x + wall.nx * 0.03, 0.8, from.z + wall.nz * 0.03, 0.4, 0.4, 0.06, PAL.concrete, wall.ux, wall.uz);
    }
  }

  // ------------------------------------------------------------ centre piece: two tiers + jet
  // centre of the open water (shifted away from the wall when the basin is clipped)
  let px = 0, pz = 0;
  if (wall) {
    const d = (cx - wall.cx) * wall.nx + (cz - wall.cz) * wall.nz - wall.halfThickness; // wall face -> circle centre
    const shift = Math.max(0, (r - d) / 2 - 0.2);
    px = wall.nx * shift; pz = wall.nz * shift;
  }
  const rad = byQuality(q, 8, 12, 16);
  const v2 = (rr: number, y: number): THREE.Vector2 => new THREE.Vector2(rr, y);
  const latheAt = (pts: THREE.Vector2[], color: number, smooth = true, segs = rad): void => {
    const g = new THREE.LatheGeometry(pts, segs);
    plain.add(g, m4.makeTranslation(px, 0, pz), color, smooth);
    g.dispose();
  };
  const lowerR = Math.min(1.25, r * 0.27), upperR = lowerR * 0.56;
  const lowerY = 1.05, upperY = 1.85, finialY = 2.2;
  // octagonal plinth, stem, lower bowl, stem, upper bowl, finial (profiles listed bottom-outside -> top -> inside)
  latheAt([v2(0.62, 0.0), v2(0.62, 0.55), v2(0.5, 0.62), v2(0.3, 0.7)], PAL.concrete, false, 8);
  latheAt([v2(0.3, 0.7), v2(0.2, 0.82), v2(0.18, lowerY - 0.22), v2(0.34, lowerY - 0.16)], PAL.concreteDark);
  latheAt([v2(0.34, lowerY - 0.16), v2(lowerR * 0.8, lowerY - 0.08), v2(lowerR, lowerY), v2(lowerR - 0.07, lowerY + 0.02), v2(lowerR * 0.7, lowerY - 0.06), v2(0.2, lowerY - 0.08)], PAL.concrete);
  latheAt([v2(0.2, lowerY - 0.08), v2(0.14, lowerY + 0.1), v2(0.12, upperY - 0.2), v2(0.24, upperY - 0.14)], PAL.concreteDark);
  latheAt([v2(0.24, upperY - 0.14), v2(upperR * 0.8, upperY - 0.07), v2(upperR, upperY), v2(upperR - 0.06, upperY + 0.02), v2(upperR * 0.65, upperY - 0.05), v2(0.12, upperY - 0.06)], PAL.concrete);
  latheAt([v2(0.12, upperY - 0.06), v2(0.1, finialY - 0.12), v2(0.15, finialY - 0.04), v2(0.06, finialY)], PAL.bronze);
  solids.push({ ring: circleRing(cx + px, cz + pz, lowerR, 10), bottom: baseY, top: baseY + upperY });

  const jetH = 1.7, jetTop = finialY + jetH;
  // jet: two crossed vertical ribbons, flowing upward
  for (const a of [0, Math.PI / 2]) {
    const g = new THREE.PlaneGeometry(0.22, jetH, 1, 4);
    g.translate(0, finialY + jetH / 2, 0);
    g.rotateY(a);
    g.translate(px, 0, pz);
    strips.push(g);
  }
  // curtains spilling from the two bowls (open cylinders, uv.y = 1 at the top -> flow reversed below)
  const curtains: THREE.BufferGeometry[] = [];
  const curtain = (rr: number, yTop: number, yBot: number, flare: number): void => {
    const g = new THREE.CylinderGeometry(rr, rr + flare, yTop - yBot, rad * 2, 1, true);
    g.translate(px, (yTop + yBot) / 2, pz);
    curtains.push(g);
  };
  curtain(upperR, upperY, lowerY - 0.02, 0.12);
  curtain(lowerR, lowerY, waterY, 0.18);

  // ------------------------------------------------------------ water meshes
  const waterIn = geom.basinRing(arcSeg, kerbW - 0.02).map(L);
  const shape = new THREE.Shape(waterIn.map((p) => new THREE.Vector2(p[0], p[1])));
  const surfGeo = res.add(new THREE.ShapeGeometry(shape));
  surfGeo.rotateX(Math.PI / 2); // shape (x, y) -> (x, 0, y)
  surfGeo.translate(-px, waterY, -pz); // re-centred on the centre piece for the ripple shader
  // make sure the surface faces up
  {
    const idx = surfGeo.getIndex()!, pos = surfGeo.getAttribute('position');
    const a = idx.getX(0), b = idx.getX(1), c = idx.getX(2);
    const ny = (pos.getZ(b) - pos.getZ(a)) * (pos.getX(c) - pos.getX(a)) - (pos.getX(b) - pos.getX(a)) * (pos.getZ(c) - pos.getZ(a));
    if (ny < 0) for (let i = 0; i < idx.count; i += 3) { const t = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, t); }
  }
  const surfMat = res.add(createWaterMaterial('basin', { radius: r, inner: lowerR + 0.18, speed: 1, deep: 0x1f5866, shallow: 0x74bcc6 }));
  const surface = new THREE.Mesh(surfGeo, surfMat);
  surface.position.set(px, 0, pz);
  surface.name = 'shapiro-water';
  surface.renderOrder = 1;

  const stripMat = res.add(createWaterMaterial('strip', { radius: 0.95, inner: 0, speed: 1.0, shallow: 0xa6d6e2 }));
  const curtainMat = res.add(createWaterMaterial('strip', { radius: 0.8, inner: 1, speed: -0.8, shallow: 0xa6d6e2 }));
  const strip = (list: THREE.BufferGeometry[], mat: THREE.ShaderMaterial, name: string): THREE.Mesh => {
    for (const g of list) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'uv') g.deleteAttribute(k);
    const merged = res.add(mergeGeometries(list, false)!);
    for (const g of list) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.renderOrder = 2;
    return mesh;
  };
  const stripMesh = strip(strips, stripMat, 'shapiro-jets');
  const curtainMesh = strip(curtains, curtainMat, 'shapiro-curtains');
  const animated: THREE.ShaderMaterial[] = [surfMat, stripMat, curtainMat];

  const root = new THREE.Group();
  root.position.set(cx, baseY, cz);
  let triangles = brick.triangleCount + plain.triangleCount;
  for (const g of [surfGeo, stripMesh.geometry, curtainMesh.geometry]) triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  const mBrick = new THREE.Mesh(res.add(brick.build()), res.add(texturedMaterial(res.add(makeBrickTexture()), 0.92)));
  const mPlain = new THREE.Mesh(res.add(plain.build()), res.add(texturedMaterial(res.add(makeMottleTexture(446, 0.16)), 0.8)));
  mBrick.castShadow = mBrick.receiveShadow = true;
  mPlain.castShadow = mPlain.receiveShadow = true;
  root.add(mBrick, mPlain, surface, curtainMesh, stripMesh);

  // droplets: the jet's crown falling back, plus spray along the wall arcs (not on phone)
  if (q !== 'phone') {
    const emitters: SprayEmitter[] = [
      { origin: [px, finialY + 0.1, pz], velocity: [0, 5.6, 0], spread: 0.32, jitter: 0.03, count: byQuality(q, 0, 26, 48), life: 1.25 },
      ...spoutEmitters.filter((e) => e.count > 0),
    ];
    const spray = createSpray(emitters, { size: 0.085, opacity: 0.9, seed: 44653986 });
    spray.renderOrder = 3;
    res.add(spray.geometry); res.add(spray.material);
    animated.push(spray.material);
    root.add(spray);
  }
  triangles = Math.round(triangles);
  const group = new THREE.Group();
  group.name = 'landmark:shapiro-fountain';
  group.add(root);

  // far LOD
  const low = new OutdoorMesh();
  low.prism(outer, -skirt, kerbH, PAL.brick, true, 0x4f97a3);
  if (wall) {
    low.box(wall.cx - cx, -skirt, wall.cz - cz, wall.halfLength * 2, wallH + skirt, wall.halfThickness * 2, PAL.brick, wall.ux, wall.uz);
    low.box(wall.cx - cx, wallH, wall.cz - cz, panelHalf * 2, panelH - wallH, wall.halfThickness * 2 + 0.2, PAL.brickDark, wall.ux, wall.uz);
  }
  low.box(px, 0, pz, 0.7, finialY, 0.7, PAL.concrete);
  low.box(px, finialY, pz, 0.18, jetH, 0.18, 0xdff1f7);
  const lowMesh = new THREE.Mesh(res.add(low.build()), res.add(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true })));
  lowMesh.position.copy(root.position);
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:shapiro-fountain:low';
  lowGroup.add(lowMesh);

  const outerZone = solids[0]!.ring;
  const wallRing = wall ? rectRing(wall.cx, wall.cz, wall.halfLength, wall.halfThickness + 0.1, wall.ux, wall.uz) : null;
  const panelRing = wall ? rectRing(wall.cx, wall.cz, panelHalf, wall.halfThickness + 0.15, wall.ux, wall.uz) : null;
  const surfaceAt = (x: number, z: number): number | undefined => {
    if (panelRing && pointInRing(x, z, panelRing)) return baseY + panelH;
    if (wallRing && pointInRing(x, z, wallRing)) return baseY + wallH;
    if (Math.hypot(x - cx - px, z - cz - pz) <= lowerR) return baseY + upperY;
    // the whole basin reads as a platform at kerb height, so nobody can be stuck inside the kerb
    if (pointInRing(x, z, outerZone)) return baseY + kerbH;
    if (bayZone && pointInRing(x, z, bayZone)) return baseY + 0.475;
    return undefined;
  };

  // plaque stands on the open side of the basin, facing away from the wall
  const nx = wall ? wall.nx : 1, nz = wall ? wall.nz : 0;
  return {
    id: 'shapiro-fountain',
    name: poi?.name ?? 'Shapiro Fountain',
    group, lowGroup,
    lodDistance: 150,
    solids,
    surfaceAt,
    grapplePoints: [[cx + px, baseY + finialY, cz + pz]],
    plaque: { pos: [cx + nx * (r + 1.3), baseY + 1.0, cz + nz * (r + 1.3)], facing: yawOf(nx, nz) },
    replaces: [],
    update: (_dt: number, time: number) => {
      const t = Number.isFinite(time) ? time % 3600 : 0;
      for (let i = 0; i < animated.length; i++) animated[i]!.uniforms.uTime!.value = t;
    },
    dispose: () => res.dispose(),
    geom, baseY, jetTop, triangles,
  };
}

export const shapiroFountainFactory: LandmarkFactory = (input) => createShapiroFountain(input);
