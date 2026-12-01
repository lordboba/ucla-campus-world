// Standalone dev harness for the outdoor landmarks (client/harness/landmarks-outdoor.html).
// Loads the real published POIs + terrain, builds one landmark at a time and shows it with lighting
// close to the game's (world/sky.ts). Query: ?view=steps|inverted|shapiro|bear|sculptures|garden
// &quality=phone|laptop|desktop&low=1&solids=1&spin=0. Not part of the game bundle.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Poi, PoiFile, TerrainFile, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { decodeTerrain, type Heightfield } from '../../../shared/terrain.ts';
import type { LandmarkInput, LandmarkModel } from './types.ts';
import { createJanssSteps, type JanssStepsModel } from './janssSteps.ts';
import { createInvertedFountain, type InvertedFountainModel } from './invertedFountain.ts';
import { createShapiroFountain } from './shapiroFountain.ts';
import { createBruinBear } from './bruinBear.ts';
import { createSculptureGarden, isSculpturePoi, type SculptureGardenModel } from './sculptures.ts';

type View = 'steps' | 'inverted' | 'shapiro' | 'bear' | 'sculptures' | 'garden';
const VIEWS: View[] = ['steps', 'inverted', 'shapiro', 'bear', 'sculptures', 'garden'];

const canvas = document.getElementById('view') as HTMLCanvasElement;
const status = document.getElementById('status') as HTMLDivElement;
const selView = document.getElementById('sel-view') as HTMLSelectElement;
const selQuality = document.getElementById('sel-quality') as HTMLSelectElement;
const chkLow = document.getElementById('chk-low') as HTMLInputElement;
const chkSolids = document.getElementById('chk-solids') as HTMLInputElement;

const params = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = params.get('shadows') !== '0';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#a9cbea');
scene.fog = new THREE.Fog('#b9d3ea', 220, 900);
scene.add(new THREE.HemisphereLight('#dcebff', '#8a8468', 1.15));
const sun = new THREE.DirectionalLight('#fff3dc', 2.1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun, sun.target);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;

let pois: Poi[] = [];
let terrain: Heightfield | null = null;
let model: LandmarkModel | null = null;
let extras: THREE.Object3D[] = [];
const errors: string[] = [];
window.addEventListener('error', (e) => errors.push(String(e.message)));

function disposeExtras(): void {
  for (const o of extras) {
    scene.remove(o);
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
    });
  }
  extras = [];
}

/** Terrain patch as a vertex-coloured grid; `carve` lets a landmark adjust the ground under itself. */
function terrainPatch(x0: number, x1: number, z0: number, z1: number, step: number, ground: (x: number, z: number) => number, color = 0x6a9a48): THREE.Mesh {
  const nx = Math.ceil((x1 - x0) / step), nz = Math.ceil((z1 - z0) / step);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3), col = new Float32Array((nx + 1) * (nz + 1) * 3);
  const idx: number[] = [];
  const c = new THREE.Color();
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + i * step, z = z0 + j * step, o = (j * (nx + 1) + i) * 3;
    pos[o] = x; pos[o + 1] = ground(x, z); pos[o + 2] = z;
    c.set(color).multiplyScalar(0.9 + 0.2 * (((i * 7 + j * 13) % 5) / 5));
    col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b;
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, d = a + nx + 1, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  mesh.receiveShadow = true;
  return mesh;
}

function addSolids(m: LandmarkModel): void {
  const mat = new THREE.LineBasicMaterial({ color: 0xff3df0 });
  for (const s of m.solids) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < s.ring.length; i++) {
      const a = s.ring[i]!, b = s.ring[(i + 1) % s.ring.length]!;
      pts.push(new THREE.Vector3(a[0], s.top, a[1]), new THREE.Vector3(b[0], s.top, b[1]));
      pts.push(new THREE.Vector3(a[0], s.bottom, a[1]), new THREE.Vector3(a[0], s.top, a[1]));
    }
    const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat.clone());
    scene.add(l); extras.push(l);
  }
  for (const gp of m.grapplePoints) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.15), new THREE.MeshBasicMaterial({ color: 0x00e5ff }));
    s.position.set(gp[0], gp[1], gp[2]);
    scene.add(s); extras.push(s);
  }
}

function addPlaqueMarker(pos: [number, number, number], facing: number): void {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.0, 0.06), new THREE.MeshStandardMaterial({ color: 0x2b2d2f }));
  post.position.y = -0.5;
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.04), new THREE.MeshStandardMaterial({ color: 0x3a2a1a, metalness: 0.3, roughness: 0.5 }));
  plate.rotation.x = -0.5;
  g.add(post, plate);
  g.position.set(pos[0], pos[1], pos[2]);
  g.rotation.y = facing;
  scene.add(g); extras.push(g);
}

