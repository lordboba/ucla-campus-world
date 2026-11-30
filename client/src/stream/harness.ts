// Standalone dev harness for the stream module: the REAL ucla zone streamed around a fly camera.
//   /harness/stream.html?preset=phone|laptop|desktop   quality preset (default laptop)
//     &tour=1[&secs=40]   fly the scripted path across campus while recording frame statistics
//     &view=<name>        start at a named view (overview, royce, powell, hill, village, lodedge)
//     &workers=0          build geometry on the main thread (budgeted) instead of in workers
//     &fade=0             hard LOD swaps        &impostor=crossed   crossed tree cards
//     &hud=0              hide the text overlay  &lod=a,b,c         override the building LOD distances (m)
//     &trees=<m>          override the tree impostor distance   &wind=<0..1>   &atlas=1 show the impostor atlas
// Controls: drag = look, WASD / arrows = move, Q / E = down / up, shift = fast.
// Test handle: window.__stream { ready, report(), goto(view | pose), tourAt(t), settled(), stats(), views }
import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Zone } from '../../../shared/types.ts';
import { CampusMaterials } from '../materials/index.ts';
import { presetSettings } from '../perf/settings.ts';
import { DRAPE_MATERIAL_PARAMS, TerrainMesh, drapePolyline, loadTerrain, mergeMeshData, meshDataToGeometry } from '../terrain/index.ts';
import { ChunkManager, MainThreadGeometrySource, TreeSystem, buildingPrisms, scatterTrees, treeScatterPreset } from './index.ts';

const q = new URLSearchParams(location.search);
const presetArg = q.get('preset');
const preset: QualityPreset = presetArg === 'phone' || presetArg === 'desktop' ? presetArg : 'laptop';
const settings = presetSettings(preset);
const lodArg = (q.get('lod') ?? '').split(',').map(Number);
if (lodArg.length === 3 && lodArg.every((v) => Number.isFinite(v))) settings.buildingLodDistances = [lodArg[0], lodArg[1], lodArg[2]];
const hud = document.getElementById('hud') as HTMLElement;
if (q.get('hud') === '0') hud.style.display = 'none';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: q.get('aa') !== '0', powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const SKY = new THREE.Color(0.52, 0.7, 0.93);
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, settings.fogStart, settings.drawDistance);
const camera = new THREE.PerspectiveCamera(60, 1, 0.5, settings.drawDistance * 1.05);
const sun = new THREE.DirectionalLight(0xfff2dc, 3);
sun.position.set(-0.45, 0.8, 0.4);
scene.add(sun, new THREE.HemisphereLight(0xbfd8ff, 0x6b6456, 1.1));

interface Pose { x: number; y: number; z: number; yaw: number; pitch: number; }
/** yaw: three.js rotation.y, 0 faces north (-z); pitch: radians, negative looks down. */
const VIEWS: Record<string, Pose> = {
  overview: { x: -120, y: 620, z: 520, yaw: 0.12, pitch: -0.95 },
  royce: { x: 120, y: 24, z: -128, yaw: -0.55, pitch: -0.02 },
  powell: { x: 118, y: 24, z: -150, yaw: -2.6, pitch: 0.03 },
  hill: { x: -470, y: 22, z: 60, yaw: 1.05, pitch: 0.04 },
  village: { x: 60, y: 30, z: 760, yaw: 0.2, pitch: -0.1 },
  lodedge: { x: -60, y: 75, z: 80, yaw: -0.9, pitch: -0.22 },
};
/** Scripted tour: [time fraction, pose]. Catmull-Rom through positions, eased yaw / pitch. */
const TOUR: Pose[] = [
  { x: -150, y: 420, z: 700, yaw: 0.1, pitch: -0.75 },
  { x: 40, y: 120, z: 330, yaw: -0.2, pitch: -0.35 },
  { x: 110, y: 30, z: 60, yaw: -0.1, pitch: -0.05 },
  { x: 125, y: 22, z: -135, yaw: -0.6, pitch: 0.0 },
  { x: 60, y: 26, z: -220, yaw: 1.2, pitch: -0.02 },
  { x: -180, y: 34, z: -120, yaw: 1.5, pitch: -0.05 },
  { x: -430, y: 30, z: 40, yaw: 1.3, pitch: 0.0 },
  { x: -640, y: 60, z: 160, yaw: -1.9, pitch: -0.2 },
  { x: -420, y: 160, z: 480, yaw: -2.6, pitch: -0.4 },
  { x: 60, y: 60, z: 820, yaw: -3.0, pitch: -0.15 },
  { x: 260, y: 180, z: 420, yaw: -5.6, pitch: -0.45 },
  { x: -150, y: 420, z: 700, yaw: -6.18, pitch: -0.75 },
];

