// bikes feature — bike scenery of zone 'ucla': racks, shelters, lockers, repair stands, Metro Bike Share docks and
// kiosks, the scooter corral and parked bicycles, from public/world/bike.json (105 OSM bicycle features -> 1,248
// parts [model, x, z, heading]) and the 12 prop models in public/models/props/bike/ (each <= 1.5k triangles).
//   * placement (pure: world/bikeScenery.ts): y = walkable ground at (x, z), rotation.y = -heading * PI / 180;
//     parts are bucketed into 48 m cells; a cell is one InstancedMesh per prop mesh and is drawn only while the
//     player is within bikeDrawDistance() of it (90 m phone .. 220 m desktop, 12 m hysteresis) — far racks cost
//     no draw calls; near ones are frustum culled per cell.
//   * meshes: the opaque primitives of a prop (2-8 materials that differ only by colour / gloss; they share one
//     ambient-occlusion atlas) are merged into ONE geometry with the material colours baked per vertex, so a prop is
//     one draw call per cell (+ one for the alpha-blended wheel spokes, material ucla_bk_spokes, depthWrite off).
//   * quality: QualitySettings.propDensity thins the parked bicycles (phone 35 %, laptop 70 %, desktop all;
//     0 = no bike scenery at all); the spokes are not drawn on the phone preset. Rebuilt on a settings change.
//   * loading: bike.json is read at registration (the pois feature needs its ids: the procedural bike racks /
//     docks / repair stands of the same OSM features step aside — ctx.services 'bikeScenery'.replacedPois);
//     the prop models are fetched after the zone has drawn its first frames.
//   * no colliders (as authored: the props are walk-through scenery).
// Test hook: window.__game.bikeScenery().
import * as THREE from 'three';
import type { ZoneId } from '../../../../shared/types.ts';
import { BIKE_CELL, bikeDrawDistance, bucketParts, cellVisible, type BikeCell, type BikeFile } from '../../world/bikeScenery.ts';
import { gltfLoader } from '../../world/landmarks.ts';
import type { AppContext, ZoneWorld } from '../context.ts';

export interface BikePickupSpot {
  id: string;
  x: number;
  z: number;
  variant: 'blue' | 'red' | 'black';
}

export interface BikeSceneryService {
  /** Ids of the POIs (world/pois.json) this layer draws itself in a zone; empty while it is off or not available. */
  replacedPois(zone: ZoneId): string[];
  /** Rideable bicycle pickup spots (one per rack / share dock that holds parked bikes). */
  bikeSpots(zone: ZoneId): readonly BikePickupSpot[];
}

/** One prop, ready to instance: the merged opaque part and the alpha-blended part (spokes), if any. */
interface PropTemplate {
  solid: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } | null;
  blend: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } | null;
  triangles: number;
}
interface CellMeshes { cell: BikeCell; group: THREE.Group; shown: boolean }

const SPOKES = 'ucla_bk_spokes';

/** Concatenate non-indexed copies of geometries (position, normal, uv1 as `uv1`, a colour per geometry). */
function mergeParts(parts: { geometry: THREE.BufferGeometry; color: THREE.Color }[]): THREE.BufferGeometry {
  let n = 0;
  const flat = parts.map((p) => { const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry; n += g.attributes.position.count; return { g, color: p.color, own: g !== p.geometry }; });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), uv1 = new Float32Array(n * 2);
  let o = 0, hasUv1 = true;
  for (const { g, color, own } of flat) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array as Float32Array, o * 3);
    const u = g.attributes.uv1;
    if (u) for (let k = 0; k < c; k++) { uv1[(o + k) * 2] = u.getX(k); uv1[(o + k) * 2 + 1] = u.getY(k); } else hasUv1 = false;
    for (let k = 0; k < c; k++) { col[(o + k) * 3] = color.r; col[(o + k) * 3 + 1] = color.g; col[(o + k) * 3 + 2] = color.b; }
    o += c;
    if (own) g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (hasUv1) out.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  out.computeBoundingSphere();
  return out;
}

