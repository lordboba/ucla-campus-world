// Standalone dev harness for the landmarks-rooms module (client/harness/landmarks-rooms.html).
// URL: ?m=lab|fox|bruin &q=phone|laptop|desktop &view=<name> &night=1 &low=1 &solids=1 &ui=0
// Test handle: window.__rooms = { ready: Promise<void>, set(params), errors, info(), stats() }.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { buildBoelter3420, type Boelter3420Room } from './boelter3420.ts';
import { buildFoxTheater, findFoxBuilding } from './foxTheater.ts';
import { buildBruinTheater, findBruinBuilding } from './bruinTheater.ts';
import type { TheaterModel } from './_rooms_theater.ts';
import { GeoBatch, distToRing, ringBBox } from './_rooms_util.ts';

type ModelId = 'lab' | 'fox' | 'bruin';
interface View { pos: [number, number, number]; target: [number, number, number]; fov?: number; }
interface Params { m: ModelId; q: QualityPreset; view: string; night: boolean; low: boolean; solids: boolean; }

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 2000);
const controls = new OrbitControls(camera, canvas);
const info = document.getElementById('info')!;
const sel = (id: string): HTMLSelectElement => document.getElementById(id) as HTMLSelectElement;
const chk = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;

const url = new URLSearchParams(location.search);
const params: Params = {
  m: (url.get('m') as ModelId) ?? 'lab', q: (url.get('q') as QualityPreset) ?? 'laptop', view: url.get('view') ?? '',
  night: url.get('night') === '1', low: url.get('low') === '1', solids: url.get('solids') === '1',
};
if (url.get('ui') === '0') { document.getElementById('bar')!.style.display = 'none'; info.style.display = 'none'; }

let zone: Zone | null = null;
let scene = new THREE.Scene();
let current: { update(dt: number, time: number): void; dispose(): void } | null = null;
let extras: THREE.Object3D[] = [];
let views: Record<string, View> = {};

const LAB_VIEWS: Record<string, View> = {
  door: { pos: [0, 1.62, 0.22], target: [-0.1, 1.2, -5], fov: 80 },
  imp: { pos: [-1.0, 1.4, -5.6], target: [-1.35, 1.25, -7.4], fov: 55 },
  panel: { pos: [-1.3, 1.45, -6.45], target: [-1.35, 1.4, -7.15], fov: 45 },
  teletype: { pos: [1.35, 1.45, -3.75], target: [2.5, 0.95, -4.55], fov: 50 },
  sheet: { pos: [1.9, 1.3, -4.5], target: [2.6, 1.12, -4.5], fov: 40 },
  board: { pos: [0.6, 1.5, -4.6], target: [0.5, 1.6, -8], fov: 55 },
  back: { pos: [1.8, 1.7, -7.3], target: [-0.8, 1.1, -1], fov: 75 },
  plaque: { pos: [-1.6, 1.5, -1.9], target: [-3, 1.5, -1.6], fov: 45 },
  clock: { pos: [-1.2, 1.9, -5.4], target: [-3, 2.3, -6.1], fov: 45 },
  stamp: { pos: [0.9, 1.5, -2.6], target: [2, 1.05, -1.5], fov: 45 },
  logbook: { pos: [-1.7, 1.6, -3.5], target: [-2.6, 1.05, -3.8], fov: 45 },
  cutaway: { pos: [4.2, 7.5, 2.5], target: [0, 0.6, -4.2], fov: 50 },
};

function clearScene(): void {
  current?.dispose(); current = null;
  for (const o of extras) {
    o.traverse((c) => { const m = c as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.Material | undefined; mat?.dispose(); });
  }
  extras = [];
  scene = new THREE.Scene();
}

function solidsDebug(solids: { ring: XZ[]; bottom: number; top: number }[]): THREE.Object3D {
  const b = new GeoBatch();
  for (const s of solids) b.prism(s.ring, s.bottom, s.top, '#ff3ad0', '#ff8ae6', true);
  const mesh = new THREE.Mesh(b.build(), new THREE.MeshBasicMaterial({ vertexColors: true, wireframe: true }));
  return mesh;
}

