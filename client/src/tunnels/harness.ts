// Standalone dev harness for the tunnels module (client/harness/tunnels.html).
//   ?node=<id>      start node (default tn069, the Steam Junction chamber)
//   ?quality=phone|laptop|desktop
//   ?view=top       3D cutaway from above (ceilings are back-face culled) following the player; &span=<metres>
//   ?view=graph     2D debug plan of the whole graph: walkable pieces, walls, features, node ids
//   ?fly=1          no-clip fly camera
// Controls: WASD / arrows move, Shift run, drag mouse to look, E interact, F fly, T top view, G graph, Q quality.
// window.__tun: ready, scene, goto(id), pose({x,z,yaw,pitch}), top(span|0), graph(on), interact(), state(), step(n).

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Zone } from '../../../shared/types.ts';
import { loadTunnelFile, TunnelScene } from './index.ts';
import type { TunnelLayout } from './layout.ts';
import { mapProjection } from './mapview.ts';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game') as HTMLCanvasElement;
const graphCanvas = document.getElementById('graph') as HTMLCanvasElement;
const info = document.getElementById('info')!, promptEl = document.getElementById('prompt')!, toastEl = document.getElementById('toast')!, noteEl = document.getElementById('note')!;

const RADIUS = 0.4, MAX_STEP = 0.3, EYE = 1.6;

interface Item { id: string; kind: string; x: number; z: number; radius: number; prompt: string; owner: string; data?: unknown; }

