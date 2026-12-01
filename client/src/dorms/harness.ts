// Standalone dev harness for the dorms module (client/harness/dorms.html).
// URL params: dorm=<id> floor=<index> view=iso|top|walk room=<roomId> quality=phone|laptop|desktop fixture=1
//             daylight=0..1 (0 night, 1 day; window.__dorms.daylight = k changes it live)
// Exposes window.__dorms for headless checks.

import * as THREE from 'three';
import type { Dorm, DormFile, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { DormInteriorScene, FIXTURE_DORMS, footprintHintFromRing, generateDormBuilding, validateLayout } from './index.ts';
import type { DormInteractable, DormLayout, DormRoom } from './index.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const canvas = $<HTMLCanvasElement>('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);

interface Harness {
  ready: boolean; errors: string[]; scene: DormInteriorScene | null; layout: DormLayout | null; issues: string[];
  real: boolean; dorms: Dorm[]; info: () => unknown; setView: (v: string) => void; go: (roomId: string) => void; interact: () => boolean;
  player: { x: number; z: number; yaw: number; pitch: number };
}
const H: Harness = {
  ready: false, errors: [], scene: null, layout: null, issues: [], real: false, dorms: [],
  info: () => ({ floor: H.scene?.floorIndex, drawCalls: H.scene?.current?.drawCalls, triangles: H.scene?.current?.triangles, calls: renderer.info.render.calls, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }),
  setView: (v) => { view = v; $<HTMLSelectElement>('view').value = v; },
  go: (id) => { H.scene?.teleportToRoom(id); },
  interact: () => useFocused(),
  player: { x: 0, z: 0, yaw: 0, pitch: 0 },
};
(window as unknown as { __dorms: Harness }).__dorms = H;
window.addEventListener('error', (e) => H.errors.push(String(e.message)));

let view = params.get('view') ?? 'iso';
let quality = (params.get('quality') ?? 'laptop') as QualityPreset;
const daylightParam = Number(params.get('daylight') ?? 1);
let focusRoom: DormRoom | null = null;
const interactables = new Map<string, DormInteractable>();
let focused: DormInteractable | null = null;
let hints = new Map<string, { width: number; depth: number }>();

function toast(text: string): void {
  const el = $('toast'); el.textContent = text; el.style.display = 'block';
  window.setTimeout(() => { if (el.textContent === text) el.style.display = 'none'; }, 3500);
}

function load(dorm: Dorm, floor = 0, roomId: string | null = null): void {
  H.scene?.dispose();
  H.scene = null;
  interactables.clear(); focused = null;
  const layout = generateDormBuilding(dorm, { footprintHint: hints.get(dorm.id) });
  H.layout = layout; H.issues = validateLayout(layout);
  const scene = new DormInteriorScene(layout, {
    quality,
    daylight: () => (H as unknown as { daylight?: number }).daylight ?? (Number.isFinite(daylightParam) ? daylightParam : 1),
    interactions: { add: (it) => { interactables.set(it.id, it); }, removeByOwner: (o) => { for (const [k, v] of interactables) if (v.owner === o) interactables.delete(k); } },
    emit: (_t, p) => toast(p.text),
    placePlayer: (x, z, yaw, col) => { H.player.x = x; H.player.z = z; H.player.yaw = yaw; col.resolveCircle(H.player, 0.4, 0); },
    onExit: () => toast('(exit) back to the exterior'),
    onFloorChanged: (i) => { $<HTMLSelectElement>('floor').value = String(i); if (H.scene) fillRooms(); },
  });
  H.scene = scene;
  scene.enter(null);
  const fs = $<HTMLSelectElement>('floor');
  fs.innerHTML = layout.floors.map((f) => `<option value="${f.index}">${f.index === 0 ? 'ground' : 'floor ' + f.level} (${f.units.length} units)</option>`).join('');
  const e = layout.entrance;
  H.player.x = e.x; H.player.z = e.z; H.player.yaw = e.yaw; H.player.pitch = 0;
  if (floor) scene.setFloor(Math.min(floor, layout.floors.length - 1), 'elevator', false);
  fs.value = String(scene.floorIndex);
  fillRooms();
  focusRoom = null;
  if (roomId) selectRoom(roomId);
}

