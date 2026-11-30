// Standalone dev harness for the materials module: http://localhost:5209/harness/materials.html
//
// A slice of the real world/ucla.json (Royce / Powell / Kerckhoff neighbourhood) extruded into prisms with the
// campus building material: brick halls with arched or punched windows, concrete with ribbon windows, one glass
// curtain-wall block, terracotta skirt roofs, plus a ground sheet and a row of tile swatch cubes / trunks on
// the `surface` material.
//
// URL params: ?preset=phone|laptop|desktop  ?night=0..1  ?wet=0..1  ?view=street|close|graze|brick|parallaxA|parallaxB|styles|aerial|swatch|far|wet
//             ?ao=<inner-corner AO strength, default 0.15>  ?aniso=<cap on texture anisotropy, for cost experiments>
//             ?cam=x,y,z,tx,ty,tz  ?atlas=1 (show the albedo atlas)  ?tone=0  ?hud=0
// Test handle: window.__materials = { ready, setView, setCamera, setNight, setWet, info }.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import {
  CampusMaterials, Tile, WindowStyle, bakeGroundAO, createCampusVertexBuffers, facadeAttributes, facadeStyleFor,
  fillSurfaceAttributes, ringArea, setCampusAttributes,
  type CampusVertexBuffers, type FacadeStyle, type WallSegment,
} from './index.ts';
import { hash01 } from './noise.ts';
import { FRAGMENT_PARS } from './shaders.ts';

const params = new URLSearchParams(location.search);
const preset = (['phone', 'laptop', 'desktop'].includes(params.get('preset') ?? '') ? params.get('preset') : 'laptop') as QualityPreset;
const num = (k: string, d: number): number => { const v = parseFloat(params.get(k) ?? ''); return Number.isFinite(v) ? v : d; };

const canvas = document.getElementById('c') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLDivElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: preset !== 'phone', powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset === 'phone' ? 1 : 2));
if (params.get('tone') !== '0') { renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0; }

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 2500);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = false;
controls.maxPolarAngle = Math.PI * 0.495;

const hemi = new THREE.HemisphereLight('#dcebff', '#8a8468', 1.0);
const sun = new THREE.DirectionalLight('#fff1d8', 3.0);
scene.add(hemi, sun);
scene.fog = new THREE.Fog('#b9cde4', 400, 1600);

// ---------------------------------------------------------------- geometry accumulation

class Accumulator {
  private parts: { buf: CampusVertexBuffers; index: ArrayLike<number> }[] = [];
  private vertices = 0;
  private indices = 0;
  push(buf: CampusVertexBuffers, index: ArrayLike<number>): void {
    this.parts.push({ buf, index });
    this.vertices += buf.count; this.indices += index.length;
  }
  build(): THREE.BufferGeometry {
    const all = createCampusVertexBuffers(this.vertices);
    const index = new Uint32Array(this.indices);
    let v = 0, i = 0;
    for (const { buf, index: idx } of this.parts) {
      all.position.set(buf.position, v * 3); all.normal.set(buf.normal, v * 3);
      all.aUv.set(buf.aUv, v * 4); all.aSurf.set(buf.aSurf, v * 3); all.aTint.set(buf.aTint, v * 3);
      all.aWinA.set(buf.aWinA, v * 4); all.aWinB.set(buf.aWinB, v * 4);
      for (let k = 0; k < idx.length; k++) index[i + k] = idx[k] + v;
      v += buf.count; i += idx.length;
    }
    const g = setCampusAttributes(new THREE.BufferGeometry(), all, true);
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeBoundingSphere();
    return g;
  }
}

function cleanRing(ring: readonly XZ[]): XZ[] {
  const out: XZ[] = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.08) out.push([p[0], p[1]]);
  }
  while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.08) out.pop();
  return out;
}

/** Wall segments of one ring, segment i <-> ring edge i. Normals point away from the building mass. */
function ringSegments(ring: XZ[], y0: number, y1: number, hole: boolean): WallSegment[] {
  const sign = (ringArea(ring) > 0 ? 1 : -1) * (hole ? -1 : 1);
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    return { ax: a[0], az: a[1], bx: b[0], bz: b[1], y0, y1, nx: sign * dz / len, nz: -sign * dx / len };
  });
}