function buildLab(): void {
  scene.background = new THREE.Color('#0c0c0e');
  const room: Boelter3420Room = buildBoelter3420({ quality: params.q, plaqueText: url.get('plaque') ?? undefined });
  scene.add(room.group);
  // a strip of corridor floor outside the door so the threshold reads
  const corridor = new THREE.Mesh(new THREE.PlaneGeometry(6, 2).rotateX(-Math.PI / 2).translate(0, -0.001, 1.15), new THREE.MeshLambertMaterial({ color: '#6f6a5e' }));
  scene.add(corridor); extras.push(corridor);
  if (params.solids) { const d = solidsDebug(room.colliders); scene.add(d); extras.push(d); }
  views = LAB_VIEWS;
  current = {
    update: (dt, t) => { room.ceiling.visible = camera.position.y < 3; room.update(dt, t); },
    dispose: () => room.dispose(),
  };
  info.textContent = `lab ${params.q}: ${room.stats.triangles} tris, ${room.stats.drawCalls} draws, ${room.colliders.length} colliders`;
}

function buildTheater(kind: 'fox' | 'bruin'): void {
  const night = params.night;
  scene.background = new THREE.Color(night ? '#0a1024' : '#c9ddec');
  scene.fog = new THREE.Fog(night ? '#0a1024' : '#c9ddec', 250, 900);
  const hemi = new THREE.HemisphereLight(night ? '#33406b' : '#dcebff', night ? '#1a1a22' : '#8a8468', night ? 0.5 : 1.15);
  const sun = new THREE.DirectionalLight(night ? '#8fa0d8' : '#fff3dc', night ? 0.22 : 2.1);
  sun.position.set(0.45, 0.72, 0.52);        // the fixed sun direction of the old static sky
  scene.add(hemi, sun);
  const all: Building[] = zone?.buildings ?? [];
  const found = kind === 'fox' ? findFoxBuilding(all) : findBruinBuilding(all);
  const input = { quality: params.q, buildings: found ? [found] : [], pois: [] };
  const model: TheaterModel = kind === 'fox' ? buildFoxTheater(input) : buildBruinTheater(input);
  model.emissiveLevel = night ? 1 : 0;
  scene.add(params.low ? model.lowGroup : model.group);
  // context: ground, roads, the other theater's block and neighbours as plain prisms
  const ctx = new GeoBatch();
  const c0 = model.plaque.pos;
  for (const b of all) {
    if (model.replaces.includes(b.id) || b.footprint.length < 3) continue;
    if (distToRing(c0[0], c0[2], b.footprint) > 110) continue;
    ctx.prism(b.footprint, 0, Math.min(b.height, 30), '#cfc8ba', '#aaa59a');
  }
  if (zone) for (const r of zone.roads) {
    for (let i = 0; i + 1 < r.points.length; i++) {
      const a = r.points[i]!, b = r.points[i + 1]!;
      if (Math.hypot((a[0] + b[0]) / 2 - c0[0], (a[1] + b[1]) / 2 - c0[2]) > 220) continue;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      ctx.box((a[0] + b[0]) / 2, 0.02, (a[1] + b[1]) / 2, len + r.width, 0.04, r.width + 5, '#5b5d60', Math.atan2(-(b[1] - a[1]), b[0] - a[0]));
    }
  }
  const bb = ringBBox(model.solids[0]!.ring);
  ctx.box((bb.minX + bb.maxX) / 2, -0.05, (bb.minZ + bb.maxZ) / 2, 900, 0.1, 900, '#9c9a8f');
  const ctxMesh = new THREE.Mesh(ctx.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  scene.add(ctxMesh); extras.push(ctxMesh);
  // plaque marker
  const marker = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, 0.08), new THREE.MeshLambertMaterial({ color: '#7a5a2c' }));
  marker.position.set(c0[0], 0.6, c0[2]); marker.rotation.y = model.plaque.facing;
  scene.add(marker); extras.push(marker);
  if (params.solids) {
    const d = solidsDebug(model.solids); scene.add(d); extras.push(d);
    const pts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(model.grapplePoints.flat(), 3)), new THREE.PointsMaterial({ color: '#00ff66', size: 6, sizeAttenuation: false }));
    scene.add(pts); extras.push(pts);
  }
  const top = model.grapplePoints[0]!;
  const out: XZ = [c0[0] - top[0], c0[2] - top[2]];
  const ol = Math.hypot(out[0], out[1]) || 1; out[0] /= ol; out[1] /= ol;
  const side: XZ = [-out[1], out[0]];
  const at = (f: number, s: number, y: number): [number, number, number] => [top[0] + out[0] * f + side[0] * s, y, top[2] + out[1] * f + side[1] * s];
  const H = model.height;
  views = kind === 'fox' ? {
    hero: { pos: at(62, 14, 9), target: at(0, 0, H * 0.46), fov: 55 },
    street: { pos: at(34, -8, 1.7), target: at(0, 0, H * 0.42), fov: 80 },
    marquee: { pos: at(19, 5, 2.6), target: at(4, 0, 4.2), fov: 60 },
    sign: { pos: at(26, 10, 30), target: at(0, 0, 40), fov: 40 },
    aerial: { pos: at(70, 50, 90), target: at(-12, 0, 8), fov: 50 },
    far: { pos: at(260, 60, 30), target: at(0, 0, 22), fov: 40 },
  } : {
    hero: { pos: at(30, 10, 5), target: at(0, 0, H * 0.48), fov: 55 },
    street: { pos: at(22, -7, 1.7), target: at(0, 0, 7.5), fov: 75 },
    marquee: { pos: at(13, 4, 2.2), target: at(2, 0, 4.4), fov: 60 },
    sign: { pos: at(14, -22, 8), target: at(3, 0, 11.5), fov: 50 },
    side: { pos: at(10, 24, 12), target: at(3, 0, 10), fov: 50 },
    aerial: { pos: at(45, 35, 50), target: at(-8, 0, 5), fov: 50 },
    far: { pos: at(170, 40, 20), target: at(0, 0, 8), fov: 40 },
  };
  current = { update: (dt, t) => model.update(dt, t), dispose: () => model.dispose() };
  const st = params.low ? model.stats.low : model.stats.high;
  info.textContent = `${model.id} ${params.q}${params.low ? ' (far LOD)' : ''}: ${st.triangles} tris, ${st.drawCalls} draws, ${model.solids.length} solids, ${model.grapplePoints.length} grapple pts\nfootprint: ${found ? found.id : 'fallback (no zone data)'}`;
}

