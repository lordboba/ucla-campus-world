// Standalone dev harness (client/harness/terrain.html): the real terrain with LOD tiles colour-coded by height /
// slope / LOD, buildings as simple extruded boxes seated with plinths, draped roads, paths and areas, the Janss
// Steps line highlighted, an orbit camera and the minimap hillshade. Not part of the game bundle.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Earcut } from 'three/src/extras/Earcut.js';
import type { Building, PoiFile, Zone, ZoneId } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import {
  DRAPE_MATERIAL_PARAMS, TerrainMesh, buildPlinth, computeBuildingGround, drapePolyline, drapeRing, loadTerrain,
  mergeMeshData, meshDataToGeometry, renderHillshade, seatBuilding,
} from './index.ts';
import type { MeshData, TerrainData, TileColorMode } from './index.ts';

const q = new URLSearchParams(location.search);
const zoneId = (q.get('zone') === 'rosebowl' ? 'rosebowl' : 'ucla') as ZoneId;
const wire = q.get('wire') === '1';
const colorMode = (q.get('color') ?? (wire ? 'lod' : 'height')) as TileColorMode;
const quality = (['phone', 'laptop', 'desktop'].includes(q.get('quality') ?? '') ? q.get('quality') : 'laptop') as QualityPreset;

const VIEWS: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
  // from the lawn west of the steps, looking east up the slope towards Royce / Powell
  janss: { pos: [-35, 30, -95], target: [78, 10, -132] },
  // side-on from the south: the profile of the climb
  'janss-side': { pos: [70, 22, -60], target: [74, 10, -132] },
  // looking west up at the Hill (Sproul, Rieber, Hedrick)
  hill: { pos: [-400, 120, 110], target: [-690, 25, -170] },
  overview: { pos: [-150, 1100, 1500], target: [-200, 0, 150] },
  // medium height over the core: LOD rings (use with ?wire=1)
  lod: { pos: [100, 95, 110], target: [40, 0, -160] },
  // low and close on the Hill: do roads / plinths float or sink?
  street: { pos: [-470, 30, -70], target: [-560, 20, -125] },
};

interface Harness {
  ready: Promise<void>;
  setView(name: string): void;
  setCamera(pos: [number, number, number], target: [number, number, number]): void;
  settle(): Promise<void>;
  stats(): unknown;
  terrain: TerrainData | null;
}

function kindColor(b: Building): THREE.Color {
  if (b.color) return new THREE.Color(b.color);
  switch (b.kind) {
    case 'university': case 'college': case 'school': return new THREE.Color(0xc98f6b);
    case 'dormitory': case 'residential': case 'apartments': return new THREE.Color(0xd8c7a6);
    case 'hospital': return new THREE.Color(0xd9dde2);
    case 'parking': case 'garage': return new THREE.Color(0x9a9da3);
    case 'stadium': case 'grandstand': return new THREE.Color(0xb7b2a8);
    default: return new THREE.Color(0xcfc4b4);
  }
}

