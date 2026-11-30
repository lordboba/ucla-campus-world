// Standalone dev harness for the sports-venue landmarks: /harness/landmarks-venues.html
// URL parameters: ?venue=rosebowl|pauley|drake|jackie &q=desktop|laptop|phone &view=aerial|field|street &low=1 &debug=1
// Scripting hook: window.__venues = { ready, show(venue, quality), cam(px, py, pz, tx, ty, tz), info(), model, errors }.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Poi, PoiFile, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkModel } from './types.ts';
import {
  createDrakeStadium, createJackieRobinsonStadium, createPauleyPavilion, createRoseBowl, drakeInputFrom, pauleyInputFrom, roseBowlInputFrom,
  type RoseBowlModel, type VenueStats,
} from './_venue_index.ts';

type VenueId = 'rosebowl' | 'pauley' | 'drake' | 'jackie';
type ViewId = 'aerial' | 'field' | 'street';
type Model = LandmarkModel & { stats: VenueStats };

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc3e6);
scene.fog = new THREE.Fog(0x9fc3e6, 500, 2600);
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 4000);
const controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI / 2 - 0.01;
scene.add(new THREE.HemisphereLight(0xdfeeff, 0x5d6b4a, 1.15));
const sun = new THREE.DirectionalLight(0xfff2dc, 2.1);
sun.position.set(-0.45, 1, 0.55);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshLambertMaterial({ color: 0x6f8f58 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.03;
scene.add(ground);

const ui = {
  venue: document.getElementById('venue') as HTMLSelectElement,
  quality: document.getElementById('quality') as HTMLSelectElement,
  view: document.getElementById('view') as HTMLSelectElement,
  low: document.getElementById('low') as HTMLInputElement,
  debug: document.getElementById('debug') as HTMLInputElement,
  stats: document.getElementById('stats') as HTMLDivElement,
};

const hook = {
  ready: false,
  errors: [] as string[],
  model: null as Model | null,
  show: (venue: VenueId, quality: QualityPreset): void => { ui.venue.value = venue; ui.quality.value = quality; rebuild(); },
  cam: (px: number, py: number, pz: number, tx: number, ty: number, tz: number): void => { camera.position.set(px, py, pz); controls.target.set(tx, ty, tz); controls.update(); },
  /** Measured cost of the last rendered frame (whole harness scene incl. the ground plane = 1 call / 2 triangles). */
  info: (): { calls: number; triangles: number; geometries: number; textures: number } => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }),
};
(window as unknown as { __venues: typeof hook }).__venues = hook;
window.addEventListener('error', e => hook.errors.push(String(e.message)));

let ucla: Zone | null = null, rose: Zone | null = null, pois: Poi[] = [];
let model: Model | null = null;
const debugGroup = new THREE.Group();
scene.add(debugGroup);

async function load<T>(url: string): Promise<T | null> {
  try { const r = await fetch(url); return r.ok ? ((await r.json()) as T) : null; } catch { return null; }
}

function build(venue: VenueId, quality: QualityPreset): Model {
  switch (venue) {
    case 'rosebowl': return createRoseBowl(roseBowlInputFrom(rose?.buildings ?? [], pois, quality));
    case 'pauley': return createPauleyPavilion(pauleyInputFrom(ucla?.buildings ?? [], pois, quality));
    case 'drake': return createDrakeStadium(drakeInputFrom(ucla?.buildings ?? [], pois, quality));
    case 'jackie': return createJackieRobinsonStadium({ quality, home: [0, 0], facing: -Math.PI / 4 });
  }
}

function clearDebug(): void {
  for (const o of [...debugGroup.children]) {
    debugGroup.remove(o);
    const m = o as THREE.Mesh | THREE.LineSegments;
    m.geometry?.dispose();
    (m.material as THREE.Material | undefined)?.dispose();
  }
}

