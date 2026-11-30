// Standalone dev harness for the facts module (client/harness/facts.html). Not part of the game bundle.
//
// A small lawn with 30 plaques taken from world/facts.json (or the 12-fact fixture, padded with clearly
// labelled filler, when that file is not there yet), re-laid on a compact grid so everything is a short walk
// apart. WASD / arrows move the dummy, E reads a plaque, B opens the Almanac, P toggles an info plaque.
// Query: ?quality=phone|laptop|desktop  ?persist=1 (use localStorage)  ?real=1 (real positions + terrain off)
// Scripting: window.__facts (see bottom).

import * as THREE from 'three';
import type { ClassroomFile, DormFile, Fact, FactFile, FactPlace, PoiFile, TunnelFile, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { FIXTURE_FACTS } from './fixture.ts';
import { buildingPlaque, dormPlaque, FactsFeature, renderInfoPlaque, safeLocalStorage, type FactMarkers } from './index.ts';

const params = new URLSearchParams(location.search);
const quality = (['phone', 'laptop', 'desktop'].includes(params.get('quality') ?? '') ? params.get('quality') : 'laptop') as QualityPreset;
const COUNT = 30;

async function getJson<T>(url: string): Promise<T | null> {
  try { const r = await fetch(url); return r.ok ? ((await r.json()) as T) : null; } catch { return null; }
}

/** Gentle rolling lawn so that groundAt visibly matters. */
function groundAt(x: number, z: number): number {
  return 0.55 * Math.sin(x * 0.07) * Math.cos(z * 0.06) + 0.25 * Math.sin((x + z) * 0.11);
}

/** Picks 30 ucla places and lays them out on a jittered 6 x 5 grid around the origin. */
function compact(file: FactFile, pois: PoiFile | null): { file: FactFile; filler: number } {
  const withFacts = new Set(file.facts.map((f) => f.placeId));
  const places: FactPlace[] = file.places.filter((p) => p.zone === 'ucla' && withFacts.has(p.id));
  const facts: Fact[] = [...file.facts];
  let filler = 0;
  // pad with labelled filler (only ever needed with the fixture)
  const names = (pois?.pois ?? []).filter((p) => p.zone === 'ucla' && p.name && (p.landmark || p.kind === 'artwork' || p.kind === 'library')).map((p) => p.name as string);
  for (let i = 0; places.length < COUNT; i++) {
    const name = names[i] ?? `Demo spot ${i + 1}`;
    const id = `place/harness-filler-${i}`;
    if (places.some((p) => p.name === name)) continue;
    places.push({ id, name, zone: 'ucla', pos: [0, 0] });
    facts.push({
      id: `harness-filler-${i}`, placeId: id, title: 'Harness filler', category: 'culture', verifiedAt: '1970-01-01', sourceUrl: '',
      text: 'This plaque only pads the harness to 30 markers. The real fact set comes from world/facts.json.',
    });
    filler++;
  }
  const picked = places.slice(0, COUNT).map((p, i) => {
    const col = i % 6, row = Math.floor(i / 6);
    const jx = Math.sin(i * 12.9898) * 2.2, jz = Math.cos(i * 78.233) * 2.2;
    return { ...p, pos: [(col - 2.5) * 9 + jx, (row - 2) * 9 + jz - 4] as [number, number] };
  });
  const keep = new Set(picked.map((p) => p.id));
  return { file: { ...file, places: picked, facts: facts.filter((f) => keep.has(f.placeId)) }, filler };
}

function lawnTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#8fb66c'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {
    const x = (Math.sin(i * 91.7) * 0.5 + 0.5) * 256, y = (Math.sin(i * 47.3 + 1.7) * 0.5 + 0.5) * 256;
    g.fillStyle = i % 3 ? 'rgba(70,120,60,0.22)' : 'rgba(190,215,130,0.25)';
    g.fillRect(x, y, 2, 3);
  }
  g.strokeStyle = 'rgba(232,222,196,0.85)'; g.lineWidth = 18;
  g.beginPath(); g.moveTo(0, 128); g.lineTo(256, 128); g.moveTo(128, 0); g.lineTo(128, 256); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(8, 8);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