function applyView(): void {
  const names = Object.keys(views);
  if (!views[params.view]) params.view = names[0]!;
  const v = views[params.view]!;
  camera.fov = v.fov ?? 60; camera.updateProjectionMatrix();
  camera.position.set(...v.pos); controls.target.set(...v.target); controls.update();
  const vs = sel('view');
  vs.innerHTML = names.map((n) => `<option${n === params.view ? ' selected' : ''}>${n}</option>`).join('');
}

let buildMs = 0;
function rebuild(): void {
  clearScene();
  const t0 = performance.now();
  if (params.m === 'lab') buildLab(); else buildTheater(params.m);
  buildMs = Math.round(performance.now() - t0);
  applyView();
  sel('model').value = params.m; sel('quality').value = params.q;
  chk('night').checked = params.night; chk('low').checked = params.low; chk('solids').checked = params.solids;
}

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
sel('model').onchange = () => { params.m = sel('model').value as ModelId; params.view = ''; rebuild(); };
sel('quality').onchange = () => { params.q = sel('quality').value as QualityPreset; rebuild(); };
sel('view').onchange = () => { params.view = sel('view').value; applyView(); };
for (const k of ['night', 'low', 'solids'] as const) chk(k).onchange = () => { params[k] = chk(k).checked; rebuild(); };

const errors: string[] = [];
window.addEventListener('error', (e) => errors.push(String(e.message)));
let fixedTime: number | null = url.has('t') ? Number(url.get('t')) : null;
const clock = new THREE.Clock();
let time = 0;
function frame(): void {
  const dt = Math.min(clock.getDelta(), 0.1);
  time += dt;
  current?.update(dt, fixedTime ?? time);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

const ready = (async (): Promise<void> => {
  try {
    const res = await fetch('../world/ucla.json');
    if (res.ok) zone = (await res.json()) as Zone;
  } catch { zone = null; }
  resize(); rebuild(); frame();
})();

(window as unknown as { __rooms: unknown }).__rooms = {
  ready, errors,
  set(p: Partial<Params> & { t?: number }): void {
    const before = `${params.m}|${params.q}|${params.night}|${params.low}|${params.solids}`;
    if (p.t !== undefined) fixedTime = p.t;
    Object.assign(params, p);
    if (before !== `${params.m}|${params.q}|${params.night}|${params.low}|${params.solids}`) rebuild(); else applyView();
  },
  info: () => info.textContent,
  /** Measured cost of the last rendered frame (whole harness scene incl. context) + last rebuild time in ms. */
  stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, buildMs }),
};
