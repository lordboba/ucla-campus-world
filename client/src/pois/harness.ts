// Standalone dev harness for the POI layer: real pois.json for zone 'ucla' over the real terrain (or ?flat=1),
// building footprints as grey boxes, fly camera, view presets (?q=), quality preset (?preset=), kind filter (?kinds=).
// Open /harness/pois.html. window.__pois.stats() reports POI-only draw calls / triangles for the current view.
import * as THREE from 'three';
import type { PoiFile, TerrainMeta, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { decodeTerrain, type Heightfield } from '../../../shared/terrain.ts';
import { DEFAULT_EXCLUDE, PoiLayer, type PoiLayerStats } from './index.ts';
import { pointInRing } from './util.ts';

interface View { pos: [number, number, number]; look: [number, number, number]; night?: number }
// pos.y / look.y are heights ABOVE the ground at that point
const VIEWS: Record<string, View> = {
  plaza: { pos: [-52, 13, 111], look: [-75, 0, 150] },
  quad: { pos: [152, 13, 14], look: [175, 0, -25] },
  field: { pos: [-134, 70, -85], look: [-134, 0, -185] },
  courts: { pos: [-335, 42, 172], look: [-395, 0, 105] },
  pool: { pos: [-650, 30, -308], look: [-691, 0, -348] },
  bridge: { pos: [150, 9, -248], look: [118, 1, -279] },
  footbridge: { pos: [-565, 22, -800], look: [-612, 6, -848] },
  stairs: { pos: [52, 9, -156], look: [88, 4, -177] },
  night: { pos: [-52, 13, 111], look: [-75, 0, 150], night: 1 },
  overview: { pos: [-100, 420, 520], look: [-100, 0, 0] },
  // ?showroom=1: one of every prop type lined up on the soccer pitch
  showroom: { pos: [-134, 9, -180], look: [-134, 2, -212] },
  showroomF: { pos: [-117, 5, -224], look: [-108, 4, -212] },
  showroomG: { pos: [-118, 4, -190], look: [-111, 4, -200] },
  showroomA: { pos: [-152, 3.2, -203], look: [-150, 1.5, -215] },
  showroomB: { pos: [-134, 3.2, -203], look: [-134, 1.5, -215] },
  showroomC: { pos: [-116, 3.2, -203], look: [-118, 1.5, -215] },
  showroomD: { pos: [-152, 3.5, -211], look: [-149, 1.2, -200] },
  showroomE: { pos: [-126, 3.5, -211], look: [-125, 1.2, -200] },
};

/** One synthetic POI per prop type (model review). Two rows on the flat soccer pitch. */
function showroomPois(): PoiFile['pois'] {
  const row1: [string, string?, Record<string, string>?][] = [['street_lamp'], ['bench'], ['bollard'], ['bicycle_parking', undefined, { capacity: '20' }],
    ['fire_hydrant'], ['picnic_table'], ['outdoor_seating'], ['vending_machine'], ['drinking_water'], ['post_box'], ['emergency_phone'],
    ['waste_basket'], ['recycling'], ['flagpole'], ['clock']];
  const row2: [string, string?, Record<string, string>?][] = [['information', 'board'], ['information', 'guidepost'], ['bicycle_rental'], ['bicycle_repair'],
    ['memorial', 'stone'], ['memorial', 'plaque'], ['atm'], ['parking_entrance'], ['fountain'], ['artwork'], ['garden'], ['playground'], ['toilets'], ['gate'], ['mast']];
  const out: PoiFile['pois'] = [];
  const add = (row: typeof row1, z: number): void => row.forEach(([kind, sub, tags], i) => {
    const p: PoiFile['pois'][number] = { id: `synthetic/show-${kind}-${sub ?? i}`, kind: kind as PoiFile['pois'][number]['kind'], zone: 'ucla', pos: [-160 + i * 3.6, z] };
    if (sub) p.sub = sub;
    if (tags) p.tags = tags;
    out.push(p);
  });
  add(row1, -215);
  add(row2, -200);
  return out;
}

const params = new URLSearchParams(location.search);
const SHOWROOM = params.get('showroom') === '1';
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: params.get('aa') !== '0' });
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc4e8);
scene.fog = new THREE.Fog(0x9fc4e8, 500, 1800);
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 3000);
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
sun.position.set(-0.5, 1, 0.35);
const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x6b6250, 1.3);
scene.add(sun, hemi);
const context = new THREE.Group();     // ground + buildings + paths (not part of the module)
scene.add(context);

