// Dev harness (client/harness/traversal.html): a sandbox over the real ucla.json prisms with a chase camera,
// a top-down inset, keyboard / mouse / touch control and a scripted autopilot. Not part of the game bundle.
// window.__trav exposes state, autopilot, stats and deterministic stepping for Playwright.
import * as THREE from 'three';
import type { TerrainFile, Zone } from '../../../shared/types.ts';
import { Heightfield } from '../../../shared/terrain.ts';
import { createSwingBot } from './bot.ts';
import type { SwingBot } from './bot.ts';
import { createPoseHint, poseHint, suggestCamDist, suggestFov, suggestLookAhead, traversalAnim } from './camera.ts';
import { TraversalDriver } from './driver.ts';
import { segmentBlocked, supportAt } from './geom.ts';
import { GrappleLineRenderer } from './lineRenderer.ts';
import { createInput } from './types.ts';
import type { TraversalInput, TraversalState } from './types.ts';
import { buildAnchorIndex } from './world.ts';
import type { TraversalWorldIndex } from './world.ts';

interface TraceSample { t: number; x: number; y: number; z: number; speed: number; height: number; anim: string; attached: boolean; }
interface TravApi {
  ready: Promise<void>;
  readonly state: TraversalState;
  readonly world: TraversalWorldIndex;
  stats: { maxSpeed: number; swings: number; distance: number; airTime: number; frames: number; fps: number; errors: number; botArrived: boolean; drawCalls: number };
  trace: TraceSample[];
  autopilot(target: string | [number, number], radius?: number): boolean;
  stopAutopilot(): void;
  teleport(x: number, z: number, yaw?: number): void;
  setPaused(p: boolean): void;
  /** Deterministic stepping while paused: simulate `seconds`, then draw one frame advanced by the same time. */
  advance(seconds: number): void;
  /** Simulate n fixed ticks without drawing; stops early when `until` returns true. Returns ticks run. */
  step(n: number, until?: (s: TraversalState) => boolean): number;
  look(yaw: number, pitch?: number, dist?: number): void;
  setInput(patch: Partial<TraversalInput>): void;
  places(): string[];
  debug(): unknown;
}
declare global { interface Window { __trav: TravApi; } }

const canvas = document.getElementById('view') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLDivElement;
const help = document.getElementById('help') as HTMLDivElement;
const plot = (document.getElementById('plot') as HTMLCanvasElement).getContext('2d')!;
const swingBtn = document.getElementById('swing') as HTMLButtonElement;
help.textContent = 'WASD move · Shift run · Space jump / release\nhold Q or right mouse: swing · R / F reel in / out\ndrag: look · wheel: zoom · B: autopilot to Pauley · P: anchors\nT: teleport to Royce quad';

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc4e8);
scene.fog = new THREE.Fog(0x9fc4e8, 250, 1100);
scene.add(new THREE.HemisphereLight(0xdfeeff, 0x6b6250, 1.15));
const sun = new THREE.DirectionalLight(0xfff2d8, 1.6);
sun.position.set(-0.5, 1, 0.35);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 2500);
const topCam = new THREE.OrthographicCamera(-130, 130, 130, -130, 1, 2000);
topCam.up.set(0, 0, -1);

const disposables: Array<{ dispose(): void }> = [];