/** Turn a loaded prop scene into its template (node transforms baked; the source geometries and materials are freed). */
function templateOf(root: THREE.Object3D): PropTemplate {
  root.updateMatrixWorld(true);
  const opaque: { geometry: THREE.BufferGeometry; color: THREE.Color; rough: number; metal: number; n: number }[] = [];
  const blend: { geometry: THREE.BufferGeometry; color: THREE.Color }[] = [];
  const found: { ao: THREE.Texture | null; blendMat: THREE.MeshStandardMaterial | null } = { ao: null, blendMat: null };
  let triangles = 0;
  const sources: THREE.BufferGeometry[] = [], mats = new Set<THREE.MeshStandardMaterial>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    sources.push(mesh.geometry); mats.add(mat);
    const n = g.index ? g.index.count : g.attributes.position.count;
    triangles += n / 3;
    if (mat.name === SPOKES || mat.transparent) { blend.push({ geometry: g, color: mat.color.clone() }); found.blendMat ??= mat; }
    else { opaque.push({ geometry: g, color: mat.color.clone(), rough: mat.roughness, metal: mat.metalness, n }); found.ao ??= mat.aoMap; }
  });
  const { ao, blendMat } = found;
  let solid: PropTemplate['solid'] = null, blended: PropTemplate['blend'] = null;
  if (opaque.length) {
    const total = opaque.reduce((a, p) => a + p.n, 0);
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, side: THREE.DoubleSide,
      roughness: opaque.reduce((a, p) => a + p.rough * p.n, 0) / total, metalness: opaque.reduce((a, p) => a + p.metal * p.n, 0) / total,
    });
    const geometry = mergeParts(opaque);
    if (ao && geometry.attributes.uv1) { material.aoMap = ao; ao.channel = 1; }
    solid = { geometry, material };
  }
  if (blend.length && blendMat) {
    const src = blendMat;
    // one material for every prop's spokes would do, but each keeps its own (12 small materials, same program)
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: src.opacity, depthWrite: false, side: THREE.DoubleSide, roughness: src.roughness, metalness: src.metalness });
    material.name = SPOKES;
    blended = { geometry: mergeParts(blend), material };
  }
  for (const p of [...opaque, ...blend]) p.geometry.dispose();
  for (const g of sources) g.dispose();
  for (const m of mats) { if (m.aoMap && m.aoMap !== ao) m.aoMap.dispose(); m.dispose(); }
  return { solid, blend: blended, triangles: Math.round(triangles) };
}