let layer: PoiLayer | null = null;
let quality = (params.get('preset') as QualityPreset) || 'laptop';
let kinds: Set<string> | null = params.get('kinds') ? new Set(params.get('kinds')!.split(',')) : null;
let night = Number(params.get('night') ?? 0);
let file: PoiFile, zone: Zone, hf: Heightfield | null = null;
// The layer must be seated on the SAME surface that is drawn: the harness ground is a coarser triangle mesh than the
// heightfield, so groundAt interpolates that mesh exactly (two triangles per cell), not the raw heightfield.
let gridY: Float32Array | null = null, gridNx = 0, gridNz = 0, gridStep = 4, gridX0 = 0, gridZ0 = 0;
const groundAt = (x: number, z: number): number => {
  if (!gridY) return hf ? hf.heightAt(x, z) : 0;
  let fx = (x - gridX0) / gridStep, fz = (z - gridZ0) / gridStep;
  fx = fx < 0 ? 0 : fx > gridNx - 1e-6 ? gridNx - 1e-6 : fx;
  fz = fz < 0 ? 0 : fz > gridNz - 1e-6 ? gridNz - 1e-6 : fz;
  const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz, i = iz * (gridNx + 1) + ix;
  const h00 = gridY[i], h10 = gridY[i + 1], h01 = gridY[i + gridNx + 1], h11 = gridY[i + gridNx + 2];
  return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
};

const AREA_COLORS: Record<string, number> = { grass: 0x6f9f58, forest: 0x4f7f46, pitch: 0x5fa052, parking: 0x8a8a88, plaza: 0xc9c1b0, water: 0x5f8fa8, sand: 0xd4c28e, track: 0xa5523f };