function buildGround(zone: Zone, hf: Heightfield | null): THREE.Mesh {
  const b = zone.bounds, step = 12;
  const nx = Math.ceil((b.maxX - b.minX) / step), nz = Math.ceil((b.maxZ - b.minZ) / step);
  const geo = new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ, nx, nz);
  geo.rotateX(-Math.PI / 2);
  geo.translate((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = hf ? hf.heightAt(x, z) : 0;
    pos.setY(i, y);
    const checker = (Math.floor(x / 24) + Math.floor(z / 24)) & 1;
    c.setHSL(0.27 - Math.min(0.08, Math.max(-0.04, y / 600)), 0.3, 0.42 + (checker ? 0.025 : 0) + Math.min(0.1, Math.max(-0.08, y / 400)));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  disposables.push(geo, mat);
  return new THREE.Mesh(geo, mat);
}

/** All prisms as one merged flat-shaded mesh: walls with a vertical gradient + triangulated roofs. */
function buildPrisms(world: TraversalWorldIndex): THREE.Group {
  const pos: number[] = [], col: number[] = [], edge: number[] = [];
  const palette = [0xc9a27a, 0xb9855e, 0xd8c3a0, 0xa8744f, 0xcfb089, 0xbfa58a, 0x9c8f86, 0xd9cbb5];
  const c = new THREE.Color(), dark = new THREE.Color(), roof = new THREE.Color(), white = new THREE.Color(0xf3efe6);
  const push = (x: number, y: number, z: number, k: THREE.Color): void => { pos.push(x, y, z); col.push(k.r, k.g, k.b); };
  world.prisms.forEach((p, pi) => {
    c.set(palette[(pi * 7 + (p.ring.length % 5)) % palette.length]);
    dark.copy(c).multiplyScalar(0.62); roof.copy(c).lerp(white, 0.6);
    const rings = [p.ring, ...(p.holes ?? [])];
    for (const ring of rings) {
      for (let i = 0, n = ring.length; i < n; i++) {
        const a = ring[i], b = ring[(i + 1) % n];
        const y0 = Math.max(p.bottom, Math.min(world.groundAt(a[0], a[1]), world.groundAt(b[0], b[1])) - 1);
        if (p.top - y0 < 0.05) continue;
        // two triangles; winding does not matter (DoubleSide)
        push(a[0], y0, a[1], dark); push(b[0], y0, b[1], dark); push(b[0], p.top, b[1], c);
        push(a[0], y0, a[1], dark); push(b[0], p.top, b[1], c); push(a[0], p.top, a[1], c);
        edge.push(a[0], p.top + 0.03, a[1], b[0], p.top + 0.03, b[1]);
      }
    }
    const contour = p.ring.map((q) => new THREE.Vector2(q[0], q[1]));
    const holes = (p.holes ?? []).map((h) => h.map((q) => new THREE.Vector2(q[0], q[1])));
    const all = contour.concat(...holes);
    let tris: number[][] = [];
    try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { tris = []; }
    for (const t of tris) for (const vi of t) push(all[vi].x, p.top, all[vi].y, roof);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  // roof outlines make the prisms (and their grapple edges) readable
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3));
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x4a3b2f, transparent: true, opacity: 0.7 });
  disposables.push(geo, mat, edgeGeo, edgeMat);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geo, mat), new THREE.LineSegments(edgeGeo, edgeMat));
  return group;
}

function buildTrees(world: TraversalWorldIndex): THREE.InstancedMesh {
  const trees = world.anchors.filter((a) => a.kind === 'tree');
  const geo = new THREE.ConeGeometry(2.2, 6.5, 7);
  geo.translate(0, -3.25, 0);
  const mat = new THREE.MeshLambertMaterial({ color: 0x3f7a3a });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, trees.length));
  const m = new THREE.Matrix4();
  trees.forEach((t, i) => { m.makeTranslation(t.x, t.y, t.z); mesh.setMatrixAt(i, m); });
  mesh.count = trees.length;
  disposables.push(geo, mat);
  return mesh;
}

function buildAnchorPoints(world: TraversalWorldIndex): THREE.Points {
  const pos = new Float32Array(world.anchors.length * 3);
  world.anchors.forEach((a, i) => { pos[i * 3] = a.x; pos[i * 3 + 1] = a.y + 0.1; pos[i * 3 + 2] = a.z; });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffd100, size: 3, sizeAttenuation: false });
  disposables.push(geo, mat);
  const pts = new THREE.Points(geo, mat);
  pts.visible = false;
  return pts;
}

/** A plain original placeholder figure driven by the pose hints. */
function buildFigure(): { root: THREE.Group; body: THREE.Group; armL: THREE.Mesh; armR: THREE.Mesh; legL: THREE.Mesh; legR: THREE.Mesh } {
  const root = new THREE.Group(), body = new THREE.Group();
  const skin = new THREE.MeshLambertMaterial({ color: 0xf2c9a0 }), shirt = new THREE.MeshLambertMaterial({ color: 0x2774ae }), pants = new THREE.MeshLambertMaterial({ color: 0x23304a });
  const torsoG = new THREE.CapsuleGeometry(0.24, 0.5, 3, 8), headG = new THREE.SphereGeometry(0.19, 10, 8), limbG = new THREE.CapsuleGeometry(0.085, 0.55, 2, 6);
  limbG.translate(0, -0.33, 0);
  disposables.push(skin, shirt, pants, torsoG, headG, limbG);
  const torso = new THREE.Mesh(torsoG, shirt); torso.position.y = 0.2;
  const head = new THREE.Mesh(headG, skin); head.position.y = 0.78;
  const armL = new THREE.Mesh(limbG, shirt), armR = new THREE.Mesh(limbG, shirt), legL = new THREE.Mesh(limbG, pants), legR = new THREE.Mesh(limbG, pants);
  armL.position.set(-0.3, 0.5, 0); armR.position.set(0.3, 0.5, 0); legL.position.set(-0.13, -0.2, 0); legR.position.set(0.13, -0.2, 0);
  body.add(torso, head, armL, armR, legL, legR);
  body.position.y = 0.95; // pivot at the hips
  root.add(body);
  return { root, body, armL, armR, legL, legR };
}