async function main(): Promise<void> {
  const file = await loadTunnelFile('/');
  let buildings: Zone['buildings'] | undefined;
  try { buildings = ((await (await fetch('/world/ucla.json')).json()) as Zone).buildings; } catch { /* optional */ }

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const camera = new THREE.PerspectiveCamera(72, 1, 0.08, 400);
  const ortho = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 200);

  const items = new Map<string, Item>();
  let toastTimer = 0, locText = '';
  const toast = (text: string): void => { toastEl.textContent = text; toastEl.style.display = 'block'; toastTimer = 4; };

  const scene = new TunnelScene({
    file, buildings, uiRoot: document.getElementById('ui')!,
    quality: (params.get('quality') as QualityPreset | null) ?? 'desktop',
    interactions: {
      add: (item) => { items.set(item.id, item); },
      removeByOwner: (owner) => { for (const [k, v] of items) if (v.owner === owner) items.delete(k); },
    },
    hooks: {
      onExit: (ev) => toast(`EXIT via ${ev.accessKind}: ${ev.name} -> surface (${ev.surfacePos[0].toFixed(0)}, ${ev.surfacePos[1].toFixed(0)})${ev.buildingId ? ' into ' + ev.buildingId : ''}`),
      onStamp: (ev) => { state.stamps = ev.collected; },
      onLocation: (ev) => { locText = `${ev.segmentName ?? ev.nodeLabel ?? ev.nodeId}${ev.real ? ' (real underpass)' : ''}\nabove: ${ev.building?.name ?? ev.building?.id ?? '-'}`; },
      toast,
    },
  });
  noteEl.textContent = scene.disclaimer;

  // a stand-in avatar so dynamic (lit) objects can be judged against the baked shell
  const avatar = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 4, 10), new THREE.MeshLambertMaterial({ color: 0x3f7fd0 }));
  scene.scene.add(avatar);

  const state = { x: 0, z: 0, y: 0, yaw: 0, pitch: 0, fly: params.get('fly') === '1', flyY: 0, top: 0, graph: false, stamps: 0, fps: 0 };
  const pos = { x: 0, z: 0 };

  const goto = (nodeId: string): void => {
    const p = scene.entryPoint(nodeId);
    state.x = p.x; state.z = p.z; state.y = p.y; state.yaw = p.yaw; state.pitch = 0; state.flyY = p.y + EYE;
    scene.prebuildAround(p.x, p.z);
  };
  scene.enter(null);
  goto(params.get('node') ?? 'tn069');
  if (params.get('view') === 'top') state.top = Number(params.get('span') ?? 60);
  if (params.get('view') === 'graph') state.graph = true;

  // ---- input
  const keys = new Set<string>();
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'KeyE') interact();
    if (e.code === 'KeyF') { state.fly = !state.fly; state.flyY = state.y + EYE; }
    if (e.code === 'KeyT') state.top = state.top ? 0 : 60;
    if (e.code === 'KeyG') setGraph(!state.graph);
    if (e.code === 'KeyQ') { const order: QualityPreset[] = ['phone', 'laptop', 'desktop']; scene.setQuality(order[(order.indexOf(scene.quality) + 1) % 3]); }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  let drag = false;
  canvas.addEventListener('pointerdown', (e) => { drag = true; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => { drag = false; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    state.yaw -= e.movementX * 0.004;
    state.pitch = Math.max(-1.4, Math.min(1.4, state.pitch - e.movementY * 0.004));
  });
  canvas.addEventListener('wheel', (e) => { if (state.top) state.top = Math.max(15, Math.min(400, state.top * (1 + Math.sign(e.deltaY) * 0.15))); });

  const nearest = (): Item | null => {
    let best: Item | null = null, bd = Infinity;
    for (const it of items.values()) { const d = Math.hypot(it.x - state.x, it.z - state.z); if (d <= it.radius && d < bd) { bd = d; best = it; } }
    return best;
  };
  const interact = (): boolean => { const it = nearest(); return it ? scene.handleInteract(it) : false; };

  const resize = (): void => {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    graphCanvas.width = w; graphCanvas.height = h;
    if (state.graph) drawGraph(scene.layout, graphCanvas, state);
  };
  window.addEventListener('resize', resize);
  const setGraph = (on: boolean): void => { state.graph = on; graphCanvas.style.display = on ? 'block' : 'none'; if (on) drawGraph(scene.layout, graphCanvas, state); };
  resize();
  setGraph(state.graph);

  const step = (dt: number): void => {
    // movement exactly like PlayerController: sub-steps of <= 0.3 m, resolveCircle after each
    const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const speed = keys.has('ShiftLeft') ? 10.5 : 5;
    const sin = Math.sin(state.yaw), cos = Math.cos(state.yaw);
    const dx = (-sin * f + cos * r) * speed * dt, dz = (-cos * f - sin * r) * speed * dt;
    if (state.fly) {
      state.x += dx * 2; state.z += dz * 2;
      state.flyY += ((keys.has('Space') ? 1 : 0) - (keys.has('KeyC') ? 1 : 0)) * 6 * dt + Math.sin(state.pitch) * f * speed * 2 * dt;
    } else {
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MAX_STEP));
      pos.x = state.x; pos.z = state.z;
      for (let i = 0; i < n; i++) { pos.x += dx / n; pos.z += dz / n; scene.collider.resolveCircle(pos, RADIUS, state.y); }
      state.x = pos.x; state.z = pos.z;
      state.y = scene.groundAt(state.x, state.z);
    }
    scene.update(dt, camera, state.x, state.z);
    avatar.position.set(state.x, state.y + 0.85, state.z);
  };

  const render = (): void => {
    const eyeY = state.fly ? state.flyY : state.y + EYE;
    if (state.top) {
      const span = state.top, aspect = window.innerWidth / window.innerHeight;
      ortho.left = -span * aspect / 2; ortho.right = span * aspect / 2; ortho.top = span / 2; ortho.bottom = -span / 2;
      ortho.position.set(state.x, state.y + 60, state.z);
      ortho.up.set(0, 0, -1); ortho.lookAt(state.x, state.y, state.z);
      ortho.updateProjectionMatrix();
      const fog = scene.scene.fog; scene.scene.fog = null;
      avatar.visible = true;
      renderer.render(scene.scene, ortho);
      scene.scene.fog = fog;
    } else {
      camera.position.set(state.x, eyeY, state.z);
      camera.rotation.set(state.pitch, state.yaw, 0, 'YXZ');
      avatar.visible = false;
      renderer.render(scene.scene, camera);
    }
  };

  let last = performance.now(), acc = 0, frames = 0;
  const loop = (now: number): void => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    step(dt);
    render();
    acc += dt; frames++;
    if (acc >= 0.5) {
      state.fps = Math.round(frames / acc); acc = 0; frames = 0;
      const st = scene.stats(), ri = renderer.info.render;
      const exit = scene.nav.nearestExit(scene.nav.nearestNode(state.x, state.z)!.id);
      info.innerHTML = `<b>tunnels harness</b>  ${scene.quality}  ${state.fps} fps  ${state.fly ? 'FLY' : 'walk'}\n` +
        `pos ${state.x.toFixed(1)}, ${state.z.toFixed(1)}  y ${state.y.toFixed(2)}\n${locText}\n` +
        `nearest exit: ${exit ? exit.node.label + ' ' + Math.round(exit.distance) + ' m' : '-'}\n` +
        `clusters ${st.loaded}/${st.clusters}  tris ${(st.triangles / 1000).toFixed(1)}k  calls ${ri.calls}  drawn ${(ri.triangles / 1000).toFixed(1)}k\n` +
        `explored ${(scene.explored.fraction * 100).toFixed(1)}%  stamps ${scene.collected.size}/${scene.decor.stamps.length}\n` +
        `WASD move · drag look · E use · F fly · T top · G graph · Q quality`;
    }
    const it = nearest();
    promptEl.style.display = it ? 'block' : 'none';
    if (it) promptEl.textContent = `E — ${it.prompt}`;
    if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) toastEl.style.display = 'none'; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  (window as unknown as { __tun: unknown }).__tun = {
    scene, renderer,
    goto,
    pose: (p: { x?: number; z?: number; yaw?: number; pitch?: number }): void => {
      if (p.x !== undefined) state.x = p.x; if (p.z !== undefined) state.z = p.z;
      if (p.yaw !== undefined) state.yaw = p.yaw; if (p.pitch !== undefined) state.pitch = p.pitch;
      const y = scene.layout.floorAt(state.x, state.z, state.y); if (Number.isFinite(y)) state.y = y;
      scene.prebuildAround(state.x, state.z);
    },
    /** Move along the current heading by `d` metres with collision. */
    walk: (d: number): void => {
      const n = Math.ceil(Math.abs(d) / MAX_STEP), s = d / n;
      pos.x = state.x; pos.z = state.z;
      for (let i = 0; i < n; i++) { pos.x += -Math.sin(state.yaw) * s; pos.z += -Math.cos(state.yaw) * s; scene.collider.resolveCircle(pos, RADIUS, state.y); state.y = scene.groundAt(pos.x, pos.z); scene.update(0.016, camera, pos.x, pos.z); }
      state.x = pos.x; state.z = pos.z;
    },
    top: (span: number): void => { state.top = span; },
    graph: setGraph,
    fly: (on: boolean): void => { state.fly = on; state.flyY = state.y + EYE; },
    interact,
    nearest: (): string | null => nearest()?.prompt ?? null,
    state: () => ({ ...state, stats: scene.stats(), calls: renderer.info.render.calls, items: items.size }),
  };
  document.body.dataset.ready = '1';
}