function buildContext(): void {
  const b = zone.bounds, step = Number(params.get('ground') ?? 4);
  const nx = Math.ceil((b.maxX - b.minX) / step), nz = Math.ceil((b.maxZ - b.minZ) / step);
  const ys = new Float32Array((nx + 1) * (nz + 1));
  for (let iz = 0; iz <= nz; iz++) for (let ix = 0; ix <= nx; ix++) ys[iz * (nx + 1) + ix] = hf ? hf.heightAt(b.minX + ix * step, b.minZ + iz * step) : 0;
  gridY = ys; gridNx = nx; gridNz = nz; gridStep = step; gridX0 = b.minX; gridZ0 = b.minZ;
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3), col = new Float32Array((nx + 1) * (nz + 1) * 3);
  const base = new THREE.Color(0xa9a391), c = new THREE.Color();
  // rasterise the zone areas onto the ground vertices
  const areas = zone.areas.map((a) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of a.ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    return { a, minX, maxX, minZ, maxZ };
  });
  const grid = new Map<number, typeof areas>();
  for (const e of areas) for (let gx = Math.floor(e.minX / 64); gx <= Math.floor(e.maxX / 64); gx++) for (let gz = Math.floor(e.minZ / 64); gz <= Math.floor(e.maxZ / 64); gz++) {
    const k = (gx + 512) * 1024 + gz + 512; const l = grid.get(k); if (l) l.push(e); else grid.set(k, [e]);
  }
  let i = 0;
  for (let iz = 0; iz <= nz; iz++) for (let ix = 0; ix <= nx; ix++) {
    const x = b.minX + ix * step, z = b.minZ + iz * step;
    pos[i] = x; pos[i + 1] = groundAt(x, z); pos[i + 2] = z;
    c.copy(base);
    const l = grid.get((Math.floor(x / 64) + 512) * 1024 + Math.floor(z / 64) + 512);
    if (l) for (const e of l) if (x >= e.minX && x <= e.maxX && z >= e.minZ && z <= e.maxZ && pointInRing(x, z, e.a.ring)) c.setHex(AREA_COLORS[e.a.kind] ?? 0xa9a391);
    col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
    i += 3;
  }
  const idx = new Uint32Array(nx * nz * 6);
  let k = 0;
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const a = iz * (nx + 1) + ix, d = a + nx + 1;
    idx[k++] = a; idx[k++] = d; idx[k++] = a + 1; idx[k++] = a + 1; idx[k++] = d; idx[k++] = d + 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  context.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true })));

  // paths + roads as lines just above the ground
  const lp: number[] = [], lc: number[] = [];
  const addLines = (lines: Zone['paths'], r: number, gg: number, bb: number): void => {
    for (const p of lines) for (let j = 1; j < p.points.length; j++) {
      const a = p.points[j - 1], d = p.points[j];
      lp.push(a[0], groundAt(a[0], a[1]) + 0.12, a[1], d[0], groundAt(d[0], d[1]) + 0.12, d[1]);
      lc.push(r, gg, bb, r, gg, bb);
    }
  };
  addLines(zone.paths, 0.93, 0.9, 0.82);
  addLines(zone.roads, 0.32, 0.33, 0.36);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  lg.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
  context.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true })));

  // buildings: grey boxes (extruded footprints)
  const bp: number[] = [];
  // Open-air venues are mapped as buildings (stadium bowls, the tennis centre): the real buildings layer models
  // them; here a solid box would bury the pitch markings, so skip any building containing an outdoor pitch POI.
  const pitches = file.pois.filter((p) => p.zone === 'ucla' && (p.kind === 'pitch' || p.kind === 'bleachers') && !p.buildingId);
  for (const bl of zone.buildings) {
    const ring = bl.footprint;
    if (ring.length < 3) continue;
    if (pitches.some((p) => pointInRing(p.pos[0], p.pos[1], ring))) continue;
    let lo = Infinity, hi = -Infinity;
    for (const p of ring) { const y = groundAt(p[0], p[1]); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    const y0 = lo - 1 + (bl.minHeight ?? 0), y1 = hi + bl.height;
    for (let j = 0, q = ring.length - 1; j < ring.length; q = j++) {
      const a = ring[q], d = ring[j];
      bp.push(a[0], y0, a[1], d[0], y1, d[1], d[0], y0, d[1], a[0], y0, a[1], a[0], y1, a[1], d[0], y1, d[1]);
    }
    const tris = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p[0], p[1])), []);
    for (const t of tris) for (const vi of [t[0], t[2], t[1]]) bp.push(ring[vi][0], y1, ring[vi][1]);
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
  bg.computeVertexNormals();
  context.add(new THREE.Mesh(bg, new THREE.MeshLambertMaterial({ color: 0xb4b6ba, side: THREE.DoubleSide })));
}

function rebuild(): void {
  if (layer) layer.dispose();
  const t0 = performance.now();
  const opts: ConstructorParameters<typeof PoiLayer>[1] = {
    zone: 'ucla', quality, exclude: DEFAULT_EXCLUDE, groundAt, paths: [...zone.paths, ...zone.roads], buildings: zone.buildings,
    signs: params.get('signs') !== '0',
  };
  if (kinds && kinds.size) opts.only = kinds;
  if (SHOWROOM) { opts.exclude = new Set(); opts.paths = [{ points: [[-170, -207.5], [-100, -207.5]] }]; opts.bakeThreshold = 0; }
  layer = new PoiLayer(SHOWROOM ? showroomPois() : file.pois, opts);
  layer.setNight(night);
  layer.setWind(0.8, 0.6, Number((document.getElementById('wind') as HTMLInputElement).value));
  scene.add(layer.group);
  buildMs = performance.now() - t0;
}
let buildMs = 0;