async function fetchJson<Tp>(url: string): Promise<Tp | null> {
  try { const r = await fetch(url); return r.ok ? ((await r.json()) as Tp) : null; } catch { return null; }
}

async function main(): Promise<void> {
  const zone = (await fetchJson<Zone>('/world/ucla.json'))!;
  if (!zone) throw new Error('world/ucla.json missing');
  const terrainFile = await fetchJson<TerrainFile>('/world/terrain-ucla.json');
  let hf: Heightfield | null = null;
  if (terrainFile) {
    try {
      const bin = await (await fetch('/' + terrainFile.meta.file)).arrayBuffer();
      hf = new Heightfield(terrainFile.meta, new Uint16Array(bin));
    } catch { hf = null; }
  }
  const world = buildAnchorIndex(zone, {
    groundAt: hf ? (x, z) => hf!.heightAt(x, z) : undefined,
    buildingGround: terrainFile ? (id) => terrainFile.buildingGround[id] : undefined,
  });
  scene.add(buildGround(zone, hf), buildPrisms(world), buildTrees(world));
  const anchorPts = buildAnchorPoints(world);
  scene.add(anchorPts);
  const lines = new GrappleLineRenderer({ quality: 'laptop' });
  scene.add(lines.group);
  const fig = buildFigure();
  scene.add(fig.root);
  // marker visible in the top-down view
  const markerG = new THREE.ConeGeometry(5, 12, 4), markerM = new THREE.MeshBasicMaterial({ color: 0xffd100, fog: false });
  disposables.push(markerG, markerM);
  const marker = new THREE.Mesh(markerG, markerM);
  marker.rotation.x = Math.PI / 2; marker.layers.set(1);
  scene.add(marker);
  topCam.layers.enable(1);
  // trail (ring buffer) for the top-down view
  const TRAIL = 600;
  const trailPos = new Float32Array(TRAIL * 3);
  const trailG = new THREE.BufferGeometry();
  trailG.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
  const trailM = new THREE.LineBasicMaterial({ color: 0xff3d6e, fog: false });
  disposables.push(trailG, trailM);
  const trail = new THREE.Line(trailG, trailM);
  trail.frustumCulled = false; trail.layers.set(1);
  scene.add(trail);
  let trailN = 0;

  const place = (name: string): [number, number] | null => {
    const b = zone.buildings.find((q) => q.name === name) ?? zone.buildings.find((q) => (q.name ?? '').toLowerCase().includes(name.toLowerCase()));
    return b ? [b.centroid[0], b.centroid[1]] : null;
  };
  const royce = place('Royce Hall') ?? [zone.spawn[0], zone.spawn[1] - 60];
  const startX = royce[0] - 10, startZ = royce[1] + 60;

  const driver = new TraversalDriver(world, 1 / 60);
  driver.teleport(startX, supportAt(world, startX, startZ, 1e9), startZ, Math.PI / 2);
  const input = createInput();
  const pose = createPoseHint();
  const look = { yaw: 1.2, pitch: 0.3, dist: 9 };
  input.camYaw = look.yaw;
  let bot: SwingBot | null = null;
  let paused = false;
  const stats: TravApi['stats'] = { maxSpeed: 0, swings: 0, distance: 0, airTime: 0, frames: 0, fps: 0, errors: 0, botArrived: false, drawCalls: 0 };
  const trace: TraceSample[] = [];
  let lastTraceT = -1, lastAttachSeq = 0;
  window.addEventListener('error', () => { stats.errors++; });

  // ---- input ----
  const keys = new Set<string>();
  let rmb = false, touchSwing = false, dragging = false;
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.code === 'KeyB') { if (bot) api.stopAutopilot(); else api.autopilot('Pauley Pavilion', 60); }
    if (e.code === 'KeyP') anchorPts.visible = !anchorPts.visible;
    if (e.code === 'KeyT') api.teleport(startX, startZ, Math.PI / 2);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => { keys.clear(); rmb = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => { if (e.button === 2) rmb = true; else dragging = true; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', (e) => { if (e.button === 2) rmb = false; else dragging = false; });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging && !rmb) return;
    look.yaw -= e.movementX * 0.005; look.pitch = Math.min(1.35, Math.max(-0.25, look.pitch + e.movementY * 0.004));
  });
  canvas.addEventListener('wheel', (e) => { look.dist = Math.min(60, Math.max(3, look.dist * (1 + Math.sign(e.deltaY) * 0.12))); e.preventDefault(); }, { passive: false });
  // touch: one button. press = fire at the best anchor, hold = stay attached, release = launch
  swingBtn.addEventListener('pointerdown', (e) => { touchSwing = true; swingBtn.setPointerCapture(e.pointerId); swingBtn.classList.add('on'); e.preventDefault(); });
  const up = (): void => { touchSwing = false; swingBtn.classList.remove('on'); };
  swingBtn.addEventListener('pointerup', up); swingBtn.addEventListener('pointercancel', up);

  const override: Partial<TraversalInput> = {};
  function readInput(): void {
    const k = (c: string): number => (keys.has(c) ? 1 : 0);
    input.moveX = Math.max(-1, Math.min(1, k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft')));
    input.moveY = Math.max(-1, Math.min(1, k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown')));
    input.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
    input.jump = keys.has('Space');
    input.grapple = keys.has('KeyQ') || rmb || touchSwing;
    input.reel = k('KeyF') - k('KeyR');
    input.camYaw = look.yaw; input.camPitch = look.pitch;
    Object.assign(input, override);
  }

  function simulate(dt: number): void {
    const s = driver.state;
    if (bot) {
      bot.update(s, world, input);
      // the camera follows the bot's heading
      let d = (input.camYaw - look.yaw + Math.PI) % (Math.PI * 2); if (d <= 0) d += Math.PI * 2;
      look.yaw += (d - Math.PI) * Math.min(1, dt * 2.5);
      if (bot.arrived) { stats.botArrived = true; bot = null; }
    } else readInput();
    const px = s.x, pz = s.z;
    const n = driver.update(dt, input);
    if (n === 0) return;
    const sp = Math.hypot(s.vx, s.vy, s.vz);
    stats.maxSpeed = Math.max(stats.maxSpeed, sp);
    stats.distance += Math.hypot(s.x - px, s.z - pz);
    if (!s.grounded) stats.airTime += n * driver.fixedDt;
    stats.swings += s.attachSeq - lastAttachSeq; lastAttachSeq = s.attachSeq;
    if (s.time - lastTraceT >= 0.1) {
      lastTraceT = s.time;
      trace.push({ t: +s.time.toFixed(2), x: +s.x.toFixed(1), y: +s.y.toFixed(1), z: +s.z.toFixed(1), speed: +sp.toFixed(1), height: +(s.y - world.groundAt(s.x, s.z)).toFixed(1), anim: traversalAnim(s), attached: s.attached });
      if (trace.length > 3000) trace.shift();
      const i = trailN % TRAIL;
      trailPos[i * 3] = s.x; trailPos[i * 3 + 1] = 300; trailPos[i * 3 + 2] = s.z;
      trailN++;
      // keep the strip ordered: rewrite as a linear buffer when it wraps
      if (trailN > TRAIL) { trailPos.copyWithin(0, 3); trailPos[(TRAIL - 1) * 3] = s.x; trailPos[(TRAIL - 1) * 3 + 1] = 300; trailPos[(TRAIL - 1) * 3 + 2] = s.z; trailN = TRAIL; }
      trailG.setDrawRange(0, Math.min(trailN, TRAIL));
      (trailG.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  const ahead: [number, number, number] = [0, 0, 0];
  const aheadS = new THREE.Vector3(), target = new THREE.Vector3();
  let fov = 60, boom = look.dist, boomNow = look.dist;

  function drawPlot(): void {
    const w = 360, h = 120;
    plot.clearRect(0, 0, w, h);
    const n = Math.min(trace.length, 300), from = trace.length - n;
    plot.fillStyle = '#ffd10030';
    for (let i = 0; i < n; i++) if (trace[from + i].attached) plot.fillRect((i / 300) * w, 0, w / 300 + 0.5, h);
    const line = (color: string, f: (s: TraceSample) => number, max: number): void => {
      plot.strokeStyle = color; plot.lineWidth = 1.5; plot.beginPath();
      for (let i = 0; i < n; i++) { const y = h - 4 - Math.min(1, f(trace[from + i]) / max) * (h - 8); if (i === 0) plot.moveTo(0, y); else plot.lineTo((i / 300) * w, y); }
      plot.stroke();
    };
    line('#ffd100', (s) => s.speed, 40);
    line('#7fe3ff', (s) => s.height, 50);
    plot.fillStyle = '#ffd100'; plot.fillText('speed (0-40 m/s)', 6, 12);
    plot.fillStyle = '#7fe3ff'; plot.fillText('height above ground (0-50 m)', 110, 12);
    plot.fillStyle = '#ffffffa0'; plot.fillText('last 30 s · shaded = line attached', 6, h - 5);
  }

  function render(dt: number): void {
    const s = driver.state, r = driver.render;
    const sp = Math.hypot(s.vx, s.vy, s.vz);
    poseHint(s, pose);
    // figure
    fig.root.position.set(r.x, r.y, r.z);
    fig.root.rotation.y = r.yaw;
    fig.body.rotation.set(-pose.lean - pose.spin, 0, -pose.bank);
    const swingPhase = Math.sin(s.time * (pose.anim === 'run' ? 14 : 9));
    const stride = pose.anim === 'run' ? 0.9 : pose.anim === 'walk' ? 0.5 : 0;
    fig.legL.rotation.x = stride * swingPhase + (pose.anim === 'roll' ? 1.8 : (pose.legExtend - 0.5) * (s.grounded ? 0 : 0.9));
    fig.legR.rotation.x = -stride * swingPhase + (pose.anim === 'roll' ? 1.8 : (0.5 - pose.legExtend) * (s.grounded ? 0 : 0.5));
    fig.armL.rotation.x = -stride * swingPhase; fig.armR.rotation.x = stride * swingPhase;
    fig.armR.rotation.z = pose.armRaise * 2.9; fig.armL.rotation.z = -pose.armRaise * (pose.anim === 'climb' ? 2.9 * (1 - pose.armRaise) + 1.2 : 0.6);
    // line
    lines.setLocal(s, pose, 'local', r.x, r.y, r.z);
    // chase camera with the module's suggestions
    suggestLookAhead(s, ahead, boomNow);
    aheadS.x += (ahead[0] - aheadS.x) * Math.min(1, dt * 4); aheadS.y += (ahead[1] - aheadS.y) * Math.min(1, dt * 4); aheadS.z += (ahead[2] - aheadS.z) * Math.min(1, dt * 4);
    fov += (suggestFov(60, sp) - fov) * Math.min(1, dt * 5);
    boom += (suggestCamDist(look.dist, sp, s.attached) - boom) * Math.min(1, dt * 4);
    target.set(r.x + aheadS.x, r.y + 1.55 + aheadS.y, r.z + aheadS.z);
    const cp = Math.cos(look.pitch), spi = Math.sin(look.pitch);
    const ox = Math.sin(look.yaw) * cp, oy = spi, oz = Math.cos(look.yaw) * cp;
    // collision-lite boom: pull in until the view of the player is not blocked by a building
    let d = boom;
    for (let i = 0; i < 6 && d > 1.5 && segmentBlocked(world, target.x, target.y, target.z, target.x + ox * d, target.y + oy * d, target.z + oz * d); i++) d *= 0.7;
    boomNow = d < boomNow ? d : boomNow + (d - boomNow) * Math.min(1, dt * 4);
    camera.position.set(target.x + ox * boomNow, target.y + oy * boomNow, target.z + oz * boomNow);
    const gy = world.groundAt(camera.position.x, camera.position.z) + 0.4;
    if (camera.position.y < gy) camera.position.y = gy;
    camera.lookAt(target);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.fov = fov; camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    lines.update(dt, camera);
    renderer.setViewport(0, 0, w, h); renderer.setScissorTest(false);
    renderer.render(scene, camera);
    stats.drawCalls = renderer.info.render.calls;
    // top-down inset
    const size = Math.min(260, Math.floor(h * 0.42));
    marker.position.set(r.x, 290, r.z); marker.rotation.z = r.yaw;
    topCam.position.set(r.x, 600, r.z); topCam.lookAt(r.x, 0, r.z);
    renderer.setScissorTest(true);
    renderer.setScissor(w - size - 12, 12, size, size); renderer.setViewport(w - size - 12, 12, size, size);
    const fog = scene.fog; scene.fog = null;
    lines.update(0, topCam);
    renderer.render(scene, topCam);
    scene.fog = fog;
    renderer.setScissorTest(false);
    hud.textContent =
      `${pose.anim.toUpperCase()}${bot ? '  [autopilot]' : ''}\n` +
      `speed ${sp.toFixed(1)} m/s   height ${(s.y - world.groundAt(s.x, s.z)).toFixed(1)} m   rope ${s.attached ? s.ropeLen.toFixed(1) + ' m' : '—'}\n` +
      `pos ${s.x.toFixed(0)}, ${s.y.toFixed(0)}, ${s.z.toFixed(0)}   stamina ${(s.stamina * 100).toFixed(0)}%   boost x${s.lastBoost.toFixed(2)}\n` +
      `swings ${stats.swings}   max ${stats.maxSpeed.toFixed(1)} m/s   ${stats.fps.toFixed(0)} fps   anchors ${world.anchors.length}`;
    drawPlot();
    stats.frames++;
  }

  const api: TravApi = {
    ready: Promise.resolve(),
    get state() { return driver.state; },
    world, stats, trace,
    autopilot(targetSpec, radius = 40) {
      const t = typeof targetSpec === 'string' ? place(targetSpec) : targetSpec;
      if (!t) return false;
      bot = createSwingBot({ targetX: t[0], targetZ: t[1], arriveRadius: radius });
      stats.botArrived = false;
      return true;
    },
    stopAutopilot() { bot = null; Object.assign(input, createInput()); },
    teleport(x, z, yaw) { driver.teleport(x, supportAt(world, x, z, 1e9), z, yaw ?? driver.state.yaw); if (yaw !== undefined) look.yaw = yaw; },
    setPaused(p) { paused = p; },
    advance(seconds) {
      const steps = Math.round(seconds / driver.fixedDt);
      for (let i = 0; i < steps; i++) simulate(driver.fixedDt);
      render(seconds);
    },
    step(n, until) {
      let i = 0;
      for (; i < n; i++) { simulate(driver.fixedDt); if (until?.(driver.state)) { i++; break; } }
      return i;
    },
    look(yaw, pitch, dist) { look.yaw = yaw; if (pitch !== undefined) look.pitch = pitch; if (dist !== undefined) look.dist = dist; },
    setInput(patch) { Object.assign(override, patch); },
    debug() { return { render: { ...driver.render }, cam: camera.position.toArray(), target: target.toArray(), boom, boomNow, fov, pose: { ...pose }, lines: lines.activeLines, figRot: [fig.body.rotation.x, fig.body.rotation.y, fig.body.rotation.z] }; },
    places() { return zone.buildings.filter((b) => b.name).map((b) => b.name!); },
  };

  let last = performance.now(), fpsT = 0, fpsN = 0;
  function frame(now: number): void {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    fpsT += dt; fpsN++;
    if (fpsT >= 0.5) { stats.fps = fpsN / fpsT; fpsT = 0; fpsN = 0; }
    if (!paused) simulate(dt);
    render(paused ? 0 : dt); // paused: presentation time stands still too (deterministic screenshots)
    requestAnimationFrame(frame);
  }
  window.__trav = api;
  window.addEventListener('beforeunload', () => { lines.dispose(); for (const d of disposables) d.dispose(); renderer.dispose(); });
  render(0.016);
  requestAnimationFrame(frame);
}

const ready = main();
// expose the promise immediately so tests can await it before the world is built
if (!window.__trav) (window as unknown as { __trav: { ready: Promise<void> } }).__trav = { ready };
ready.then(() => { window.__trav.ready = ready; }, (e) => { hud.textContent = 'failed to start: ' + String(e); });