/** Mitred offset of a ring by `d` metres INTO the building mass; null when the offset would fold over. */
function insetRing(ring: XZ[], segs: WallSegment[], d: number): XZ[] | null {
  const n = ring.length;
  const out: XZ[] = [];
  for (let i = 0; i < n; i++) {
    const s0 = segs[(i + n - 1) % n], s1 = segs[i];
    let mx = s0.nx + s1.nx, mz = s0.nz + s1.nz;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-3) return null;
    mx /= ml; mz /= ml;
    const k = Math.min(2.5, 1 / Math.max(0.2, mx * s1.nx + mz * s1.nz));
    out.push([ring[i][0] - mx * d * k, ring[i][1] - mz * d * k]);
  }
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], a2 = out[i], b2 = out[(i + 1) % n];
    if ((b[0] - a[0]) * (b2[0] - a2[0]) + (b[1] - a[1]) * (b2[1] - a2[1]) <= 0.05) return null;
  }
  return out;
}

function addCap(acc: Accumulator, outer: XZ[], holes: XZ[][], y: number, tile: number, tint: readonly [number, number, number]): void {
  const all = holes.length ? outer.concat(...holes) : outer;
  let tris: number[][];
  try {
    tris = THREE.ShapeUtils.triangulateShape(outer.map((p) => new THREE.Vector2(p[0], p[1])), holes.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1]))));
  } catch { return; }
  const buf = createCampusVertexBuffers(all.length);
  for (let i = 0; i < all.length; i++) {
    buf.position[i * 3] = all[i][0]; buf.position[i * 3 + 1] = y; buf.position[i * 3 + 2] = all[i][1];
    buf.normal[i * 3 + 1] = 1;
  }
  fillSurfaceAttributes(buf, 0, all.length, tile, tint);
  const index: number[] = [];
  for (const t of tris) {
    const p0 = all[t[0]], p1 = all[t[1]], p2 = all[t[2]];
    if (!p0 || !p1 || !p2) continue;
    // a positively-wound xz triangle faces down: flip it so the cap faces up
    const positive = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]) > 0;
    if (positive) index.push(t[0], t[2], t[1]); else index.push(t[0], t[1], t[2]);
  }
  acc.push(buf, index);
}

/** Sloped tile skirt from the eave ring up to its inset ring: explicit UVs so the barrel tiles run down the slope. */
function addSkirt(acc: Accumulator, ring: XZ[], inset: XZ[], segs: WallSegment[], uvx: Float32Array, y: number, rise: number, tint: readonly [number, number, number]): void {
  const n = ring.length;
  const buf = createCampusVertexBuffers(n * 4);
  const index: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = segs[i], j = (i + 1) % n;
    const tx = s.nz, tz = -s.nx; // T = up x N
    const run = (inset[i][0] - ring[i][0]) * -s.nx + (inset[i][1] - ring[i][1]) * -s.nz; // horizontal depth of the slope
    const slope = Math.hypot(run, rise);
    const ny = run / slope, nh = rise / slope;
    const ua = uvx[i * 16], ub = uvx[i * 16 + 4]; // perimeter u of a-bottom / b-bottom from facadeAttributes
    const pts: [number, number, number, number, number][] = [
      [ring[i][0], y, ring[i][1], ua, 0],
      [ring[j][0], y, ring[j][1], ub, 0],
      [inset[j][0], y + rise, inset[j][1], ub + (inset[j][0] - ring[j][0]) * tx + (inset[j][1] - ring[j][1]) * tz, slope],
      [inset[i][0], y + rise, inset[i][1], ua + (inset[i][0] - ring[i][0]) * tx + (inset[i][1] - ring[i][1]) * tz, slope],
    ];
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k, p = pts[k];
      buf.position[v * 3] = p[0]; buf.position[v * 3 + 1] = p[1]; buf.position[v * 3 + 2] = p[2];
      buf.normal[v * 3] = s.nx * nh; buf.normal[v * 3 + 1] = ny; buf.normal[v * 3 + 2] = s.nz * nh;
      buf.aUv[v * 4] = p[3]; buf.aUv[v * 4 + 1] = p[4];
      buf.aSurf[v * 3] = Tile.RoofTile; buf.aSurf[v * 3 + 1] = 1; buf.aSurf[v * 3 + 2] = -1;
      buf.aTint[v * 3] = tint[0]; buf.aTint[v * 3 + 1] = tint[1]; buf.aTint[v * 3 + 2] = tint[2];
      buf.aWinA[v * 4] = 1; buf.aWinA[v * 4 + 1] = 1; buf.aWinA[v * 4 + 2] = slope;
      buf.aWinB[v * 4 + 3] = WindowStyle.None;
    }
    const ccw = (ring[j][0] - ring[i][0]) * s.nz - (ring[j][1] - ring[i][1]) * s.nx > 0;
    const v0 = i * 4;
    if (ccw) index.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3); else index.push(v0, v0 + 2, v0 + 1, v0, v0 + 3, v0 + 2);
  }
  acc.push(buf, index);
}

