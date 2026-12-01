// MURPHY SCULPTURE GARDEN (and every other artwork / statue POI): abstract ORIGINAL placeholder
// forms on plinths. The form family, proportions and material are derived deterministically from the
// POI id and tags (see _outdoor_sculptureParams.ts); nothing here depicts the real artworks.
// All pieces are merged into one mesh per material (bronze, steel, stone + plinths): 3 draw calls.
import * as THREE from 'three';
import type { Poi, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel, LandmarkSolid } from './types.ts';
import { Disposables, makeMottleTexture, OutdoorMesh, PAL, texturedMaterial } from './_outdoor_mesh.ts';
import { arrangeSculptures, isSculpturePoi, sculptureFor, type SculptureMaterial, type SculptureSpec } from './_outdoor_sculptureParams.ts';
import { byQuality, finiteGround, makeRng, rectRing, yawOf } from './_outdoor_util.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export { arrangeSculptures, isSculpturePoi, sculptureFor, sculpturePlaqueText, sculptureMaterial, SCULPTURE_FORMS } from './_outdoor_sculptureParams.ts';
export type { SculptureForm, SculptureMaterial, SculptureSpec } from './_outdoor_sculptureParams.ts';

/** POIs that have their own dedicated model and are skipped by default. */
export const SCULPTURE_DEFAULT_EXCLUDE: ReadonlyArray<string> = ['node/566579946'];

export interface SculpturePlaque { id: string; text: string; pos: [number, number, number]; facing: number; }

export interface SculptureGardenModel extends LandmarkModel {
  /** The pieces as built: sculptureFor(poi) for every POI, after arrangeSculptures (row alignment / overlap shrink). */
  specs: SculptureSpec[];
  /** One plaque per piece (the LandmarkModel.plaque field is the first of these). */
  plaques: SculpturePlaque[];
  triangles: number;
  drawCalls: number;
}

export interface SculptureGardenOptions { exclude?: ReadonlyArray<string>; }

const BASE_COLOR: Record<SculptureMaterial, number[]> = {
  bronze: [0xa06c36, 0x8a5c30, 0x7d6840, 0x66806a],
  steel: [PAL.steel, 0xa9b1b8, 0xcfd4d8, 0x8f979e],
  stone: [0xd8d2c4, 0xbdb5a4, 0xa8a69f, 0xc9bfae],
};