function applyNight(): void {
  const d = 1 - night;
  sun.intensity = 0.15 + 2.25 * d;
  hemi.intensity = 0.22 + 1.1 * d;
  const sky = new THREE.Color(0x9fc4e8).lerp(new THREE.Color(0x0a1220), night);
  (scene.background as THREE.Color).copy(sky);
  scene.fog!.color.copy(sky);
  if (layer) layer.setNight(night);
}

// ---- fly camera ----
let yaw = 0, pitch = -0.3;
const keys = new Set<string>();
function setView(name: string): void {
  let v = VIEWS[name] ?? VIEWS.overview;
  if (name === 'signs' && layer) {       // stand outside Kerckhoff Coffee House, facing its blade sign
    const e = layer.directory.search('Kerckhoff Coffee House')[0]?.entry, sp = e && layer.signSpecs.find((q) => q.id === e.id);
    if (e && sp) {
      const dx = sp.x - e.pos[0], dz = sp.z - e.pos[1], l = Math.hypot(dx, dz) || 1;
      v = { pos: [sp.x + (dx / l) * 9, 2.4, sp.z + (dz / l) * 9], look: [sp.x, 2.6, sp.z] };
    }
  }
  camera.position.set(v.pos[0], groundAt(v.pos[0], v.pos[2]) + v.pos[1], v.pos[2]);
  const ly = groundAt(v.look[0], v.look[2]) + v.look[1];
  const dx = v.look[0] - camera.position.x, dy = ly - camera.position.y, dz = v.look[2] - camera.position.z;
  yaw = Math.atan2(-dx, -dz);
  pitch = Math.atan2(dy, Math.hypot(dx, dz));
  if (v.night !== undefined) { night = v.night; (document.getElementById('night') as HTMLInputElement).value = String(night); applyNight(); }
}
addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
let dragging = false;
canvas.addEventListener('pointerdown', (e) => { dragging = true; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', () => { dragging = false; });
canvas.addEventListener('pointermove', (e) => { if (dragging) { yaw -= e.movementX * 0.004; pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.004)); } });
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
function fly(dt: number): void {
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  const sp = (keys.has('shift') ? 120 : 25) * dt;
  camera.getWorldDirection(fwd);
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  if (keys.has('w')) camera.position.addScaledVector(fwd, sp);
  if (keys.has('s')) camera.position.addScaledVector(fwd, -sp);
  if (keys.has('d')) camera.position.addScaledVector(right, sp);
  if (keys.has('a')) camera.position.addScaledVector(right, -sp);
  if (keys.has('e')) camera.position.y += sp;
  if (keys.has('q')) camera.position.y -= sp;
}

function resize(): void {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

interface HarnessStats { preset: QualityPreset; buildMs: number; poi: { calls: number; triangles: number }; full: { calls: number; triangles: number }; layer: PoiLayerStats }
function stats(): HarnessStats {
  camera.updateMatrixWorld();
  layer!.update(0, time, camera);
  context.visible = false;
  renderer.render(scene, camera);
  const poi = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  context.visible = true;
  renderer.render(scene, camera);
  const full = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  return { preset: quality, buildMs: Math.round(buildMs), poi, full, layer: layer!.stats() };
}

let time = 0, last = performance.now(), frames = 0, fpsT = 0, fps = 0;
const statsEl = document.getElementById('stats')!;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now; time += dt;
  fly(dt);
  camera.updateMatrixWorld();
  layer!.update(dt, time, camera);
  renderer.render(scene, camera);
  frames++; fpsT += dt;
  if (fpsT >= 1) {
    fps = frames / fpsT; frames = 0; fpsT = 0;
    const s = layer!.stats();
    statsEl.textContent = `${quality}  ${fps.toFixed(0)} fps  build ${buildMs.toFixed(0)} ms\nframe: ${renderer.info.render.calls} calls, ${renderer.info.render.triangles} tris (incl. context)\n`
      + `layer: ${s.visibleMeshes}/${s.meshes} meshes, ${s.visibleTriangles}/${s.triangles} tris\nsigns ${s.visibleSigns}/${s.signs}  solids ${s.solids}  corridors ${s.corridors}\n`
      + `cam ${camera.position.x.toFixed(0)}, ${camera.position.y.toFixed(0)}, ${camera.position.z.toFixed(0)}`;
  }
  requestAnimationFrame(frame);
}