function buildDebug(m: Model): void {
  clearDebug();
  const pts: number[] = [];
  for (const s of m.solids) {
    for (let i = 0; i < s.ring.length; i++) {
      const a = s.ring[i], b = s.ring[(i + 1) % s.ring.length];
      pts.push(a[0], s.bottom, a[1], b[0], s.bottom, b[1], a[0], s.top, a[1], b[0], s.top, b[1], a[0], s.bottom, a[1], a[0], s.top, a[1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  debugGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xff3bd4 })));
  const marks: { p: [number, number, number]; c: number; r: number }[] = [];
  for (const p of m.grapplePoints) marks.push({ p, c: 0x00e5ff, r: 0.8 });
  marks.push({ p: m.plaque.pos, c: 0xffffff, r: 1.2 });
  const rb = m as Partial<RoseBowlModel>;
  for (const s of rb.sections ?? []) { marks.push({ p: s.entrance, c: 0xffe100, r: 0.9 }, { p: s.seatPos, c: 0xff5a1f, r: 0.9 }, { p: s.gate, c: 0x7dff5a, r: 0.9 }); }
  const sph = new THREE.SphereGeometry(1, 8, 6);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: false });
  const inst = new THREE.InstancedMesh(sph, mat, marks.length);
  const mx = new THREE.Matrix4(), col = new THREE.Color();
  marks.forEach((k, i) => { mx.makeScale(k.r, k.r, k.r).setPosition(k.p[0], k.p[1], k.p[2]); inst.setMatrixAt(i, mx); inst.setColorAt(i, col.set(k.c)); });
  debugGroup.add(inst);
  // surfaceAt probe grid: tiny dots on every walkable sample around the model
  if (m.surfaceAt) {
    const box = new THREE.Box3().setFromObject(m.group);
    const dots: number[] = [];
    const step = Math.max(2, (box.max.x - box.min.x) / 110);
    for (let x = box.min.x; x <= box.max.x; x += step) for (let z = box.min.z; z <= box.max.z; z += step) {
      const y = m.surfaceAt(x, z);
      if (y !== undefined) dots.push(x, y + 0.25, z);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3));
    debugGroup.add(new THREE.Points(dg, new THREE.PointsMaterial({ color: 0xff2020, size: 3, sizeAttenuation: false })));
  }
}

function setView(view: ViewId): void {
  if (!model) return;
  const box = new THREE.Box3().setFromObject(model.group);
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  const r = Math.hypot(s.x, s.z) / 2;
  const venue = ui.venue.value as VenueId;
  if (view === 'aerial') { const k = venue === 'pauley' ? 1.45 : 1; hook.cam(c.x + r * 0.45 * k, r * 0.85 * k, c.z + r * 1.0 * k, c.x, 0, c.z); }
  else if (view === 'street') {
    const p = model.plaque.pos, d = new THREE.Vector3(p[0] - c.x, 0, p[2] - c.z).normalize();
    hook.cam(p[0] + d.x * r * 0.45, 9, p[2] + d.z * r * 0.45, c.x, s.y * 0.45, c.z);
  } else if (venue === 'rosebowl') {
    const sec = (model as unknown as RoseBowlModel).sections[20];
    hook.cam(sec.seatPos[0], sec.seatPos[1] + 1.7, sec.seatPos[2], c.x - 20, 2, c.z);
  } else if (venue === 'jackie') hook.cam(-17, 9.5, 17, 42, 0, -42);
  else if (venue === 'drake') hook.cam(c.x + 62, 3.2, c.z + 28, c.x - 60, 9, c.z - 12);
  else hook.cam(c.x - r * 0.55, 2, c.z - r * 0.85, c.x, 9, c.z);
}

function rebuild(): void {
  if (model) { scene.remove(model.group, model.lowGroup); model.dispose(); }
  const t0 = performance.now();
  model = build(ui.venue.value as VenueId, ui.quality.value as QualityPreset);
  const ms = performance.now() - t0;
  hook.model = model;
  scene.add(model.group, model.lowGroup);
  applyToggles();
  setView(ui.view.value as ViewId);
  ui.stats.textContent = `${model.name}  [${ui.quality.value}]\ntriangles ${model.stats.triangles}  low ${model.stats.lowTriangles}  draw calls ${model.stats.drawCalls}\nsolids ${model.solids.length}  grapple ${model.grapplePoints.length}  build ${ms.toFixed(1)} ms`;
}

function applyToggles(): void {
  if (!model) return;
  model.group.visible = !ui.low.checked;
  model.lowGroup.visible = ui.low.checked;
  if (ui.debug.checked) buildDebug(model); else clearDebug();
}

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
ui.venue.addEventListener('change', rebuild);
ui.quality.addEventListener('change', rebuild);
ui.view.addEventListener('change', () => setView(ui.view.value as ViewId));
ui.low.addEventListener('change', applyToggles);
ui.debug.addEventListener('change', applyToggles);

const clock = new THREE.Clock();
function frame(): void {
  const dt = Math.min(clock.getDelta(), 0.1);
  model?.update?.(dt, clock.elapsedTime);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

async function main(): Promise<void> {
  const q = new URLSearchParams(location.search);
  [ucla, rose] = await Promise.all([load<Zone>('/world/ucla.json'), load<Zone>('/world/rosebowl.json')]);
  pois = (await load<PoiFile>('/world/pois.json'))?.pois ?? [];
  if (q.get('venue')) ui.venue.value = q.get('venue')!;
  if (q.get('q')) ui.quality.value = q.get('q')!;
  if (q.get('view')) ui.view.value = q.get('view')!;
  ui.low.checked = q.get('low') === '1';
  ui.debug.checked = q.get('debug') === '1';
  resize();
  rebuild();
  hook.ready = true;
  frame();
}
main().catch(e => { hook.errors.push(String(e)); console.error(e); });