function frame(target: THREE.Vector3, offset: THREE.Vector3, spin = false): void {
  controls.target.copy(target);
  camera.position.copy(target).add(offset);
  controls.autoRotate = spin && params.get('spin') !== '0';
  controls.autoRotateSpeed = 2.2;
  sun.target.position.copy(target);
  sun.position.copy(target).add(new THREE.Vector3(-60, 110, 50));
  const ext = Math.max(12, offset.length() * 0.9);
  const sc = sun.shadow.camera;
  sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 400;
  sc.updateProjectionMatrix();
  controls.update();
}

function build(view: View, quality: QualityPreset): void {
  if (model) { scene.remove(model.group, model.lowGroup); model.dispose(); model = null; }
  disposeExtras();
  const hf = terrain;
  const groundAt = hf ? (x: number, z: number): number => hf.heightAt(x, z) : undefined;
  const input: LandmarkInput = { quality, buildings: [], pois, groundAt };
  const g = groundAt ?? (() => 0);
  let info = '';
  if (view === 'steps') {
    const m: JanssStepsModel = createJanssSteps(input);
    model = m;
    const patch = terrainPatch(14, 136, -182, -84, 1.25, (x, z) => m.carveGround(x, z, g(x, z)));
    scene.add(patch); extras.push(patch);
    const mid = m.profile.toZone(m.profile.length * 0.5, 0);
    frame(new THREE.Vector3(mid[0], (m.profile.yBottom + m.profile.yTop) / 2, mid[1]), new THREE.Vector3(-62, 20, 34));
    info = `${m.stepCount} steps, riser ${(m.profile.riser * 100).toFixed(1)} cm, rise ${(m.profile.yTop - m.profile.yBottom).toFixed(2)} m, flights ${m.profile.sections.filter((s) => s.kind === 'flight').map((s) => s.steps).join(' + ')}, ${m.triangles} tris`;
  } else if (view === 'inverted') {
    const m: InvertedFountainModel = createInvertedFountain(input);
    model = m;
    const { cx, cz, rOuter } = m.geom;
    const patch = terrainPatch(cx - 26, cx + 26, cz - 26, cz + 26, 1.0, (x, z) => m.carveGround(x, z, Math.min(g(x, z), m.baseY - 0.02)), 0xb9a78c);
    scene.add(patch); extras.push(patch);
    frame(new THREE.Vector3(cx, m.baseY, cz), new THREE.Vector3(rOuter * 1.25, rOuter * 1.05, rOuter * 1.45));
    info = `r ${rOuter.toFixed(2)} m, ${m.stoneCount} stones, ${m.triangles} tris`;
  } else if (view === 'shapiro') {
    const m = createShapiroFountain(input);
    model = m;
    const { cx, cz, r } = m.geom.basin;
    const patch = terrainPatch(cx - 26, cx + 26, cz - 26, cz + 26, 2, (x, z) => Math.min(g(x, z), m.baseY - 0.02), 0xb08f78);
    scene.add(patch); extras.push(patch);
    frame(new THREE.Vector3(cx, m.baseY + 1.2, cz), new THREE.Vector3(r * 2.6, r * 1.4, r * 2.2));
    info = `basin r ${r.toFixed(2)} m, wall ${m.geom.wall ? (m.geom.wall.halfLength * 2).toFixed(1) + ' m' : 'none'}, ${m.triangles} tris`;
  } else if (view === 'bear') {
    const m = createBruinBear(input);
    model = m;
    const root = m.group.children[0]!;
    const patch = terrainPatch(root.position.x - 20, root.position.x + 20, root.position.z - 20, root.position.z + 20, 2, (x, z) => Math.min(g(x, z), m.baseY - 0.02), 0xb9a78c);
    scene.add(patch); extras.push(patch);
    frame(new THREE.Vector3(root.position.x, m.baseY + 1.5, root.position.z), new THREE.Vector3(3.6, 1.6, 5.2), true);
    info = `${m.dimensions.length} x ${m.dimensions.height} x ${m.dimensions.width} m bronze, ${m.triangles} tris`;
  } else {
    // 'sculptures': every artwork POI re-laid on a grid so all forms can be compared; 'garden': real positions
    const art = pois.filter(isSculpturePoi);
    let m: SculptureGardenModel;
    if (view === 'sculptures') {
      const cols = 9, pitch = 5.5;
      const grid = art.map((p, i) => ({ ...p, pos: [(i % cols) * pitch, Math.floor(i / cols) * pitch] as XZ }));
      m = createSculptureGarden({ quality, buildings: [], pois: grid }, { exclude: [] });
      const rows = Math.ceil(art.length / cols);
      const patch = terrainPatch(-8, cols * pitch + 4, -8, rows * pitch + 4, 4, () => -0.02, 0x7fa860);
      scene.add(patch); extras.push(patch);
      frame(new THREE.Vector3((cols - 1) * pitch / 2, 1, (rows - 1) * pitch / 2 - 2), new THREE.Vector3(4, 22, 34));
    } else {
      m = createSculptureGarden(input);
      const patch = terrainPatch(250, 460, -545, -375, 2.5, (x, z) => g(x, z) - 0.02, 0x7fa860);
      scene.add(patch); extras.push(patch);
      frame(new THREE.Vector3(355, g(355, -460), -460), new THREE.Vector3(-30, 60, 95));
    }
    model = m;
    info = `${m.specs.length} pieces, ${m.drawCalls} draw calls, ${m.triangles} tris`;
    if (view === 'sculptures') for (const p of m.plaques) addPlaqueMarker(p.pos, p.facing);
  }
  if (!model) return;
  const low = chkLow.checked;
  scene.add(low ? model.lowGroup : model.group);
  if (view !== 'sculptures' && view !== 'garden') addPlaqueMarker(model.plaque.pos, model.plaque.facing);
  if (chkSolids.checked) addSolids(model);
  status.textContent = `${model.name} [${quality}${low ? ', low LOD' : ''}]\n${info}\nsolids ${model.solids.length}, grapple ${model.grapplePoints.length}, lod ${model.lodDistance} m`;
}

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