const pose: Pose = { ...(VIEWS[q.get('view') ?? ''] ?? VIEWS.lodedge) };
function applyPose(): void {
  camera.position.set(pose.x, pose.y, pose.z);
  camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
}
function tourPose(t: number, out: Pose): Pose {
  const n = TOUR.length - 1;
  const f = Math.min(0.99999, Math.max(0, t)) * n;
  const i = Math.floor(f), u = f - i;
  const p0 = TOUR[Math.max(0, i - 1)], p1 = TOUR[i], p2 = TOUR[i + 1], p3 = TOUR[Math.min(n, i + 2)];
  const cr = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);
  const s = u * u * (3 - 2 * u);
  out.x = cr(p0.x, p1.x, p2.x, p3.x); out.y = cr(p0.y, p1.y, p2.y, p3.y); out.z = cr(p0.z, p1.z, p2.z, p3.z);
  out.yaw = p1.yaw + (p2.yaw - p1.yaw) * s; out.pitch = p1.pitch + (p2.pitch - p1.pitch) * s;
  return out;
}

// ---- fly controls
const keys = new Set<string>();
addEventListener('keydown', (e) => keys.add(e.code));
addEventListener('keyup', (e) => keys.delete(e.code));
let dragging = false;
canvas.addEventListener('pointerdown', () => { dragging = true; });
addEventListener('pointerup', () => { dragging = false; });
addEventListener('pointermove', (e) => { if (dragging) { pose.yaw -= e.movementX * 0.004; pose.pitch = Math.max(-1.5, Math.min(1.5, pose.pitch - e.movementY * 0.004)); } });
function fly(dt: number): void {
  const v = (keys.has('ShiftLeft') ? 160 : 40) * dt;
  const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  pose.x += (-Math.sin(pose.yaw) * f + Math.cos(pose.yaw) * r) * v;
  pose.z += (-Math.cos(pose.yaw) * f - Math.sin(pose.yaw) * r) * v;
  pose.y += ((keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0)) * v;
}