/** 2D debug plan of the whole graph: every walkable piece, every wall, features and node ids. */
function drawGraph(layout: TunnelLayout, c: HTMLCanvasElement, state: { x: number; z: number }): void {
  const g = c.getContext('2d')!;
  const w = c.width, h = c.height;
  const pr = mapProjection(layout, w, h, 30);
  const X = (x: number): number => pr.ox + x * pr.scale, Y = (z: number): number => pr.oy + z * pr.scale;
  g.fillStyle = '#0a1013'; g.fillRect(0, 0, w, h);
  for (const p of layout.pieces) {
    g.fillStyle = p.owner === 'node' ? '#5b4a2a' : layout.segs[p.index].seg.source === 'osm' ? '#2c5a78' : layout.segs[p.index].stairs ? '#7a3a6a' : '#3a4a3a';
    g.beginPath(); p.ring.forEach((q, i) => (i ? g.lineTo(X(q[0]), Y(q[1])) : g.moveTo(X(q[0]), Y(q[1])))); g.closePath(); g.fill();
  }
  g.lineWidth = 1;
  for (const wall of layout.walls) {
    g.strokeStyle = wall.feature ? '#ff5cf0' : '#c8d2d6';
    g.beginPath(); g.moveTo(X(wall.ax), Y(wall.az)); g.lineTo(X(wall.bx), Y(wall.bz)); g.stroke();
  }
  g.font = '9px monospace'; g.textBaseline = 'middle';
  for (const n of layout.nodes) {
    const k = n.node.kind;
    g.fillStyle = k === 'access' ? '#7dffa0' : k === 'chamber' ? '#ffd98a' : k === 'deadend' ? '#ff6b5a' : '#8899a0';
    g.fillRect(X(n.node.pos[0]) - 1.5, Y(n.node.pos[1]) - 1.5, 3, 3);
    if (pr.scale > 0.9 || k !== 'junction') g.fillText(n.node.id.slice(2), X(n.node.pos[0]) + 3, Y(n.node.pos[1]) - 4);
  }
  g.strokeStyle = '#ff3d3d'; g.lineWidth = 2; g.beginPath(); g.arc(X(state.x), Y(state.z), 7, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#ffb347'; g.font = 'bold 14px monospace'; g.textBaseline = 'top';
  g.fillText(`TUNNEL GRAPH (debug): ${layout.nodes.length} nodes, ${layout.segs.length} segments, ${layout.walls.length} walls, ${layout.pieces.length} pieces`, 12, 10);
  g.fillStyle = '#7f949e'; g.font = '11px monospace';
  g.fillText('green: imagined bores · blue: real OSM underpasses · brown: junction boxes / chambers · purple: stairs · magenta: walls with a feature', 12, 30);
}

main().catch((err) => { info.textContent = `harness failed: ${String(err)}`; console.error(err); });