function addBuilding(acc: Accumulator, b: Building, override?: Partial<FacadeStyle>): void {
  const style: FacadeStyle = { ...facadeStyleFor(b), ...override };
  const y0 = b.minHeight ?? 0, y1 = Math.max(b.height, y0 + 0.5);
  const rings = [cleanRing(b.footprint), ...(b.holes ?? []).map(cleanRing)].filter((r) => r.length >= 3);
  if (!rings.length) return;
  const ringSegs = rings.map((r, i) => ringSegments(r, y0, y1, i > 0));
  const walls = ringSegs.map((segs) => facadeAttributes(b, segs, style));
  for (const w of walls) {
    // inner-corner AO only: the facade shader has its own analytic ground term
    const ao = bakeGroundAO(w.position, w.normal, { indices: w.index, groundStrength: 0, cornerStrength: num('ao', 0.15) });
    for (let v = 0; v < w.count; v++) w.aSurf[v * 3 + 1] = ao[v];
    acc.push(w, w.index);
  }
  const roofTint: [number, number, number] = [0.92 + (style.seed % 16) / 100, 0.92 + (style.seed % 16) / 100, 0.92 + (style.seed % 16) / 100];
  if (style.roofTile === Tile.RoofTile) {
    for (const d of [2.4, 1.4, 0.7]) {
      const insets = rings.map((r, i) => insetRing(r, ringSegs[i], d));
      if (insets.some((r) => !r)) continue;
      const rise = d * 0.62;
      rings.forEach((r, i) => addSkirt(acc, r, insets[i] as XZ[], ringSegs[i], walls[i].aUv, y1, rise, roofTint));
      addCap(acc, insets[0] as XZ[], insets.slice(1) as XZ[][], y1 + rise, Tile.RoofTile, roofTint);
      return;
    }
  }
  addCap(acc, rings[0], rings.slice(1), y1, style.roofTile === Tile.RoofTile ? Tile.Gravel : style.roofTile, roofTint);
}

// ---------------------------------------------------------------- surface-material props

function surfaceGeometry(g: THREE.BufferGeometry, tile: number, tint: readonly [number, number, number] = [1, 1, 1], ao = 1): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  out.deleteAttribute('uv');
  const n = out.getAttribute('position').count;
  const surf = new Float32Array(n * 3), tintA = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    surf[i * 3] = tile; surf[i * 3 + 1] = ao; surf[i * 3 + 2] = -1;
    tintA[i * 3] = tint[0]; tintA[i * 3 + 1] = tint[1]; tintA[i * 3 + 2] = tint[2];
  }
  out.setAttribute('aSurf', new THREE.BufferAttribute(surf, 3));
  out.setAttribute('aTint', new THREE.BufferAttribute(tintA, 3));
  return out;
}

