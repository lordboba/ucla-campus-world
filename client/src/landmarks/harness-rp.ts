// Standalone dev harness for the Royce Hall + Powell Library landmark models
// (client/harness/landmarks-rp.html). Not part of the game bundle.
//   ?q=phone|laptop|desktop   quality preset        ?view=<model>-<front|quarter|top|towers|back>
//   ?lod=low                  show the far LOD      ?shadows=0   disable the shadow map   ?ui=0  hide the panel
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Building, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { toZone } from './_rp_frame.ts';
import { createRPMaterials, type RPMaterials } from './_rp_materials.ts';
import type { RPModel } from './_rp_build.ts';
import { createRoyceHall, royceAsymmetry } from './royce.ts';
import { createPowellLibrary } from './powell.ts';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const useShadows = params.get('shadows') !== '0';
renderer.shadowMap.enabled = useShadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc4e8);
scene.fog = new THREE.Fog(0x9fc4e8, 400, 1200);
const camera = new THREE.PerspectiveCamera(40, 1, 1, 2000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x8a7a66, 1.0));
const sun = new THREE.DirectionalLight(0xfff1d8, 2.6);
sun.castShadow = useShadows;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.08;
scene.add(sun, sun.target);

const groundMat = new THREE.MeshLambertMaterial({ color: 0x8fae6a });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const quadMat = new THREE.MeshLambertMaterial({ color: 0xc9b79a });
const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), quadMat);
quad.rotation.x = -Math.PI / 2;
quad.receiveShadow = true;
scene.add(quad);

let mats: RPMaterials | null = null;
let models: RPModel[] = [];
let buildings: { royce: Building; powell: Building } | null = null;
let quality = (params.get('q') as QualityPreset) || 'desktop';
let showLow = params.get('lod') === 'low';
let buildMs = 0;

const statsEl = document.getElementById('stats') as HTMLElement;
const presetsEl = document.getElementById('presets') as HTMLElement;
const viewsEl = document.getElementById('views') as HTMLElement;
if (params.get('ui') === '0') (document.getElementById('ui') as HTMLElement).style.display = 'none';

function rebuild(): void {
  if (!buildings) return;
  for (const m of models) { scene.remove(m.group, m.lowGroup); m.dispose(); }
  mats?.dispose();
  const t0 = performance.now();
  mats = createRPMaterials(quality);
  const royce = createRoyceHall({ quality, buildings: [buildings.royce], pois: [] }, { materials: mats });
  const powell = createPowellLibrary({ quality, buildings: [buildings.powell], pois: [] }, { materials: mats });
  buildMs = performance.now() - t0;
  models = [royce, powell];
  for (const m of models) {
    m.group.visible = !showLow; m.lowGroup.visible = showLow;
    scene.add(m.group, m.lowGroup);
  }
  // paved quad between the two facades
  const a = royce.frame.origin, b = powell.frame.origin;
  quad.position.set((a[0] + b[0]) / 2, 0.02, (a[1] + b[1]) / 2);
  quad.scale.set(110, Math.abs(a[1] - b[1]) - 6, 1);
  ground.position.set((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
  // sun from the south-west, high enough to light Royce's south front and rake across Powell's north front
  const cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
  sun.position.set(cx - 170, 230, cz + 120);
  sun.target.position.set(cx, 0, cz);
  const sc = sun.shadow.camera;
  sc.left = -130; sc.right = 130; sc.top = 130; sc.bottom = -130; sc.near = 50; sc.far = 600;
  sc.updateProjectionMatrix();
  const st = models.map(m => `${m.name}: ${m.triangles} tris (${m.group.children.length} draw calls), LOD ${m.lowTriangles} tris, ${m.solids.length} solids, ${m.grapplePoints.length} grapple pts, faces ${m.frame.facing}`);
  statsEl.textContent = `${quality} — built in ${buildMs.toFixed(0)} ms\n${st.join('\n')}\nAsymmetry (${royceAsymmetry.detailStatus}): W ${royceAsymmetry.westTower.summary} / E ${royceAsymmetry.eastTower.summary}`;
  for (const el of Array.from(presetsEl.children)) el.classList.toggle('on', el.textContent === quality || (el.textContent === 'far LOD' && showLow));
  (window as unknown as Record<string, unknown>).__rp = { models, quality, renderer, royceAsymmetry };
}

function setView(name: string): void {
  const [which, kind] = name.split('-');
  const m = models.find(x => x.id.startsWith(which)) ?? models[0];
  const f = m.frame;
  // the quad is only ~64 m deep: hide the opposite building for head-on views so the camera can stand back
  const solo = kind === 'front' || kind === 'towers';
  for (const x of models) { x.group.visible = !showLow && (!solo || x === m); x.lowGroup.visible = showLow && (!solo || x === m); }
  const at = (X: number, Z: number, y: number): THREE.Vector3 => { const p = toZone(f, X, Z); return new THREE.Vector3(p[0], y, p[1]); };
  if (kind === 'front') { camera.position.copy(at(0, 105, 14)); controls.target.copy(at(0, 0, 17)); }
  else if (kind === 'towers') { camera.position.copy(at(0, 48, 30)); controls.target.copy(at(0, 0, 29)); }
  else if (kind === 'top') { camera.position.copy(at(0, -f.depth / 2 + 1, 210)); controls.target.copy(at(0, -f.depth / 2, 0)); }
  else if (kind === 'back') { camera.position.copy(at(-80, -f.depth - 80, 60)); controls.target.copy(at(0, -f.depth / 2, 10)); }
  else if (kind === 'eye') { camera.position.copy(at(14, 40, 1.7)); controls.target.copy(at(0, 0, 16)); }
  else { camera.position.copy(at(85, 85, 48)); controls.target.copy(at(0, -20, 12)); }
  controls.update();
}

for (const q of ['phone', 'laptop', 'desktop'] as QualityPreset[]) {
  const b = document.createElement('button');
  b.textContent = q;
  b.onclick = () => { quality = q; rebuild(); };
  presetsEl.appendChild(b);
}
{
  const b = document.createElement('button');
  b.textContent = 'far LOD';
  b.onclick = () => { showLow = !showLow; rebuild(); };
  presetsEl.appendChild(b);
}
for (const v of ['royce-front', 'royce-towers', 'royce-quarter', 'royce-top', 'royce-back', 'powell-front', 'powell-towers', 'powell-quarter', 'powell-top', 'powell-back']) {
  const b = document.createElement('button');
  b.textContent = v;
  b.onclick = () => setView(v);
  viewsEl.appendChild(b);
}

function resize(): void {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

async function main(): Promise<void> {
  const res = await fetch('/world/ucla.json');
  const zone = (await res.json()) as Zone;
  const royce = zone.buildings.find(b => b.name === 'Royce Hall');
  const powell = zone.buildings.find(b => b.name === 'Powell Library');
  if (!royce || !powell) { statsEl.textContent = 'Royce Hall / Powell Library not found in world/ucla.json'; return; }
  buildings = { royce, powell };
  rebuild();
  setView(params.get('view') ?? 'royce-quarter');
  let frames = 0;
  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
    if (++frames === 3) (window as unknown as Record<string, unknown>).__rpReady = true;
  });
}
void main();