async function main(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const ui = document.getElementById('ui') as HTMLElement;
  const status = document.getElementById('harness-status') as HTMLElement;
  const prompt = document.getElementById('harness-prompt') as HTMLElement;
  const plaqueHost = document.getElementById('harness-plaque') as HTMLElement;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality !== 'phone' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === 'phone' ? 1.5 : 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#bcd9ee');
  scene.fog = new THREE.Fog('#bcd9ee', 70, 190);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
  scene.add(new THREE.HemisphereLight('#eaf4ff', '#7d8f63', 1.25));
  const sun = new THREE.DirectionalLight('#fff3d6', 1.5);
  sun.position.set(30, 60, 20);
  scene.add(sun);

  const groundGeo = new THREE.PlaneGeometry(160, 160, 80, 80);
  groundGeo.rotateX(-Math.PI / 2);
  const gp = groundGeo.getAttribute('position');
  for (let i = 0; i < gp.count; i++) gp.setY(i, groundAt(gp.getX(i), gp.getZ(i)));
  groundGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(groundGeo, new THREE.MeshLambertMaterial({ map: lawnTexture() })));

  // dummy walker (modelled facing -z)
  const dummy = new THREE.Group();
  const cloth = new THREE.MeshLambertMaterial({ color: '#2774ae' });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.75, 4, 10), cloth);
  body.position.y = 0.72;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), new THREE.MeshLambertMaterial({ color: '#f1c9a5' }));
  head.position.y = 1.5;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.1), new THREE.MeshLambertMaterial({ color: '#ffd100' }));
  nose.position.set(0, 1.58, -0.16);
  dummy.add(body, head, nose);
  scene.add(dummy);

  // ---- data ----
  const [realFacts, pois, dorms, classrooms, tunnels, ucla, rosebowl] = await Promise.all([
    getJson<FactFile>('/world/facts.json'), getJson<PoiFile>('/world/pois.json'), getJson<DormFile>('/world/dorms.json'),
    getJson<ClassroomFile>('/world/classrooms.json'), getJson<TunnelFile>('/world/tunnels.json'),
    getJson<Zone>('/world/ucla.json'), getJson<Zone>('/world/rosebowl.json'),
  ]);
  const usingFixture = !realFacts || !Array.isArray(realFacts.facts) || !realFacts.facts.length;
  const source = usingFixture ? FIXTURE_FACTS : realFacts;
  const real = params.get('real') === '1';
  const laid = real ? { file: source, filler: 0 } : compact(source, pois);

  const toast = (text: string): void => {
    let box = ui.querySelector('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; ui.append(box); }
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = text;
    box.append(t);
    setTimeout(() => t.remove(), 2600);
  };

  let refresh = false;
  let markers: FactMarkers;
  const feature = new FactsFeature({
    uiRoot: ui, quality,
    storage: params.get('persist') === '1' ? safeLocalStorage() : null,
    onStamp: (s) => toast(`Stamp collected: ${s[0].name}`),
    onDiscover: () => { refresh = true; },
    onHint: (text) => toast(text),
    onMarkersChanged: (m) => { markers = m; refresh = true; }, // facts replaced while the zone is live
  });
  const zones = [ucla, rosebowl].filter((z): z is Zone => !!z);
  // totals come from the full files; the markers from the compact layout
  feature.setData({ facts: laid.file, pois, dorms, classrooms, tunnels, zones });
  markers = feature.enterZone('ucla', groundAt);
  scene.add(markers.object);
  let interactables = feature.interactables('harness');

  (document.getElementById('harness-buttons') as HTMLElement).append(feature.panel.createHudButton());
  status.textContent = `${laid.file.facts.length} facts at ${markers.field.markers.length} plaques · ${usingFixture ? `FIXTURE data (+${laid.filler} filler)` : 'world/facts.json'} · ${quality}`;

  // ---- info plaque demo ----
  let plaqueOn = false;
  const showPlaque = (which: 'building' | 'dorm' | 'off'): void => {
    plaqueHost.replaceChildren();
    plaqueOn = which !== 'off';
    if (which === 'building') {
      const b = ucla?.buildings.find((x) => x.name === 'Royce Hall') ?? ucla?.buildings.find((x) => x.name);
      if (b) plaqueHost.append(renderInfoPlaque(buildingPlaque(b, { classrooms: classrooms?.classrooms.filter((c) => c.osmBuildingId === b.id).length })));
    } else if (which === 'dorm') {
      const d = dorms?.dorms.find((x) => x.id === 'dykstra-hall') ?? dorms?.dorms[0];
      if (d) plaqueHost.append(renderInfoPlaque(dormPlaque(d)));
    }
  };

  // ---- input ----
  const keys = new Set<string>();
  const pos = new THREE.Vector3(0, 0, 27);
  let yaw = 0;
  let focus: (typeof interactables)[number] | null = null;
  const interact = (): boolean => {
    if (!focus) return false;
    const r = feature.handleInteract(focus);
    interactables = feature.interactables('harness');
    return !!r;
  };
  window.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
    keys.add(e.code);
    if (e.code === 'KeyE') interact();
    if (e.code === 'KeyP') showPlaque(plaqueOn ? 'off' : 'building');
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  const resize = (): void => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  let camDist = 7.5, camHeight = 3.6;
  const look = new THREE.Vector3();
  let last = performance.now();
  let frames = 0;
  const frame = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!feature.panel.isOpen) {
      const mx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const mz = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
      if (mx || mz) {
        const l = Math.hypot(mx, mz), speed = keys.has('ShiftLeft') ? 9 : 4.5;
        pos.x += (mx / l) * speed * dt; pos.z += (mz / l) * speed * dt;
        yaw = Math.atan2(-mx, -mz);
      }
    }
    pos.x = Math.max(-75, Math.min(75, pos.x)); pos.z = Math.max(-75, Math.min(75, pos.z));
    pos.y = groundAt(pos.x, pos.z);
    dummy.position.copy(pos);
    dummy.rotation.y = yaw;
    camera.position.set(pos.x, pos.y + camHeight, pos.z + camDist);
    camera.lookAt(look.set(pos.x, pos.y + 1.1, pos.z - 1.5));

    feature.update(dt, pos.x, pos.z, true);

    if (refresh) { refresh = false; interactables = feature.interactables('harness'); }
    // nearest plaque in reach -> prompt
    let best: typeof focus = null, bestD = Infinity;
    for (const it of interactables) {
      const d = Math.hypot(it.x - pos.x, it.z - pos.z);
      if (d <= it.radius && d < bestD) { best = it; bestD = d; }
    }
    if (best?.id !== focus?.id || best?.prompt !== focus?.prompt) {
      focus = best;
      prompt.style.display = best ? 'block' : 'none';
      if (best) { const k = document.createElement('kbd'); k.textContent = 'E'; prompt.replaceChildren(k, best.prompt); }
    }
    renderer.render(scene, camera);
    frames++;
    requestAnimationFrame(frame);
  };
  prompt.addEventListener('click', () => interact());
  requestAnimationFrame(frame);

  const api = {
    feature, get markers() { return markers; }, usingFixture, scene, laid,
    /** Marker specs (index, placeId, x, z ...). */
    list: () => markers.field.markers.map((m) => ({ index: m.index, placeId: m.placeId, x: m.x, z: m.z, facts: m.factCount })),
    teleport: (x: number, z: number) => { pos.x = x; pos.z = z; },
    /** Stand `offset` metres south of marker i (0 = on it, which triggers proximity discovery). */
    goTo: (i: number, offset = 0, side = 0) => { const m = markers.field.markers[i]; pos.x = m.x + side; pos.z = m.z + offset; yaw = 0; },
    camera: (dist: number, height: number) => { camDist = dist; camHeight = height; },
    interact,
    open: (tab?: 'facts' | 'stamps' | 'landmarks') => feature.panel.setOpen(true, tab),
    close: () => feature.panel.setOpen(false),
    stamp: (c: Parameters<FactsFeature['stamp']>[0], id: string) => feature.stamp(c, id),
    plaque: showPlaque,
    setQuality: (q: QualityPreset) => feature.setQuality(q),
    state: () => ({
      frames, facts: feature.almanac.factCount, visible: markers.visibleCount,
      drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, card: feature.card.queue.current?.fact.id ?? null,
      pending: feature.card.queue.pendingCount, progress: feature.almanac.progress(feature.catalog),
      unresolvedLandmarks: feature.unresolvedLandmarks, landmarks: feature.landmarks.length,
    }),
  };
  (window as unknown as { __facts: typeof api }).__facts = api;
  document.body.dataset.ready = '1';
}

main().catch((err) => {
  console.error(err);
  const s = document.getElementById('harness-status');
  if (s) s.textContent = `harness failed: ${(err as Error).message}`;
});
