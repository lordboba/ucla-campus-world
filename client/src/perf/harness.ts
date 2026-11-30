// Standalone benchmark harness for the perf module (client/harness/perf.html).
// Synthetic heavy scene: 1500 merged boxes in 36 chunks (built through the WorkerPool), 300 instanced trees,
// emissive signs + lamps with point lights, a shadow-casting sun. Full post chain per preset, quality panel,
// perf overlay, and a test handle:
//   window.__perf.ready            Promise resolved when all chunks are in the scene
//   window.__perf.report()         PerfReport
//   window.__perf.measure(ms)      clears the frame history, waits, returns the report
//   window.__perf.setPreset(p)     switch preset (URL per-feature overrides stay applied)
//   window.__perf.status()         { post, pool, settings, detection }
// URL: ?q=phone|laptop|desktop, per-feature overrides (?shadows=0&post=0&res=1 ...), ?perf=0 hides the overlay,
//      ?failpass=bloom injects a failing pass (fallback test), ?noworker=1 forces the main-thread pool,
//      ?orbit=0 freezes the camera.

import * as THREE from 'three';
import { harnessHandlers, type BoxChunkRequest, type BoxChunkResult } from './harness.jobs.ts';
import {
  PRESET_LABELS, PerfSystem, WorkerPool, applyOverrides, createQualityPanel, isQualityPreset, presetSettings, readNavigator, readRendererCaps,
  resolveQuality, safeLocalStorage, saveSettings, webWorkerEndpoint, workersAvailable, detectPreset,
  type PerfReport, type PostPassId, type QualityPreset, type QualitySettings,
} from './index.ts';

const query = new URLSearchParams(location.search);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const toastEl = document.getElementById('toast') as HTMLElement;
const storage = query.has('nostore') ? null : safeLocalStorage();

function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.style.display = 'block';
  window.setTimeout(() => { toastEl.style.display = 'none'; }, 6000);
}

// --- renderer + quality -------------------------------------------------------------------------
const early = resolveQuality({ search: query, storage, nav: readNavigator() });
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !early.settings.post && early.settings.msaa > 0, powerPreference: 'high-performance' });
const caps = readRendererCaps(renderer);
const detection = detectPreset(readNavigator(), caps);
const resolved = resolveQuality({ search: query, storage, nav: readNavigator(), caps });
let settings: QualitySettings = resolved.settings;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.5, 2000);
const sky = new THREE.Color(0x9cc4e8);
scene.background = sky;
scene.fog = new THREE.Fog(sky, 100, 1000);

// --- scene content ------------------------------------------------------------------------------
const WORLD = 420, CHUNKS = 6, BOXES_PER_CHUNK = 42; // 36 chunks x 42 = 1512 boxes
const disposables: { dispose(): void }[] = [];

const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a5346, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
sun.position.set(-160, 220, 120);
sun.shadow.camera.left = -260; sun.shadow.camera.right = 260; sun.shadow.camera.top = 260; sun.shadow.camera.bottom = -260;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 700;
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);

const groundGeo = new THREE.PlaneGeometry(WORLD * 2.4, WORLD * 2.4).rotateX(-Math.PI / 2);
const groundMat = new THREE.MeshStandardMaterial({ color: 0x6f8f58, roughness: 1 });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.receiveShadow = true;
scene.add(ground);
disposables.push(groundGeo, groundMat);

const buildingMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
disposables.push(buildingMat);