const clock = new THREE.Clock();
let elapsed = 0;
let frozen: number | null = null;
function tick(): void {
  const dt = Math.min(0.1, clock.getDelta());
  elapsed += dt;
  const t = frozen ?? elapsed;
  model?.update?.(dt, t);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

function current(): { view: View; quality: QualityPreset } {
  return { view: selView.value as View, quality: selQuality.value as QualityPreset };
}
function rebuild(): void { const c = current(); build(c.view, c.quality); }

async function main(): Promise<void> {
  const v = params.get('view');
  if (v && (VIEWS as string[]).includes(v)) selView.value = v;
  const q = params.get('quality');
  if (q === 'phone' || q === 'laptop' || q === 'desktop') selQuality.value = q;
  chkLow.checked = params.get('low') === '1';
  chkSolids.checked = params.get('solids') === '1';
  try {
    const pf = await (await fetch('/world/pois.json')).json() as PoiFile;
    pois = pf.pois.filter((p) => p.zone === 'ucla');
    const tf = await (await fetch('/world/terrain-ucla.json')).json() as TerrainFile;
    const bin = await (await fetch(`/${tf.meta.file}`)).arrayBuffer();
    terrain = decodeTerrain(tf.meta, bin);
  } catch (err) {
    errors.push(`data: ${String(err)}`);
    status.textContent = 'world data missing — using built-in fallback geometry on flat ground';
  }
  for (const el of [selView, selQuality, chkLow, chkSolids]) el.addEventListener('change', rebuild);
  resize();
  rebuild();
  tick();
  // hooks for automated screenshots
  (window as unknown as { __h: unknown }).__h = {
    ready: true, errors, scene, camera, controls, renderer,
    get model() { return model; },
    setView(view: View, quality?: QualityPreset) { selView.value = view; if (quality) selQuality.value = quality; rebuild(); },
    /** Camera at target + offset; stops the turntable. */
    look(tx: number, ty: number, tz: number, ox: number, oy: number, oz: number) { frame(new THREE.Vector3(tx, ty, tz), new THREE.Vector3(ox, oy, oz), false); },
    /** Orbit the current target: azimuth (deg, 0 = from the south), elevation (deg), distance. */
    orbit(azDeg: number, elDeg: number, dist: number) {
      const a = THREE.MathUtils.degToRad(azDeg), e = THREE.MathUtils.degToRad(elDeg);
      frame(controls.target.clone(), new THREE.Vector3(Math.sin(a) * Math.cos(e) * dist, Math.sin(e) * dist, Math.cos(a) * Math.cos(e) * dist), false);
    },
    freeze(t: number | null) { frozen = t; },
    info: () => renderer.info.render,
  };
}
void main();