function buildSurfaces(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const CELL = 24;
  for (let z = bounds.minZ; z < bounds.maxZ; z += CELL) {
    for (let x = bounds.minX; x < bounds.maxX; x += CELL) {
      // a street along z ~ -130, paved court around Royce/Powell, grass elsewhere
      const cz = z + CELL / 2, cx = x + CELL / 2;
      let tile: number = Tile.Grass;
      if (Math.abs(cz + 132) < 13) tile = Tile.Asphalt;
      else if (cx > 60 && cx < 300 && cz > -190 && cz < -70) tile = Tile.Pavers;
      else if (Math.abs(cx - 100) < 13 || Math.abs(cz - 10) < 13) tile = Tile.ConcreteSmooth;
      const q = new THREE.PlaneGeometry(CELL, CELL);
      q.rotateX(-Math.PI / 2);
      q.translate(cx, 0, cz);
      parts.push(surfaceGeometry(q, tile));
    }
  }
  // swatch cubes: every tile through the world-projected path, standing on the street
  for (let t = 0; t < 16; t++) {
    const c = new THREE.BoxGeometry(3, 3, 3);
    c.translate(120 + t * 4.2, 1.5, -136);
    parts.push(surfaceGeometry(c, t));
  }
  // tree trunks + rounded bollards: curved surfaces exercise the triplanar blend
  for (let i = 0; i < 6; i++) {
    const trunk = new THREE.CylinderGeometry(0.35, 0.45, 5, 14, 1);
    trunk.translate(124 + i * 11, 2.5, -124);
    parts.push(surfaceGeometry(trunk, Tile.Bark));
    const crown = new THREE.SphereGeometry(2.4, 14, 10);
    crown.translate(124 + i * 11, 6.2, -124);
    parts.push(surfaceGeometry(crown, Tile.Grass, [0.75, 0.9, 0.7]));
    const ball = new THREE.SphereGeometry(0.7, 16, 12);
    ball.translate(128 + i * 11, 0.7, -141);
    parts.push(surfaceGeometry(ball, i % 2 ? Tile.Stone : Tile.ConcreteBoard));
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

// ---------------------------------------------------------------- environment / views

function applyEnvironment(mats: CampusMaterials, night: number, wet: number): void {
  const day = 1 - night;
  const sunDir = new THREE.Vector3(-0.5, 0.72, 0.48).normalize();
  sun.position.copy(sunDir).multiplyScalar(500);
  sun.color.set('#fff1d8').lerp(new THREE.Color('#9db4ff'), night);
  sun.intensity = 3.0 * day + 0.5 * night;
  hemi.color.set('#dcebff').lerp(new THREE.Color('#34436b'), night);
  hemi.groundColor.set('#8a8468').lerp(new THREE.Color('#15161c'), night);
  hemi.intensity = 1.5 * day + 0.9 * night;
  const zenith = new THREE.Color().setRGB(0.16, 0.34, 0.72).lerp(new THREE.Color().setRGB(0.004, 0.006, 0.02), night);
  const horizon = new THREE.Color().setRGB(0.6, 0.74, 0.9).lerp(new THREE.Color().setRGB(0.02, 0.028, 0.06), night);
  if (wet > 0) { zenith.lerp(new THREE.Color(0.35, 0.38, 0.42), wet * 0.7 * day); horizon.lerp(new THREE.Color(0.55, 0.57, 0.6), wet * 0.7 * day); }
  const bg = horizon.clone().lerp(zenith, 0.35);
  scene.background = bg;
  (scene.fog as THREE.Fog).color.copy(bg);
  mats.env.update({ night, wetness: wet, sunDir, skyZenith: zenith, skyHorizon: horizon });
}

const VIEWS: Record<string, [number, number, number, number, number, number]> = {
  // eye x,y,z  target x,y,z   (Royce Hall's south front is the wall z = -164, x 130..205)
  street: [104, 13, -112, 178, 13, -185],
  close: [176, 5.5, -151, 166, 8.5, -164],
  graze: [139.5, 8.3, -161.6, 190, 8.6, -164.6],
  brick: [160, 1.9, -161.8, 162.2, 1.75, -164],
  // the same ground-floor windows from two positions: the rooms behind them shift with the viewpoint
  parallaxA: [150.5, 2.6, -158.5, 157, 2.6, -164],
  parallaxB: [163.5, 2.6, -158.5, 157, 2.6, -164],
  // glass curtain wall (Kinsey, demo override) in front of board-formed concrete with ribbon windows (Knudsen)
  styles: [296, 16, 146, 250, 15, 86],
  aerial: [60, 170, 150, 150, 0, -70],
  swatch: [152, 6, -124, 153, 1.5, -137],
  far: [-170, 45, 250, 150, 10, -60],
  wet: [112, 2.2, -146, 170, 4, -164],
};

async function main(): Promise<void> {
  const t0 = performance.now();
  const mats = await CampusMaterials.createAsync({ preset, maxAnisotropy: Math.min(renderer.capabilities.getMaxAnisotropy(), num('aniso', 16)) }, (f) => { hud.textContent = `generating atlas ${(f * 100).toFixed(0)} %`; });
  const atlasMs = performance.now() - t0;

  const zone = await (await fetch('/world/ucla.json')).json() as Zone;
  const slice = zone.buildings.filter((b) => b.centroid[0] > -10 && b.centroid[0] < 340 && b.centroid[1] > -290 && b.centroid[1] < 130);
  const acc = new Accumulator();
  for (const b of slice) {
    let override: Partial<FacadeStyle> | undefined;
    // DEMO ONLY (not what facadeStyleFor would pick): the slice has no office/commercial buildings, so two
    // plain boxes are re-dressed to get every window style on screen.
    if (b.name === 'Kinsey Teaching Pavilion') override = { wallTile: Tile.Glass, trimTile: Tile.Metal, roofTile: Tile.Gravel, windowStyle: WindowStyle.Curtain, bay: 3.0, winW: 0.95, winH: 0.74, sill: 0.06, tint: [1, 1, 1] };
    if (b.name === 'Knudsen Hall') override = { wallTile: Tile.ConcreteBoard, trimTile: Tile.ConcreteSmooth, roofTile: Tile.Gravel, windowStyle: WindowStyle.Ribbon, bay: 4.2, winW: 0.9, winH: 0.46, sill: 0.28, tint: [1, 1, 1] };
    try { addBuilding(acc, b, override); } catch (err) { console.warn('[materials harness] skipped', b.id, err); }
  }
  const buildingGeom = acc.build();
  const buildings = new THREE.Mesh(buildingGeom, mats.building);
  const surfaceGeom = buildSurfaces({ minX: -60, maxX: 396, minZ: -330, maxZ: 174 });
  const surfaces = new THREE.Mesh(surfaceGeom, mats.surface);
  scene.add(buildings, surfaces);

  let night = Math.min(1, Math.max(0, num('night', 0)));
  let wet = Math.min(1, Math.max(0, num('wet', 0)));
  applyEnvironment(mats, night, wet);

  let dirty = true;
  const setCamera = (ex: number, ey: number, ez: number, tx: number, ty: number, tz: number): void => {
    camera.position.set(ex, ey, ez); controls.target.set(tx, ty, tz); controls.update(); dirty = true;
  };
  const setView = (name: string): void => { const v = VIEWS[name] ?? VIEWS.street; setCamera(...v); };
  const cam = (params.get('cam') ?? '').split(',').map(Number);
  if (cam.length === 6 && cam.every(Number.isFinite)) setCamera(cam[0], cam[1], cam[2], cam[3], cam[4], cam[5]);
  else setView(params.get('view') ?? 'street');
  controls.addEventListener('change', () => { dirty = true; });

  const resize = (): void => {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    dirty = true;
  };
  window.addEventListener('resize', resize);
  resize();

  if (params.get('atlas') === '1') showAtlas(mats);

  const ui = document.getElementById('ui') as HTMLDivElement;
  const link = (label: string, q: Record<string, string>): string => {
    const p = new URLSearchParams(location.search);
    for (const k in q) p.set(k, q[k]);
    return `<a href="?${p.toString()}">${label}</a>`;
  };
  ui.innerHTML = `preset: ${(['phone', 'laptop', 'desktop'] as const).map((p) => (p === preset ? `<b>${p}</b>` : link(p, { preset: p }))).join(' ')}`
    + ` &nbsp; view: ${Object.keys(VIEWS).map((v) => `<a href="#" data-view="${v}">${v}</a>`).join(' ')}`
    + ` &nbsp; night <input id="night" type="range" min="0" max="1" step="0.01" value="${night}">`
    + ` wet <input id="wet" type="range" min="0" max="1" step="0.01" value="${wet}">`;
  ui.querySelectorAll<HTMLAnchorElement>('a[data-view]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); setView(a.dataset.view as string); }));
  const setNight = (v: number): void => { night = v; applyEnvironment(mats, night, wet); dirty = true; };
  const setWet = (v: number): void => { wet = v; applyEnvironment(mats, night, wet); dirty = true; };
  (document.getElementById('night') as HTMLInputElement).addEventListener('input', (e) => setNight(parseFloat((e.target as HTMLInputElement).value)));
  (document.getElementById('wet') as HTMLInputElement).addEventListener('input', (e) => setWet(parseFloat((e.target as HTMLInputElement).value)));

  let frames = 0, lastMs = 0;
  const frame = (): void => {
    requestAnimationFrame(frame);
    if (!dirty) return;
    dirty = false;
    const t = performance.now();
    renderer.render(scene, camera);
    lastMs = performance.now() - t;
    frames++;
    if (params.get('hud') !== '0') {
      const i = renderer.info;
      hud.textContent = `materials harness - preset ${preset} (atlas ${mats.pixels.layout.size}px, generated in ${atlasMs.toFixed(0)} ms)\n`
        + `${slice.length} buildings, draw calls ${i.render.calls}, triangles ${i.render.triangles}, textures ${i.memory.textures}, submit ${lastMs.toFixed(1)} ms\n`
        + `night ${night.toFixed(2)}  wet ${wet.toFixed(2)}  cam ${camera.position.toArray().map((v) => v.toFixed(1)).join(',')}`;
    } else hud.textContent = '';
  };
  frame();

  (window as unknown as Record<string, unknown>).__materials = {
    setView, setCamera, setNight, setWet, gpuHashCheck,
    /** Rough frame cost: n full renders, each forced to complete by reading one pixel back; returns ms per frame. */
    bench: (n = 20, baseline = false): number => {
      // baseline = true renders the same geometry with a stock untextured MeshStandardMaterial for comparison
      const stock = baseline ? new THREE.MeshStandardMaterial({ color: 0x999999 }) : null;
      scene.overrideMaterial = stock;
      const gl = renderer.getContext();
      const px = new Uint8Array(4);
      const once = (): void => { renderer.render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      once();
      const t = performance.now();
      for (let k = 0; k < n; k++) once();
      const ms = (performance.now() - t) / n;
      scene.overrideMaterial = null; stock?.dispose(); dirty = true;
      return ms;
    },
    info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, frames, atlasMs, buildings: slice.length, preset }),
    dispose: () => { buildingGeom.dispose(); surfaceGeom.dispose(); mats.dispose(); controls.dispose(); renderer.dispose(); },
  };
  document.body.dataset.ready = '1';
}

/**
 * GPU self-test: evaluates the shader's campusHash on a 32 x 32 grid of (col, row) cells (negative indices
 * included) for a few seeds / salts, reads the 24-bit results back and compares them with the CPU hash01.
 * Returns the number of mismatching cells (0 = the CPU reference and the GPU agree bit for bit).
 */
function gpuHashCheck(): { cells: number; mismatches: number } {
  const N = 32;
  const rt = new THREE.WebGLRenderTarget(N, N, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSeed: { value: 0 }, uSalt: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${FRAGMENT_PARS}
      uniform float uSeed; uniform float uSalt;
      void main() {
        vec2 c = floor(gl_FragCoord.xy) - vec2(11.0, 5.0);
        float v = campusHash(c.x, c.y, uSeed, uSalt) * 16777216.0;
        gl_FragColor = vec4(floor(v / 65536.0), mod(floor(v / 256.0), 256.0), mod(v, 256.0), 255.0) / 255.0;
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const cam = new THREE.Camera();
  const buf = new Uint8Array(N * N * 4);
  let mismatches = 0, cells = 0;
  const prevTone = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  for (const [seed, salt] of [[0, 0], [1, 1], [51234, 9], [65535, 11], [200 * 256 + 37, 2]]) {
    mat.uniforms.uSeed.value = seed; mat.uniforms.uSalt.value = salt;
    renderer.setRenderTarget(rt);
    renderer.render(quad, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, N, N, buf);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const o = (y * N + x) * 4;
      const gpu = buf[o] * 65536 + buf[o + 1] * 256 + buf[o + 2];
      if (gpu !== hash01(x - 11, y - 5, seed, salt) * 16777216) mismatches++;
      cells++;
    }
  }
  renderer.setRenderTarget(null);
  renderer.toneMapping = prevTone;
  rt.dispose(); mat.dispose(); quad.geometry.dispose();
  return { cells, mismatches };
}

/** Paint the albedo atlas into a 2D canvas overlay (bottom row of the texture at the bottom). */
function showAtlas(mats: CampusMaterials): void {
  const { albedo, layout } = mats.pixels;
  const c = document.createElement('canvas');
  c.width = c.height = layout.size;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const img = ctx.createImageData(layout.size, layout.size);
  for (let y = 0; y < layout.size; y++) {
    const src = (layout.size - 1 - y) * layout.size * 4;
    for (let x = 0; x < layout.size * 4; x += 4) {
      img.data[y * layout.size * 4 + x] = albedo[src + x]; img.data[y * layout.size * 4 + x + 1] = albedo[src + x + 1];
      img.data[y * layout.size * 4 + x + 2] = albedo[src + x + 2]; img.data[y * layout.size * 4 + x + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  c.style.cssText = 'position:fixed;inset:0;margin:auto;height:100vh;width:100vh;image-rendering:auto;z-index:5';
  document.body.appendChild(c);
}

main().catch((err) => { console.error(err); hud.textContent = `harness failed: ${String(err)}`; });