/** Append one form to `mesh`; local frame: origin on top of the plinth, +y up, front = -z before `m`. */
function addForm(mesh: OutdoorMesh, spec: SculptureSpec, m: THREE.Matrix4, q: QualityPreset): void {
  const rnd = makeRng(spec.seed);
  const pal = BASE_COLOR[spec.material];
  const color = pal[Math.floor(rnd() * pal.length)]!;
  const shade = (k: number): number => new THREE.Color(color).multiplyScalar(k).getHex();
  const H = spec.height, R = spec.radius;
  const t = new THREE.Matrix4(), e = new THREE.Euler(), qn = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
  const place = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, smooth = false, col = color): void => {
    t.compose(p.set(x, y, z), qn.setFromEuler(e.set(rx, ry, rz)), s.set(sx, sy, sz)).premultiply(m);
    mesh.add(g, t, col, smooth);
    g.dispose();
  };
  switch (spec.form) {
    case 'stacked-blocks': {
      const n = 3 + Math.floor(rnd() * 3);
      let y = 0;
      for (let i = 0; i < n; i++) {
        const h = (H / n) * (0.75 + rnd() * 0.5);
        const w = R * (1.5 - (i / n) * 0.7) * (0.7 + rnd() * 0.5), d = R * (1.4 - (i / n) * 0.6) * (0.7 + rnd() * 0.5);
        place(new THREE.BoxGeometry(w, h, d), (rnd() - 0.5) * R * 0.5, y + h / 2, (rnd() - 0.5) * R * 0.5, 0, rnd() * Math.PI, (rnd() - 0.5) * 0.12, 1, 1, 1, false, shade(0.85 + 0.25 * rnd()));
        y += h * 0.96;
      }
      break;
    }
    case 'twisted-column': {
      const sides = 3 + Math.floor(rnd() * 3);
      const rings = byQuality(q, 6, 9, 12);
      const twist = (0.6 + rnd() * 1.2) * (rnd() < 0.5 ? -1 : 1);
      const waist = 0.35 + rnd() * 0.3, bulge = rnd() * Math.PI;
      const pos: number[] = [], idx: number[] = [];
      for (let i = 0; i <= rings; i++) {
        const k = i / rings;
        const r = R * 0.75 * (1 - waist * Math.sin(k * Math.PI + bulge) * 0.6) * (1 - 0.35 * k);
        for (let j = 0; j < sides; j++) {
          const a = (j / sides) * Math.PI * 2 + twist * k * Math.PI;
          pos.push(Math.cos(a) * r, k * H, Math.sin(a) * r);
        }
      }
      for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
        const a = i * sides + j, b = i * sides + ((j + 1) % sides), c = (i + 1) * sides + j, d = (i + 1) * sides + ((j + 1) % sides);
        idx.push(a, c, b, b, c, d);
      }
      const top = pos.length / 3; pos.push(0, H, 0);
      for (let j = 0; j < sides; j++) idx.push(top, rings * sides + ((j + 1) % sides), rings * sides + j);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      place(g, 0, 0, 0);
      break;
    }
    case 'knot': {
      const pq: [number, number][] = [[2, 3], [3, 2], [2, 5], [3, 4]];
      const [kp, kq] = pq[Math.floor(rnd() * pq.length)]!;
      const size = Math.min(H * 0.36, R * 0.95);
      const tube = size * (0.2 + rnd() * 0.08);
      const g = new THREE.TorusKnotGeometry(size, tube, byQuality(q, 28, 44, 64), byQuality(q, 4, 5, 7), kp, kq);
      // the knot already stands in its x/y plane: stretch it to the wanted height and turn it about the vertical
      const stretch = H / (2 * (size * 1.5 + tube));
      place(g, 0, H / 2, 0, 0, rnd() * Math.PI, 0, 1, stretch, 1.6, true);
      break;
    }
    case 'leaning-slabs': {
      const n = 2 + Math.floor(rnd() * 3);
      for (let i = 0; i < n; i++) {
        const h = H * (0.65 + rnd() * 0.35), w = R * (0.6 + rnd() * 0.7), th = 0.08 + rnd() * 0.1;
        const a = (i / n) * Math.PI * 2 + rnd() * 0.5;
        const lean = 0.12 + rnd() * 0.22;
        const dist = R * 0.42;
        const g = new THREE.BoxGeometry(w, h, th);
        g.translate(0, h / 2, 0);
        // lean inward toward the axis
        const inner = new THREE.Matrix4().makeRotationY(-a + Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(lean));
        inner.setPosition(Math.cos(a) * dist, 0, Math.sin(a) * dist);
        t.copy(m).multiply(inner);
        mesh.add(g, t, shade(0.85 + 0.25 * rnd()), false);
        g.dispose();
      }
      break;
    }
    case 'reclining-blob': {
      const n = 2 + Math.floor(rnd() * 2);
      const detail = byQuality(q, 1, 2, 2);
      for (let i = 0; i < n; i++) {
        const g = new THREE.IcosahedronGeometry(1, detail);
        // lumpy: displace along the normal with a low-frequency wobble
        const pa = g.getAttribute('position');
        const f1 = 1.5 + rnd() * 2, f2 = 1.5 + rnd() * 2, ph = rnd() * 6;
        for (let v = 0; v < pa.count; v++) {
          const x = pa.getX(v), y = pa.getY(v), z = pa.getZ(v);
          const k = 1 + 0.16 * Math.sin(x * f1 + ph) * Math.cos(z * f2 - ph) + 0.1 * Math.sin(y * 3 + ph * 2);
          pa.setXYZ(v, x * k, y * k, z * k);
        }
        g.computeVertexNormals();
        const along = (i - (n - 1) / 2) * (R * 1.1) / Math.max(1, n - 1) * (n > 1 ? 1.25 : 0);
        const rx = R * (0.55 + rnd() * 0.25) / Math.sqrt(n) * 1.5, ry = H * (0.42 + rnd() * 0.14), rz = R * (0.3 + rnd() * 0.12);
        place(g, along, ry * 0.92, (rnd() - 0.5) * 0.15, 0, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.35, rx, ry, rz, q !== 'phone');
      }
      break;
    }
    case 'arcs': {
      const radial = byQuality(q, 4, 5, 6), tubular = byQuality(q, 8, 12, 18);
      place(new THREE.CylinderGeometry(0.05, 0.09, H * 0.8, radial), 0, H * 0.4, 0, 0, 0, 0, 1, 1, 1, true, shade(0.7));
      const n = 2 + Math.floor(rnd() * 2);
      for (let i = 0; i < n; i++) {
        const rr = R * (0.55 + rnd() * 0.45);
        const arc = Math.PI * (0.55 + rnd() * 0.5);
        const y = H * (0.55 + 0.4 * (i / Math.max(1, n - 1)));
        const yaw = rnd() * Math.PI * 2, tilt = (rnd() - 0.5) * 0.9;
        place(new THREE.TorusGeometry(rr, 0.035, radial, tubular, arc), 0, y - rr * 0.35, 0, tilt, yaw, -arc / 2 + Math.PI / 2, 1, 1, 1, true);
        // a flat disc at each end of the arc, like a counterweight
        for (const end of [-1, 1]) {
          const a = Math.PI / 2 + (end * arc) / 2;
          const local = new THREE.Vector3(Math.cos(a) * rr, Math.sin(a) * rr, 0).applyEuler(e.set(tilt, yaw, 0));
          place(new THREE.CylinderGeometry(0.2 + rnd() * 0.14, 0.2 + rnd() * 0.1, 0.03, byQuality(q, 6, 8, 10)), local.x, y - rr * 0.35 + local.y, local.z, rnd() * 0.8, rnd() * 3, Math.PI / 2 + rnd() * 0.6, 1, 1, 1, false, shade(end > 0 ? 1.1 : 0.85));
        }
      }
      break;
    }
    case 'relief-panel': {
      const w = R * 2, th = 0.14;
      place(new THREE.BoxGeometry(w, H, th), 0, H / 2, 0, 0, 0, 0, 1, 1, 1, false, shade(0.8));
      const n = 5 + Math.floor(rnd() * 4);
      for (let i = 0; i < n; i++) {
        const bw = w * (0.12 + rnd() * 0.25), bh = H * (0.1 + rnd() * 0.3), d = 0.04 + rnd() * 0.08;
        const x = (rnd() - 0.5) * (w - bw - 0.1), y = bh / 2 + 0.08 + rnd() * (H - bh - 0.16);
        place(new THREE.BoxGeometry(bw, bh, d), x, y, -(th / 2 + d / 2 - 0.005), 0, 0, (rnd() - 0.5) * 0.5, 1, 1, 1, false, shade(0.95 + rnd() * 0.2));
      }
      break;
    }
  }
}