/** Simple extruded footprints (walls + flat roof), all buildings merged, seated on the terrain. */
function buildBoxes(zone: Zone, terrain: TerrainData): { boxes: THREE.BufferGeometry; plinths: THREE.BufferGeometry; maxExposed: number } {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  const plinthParts: MeshData[] = [];
  let maxExposed = 0;
  for (const b of zone.buildings) {
    const fp = b.footprint;
    if (fp.length < 3) continue;
    const fallback = terrain.buildingGround[b.id] ? undefined : computeBuildingGround(fp, terrain.heightfield, b.centroid);
    const seat = seatBuilding(terrain.buildingGround, b.id, { fallback });
    maxExposed = Math.max(maxExposed, seat.exposed);
    const y0 = seat.baseY + (b.minHeight ?? 0), y1 = seat.baseY + Math.max(b.height, (b.minHeight ?? 0) + 1);
    const c = kindColor(b);
    let area = 0;
    for (let i = 0; i < fp.length; i++) { const a = fp[i], d = fp[(i + 1) % fp.length]; area += a[0] * d[1] - d[0] * a[1]; }
    const sign = area >= 0 ? 1 : -1;
    for (let i = 0; i < fp.length; i++) {
      const a = fp[i], d = fp[(i + 1) % fp.length];
      const dx = d[0] - a[0], dz = d[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const nx = (dz / len) * sign, nz = (-dx / len) * sign;
      const base = pos.length / 3;
      pos.push(a[0], y1, a[1], d[0], y1, d[1], a[0], y0, a[1], d[0], y0, d[1]);
      for (let k = 0; k < 4; k++) { nor.push(nx, 0, nz); col.push(c.r * 0.86, c.g * 0.86, c.b * 0.86); }
      if (sign > 0) idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      else idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    const flat: number[] = [];
    for (const p of fp) flat.push(p[0], p[1]);
    const tris = Earcut.triangulate(flat, [], 2);
    const base = pos.length / 3;
    for (const p of fp) { pos.push(p[0], y1, p[1]); nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
    for (let i = 0; i < tris.length; i += 3) {
      const a = fp[tris[i]], d = fp[tris[i + 1]], e = fp[tris[i + 2]];
      const up = (d[1] - a[1]) * (e[0] - a[0]) - (d[0] - a[0]) * (e[1] - a[1]);
      if (up > 0) idx.push(base + tris[i], base + tris[i + 1], base + tris[i + 2]);
      else idx.push(base + tris[i], base + tris[i + 2], base + tris[i + 1]);
    }
    if (b.kind !== 'part' && !b.minHeight) plinthParts.push(buildPlinth(fp, seat.baseY, seat.plinthHeight, { holes: b.holes }));
  }
  const boxes = new THREE.BufferGeometry();
  boxes.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  boxes.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  boxes.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  boxes.setIndex(idx);
  return { boxes, plinths: meshDataToGeometry(mergeMeshData(plinthParts)), maxExposed };
}

const canvas = document.getElementById('view') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLDivElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
const scene = new THREE.Scene();
// ?bg=ff00ff: a loud background makes any crack in the ground show up (and be countable) in screenshots
scene.background = new THREE.Color(/^[0-9a-f]{6}$/i.test(q.get('bg') ?? '') ? `#${q.get('bg')}` : 0x9fc4e8);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 1, 6000);
const controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI * 0.495;
scene.add(new THREE.HemisphereLight(0xdfeaff, 0x6b6250, 1.15));
const sun = new THREE.DirectionalLight(0xfff2dc, 1.7);
sun.position.set(-0.55, 0.75, -0.35);   // from the north-west, like the minimap hillshade
scene.add(sun);

let terrainMesh: TerrainMesh | null = null;
const disposables: Array<{ dispose(): void }> = [];
let info = '';

function setCamera(pos: [number, number, number], target: [number, number, number]): void {
  camera.position.set(pos[0], pos[1], pos[2]);
  controls.target.set(target[0], target[1], target[2]);
  controls.update();
}

const harness: Harness = {
  terrain: null,
  ready: Promise.resolve(),
  setView(name) { const v = VIEWS[name] ?? VIEWS.overview; setCamera(v.pos, v.target); },
  setCamera,
  async settle() {
    for (let i = 0; i < 600; i++) {
      terrainMesh?.update(camera.position);
      if (!terrainMesh || terrainMesh.settled) break;
      await new Promise((r) => setTimeout(r, 16));
    }
    renderer.render(scene, camera);
  },
  stats() { return { terrain: terrainMesh?.stats(), calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, memory: { ...renderer.info.memory }, info }; },
};
(window as unknown as { __terrain: Harness }).__terrain = harness;

function addMesh(data: MeshData, material: THREE.Material, renderOrder: number): THREE.Mesh | null {
  if (data.indices.length === 0) return null;
  const geom = meshDataToGeometry(data);
  const mesh = new THREE.Mesh(geom, material);
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = renderOrder;
  scene.add(mesh);
  disposables.push(geom, material);
  return mesh;
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
    return (await res.json()) as T;
  } catch { return null; }
}

async function init(): Promise<void> {
  const t0 = performance.now();
  const zone = await fetchJson<Zone>(`/world/${zoneId}.json`);
  // ?flat=1 points the loader at a directory that does not exist, to exercise the flat fallback
  const terrain = await loadTerrain(zoneId, q.get('flat') === '1' ? '/__missing__/' : '/', { flatBounds: zone?.bounds });
  harness.terrain = terrain;
  const hf = terrain.heightfield;
  const tLoad = performance.now() - t0;

  terrainMesh = new TerrainMesh(hf, {
    quality, colorMode, useWorker: q.get('worker') !== '0',
    material: new THREE.MeshLambertMaterial({ vertexColors: colorMode !== 'none', wireframe: wire }),
  });
  disposables.push(terrainMesh.material);
  scene.add(terrainMesh.group);
  const tMesh = performance.now() - t0 - tLoad;

  let counts = '';
  if (zone) {
    const t1 = performance.now();
    const { boxes, plinths, maxExposed } = buildBoxes(zone, terrain);
    const boxMesh = new THREE.Mesh(boxes, new THREE.MeshLambertMaterial({ vertexColors: true }));
    const plinthMesh = new THREE.Mesh(plinths, new THREE.MeshLambertMaterial({ color: 0x6f6a62 }));
    scene.add(boxMesh, plinthMesh);
    disposables.push(boxes, plinths, boxMesh.material as THREE.Material, plinthMesh.material as THREE.Material);

    const seg = quality === 'phone' ? 6 : 4;
    const decal = (color: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color, ...DRAPE_MATERIAL_PARAMS });
    const areaColors: Record<string, number> = { water: 0x4f8fc4, pitch: 0x4fa35a, parking: 0x8f9296, plaza: 0xd9cfbd, sand: 0xe4d6a3, track: 0xb5573f };
    let areaTris = 0;
    for (const kind of Object.keys(areaColors)) {
      const parts = zone.areas.filter((a) => a.kind === kind).map((a) => drapeRing(a.ring, hf, { offset: 0.04 }));
      const m = mergeMeshData(parts);
      areaTris += m.indices.length / 3;
      addMesh(m, decal(areaColors[kind]), 1);
    }
    const paths = mergeMeshData(zone.paths.map((p) => drapePolyline(p.points, p.width, hf, seg, { offset: 0.06 })));
    const roads = mergeMeshData(zone.roads.map((r) => drapePolyline(r.points, r.width, hf, seg, { offset: 0.08 })));
    addMesh(paths, decal(0xe6dcc6), 2);
    addMesh(roads, decal(0x4a4d55), 3);
    const pois = zoneId === 'ucla' ? await fetchJson<PoiFile>('/world/pois.json') : null;
    const janss = pois?.pois.find((p) => p.id === 'way/179397901');
    if (janss?.line) addMesh(drapePolyline(janss.line, 9, hf, 1.25, { offset: 0.25 }), decal(0xd9482f), 4);
    counts = `buildings ${zone.buildings.length} (tallest plinth ${maxExposed.toFixed(1)} m)   decals: roads ${roads.indices.length / 3} + paths ${paths.indices.length / 3} + areas ${areaTris} tris   built in ${(performance.now() - t1).toFixed(0)} ms`;
  }

  // minimap relief
  const map = document.getElementById('map') as HTMLCanvasElement;
  const b = zone?.bounds ?? { minX: hf.minX, maxX: hf.maxX, minZ: hf.minZ, maxZ: hf.maxZ };
  const mw = 200, mh = Math.round((mw * (b.maxZ - b.minZ)) / (b.maxX - b.minX));
  map.width = mw; map.height = mh;
  const t2 = performance.now();
  const img = renderHillshade(hf, { width: mw, height: mh, bounds: b });
  const image = new ImageData(mw, mh);
  image.data.set(img.data);
  map.getContext('2d')!.putImageData(image, 0, 0);
  const tMap = performance.now() - t2;

  info = `${zoneId}${terrain.flat ? ` — FLAT FALLBACK (${terrain.reason})` : ` — ${hf.cols} x ${hf.rows} nodes @ ${hf.cellSize} m, y ${terrain.meta.minY}..${terrain.meta.maxY}`}\n`
    + `load ${tLoad.toFixed(0)} ms   coarse mesh ${tMesh.toFixed(0)} ms   hillshade ${tMap.toFixed(0)} ms   colour ${colorMode}   quality ${quality}\n${counts}`;
  harness.setView(q.get('view') ?? 'janss');
}

harness.ready = init();

let frame = 0;
function tick(): void {
  requestAnimationFrame(tick);
  controls.update();
  terrainMesh?.update(camera.position);
  renderer.render(scene, camera);
  if (frame++ % 20 === 0 && terrainMesh) {
    const s = terrainMesh.stats();
    hud.textContent = `${info}\ntiles per LOD ${s.tilesPerLod.join(' / ')}   terrain tris ${s.triangles}   pending ${s.pendingBuilds}   builder ${s.builder}\n`
      + `drawn: ${renderer.info.render.calls} calls, ${renderer.info.render.triangles} tris`;
  }
}
tick();

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
addEventListener('pagehide', () => {
  terrainMesh?.dispose();
  for (const d of disposables) d.dispose();
  controls.dispose();
  renderer.dispose();
});