function fillRooms(): void {
  const fl = H.layout!.floors[H.scene!.floorIndex];
  $<HTMLSelectElement>('room').innerHTML = '<option value="">(whole floor)</option>' + fl.rooms.map((r) => `<option value="${r.id}">${r.kind} ${r.label}</option>`).join('');
}
function selectRoom(id: string): void {
  const scene = H.scene!;
  const t = scene.teleportToRoom(id);
  focusRoom = t ? H.layout!.floors[t.floor].rooms.find((r) => r.id === id) ?? null : null;
  $<HTMLSelectElement>('room').value = focusRoom ? id : '';
}

function useFocused(): boolean {
  if (!focused || !H.scene) return false;
  return H.scene.handleInteract(focused);
}

// ---------------------------------------------------------------- input (walk mode)
const keys = new Set<string>();
window.addEventListener('keydown', (e) => { keys.add(e.code); if (e.code === 'KeyE') useFocused(); });
window.addEventListener('keyup', (e) => keys.delete(e.code));
let drag = false;
canvas.addEventListener('pointerdown', () => { drag = true; });
window.addEventListener('pointerup', () => { drag = false; });
window.addEventListener('pointermove', (e) => {
  if (!drag || view !== 'walk') return;
  H.player.yaw -= e.movementX * 0.004; H.player.pitch = Math.max(-1.2, Math.min(1.2, H.player.pitch - e.movementY * 0.004));
});

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

let last = performance.now(), fps = 60;
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
  const scene = H.scene, layout = H.layout;
  if (scene && layout) {
    const p = H.player;
    let cam: THREE.Camera = camera;
    let target = { x0: 0, z0: 0, x1: layout.width, z1: layout.depth };
    if (focusRoom) {
      // frame the whole unit the room belongs to
      const fr = focusRoom;
      const mates = fr.unitId ? layout.floors[fr.floor].rooms.filter((r) => r.unitId === fr.unitId || (r.number !== undefined && r.number === fr.number)) : [fr];
      target = { x0: Math.min(...mates.map((r) => r.rect.x0)), z0: Math.min(...mates.map((r) => r.rect.z0)), x1: Math.max(...mates.map((r) => r.rect.x1)), z1: Math.max(...mates.map((r) => r.rect.z1)) };
    }
    const cx = (target.x0 + target.x1) / 2, cz = (target.z0 + target.z1) / 2;
    const tw = target.x1 - target.x0, td = target.z1 - target.z0;
    if (view === 'walk') {
      const sp = (keys.has('ShiftLeft') ? 6 : 3) * dt;
      const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
      let mx = 0, mz = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) { mx += fx; mz += fz; }
      if (keys.has('KeyS') || keys.has('ArrowDown')) { mx -= fx; mz -= fz; }
      if (keys.has('KeyA')) { mx += fz; mz -= fx; }
      if (keys.has('KeyD')) { mx -= fz; mz += fx; }
      if (keys.has('ArrowLeft')) p.yaw += 1.8 * dt;
      if (keys.has('ArrowRight')) p.yaw -= 1.8 * dt;
      p.x += mx * sp; p.z += mz * sp;
      scene.collider.resolveCircle(p, 0.4, 0);
      p.x = Math.max(scene.bounds.minX, Math.min(scene.bounds.maxX, p.x)); p.z = Math.max(scene.bounds.minZ, Math.min(scene.bounds.maxZ, p.z));
      camera.fov = 72; camera.updateProjectionMatrix();
      camera.position.set(p.x, 1.62, p.z);
      camera.rotation.set(p.pitch, p.yaw, 0, 'YXZ');
    } else if (view === 'top') {
      const aspect = window.innerWidth / window.innerHeight;
      const half = Math.max(tw / aspect, td) / 2 + (focusRoom ? 0.6 : 1.5);
      ortho.left = -half * aspect; ortho.right = half * aspect; ortho.top = half; ortho.bottom = -half; ortho.updateProjectionMatrix();
      ortho.position.set(cx, 50, cz); ortho.up.set(0, 0, -1); ortho.lookAt(cx, 0, cz);
      cam = ortho;
    } else {
      camera.fov = 45; camera.updateProjectionMatrix();
      const dist = Math.max(tw * 0.62, td * 1.15) + (focusRoom ? 4.5 : 6);
      // look from the corridor side so the room's own front wall does not hide it
      const side = focusRoom && cz < layout.depth / 2 ? -1 : 1;
      camera.position.set(cx, dist * 1.05, cz + side * dist * (focusRoom ? 0.42 : 0.62));
      camera.lookAt(cx, 0, cz + side * td * 0.04);
    }
    scene.update(dt, camera, p.x, p.z);
    if (view !== 'walk' && scene.current) scene.current.ceiling.visible = false;
    // nearest interactable in reach
    let best: DormInteractable | null = null, bd = Infinity;
    if (view === 'walk') for (const it of interactables.values()) { const d = Math.hypot(it.x - p.x, it.z - p.z); if (d < it.radius && d < bd) { bd = d; best = it; } }
    focused = best;
    const pr = $('prompt');
    pr.style.display = best ? 'block' : 'none';
    if (best) pr.textContent = `E — ${best.prompt}`;
    renderer.render(scene.scene, cam);
    const room = scene.roomAt(p.x, p.z);
    $('info').textContent = `${layout.name} [${layout.housingType}] ${layout.width}×${layout.depth} m · ${H.real ? 'real data' : 'FIXTURE'}\n`
      + `floor ${scene.floorIndex + 1}/${layout.floors.length} · draw calls ${renderer.info.render.calls} · tris ${renderer.info.render.triangles} · ${fps.toFixed(0)} fps\n`
      + `validate: ${H.issues.length ? H.issues.length + ' ISSUES — ' + H.issues[0] : 'OK'}${view === 'walk' && room ? ' · in ' + room.kind + ' ' + room.label : ''}`;
  }
  requestAnimationFrame(frame);
}