export function createSculptureGarden(input: LandmarkInput, opts: SculptureGardenOptions = {}): SculptureGardenModel {
  const q = input.quality;
  const exclude = new Set(opts.exclude ?? SCULPTURE_DEFAULT_EXCLUDE);
  const pois: Poi[] = input.pois.filter((p) => isSculpturePoi(p) && !exclude.has(p.id) && Number.isFinite(p.pos[0]) && Number.isFinite(p.pos[1]));
  // per-POI specs, then the garden-level pass (reliefs in a row stand side by side, overlaps shrink)
  const specs = arrangeSculptures(pois.map(sculptureFor));
  const ground = finiteGround(input.groundAt) ?? (() => 0);

  const res = new Disposables();
  const meshes: Record<SculptureMaterial, OutdoorMesh> = { bronze: new OutdoorMesh(), steel: new OutdoorMesh(), stone: new OutdoorMesh() };
  for (const k of ['bronze', 'steel', 'stone'] as const) meshes[k].uvScaleU = meshes[k].uvScaleV = 1.1;
  const low = new OutdoorMesh();
  const solids: LandmarkSolid[] = [];
  const plaques: SculpturePlaque[] = [];
  const grapplePoints: [number, number, number][] = [];
  const m = new THREE.Matrix4(), rot = new THREE.Matrix4();
  const skirt = 0.6;

  for (const spec of specs) {
    const [x, z] = spec.pos;
    // direction the front faces; plinth local +x is its width axis
    const fx = -Math.sin(spec.yaw), fz = -Math.cos(spec.yaw);
    const ux = Math.cos(spec.yaw), uz = -Math.sin(spec.yaw);
    const hw = spec.plinth.width / 2, hd = spec.plinth.depth / 2;
    const ring: XZ[] = rectRing(x, z, hw, hd, ux, uz);
    let gy = ground(x, z);
    for (const p of ring) gy = Math.max(gy, ground(p[0], p[1]));
    const ph = spec.plinth.height;
    const stone = meshes.stone;
    stone.box(x, gy - skirt, z, spec.plinth.width, ph + skirt - 0.06, spec.plinth.depth, 0xb5ad9c, ux, uz);
    stone.box(x, gy + ph - 0.06, z, spec.plinth.width + 0.08, 0.06, spec.plinth.depth + 0.08, 0xc9c2b2, ux, uz);
    // name plate on the front face
    stone.box(x + fx * (hd + 0.012), gy + Math.max(0.1, ph * 0.5 - 0.09), z + fz * (hd + 0.012), Math.min(0.5, spec.plinth.width * 0.6), 0.18, 0.025, PAL.plaque, ux, uz);

    m.makeTranslation(x, gy + ph, z).multiply(rot.makeRotationY(spec.yaw));
    addForm(meshes[spec.material], spec, m, q);

    const top = gy + ph + spec.height;
    solids.push({ ring, bottom: gy - skirt, top });
    plaques.push({ id: spec.id, text: spec.plaqueText, pos: [x + fx * (hd + 0.9), gy + 0.95, z + fz * (hd + 0.9)], facing: yawOf(fx, fz) });
    if (spec.height + ph > 3.6) grapplePoints.push([x, top, z]);

    low.box(x, gy - skirt, z, spec.plinth.width, ph + skirt, spec.plinth.depth, 0xb5ad9c, ux, uz);
    const lw = spec.form === 'reclining-blob' ? spec.radius * 1.6 : spec.form === 'relief-panel' ? spec.radius * 2 : spec.radius * 0.9;
    const ld = spec.form === 'relief-panel' ? 0.16 : spec.form === 'reclining-blob' ? spec.radius * 0.7 : spec.radius * 0.9;
    low.box(x, gy + ph, z, lw, spec.height, ld, BASE_COLOR[spec.material][0]!, ux, uz);
  }

  const group = new THREE.Group();
  group.name = 'landmark:sculptures';
  const mottle = res.add(makeMottleTexture(1967, 0.24));
  const mats: Record<SculptureMaterial, THREE.MeshStandardMaterial> = {
    bronze: res.add(texturedMaterial(mottle, 0.5, 0.35)),
    steel: res.add(texturedMaterial(mottle, 0.3, 0.6)),
    stone: res.add(texturedMaterial(mottle, 0.95, 0)),
  };
  let triangles = 0, drawCalls = 0;
  for (const k of ['bronze', 'steel', 'stone'] as const) {
    if (meshes[k].triangleCount === 0) continue;
    triangles += meshes[k].triangleCount;
    const mesh = new THREE.Mesh(res.add(meshes[k].build()), mats[k]);
    mesh.name = `sculptures-${k}`;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    drawCalls++;
  }
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:sculptures:low';
  lowGroup.add(new THREE.Mesh(res.add(low.build()), res.add(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true }))));

  return {
    id: 'sculptures',
    name: 'Murphy Sculpture Garden and campus artworks',
    group, lowGroup,
    lodDistance: 160,
    solids,
    grapplePoints: grapplePoints.slice(0, 6),
    plaque: plaques[0] ? { pos: plaques[0].pos, facing: plaques[0].facing } : { pos: [0, 0, 0], facing: 0 },
    replaces: [],
    dispose: () => res.dispose(),
    specs, plaques, triangles, drawCalls,
  };
}

export const sculpturesFactory: LandmarkFactory = (input) => createSculptureGarden(input);
