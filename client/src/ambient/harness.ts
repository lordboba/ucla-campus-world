// Standalone dev harness for ambient life (client/harness/ambient.html). Not part of the game bundle.
// Real ucla.json paths/roads/buildings on a ground plane; the time and weather sliders are TEST-ONLY
// stand-ins for the real LA clock + server weather the game injects.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Poi, Polyline, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { AmbientLife, laClock, type AmbientState } from './index.ts';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => { const v = q.get(k); const n = v === null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : d; };
const preset = (['phone', 'laptop', 'desktop'].includes(q.get('preset') ?? '') ? q.get('preset') : 'laptop') as QualityPreset;
if (q.has('clean')) document.body.classList.add('clean');

const canvas = document.getElementById('c') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLDivElement, panel = document.getElementById('panel') as HTMLDivElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: preset !== 'phone' });
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 900);
const hemi = new THREE.HemisphereLight(0xdfeeff, 0x6b7355, 1.1), sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
sun.position.set(-0.5, 1, 0.35);
scene.add(hemi, sun);
scene.fog = new THREE.Fog(0xbcd3e6, 120, 620);

const hills = q.has('hills');
const groundAt = hills ? (x: number, z: number): number => Math.sin(x * 0.03) * 3 + Math.cos(z * 0.04) * 2.5 : (): number => 0;

// test-only state
const clock = laClock(Date.now());
const st = {
  hour: num('h', clock.hourLA), rain: num('rain', 0), wind: num('wind', 3), temp: num('temp', 18), month: num('month', clock.monthLA),
  weekend: q.has('weekend') ? q.get('weekend') === '1' : clock.isWeekend, warp: num('warp', 1),
  x: num('x', -120), z: num('z', 2), yaw: (num('yaw', 90) * Math.PI) / 180, pitch: (num('pitch', 18) * Math.PI) / 180, dist: num('dist', 7),
};
const state: AmbientState = { hourLA: st.hour, isWeekend: st.weekend, monthLA: st.month, quality: preset, weather: { condition: 'clear', precipMmH: 0, tempC: 18, windSpeedMs: 3, windDirDeg: 260 } };