async function main(): Promise<void> {
  let dorms: Dorm[] = FIXTURE_DORMS;
  if (params.get('fixture') !== '1') {
    try {
      const file = (await (await fetch('/world/dorms.json')).json()) as DormFile;
      if (file.dorms?.length) { dorms = file.dorms; H.real = true; }
      try {
        const zone = (await (await fetch('/world/ucla.json')).json()) as Zone;
        const byId = new Map(zone.buildings.map((b) => [b.id, b]));
        for (const d of dorms) {
          const b = byId.get(d.primaryOsmBuildingId ?? d.osmBuildingIds[0] ?? '');
          const hint = b && footprintHintFromRing(b.footprint);
          if (hint) hints.set(d.id, hint);
        }
      } catch { hints = new Map(); }
    } catch { dorms = FIXTURE_DORMS; }
  }
  H.dorms = dorms;
  const ds = $<HTMLSelectElement>('dorm');
  ds.innerHTML = dorms.map((d) => `<option value="${d.id}">${d.shortName ?? d.name} — ${d.housingType}</option>`).join('');
  const pick = (): Dorm => dorms.find((d) => d.id === ds.value) ?? dorms[0];
  ds.value = params.get('dorm') ?? dorms[0].id;
  if (!ds.value) ds.value = dorms[0].id;
  $<HTMLSelectElement>('view').value = view;
  $<HTMLSelectElement>('quality').value = quality;
  ds.onchange = () => load(pick());
  $<HTMLSelectElement>('floor').onchange = (e) => { H.scene?.setFloor(Number((e.target as HTMLSelectElement).value), 'elevator'); focusRoom = null; fillRooms(); };
  $<HTMLSelectElement>('room').onchange = (e) => { const v = (e.target as HTMLSelectElement).value; if (v) selectRoom(v); else focusRoom = null; };
  $<HTMLSelectElement>('view').onchange = (e) => { view = (e.target as HTMLSelectElement).value; };
  $<HTMLSelectElement>('quality').onchange = (e) => { quality = (e.target as HTMLSelectElement).value as QualityPreset; load(pick(), H.scene?.floorIndex ?? 0); };
  resize();
  load(pick(), Number(params.get('floor') ?? 0), params.get('room'));
  requestAnimationFrame(frame);
  requestAnimationFrame(() => requestAnimationFrame(() => { H.ready = true; }));
}
main().catch((e) => { H.errors.push(String(e)); });