// 300 instanced trees: trunk + crown, two draw calls
const TREES = 300;
const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3, 6).translate(0, 1.5, 0);
const crownGeo = new THREE.IcosahedronGeometry(2.2, 1).translate(0, 4.6, 0);
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 1 });
const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }); // tint comes from the instance colour
const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, TREES);
const crowns = new THREE.InstancedMesh(crownGeo, crownMat, TREES);
disposables.push(trunkGeo, crownGeo, trunkMat, crownMat, trunks, crowns);
{
  let seed = 99;
  const rand = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  for (let i = 0; i < TREES; i++) {
    // trees line the "streets" between chunks
    const along = (rand() - 0.5) * WORLD, lane = (Math.floor(rand() * (CHUNKS + 1)) - CHUNKS / 2) * (WORLD / CHUNKS) + (rand() - 0.5) * 3;
    if (i % 2) p.set(along, 0, lane); else p.set(lane, 0, along);
    const k = 0.7 + rand() * 0.9;
    s.set(k, k * (0.9 + rand() * 0.4), k);
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    m.compose(p, q, s);
    trunks.setMatrixAt(i, m); crowns.setMatrixAt(i, m);
    crowns.setColorAt(i, tint.setHSL(0.27 + rand() * 0.08, 0.5, 0.2 + rand() * 0.1));
  }
  trunks.castShadow = crowns.castShadow = true;
  crowns.receiveShadow = true;
  scene.add(trunks, crowns);
}

// emissive signs (bloom sources) + lamps with point lights
const signGeo = new THREE.BoxGeometry(6, 1.6, 0.3);
const lampGeo = new THREE.SphereGeometry(0.45, 12, 8);
disposables.push(signGeo, lampGeo);
const SIGN_COLORS = [0x2d8cff, 0xffc533, 0xff5a4d, 0x4dffa6];
for (let i = 0; i < 16; i++) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: SIGN_COLORS[i % 4], emissiveIntensity: 2.2 });
  disposables.push(mat);
  const sign = new THREE.Mesh(signGeo, mat);
  const a = (i / 16) * Math.PI * 2;
  sign.position.set(Math.cos(a) * (40 + (i % 3) * 30), 9 + (i % 4) * 2, Math.sin(a) * (40 + (i % 3) * 30));
  sign.rotation.y = -a + Math.PI / 2;
  scene.add(sign);
}
const MAX_LAMPS = 8;
const lampMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffd9a0, emissiveIntensity: 4 });
disposables.push(lampMat);
const lamps: THREE.PointLight[] = [];
for (let i = 0; i < MAX_LAMPS; i++) {
  const a = (i / MAX_LAMPS) * Math.PI * 2 + 0.3;
  const light = new THREE.PointLight(0xffd9a0, 260, 45, 2);
  light.position.set(Math.cos(a) * 55, 6, Math.sin(a) * 55);
  const bulb = new THREE.Mesh(lampGeo, lampMat);
  light.add(bulb);
  lamps.push(light);
  scene.add(light);
}

// --- chunks through the worker pool -------------------------------------------------------------
const useWorkers = workersAvailable() && !query.has('noworker');
const pool = new WorkerPool({
  size: 2,
  createEndpoint: useWorkers ? () => webWorkerEndpoint(new Worker(new URL('./harness.worker.ts', import.meta.url), { type: 'module' })) : null,
  handlers: harnessHandlers,
});
const chunkMeshes: THREE.Mesh[] = [];
const chunkJobs: Promise<void>[] = [];
const chunkSize = WORLD / CHUNKS;
for (let cz = 0; cz < CHUNKS; cz++) {
  for (let cx = 0; cx < CHUNKS; cx++) {
    const x0 = -WORLD / 2 + cx * chunkSize, z0 = -WORLD / 2 + cz * chunkSize;
    const req: BoxChunkRequest = { cx: x0 + 4, cz: z0 + 4, size: chunkSize - 8, count: BOXES_PER_CHUNK, seed: 1000 + cz * CHUNKS + cx };
    // nearest chunks first
    const job = pool.run<BoxChunkResult>('boxChunk', req, { priority: -Math.hypot(x0 + chunkSize / 2, z0 + chunkSize / 2) });
    chunkJobs.push(job.promise.then((r) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(r.positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(r.normals, 3));
      g.setAttribute('color', new THREE.BufferAttribute(r.colors, 3));
      g.setIndex(new THREE.BufferAttribute(r.indices, 1));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, buildingMat);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      chunkMeshes.push(mesh);
      disposables.push(g);
    }));
  }
}