function resize(): void {
  const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

function glRendererName(): string {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}

interface FrameRec { ms: number[]; update: number[]; calls: number[]; tris: number[]; }
const rec: FrameRec = { ms: [], update: [], calls: [], tris: [] };
let recording = false;

interface StreamHandle {
  ready: Promise<void>;
  report(): unknown;
  goto(view: string | Partial<Pose>): void;
  tourAt(t: number): void;
  settled(): boolean;
  stats(): unknown;
  views: string[];
  tourDone: boolean;
}

async function main(): Promise<void> {
  resize();
  const mats = await CampusMaterials.createAsync({ preset, maxAnisotropy: Math.min(4, renderer.capabilities.getMaxAnisotropy()) }, (f) => { hud.textContent = `atlas ${(f * 100).toFixed(0)} %`; });
  mats.env.update({ night: 0, wetness: 0, sunDir: sun.position.clone().normalize(), skyZenith: new THREE.Color(0.2, 0.4, 0.8), skyHorizon: SKY });
  const zone = await (await fetch('/world/ucla.json')).json() as Zone;
  const terrain = await loadTerrain('ucla', '/', { flatBounds: zone.bounds });

  const ground = new TerrainMesh(terrain.heightfield, { quality: preset, material: new THREE.MeshLambertMaterial({ vertexColors: true, color: 0x7f9a5e }) });
  scene.add(ground.group);
  // roads + paths as plain draped ribbons: context for checking that trees keep off them
  const ribbons = (lines: Zone['roads'], color: number, offset: number): THREE.Mesh => {
    const data = mergeMeshData(lines.map((l) => drapePolyline(l.points, l.width, terrain.heightfield, 4)));
    const mesh = new THREE.Mesh(meshDataToGeometry(data), new THREE.MeshLambertMaterial({ color, ...DRAPE_MATERIAL_PARAMS, polygonOffsetFactor: -offset * 40, polygonOffsetUnits: -offset * 40 }));
    mesh.matrixAutoUpdate = false;
    return mesh;
  };
  scene.add(ribbons(zone.paths, 0xb9ad98, 0.06), ribbons(zone.roads, 0x4a4d52, 0.08));

  const exclude = (q.get('exclude') ?? '').split(',').filter(Boolean);
  const buildings = new ChunkManager({
    zone, buildingGround: terrain.buildingGround, groundAt: q.get('doors') === 'floor' ? undefined : terrain.groundAt, materials: mats, preset, lodDistances: settings.buildingLodDistances, exclude,
    source: q.get('workers') === '0' ? new MainThreadGeometrySource() : undefined,
    fadeMs: q.get('fade') === '0' ? 0 : q.get('fade') ? Number(q.get('fade')) : undefined,
  });
  scene.add(buildings.group);

  const treeSet = scatterTrees(zone, { ...treeScatterPreset(preset), groundAt: terrain.groundAt });
  const trees = new TreeSystem({
    renderer, trees: treeSet, preset, impostorDistance: Number(q.get('trees')) || settings.treeImpostorDistance, drawDistance: settings.drawDistance,
    impostor: q.get('impostor') === 'crossed' ? 'crossed' : 'billboard',
  });
  scene.add(trees.group);
  if (q.get('wind')) trees.wind.strength = Number(q.get('wind'));
  const prisms = buildingPrisms(zone, terrain.buildingGround);

  if (q.get('atlas') === '1') { // debug: show the impostor atlas on a screen-space quad
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.8), new THREE.MeshBasicMaterial({ map: trees.atlas.texture, transparent: true, depthTest: false }));
    m.position.set(0, 0, -1.2); m.renderOrder = 999;
    camera.add(m); scene.add(camera);
  }

  const tour = q.get('tour') === '1';
  const tourSecs = Number(q.get('secs')) || 40;
  let tourT = 0;
  let last = performance.now();
  let hudTimer = 0;
  const handle = (window as unknown as { __stream: StreamHandle }).__stream;

  const frame = (now: number): void => {
    const ms = now - last;
    last = now;
    const dt = Math.min(0.1, ms / 1000);
    if (tour && !handle.tourDone) {
      tourT += dt / tourSecs;
      if (tourT >= 1) { tourT = 1; handle.tourDone = true; recording = false; }
      tourPose(tourT, pose);
    } else fly(dt);
    applyPose();
    ground.update(camera.position);
    const u0 = performance.now();
    buildings.update(camera, dt);
    trees.update(camera, dt);
    const updateMs = performance.now() - u0;
    renderer.info.reset();
    renderer.render(scene, camera);
    if (recording) { rec.ms.push(ms); rec.update.push(updateMs); rec.calls.push(renderer.info.render.calls); rec.tris.push(renderer.info.render.triangles); }
    hudTimer += ms;
    if (hudTimer > 250 && hud.style.display !== 'none') {
      hudTimer = 0;
      const s = buildings.stats(), t = trees.stats();
      hud.textContent = `${preset}  ${ms.toFixed(1)} ms  calls ${renderer.info.render.calls}  tris ${renderer.info.render.triangles}\n`
        + `chunks L0 ${s.shown[0]} L1 ${s.shown[1]} L2 ${s.shown[2]} / ${s.chunks}  loaded tris ${s.triangles.join(' / ')}\n`
        + `builds ${s.builds} pending ${s.pendingBuilds} queued ${s.queuedJobs} fading ${s.fading}  ${s.mode}  spent<=${s.maxSpentMs.toFixed(2)}/${s.budgetMs} ms\n`
        + `trees ${t.trees}  near chunks ${t.nearChunks} (${t.meshTriangles} tris)  card chunks ${t.farChunks} (${t.cardTriangles} tris)\n`
        + `pos ${pose.x.toFixed(0)}, ${pose.y.toFixed(0)}, ${pose.z.toFixed(0)}  yaw ${pose.yaw.toFixed(2)} pitch ${pose.pitch.toFixed(2)}${tour ? `  tour ${(tourT * 100).toFixed(0)} %` : ''}`;
    }
    requestAnimationFrame(frame);
  };

  const pct = (a: number[], p: number): number => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
  const mean = (a: number[]): number => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  handle.report = () => ({
    preset, renderer: glRendererName(),
    frames: rec.ms.length,
    frameMs: { mean: +mean(rec.ms).toFixed(2), p50: +pct(rec.ms, 0.5).toFixed(2), p95: +pct(rec.ms, 0.95).toFixed(2), max: +pct(rec.ms, 1).toFixed(2) },
    /** CPU time of ChunkManager.update + TreeSystem.update per frame (uploads / swaps included). */
    streamUpdateMs: { mean: +mean(rec.update).toFixed(3), p95: +pct(rec.update, 0.95).toFixed(3), max: +pct(rec.update, 1).toFixed(3) },
    drawCalls: { mean: Math.round(mean(rec.calls)), max: pct(rec.calls, 1) },
    triangles: { mean: Math.round(mean(rec.tris)), max: pct(rec.tris, 1) },
    buildings: buildings.stats(), trees: trees.stats(), prisms: prisms.length,
    lodDistances: settings.buildingLodDistances, treeImpostorDistance: settings.treeImpostorDistance,
  });
  handle.goto = (view) => { Object.assign(pose, typeof view === 'string' ? VIEWS[view] : view); applyPose(); };
  handle.tourAt = (t) => { tourPose(t, pose); applyPose(); };
  handle.settled = () => buildings.settled;
  handle.stats = () => ({ buildings: buildings.stats(), trees: trees.stats(), calls: renderer.info.render.calls, triangles: renderer.info.render.triangles });
  if (tour) { tourPose(0, pose); recording = true; }
  applyPose();
  requestAnimationFrame(frame);
}

const h: StreamHandle = {
  ready: Promise.resolve(), report: () => null, goto: () => undefined, tourAt: () => undefined, settled: () => false, stats: () => null,
  views: Object.keys(VIEWS), tourDone: false,
};
(window as unknown as { __stream: StreamHandle }).__stream = h;
h.ready = main().catch((err) => { hud.style.display = 'block'; hud.textContent = `ERROR ${String(err)}`; console.error(err); throw err; });