function ribbons(lines: readonly Polyline[], y: number, widen: number, near: (p: XZ) => boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const l of lines) {
    const w = (l.width * widen) / 2;
    for (let i = 1; i < l.points.length; i++) {
      const a = l.points[i - 1], b = l.points[i];
      if (!near(a) && !near(b)) continue;
      let dx = b[0] - a[0], dz = b[1] - a[1]; const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
      const nx = -dz * w, nz = dx * w, ex = dx * w * 0.5, ez = dz * w * 0.5;
      const P = (x: number, z: number): void => { pos.push(x, groundAt(x, z) + y, z); };
      P(a[0] - nx - ex, a[1] - nz - ez); P(a[0] + nx - ex, a[1] + nz - ez); P(b[0] + nx + ex, b[1] + nz + ez);
      P(a[0] - nx - ex, a[1] - nz - ez); P(b[0] + nx + ex, b[1] + nz + ez); P(b[0] - nx + ex, b[1] - nz + ez);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

async function main(): Promise<void> {
  const zone = (await (await fetch('/world/ucla.json')).json()) as Zone;
  const pois = ((await (await fetch('/world/pois.json')).json()) as { pois: Poi[] }).pois.filter((p) => p.zone === 'ucla');
  let vents: XZ[] = [];
  try {
    const t = (await (await fetch('/world/tunnels.json')).json()) as { nodes: { accessKind?: string; surfacePos?: XZ }[] };
    vents = t.nodes.filter((n) => (n.accessKind === 'hatch' || n.accessKind === 'stair') && n.surfacePos).map((n) => n.surfacePos as XZ);
  } catch { /* optional */ }
  if (q.has('vent')) vents.push([st.x - 14, st.z - 5]);   // test-only vent next to the camera

  const R = 420, near = (p: XZ): boolean => Math.abs(p[0] - st.x) < R && Math.abs(p[1] - st.z) < R;
  // ground
  const gg = new THREE.PlaneGeometry(1800, 2200, hills ? 200 : 1, hills ? 240 : 1).rotateX(-Math.PI / 2);
  if (hills) { const p = gg.getAttribute('position'); for (let i = 0; i < p.count; i++) p.setY(i, groundAt(p.getX(i), p.getZ(i))); gg.computeVertexNormals(); }
  const ground = new THREE.Mesh(gg, new THREE.MeshLambertMaterial({ color: 0x8aa06a }));
  ground.position.y = -0.02;
  scene.add(ground);
  scene.add(new THREE.Mesh(ribbons(zone.roads, 0.02, 1, near), new THREE.MeshLambertMaterial({ color: 0x5c6066 })));
  scene.add(new THREE.Mesh(ribbons(zone.paths, 0.04, 1.6, near), new THREE.MeshLambertMaterial({ color: 0xd8cdb4 })));
  // grass areas
  const lawns: THREE.BufferGeometry[] = [];
  for (const a of zone.areas) {
    if (a.kind !== 'grass' || !near(a.ring[0])) continue;
    const s = new THREE.Shape(a.ring.map((p) => new THREE.Vector2(p[0], -p[1])));
    lawns.push(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2));
  }
  if (lawns.length) { const m = new THREE.Mesh(mergeGeometries(lawns), new THREE.MeshLambertMaterial({ color: 0x6f9a4f })); m.position.y = 0.01; scene.add(m); }
  // building boxes (extruded footprints)
  const boxes: THREE.BufferGeometry[] = [];
  for (const b of zone.buildings) {
    if (!near(b.centroid) || b.footprint.length < 3) continue;
    const s = new THREE.Shape(b.footprint.map((p) => new THREE.Vector2(p[0], -p[1])));
    const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(3, b.height - (b.minHeight ?? 0)), bevelEnabled: false }).rotateX(-Math.PI / 2);
    g.translate(0, groundAt(b.centroid[0], b.centroid[1]) + (b.minHeight ?? 0), 0);
    boxes.push(g);
  }
  if (boxes.length) scene.add(new THREE.Mesh(mergeGeometries(boxes), new THREE.MeshLambertMaterial({ color: 0xc9a183 })));
  // trees
  const trees = zone.trees.filter(near);
  const crown = new THREE.InstancedMesh(new THREE.ConeGeometry(3.2, 8, 7).translate(0, 6.5, 0), new THREE.MeshLambertMaterial({ color: 0x4f7f45 }), Math.max(1, trees.length));
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 0.4, 3, 6).translate(0, 1.5, 0), new THREE.MeshLambertMaterial({ color: 0x6b4f37 }), Math.max(1, trees.length));
  const M = new THREE.Matrix4();
  trees.forEach((t, i) => { M.makeTranslation(t[0], groundAt(t[0], t[1]), t[1]); crown.setMatrixAt(i, M); trunk.setMatrixAt(i, M); });
  crown.count = trunk.count = trees.length;
  scene.add(crown, trunk);
  // bus stop posts
  for (const s of zone.busStops) {
    if (!near(s.pos)) continue;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.6, 0.15), new THREE.MeshLambertMaterial({ color: 0xffd100 }));
    post.position.set(s.pos[0], groundAt(s.pos[0], s.pos[1]) + 1.3, s.pos[1]); scene.add(post);
  }
  // the "player": a simple marker in the avatar's proportions
  const player = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 1.1, 4, 8), new THREE.MeshLambertMaterial({ color: 0xff7a3c })); body.position.y = 0.85;
  player.add(body); scene.add(player);

  const t0 = performance.now();
  const ambient = new AmbientLife({ zone, pois, quality: preset, groundAt, steamVents: vents });
  const buildMs = performance.now() - t0;
  scene.add(ambient.group);

  if (q.has('gameday')) {
    ambient.setGameDay({ stands: [
      { cx: st.x - 70, cz: st.z, rx: 26, rz: 40, depth: 14, rise: 8, y0: 1, a0: -1.2, a1: 1.2 },
      { cx: st.x - 70, cz: st.z, rx: 26, rz: 40, depth: 14, rise: 8, y0: 1, a0: Math.PI - 1.2, a1: Math.PI + 1.2 },
    ] });
  }
  let room: { dispose(): void } | null = null;
  if (q.has('room')) {
    // a little lecture block next to the player: 4 rows of 6 seats facing north
    const seats = [], seatGeo = new THREE.BoxGeometry(0.5, 0.45, 0.5), seatMat = new THREE.MeshLambertMaterial({ color: 0x51627a });
    for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
      const x = st.x - 2.5 + c * 1.0 - (st.yaw > 0 ? 6 : 0), z = st.z - 9 + r * 1.3;
      seats.push({ x, y: groundAt(x, z), z, yaw: 0 });
      const s = new THREE.Mesh(seatGeo, seatMat); s.position.set(x, groundAt(x, z) + 0.225, z + 0.05); scene.add(s);
    }
    const crowd = ambient.populateRoom(seats, 15, 3);
    scene.add(crowd.object); room = crowd;
  }

  // ---- panel (test-only sliders)
  const slider = (label: string, key: 'hour' | 'rain' | 'wind' | 'temp' | 'month' | 'warp', min: number, max: number, stepV: number, fmt: (v: number) => string): void => {
    const l = document.createElement('label'), i = document.createElement('input'), o = document.createElement('span');
    i.type = 'range'; i.min = String(min); i.max = String(max); i.step = String(stepV); i.value = String(st[key]);
    o.textContent = fmt(st[key]);
    i.addEventListener('input', () => { st[key] = Number(i.value); o.textContent = fmt(st[key]); });
    l.append(label, i, o); panel.append(l);
  };
  const hm = (v: number): string => `${Math.floor(v)}:${String(Math.floor((v % 1) * 60)).padStart(2, '0')}`;
  slider('LA time', 'hour', 0, 23.99, 0.01, hm);
  slider('rain mm/h', 'rain', 0, 12, 0.1, (v) => v.toFixed(1));
  slider('wind m/s', 'wind', 0, 14, 0.5, (v) => v.toFixed(1));
  slider('temp C', 'temp', 2, 32, 1, (v) => String(v));
  slider('month', 'month', 1, 12, 1, (v) => String(v));
  slider('time x', 'warp', 0, 8, 0.5, (v) => v.toFixed(1));
  const row = document.createElement('div'); row.className = 'row';
  const btn = (text: string, fn: () => void): void => { const b = document.createElement('button'); b.textContent = text; b.addEventListener('click', fn); row.append(b); };
  let dash = 0, waved = 0;
  btn('weekend: ' + (st.weekend ? 'yes' : 'no'), function (this: void) { st.weekend = !st.weekend; (row.firstChild as HTMLButtonElement).textContent = 'weekend: ' + (st.weekend ? 'yes' : 'no'); });
  btn('wave', () => { waved = ambient.playerWaved(); });
  btn('dash 60 m', () => { dash = 60; });
  for (const p of ['phone', 'laptop', 'desktop']) btn(p, () => { q.set('preset', p); location.search = q.toString(); });
  panel.append(row);

  // ---- loop
  const keys = new Set<string>();
  addEventListener('keydown', (e) => keys.add(e.code)); addEventListener('keyup', (e) => keys.delete(e.code));
  let dragging = false;
  canvas.addEventListener('pointerdown', () => { dragging = true; }); addEventListener('pointerup', () => { dragging = false; });
  addEventListener('pointermove', (e) => { if (dragging) { st.yaw -= e.movementX * 0.005; st.pitch = Math.min(1.3, Math.max(-0.2, st.pitch + e.movementY * 0.004)); } });
  canvas.addEventListener('wheel', (e) => { st.dist = Math.min(80, Math.max(2.5, st.dist * (1 + Math.sign(e.deltaY) * 0.12))); });

  const frame = { px: 0, py: 0, pz: 0, playerSpeed: 0, viewYaw: 0, camera, viewportHeight: 800, state, nowMs: Date.now() };
  let last = performance.now(), fps = 60, simNow = Date.now(), hudClock = 0, maxCalls = 0;
  const skyDay = new THREE.Color(0xbcd3e6), skyNight = new THREE.Color(0x0b1220), skyRain = new THREE.Color(0x8d99a6), sky = new THREE.Color();
  const tick = (): void => {
    const now = performance.now(), dtReal = Math.min(0.1, (now - last) / 1000); last = now;
    const dt = dtReal * st.warp;
    fps += (1 / Math.max(dtReal, 1e-3) - fps) * 0.05;
    const w = innerWidth, h = innerHeight;
    if (canvas.width !== w || canvas.height !== h) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    // player movement (WASD relative to the camera) + scripted dash
    const fwd = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0), strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    let vx = (-Math.sin(st.yaw) * fwd + Math.cos(st.yaw) * strafe), vz = (-Math.cos(st.yaw) * fwd - Math.sin(st.yaw) * strafe);
    let speed = (keys.has('ShiftLeft') ? 9 : 4) * Math.min(1, Math.hypot(vx, vz));
    if (dash > 0) { vx = -Math.sin(st.yaw); vz = -Math.cos(st.yaw); speed = 14; dash -= speed * dtReal; }
    const vl = Math.hypot(vx, vz) || 1;
    st.x += (vx / vl) * speed * dtReal; st.z += (vz / vl) * speed * dtReal;
    const py = groundAt(st.x, st.z);
    player.position.set(st.x, py, st.z);
    const cp = Math.cos(st.pitch), sp = Math.sin(st.pitch);
    camera.position.set(st.x + Math.sin(st.yaw) * cp * st.dist, py + 1.5 + sp * st.dist, st.z + Math.cos(st.yaw) * cp * st.dist);
    camera.lookAt(st.x, py + 1.5, st.z);

    // injected state (the game passes the real LA clock + server weather here)
    simNow += dt * 1000;
    if (st.warp !== 1) st.hour = (st.hour + (dt - dtReal) / 3600 + 24) % 24;
    state.hourLA = st.hour; state.isWeekend = st.weekend; state.monthLA = st.month;
    state.weather.precipMmH = st.rain; state.weather.condition = st.rain >= 1 ? 'rain' : st.rain > 0 ? 'drizzle' : 'clear';
    state.weather.windSpeedMs = st.wind; state.weather.tempC = st.temp;
    const night = st.hour < 12 ? 1 - THREE.MathUtils.smoothstep(st.hour, 5.4, 7) : THREE.MathUtils.smoothstep(st.hour, 17, 19);
    sky.copy(skyDay).lerp(skyRain, Math.min(1, st.rain / 3)).lerp(skyNight, night * 0.92);
    scene.background = sky; (scene.fog as THREE.Fog).color.copy(sky);
    hemi.intensity = 1.1 - 0.85 * night; sun.intensity = (1.6 - 0.8 * Math.min(1, st.rain / 3)) * (1 - night);

    frame.px = st.x; frame.py = py; frame.pz = st.z; frame.playerSpeed = speed; frame.viewYaw = st.yaw; frame.viewportHeight = h; frame.nowMs = simNow;
    ambient.update(dt, frame);
    renderer.render(scene, camera);
    maxCalls = Math.max(maxCalls, renderer.info.render.calls);

    hudClock -= dtReal;
    if (hudClock <= 0) {
      hudClock = 0.25;
      const c = ambient.counters, wg = ambient.walk.graph;
      const stop = ambient.busRoute?.stops[0], arr = stop ? ambient.nextArrival(stop.id) : null;
      hud.textContent = `ambient harness · ${preset} · LA ${hm(st.hour)}${st.weekend ? ' (weekend)' : ''} · rain ${st.rain.toFixed(1)} mm/h\n`
        + `students ${c.students}/${c.studentTarget} (pool ${ambient.budget.students}, rush ${c.rush.toFixed(2)}, spawned ${ambient.students.spawned})\n`
        + `squirrels ${c.squirrels} · flocks ${c.flocks} (scatters ${ambient.birds.scatters}) · buses ${c.buses}\n`
        + `sprinklers ${c.sprinklers} · steam ${c.steamVents} · drift ${c.drift} · crowd ${c.crowd}${waved ? ` · waved back ${waved}` : ''}\n`
        + `ambient draw calls ${c.drawCalls} · frame calls ${renderer.info.render.calls} · tris ${renderer.info.render.triangles}\n`
        + `walk graph ${wg.nodeCount} nodes, ${wg.compSize.length} comps (main ${wg.compSize[0]}), ${ambient.walk.dests.length} dests · build ${buildMs.toFixed(0)} ms\n`
        + (stop && arr ? `bus loop ${ambient.busRoute?.stops.length} stops, ${(ambient.busRoute?.length ?? 0).toFixed(0)} m · next at "${stop.name}" in ${arr.seconds.toFixed(0)} s\n` : 'no bus route\n')
        + `fps ${fps.toFixed(0)} · WASD move, drag look, wheel zoom`;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  (window as unknown as { __amb: unknown }).__amb = { ambient, st, scene, camera, renderer, room, wave: () => ambient.playerWaved(), dash: (m: number) => { dash = m; } };
}

main().catch((e) => { hud.textContent = 'harness failed: ' + String(e); console.error(e); });