// --- perf system --------------------------------------------------------------------------------
const failpass = query.get('failpass');
const perf = new PerfSystem(renderer, {
  settings,
  overlay: query.get('perf') !== '0',
  onPixelRatio: () => resize(), // same wiring as the game (must not fire before `perf` is assigned)
  post: { debugFailPasses: failpass ? (failpass.split(',') as PostPassId[]) : undefined, onPassFailed: (id, chain) => toast(`post pass "${id}" failed${chain ? ' — post-processing disabled' : ' — disabled'}`) },
  onSuggestDowngrade: (cur, lower) => toast(lower ? `Performance is low on ${PRESET_LABELS[cur]} — try ${PRESET_LABELS[lower]}` : 'Performance is low even on the lowest preset'),
});
perf.setScene(scene, camera);

function applySceneSettings(s: QualitySettings): void {
  sun.castShadow = s.shadows > 0;
  if (sun.shadow.mapSize.x !== s.shadowMapSize) {
    sun.shadow.mapSize.set(s.shadowMapSize, s.shadowMapSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  camera.far = s.drawDistance;
  camera.updateProjectionMatrix();
  (scene.fog as THREE.Fog).near = s.fogStart;
  (scene.fog as THREE.Fog).far = s.drawDistance;
  const lights = Math.min(MAX_LAMPS, s.maxDynamicLights);
  for (let i = 0; i < MAX_LAMPS; i++) lamps[i].visible = i < lights;
  trunks.count = crowns.count = Math.max(1, Math.round(TREES * s.propDensity));
}

function setSettings(s: QualitySettings): void {
  settings = s;
  perf.setSettings(s);
  applySceneSettings(s);
}
applySceneSettings(settings);

const panel = createQualityPanel(settings, (s) => { setSettings(s); saveSettings(storage, s); }); // persisted like the game would (?nostore disables)
document.getElementById('panel')!.appendChild(panel.element);
if (query.get('panel') === '0') panel.element.style.display = 'none';

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  perf.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// --- loop ---------------------------------------------------------------------------------------
const orbit = query.get('orbit') !== '0';
let last = performance.now();
let angle = 0.6;
let raf = 0;
function frame(now: number): void {
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (orbit) angle += dt * 0.08;
  camera.position.set(Math.cos(angle) * 150, 52, Math.sin(angle) * 150);
  camera.lookAt(0, 8, 0);
  perf.render(dt);
}
raf = requestAnimationFrame(frame);

// --- test handle --------------------------------------------------------------------------------
interface PerfHarnessHandle {
  ready: Promise<void>;
  report(): PerfReport;
  measure(ms: number): Promise<PerfReport>;
  setPreset(p: QualityPreset): QualitySettings;
  status(): unknown;
  dispose(): void;
  system: PerfSystem;
}
const handle: PerfHarnessHandle = {
  ready: Promise.all(chunkJobs).then(() => undefined),
  report: () => perf.getReport(),
  measure: (ms) => new Promise((resolve) => {
    perf.monitor.stats.clear();
    window.setTimeout(() => resolve(perf.getReport()), ms);
  }),
  setPreset(p) {
    if (!isQualityPreset(p)) throw new Error(`unknown preset ${String(p)}`);
    const s = applyOverrides(presetSettings(p), query);
    setSettings(s);
    panel.setSettings(s);
    return s;
  },
  status: () => ({ post: perf.getPostStatus(), pool: pool.stats, settings, detection, caps, source: resolved.source, chunks: chunkMeshes.length, pixelRatio: perf.pixelRatio }),
  dispose() {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
    pool.dispose();
    panel.dispose();
    perf.dispose();
    for (const d of disposables) d.dispose();
    sun.shadow.map?.dispose();
    renderer.dispose();
  },
  system: perf,
};
(window as unknown as { __perf: PerfHarnessHandle }).__perf = handle;