export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  let file: BikeFile | null = null;
  try {
    const res = await fetch('./world/bike.json');
    if (res.ok) file = (await res.json()) as BikeFile;
  } catch { /* no bike scenery */ }
  if (!file || !Array.isArray(file.items) || !file.models) { console.warn('[bikes] world/bike.json is not available, so there is no bike scenery'); return; }
  const data = file, zone = data.zone;
  const density = (): number => Math.min(1, Math.max(0, game.perf.settings.propDensity));
  /** The prop models did not load: the POI layer's procedural racks come back (replacedPois = none). */
  let failed = false;

  const spots: BikePickupSpot[] = [];
  for (const item of data.items) {
    const bikePart = item.parts.find((p) => p[0] === 'bicycle_blue' || p[0] === 'bicycle_red' || p[0] === 'bicycle_black') ?? item.parts[0];
    if (!bikePart) continue;
    if (bikePart[0] !== 'bicycle_blue' && bikePart[0] !== 'bicycle_red' && bikePart[0] !== 'bicycle_black' && bikePart[0] !== 'share_dock') continue;
    const variant: 'blue' | 'red' | 'black' =
      bikePart[0] === 'bicycle_red' ? 'red' : bikePart[0] === 'bicycle_black' ? 'black' : 'blue';
    spots.push({ id: item.id, x: bikePart[1], z: bikePart[2], variant });
  }

  const service: BikeSceneryService = {
    replacedPois: (z) => (z === zone && !failed && density() > 0 ? data.items.map((i) => i.id) : []),
    bikeSpots: (z) => (z === zone ? spots : []),
  };
  ctx.services.set('bikeScenery', service);

  let templates: Map<string, PropTemplate> | null = null;
  let loading = false;
  let world: ZoneWorld | null = null;
  let root: THREE.Group | null = null;
  let cells: CellMeshes[] = [];
  let builtFor = '';

  const dispose = (): void => {
    if (root) { root.removeFromParent(); for (const c of cells) for (const m of c.group.children) (m as THREE.InstancedMesh).dispose(); }
    root = null; cells = [];
  };

  /** Ground a part stands on: the walkable surface at grade (terrain, a stair flight cut into it, a plaza surface within a step). */
  const groundAt = (w: ZoneWorld, x: number, z: number): number => {
    const t = w.cutAt?.(x, z) ?? w.terrainAt(x, z);
    const g = w.groundAt(x, z, t + 0.6);
    return Number.isFinite(g) && g - t < 1.2 ? g : t;
  };

  const build = (): void => {
    const scene = game.exterior(zone);
    if (!scene || !world || !templates) return;
    const d = density(), phone = game.perf.settings.preset === 'phone';
    const key = `${d}:${phone}`;
    if (root && builtFor === key) return;
    dispose();
    builtFor = key;
    if (d <= 0) return;
    root = new THREE.Group();
    root.name = 'bike-scenery';
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    for (const cell of bucketParts(data, d, BIKE_CELL).values()) {
      const group = new THREE.Group();
      group.name = `bike-cell:${cell.i},${cell.j}`;
      for (const [model, list] of cell.models) {
        const t = templates.get(model);
        if (!t) continue;
        for (const part of [t.solid, phone ? null : t.blend]) {
          if (!part) continue;
          const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
          mesh.name = `bike:${model}${part === t.blend ? ':spokes' : ''}`;
          list.forEach((inst, i) => {
            p.set(inst.x, groundAt(world!, inst.x, inst.z), inst.z);
            mesh.setMatrixAt(i, m4.compose(p, q.setFromAxisAngle(up, inst.rotY), one));
          });
          mesh.instanceMatrix.needsUpdate = true;
          mesh.computeBoundingSphere(); // per-cell frustum culling
          mesh.castShadow = false; mesh.receiveShadow = true; // street furniture stays out of the sun shadow map (cost), like the POI layer
          mesh.matrixAutoUpdate = false;
          if (part === t.blend) mesh.renderOrder = 2;
          group.add(mesh);
        }
      }
      group.visible = false;
      root.add(group);
      cells.push({ cell, group, shown: false });
    }
    scene.scene.add(root);
  };

  const loadModels = (): void => {
    if (loading || templates || failed) return;
    loading = true;
    const used = new Set<string>();
    for (const item of data.items) for (const part of item.parts) if (part[0] in data.models) used.add(part[0]);
    Promise.all([...used].map((name) => gltfLoader().loadAsync(data.models[name]).then((gltf) => [name, templateOf(gltf.scene)] as const)))
      .then((list) => { templates = new Map(list); loading = false; build(); })
      .catch((err) => {
        loading = false; failed = true;
        console.warn('[bikes] prop models failed to load, so there is no bike scenery', err);
      });
  };

  ctx.onZone((w) => { if (w.zone.id === zone) { world = w; if (templates) { builtFor = ''; build(); } } });
  game.bus.on('quality:changed', ({ settings, previous }) => {
    if (settings.propDensity !== previous.propDensity || settings.preset !== previous.preset) build();
  });

  // models after the first frames of the zone; cell visibility by distance four times a second
  let frames = 0, acc = 1;
  game.addSystem((dt) => {
    const ext = game.exterior();
    if (game.state.zone !== zone || !ext || game.scenes.current !== ext) { frames = 0; return; }
    if (frames < 8) { frames++; return; }
    if (!templates) { if (density() > 0) loadModels(); return; }
    acc += dt;
    if (acc < 0.25 || !cells.length) return;
    acc = 0;
    const reach = bikeDrawDistance(game.perf.settings.drawDistance), pos = game.state.pos;
    for (const c of cells) {
      const show = cellVisible(c.cell, pos[0], pos[2], reach, c.shown);
      if (show !== c.shown) { c.shown = show; c.group.visible = show; }
    }
  });

  Object.assign(ctx.testApi, {
    /**
     * Bike scenery state: { loaded, failed, density, items, instances (placed at this density), cells, shownCells,
     * meshesShown (InstancedMeshes in shown cells = upper bound of the draw calls added), trianglesShown, reach,
     * models: { name: triangles }, sample(id): [{ model, x, y, z, rotY }] of one item }.
     */
    bikeScenery: () => {
      let instances = 0, meshesShown = 0, trianglesShown = 0;
      for (const c of cells) {
        instances += c.cell.count;
        if (!c.shown) continue;
        for (const m of c.group.children as THREE.InstancedMesh[]) { meshesShown++; trianglesShown += m.count * (m.geometry.attributes.position.count / 3); }
      }
      return {
        loaded: !!templates, failed, density: density(), items: data.items.length, instances, cells: cells.length, shownCells: cells.filter((c) => c.shown).length,
        meshesShown, trianglesShown: Math.round(trianglesShown), reach: bikeDrawDistance(game.perf.settings.drawDistance),
        models: Object.fromEntries([...(templates ?? new Map<string, PropTemplate>())].map(([k, t]) => [k, t.triangles])),
        replacedPois: service.replacedPois(zone).length,
      };
    },
    /** Ground height the bike scenery uses at (x, z). */
    bikeGroundAt: (x: number, z: number) => (world ? groundAt(world, x, z) : null),
  });
}