declare global { interface Window { __pois: { ready: Promise<void>; stats: () => HarnessStats; layer: () => PoiLayer; setView: (n: string) => void; /** heights are metres above the ground at that x,z */ setCamera: (pos: [number, number, number], look: [number, number, number]) => void; setNight: (n: number) => void; setPreset: (q: QualityPreset) => void; errors: string[] } } }

const errors: string[] = [];
addEventListener('error', (e) => errors.push(String(e.message)));

const ready = (async (): Promise<void> => {
  const j = async <T>(u: string): Promise<T> => (await fetch(u)).json() as Promise<T>;
  [file, zone] = await Promise.all([j<PoiFile>('/world/pois.json'), j<Zone>('/world/ucla.json')]);
  if (params.get('flat') !== '1') {
    try {
      const t = await j<{ meta: TerrainMeta }>('/world/terrain-ucla.json');
      hf = decodeTerrain(t.meta, await (await fetch('/world/terrain-ucla.bin')).arrayBuffer());
    } catch (e) { console.warn('terrain not available, using flat ground', e); }
  }
  buildContext();
  rebuild();
  resize();

  const presetSel = document.getElementById('preset') as HTMLSelectElement;
  presetSel.value = quality;
  presetSel.onchange = () => { quality = presetSel.value as QualityPreset; rebuild(); };
  const viewSel = document.getElementById('view') as HTMLSelectElement;
  for (const n of Object.keys(VIEWS)) viewSel.add(new Option(n, n));
  viewSel.value = params.get('q') ?? 'plaza';
  viewSel.onchange = () => setView(viewSel.value);
  const nightEl = document.getElementById('night') as HTMLInputElement;
  nightEl.value = String(night);
  nightEl.oninput = () => { night = Number(nightEl.value); applyNight(); };
  const windEl = document.getElementById('wind') as HTMLInputElement;
  windEl.oninput = () => layer!.setWind(0.8, 0.6, Number(windEl.value));
  const kindSel = document.getElementById('kinds') as HTMLSelectElement;
  const counts = new Map<string, number>();
  for (const p of file.pois) if (p.zone === 'ucla') counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  for (const [k, n] of [...counts].sort((a, b) => b[1] - a[1])) { const o = new Option(`${k} (${n})`, k); o.selected = !!kinds?.has(k); kindSel.add(o); }
  document.getElementById('apply')!.onclick = () => { kinds = new Set([...kindSel.selectedOptions].map((o) => o.value)); rebuild(); };
  document.getElementById('clear')!.onclick = () => { kinds = null; for (const o of kindSel.options) o.selected = false; rebuild(); };

  applyNight();
  setView(params.get('q') ?? 'plaza');
  requestAnimationFrame(frame);
})();

window.__pois = {
  ready, stats, layer: () => layer!, errors,
  setView: (n) => { setView(n); },
  setCamera: (pos, look) => { VIEWS.custom = { pos, look }; setView('custom'); },
  setNight: (n) => { night = n; applyNight(); },
  setPreset: (q) => { quality = q; rebuild(); },
};
