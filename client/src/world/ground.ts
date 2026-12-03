// Flat world layers: ground plane, land-use areas, roads (with centre lines) and
// footpaths. All layers are drawn first, in a fixed order, with depth testing and
// depth writing off — so there is no z-fighting between coplanar layers at any
// distance, and everything drawn afterwards (buildings, props, avatars) covers them.

import * as THREE from 'three';
import type { Area, Polyline, XZ, Zone } from '../../../shared/types.ts';
import { COVERED_GLSL, coveredUniforms } from './covered.ts';
import { DETAIL_GLSL, detailUniforms, groundDetail, type GroundDetail } from './groundDetail.ts';
import { appendRibbon } from './ribbon.ts';
import { groundIrradiance, groundTint, LIGHTING, SKY } from './sky.ts';
import type { GroundImage, Terrain } from './terrain.ts';
import { groundTexture } from './textures.ts';
import { requireJson } from '../data/json.ts';
import type { ZoneId } from '../../../shared/types.ts';
import { TiledTexture, floorMaterialSpots, validRaster, type TiledOptions, type TileRaster } from './groundTiles.ts';
import { queuedDownload } from './downloads.ts';

const AREA_COLORS: Record<Area['kind'], string> = {
  grass: '#7fae5b', forest: '#5d8f4a', water: '#5b9bd1', pitch: '#5fb357', parking: '#8f9296',
  plaza: '#cdbfa6', sand: '#e0cf9a', track: '#b5593f',
};
const ROAD_COLORS: Record<string, string> = {
  motorway: '#4a4d52', primary: '#505359', secondary: '#55585e', tertiary: '#5a5d63', service: '#6b6e73',
};
const PATH_COLORS: Record<string, string> = {
  footway: '#d8cdb8', path: '#c9b993', steps: '#bdb6aa', pedestrian: '#dfd5c2', cycleway: '#b9c7b0', track: '#b9a780',
};
export const GROUND_COLOR = '#a9b08c';

/** Render order of the flat layers (all < 0, i.e. before regular objects). */
export const LAYER = { ground: -50, areas: -40, roads: -30, lines: -29, paths: -20, decals: -10 } as const;

// The flat layers are unlit; tint them by the sunlit-ground light colour so they sit with the lit scene.
function flatMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: groundTint(), vertexColors: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
}

function flatMesh(xz: number[], colors: number[], order: number, name: string): THREE.Mesh {
  const n = xz.length / 2;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = xz[i * 2]; pos[i * 3 + 1] = 0; pos[i * 3 + 2] = xz[i * 2 + 1]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, flatMaterial());
  mesh.renderOrder = order; mesh.name = name; mesh.matrixAutoUpdate = false;
  return mesh;
}

function pushColor(colors: number[], c: THREE.Color, count: number): void {
  for (let i = 0; i < count; i++) colors.push(c.r, c.g, c.b);
}

function ribbons(lines: Polyline[], palette: Record<string, string>, fallback: string, order: number, name: string, minWidth: number): THREE.Mesh {
  const xz: number[] = [], colors: number[] = [];
  const c = new THREE.Color();
  // widest first so narrow service roads do not paint over main roads' centre lines
  for (const l of [...lines].sort((a, b) => a.width - b.width)) {
    const added = appendRibbon(l.points, Math.max(l.width, minWidth), xz);
    pushColor(colors, c.set(palette[l.kind] ?? fallback), added);
  }
  return flatMesh(xz, colors, order, name);
}

function areasMesh(areas: Area[]): THREE.Mesh {
  const xz: number[] = [], colors: number[] = [];
  const c = new THREE.Color();
  // big areas first so that small ones (a pitch inside a park) stay visible
  const sorted = [...areas].sort((a, b) => ringBoxArea(b.ring) - ringBoxArea(a.ring));
  for (const a of sorted) {
    if (a.ring.length < 3) continue;
    let tris: number[][];
    try { tris = THREE.ShapeUtils.triangulateShape(a.ring.map((p) => new THREE.Vector2(p[0], p[1])), []); } catch { continue; }
    c.set(AREA_COLORS[a.kind] ?? '#999999');
    for (const t of tris) {
      for (const i of t) { const p = a.ring[i]; if (p) { xz.push(p[0], p[1]); colors.push(c.r, c.g, c.b); } }
    }
  }
  return flatMesh(xz, colors, LAYER.areas, 'areas');
}

function ringBoxArea(ring: XZ[]): number {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  return (maxX - minX) * (maxZ - minZ);
}

/** Graphics-settings knobs of the ground (world/worldQuality.ts). */
export interface GroundOptions {
  /** Longest side (px) of the ground image on the GPU (default: as authored). */
  groundTextureSize?: number;
  anisotropy?: number;
  /** The ground-cover carpets painted into the terrain (groundDetail.ts) instead of grass.ts's shells. */
  flatGrass?: boolean;
  /**
   * Distance LOD of the terrain chunks (photo ground only; default: none — every chunk at full detail, as
   * authored): chunks of `chunk` cells, full detail within `near` metres of the player, every 2nd node to
   * `mid`, every 4th beyond. Coarse chunks get a skirt so no gaps open against their neighbours.
   */
  terrainLod?: TerrainLod | null;
}
export interface TerrainLod { chunk: number; near: number; mid: number; }

/** Per-frame hook of a ground group built with terrain LOD: (playerX, playerZ). */
export type GroundUpdate = (px: number, pz: number) => void;

/**
 * Scale every unlit ground layer by (r, g, b): the light on level ground now relative to the reference rig
 * the palette / ground image were calibrated for (sky/look.ts groundScale; real time of day and weather).
 */
export function setGroundLight(ground: THREE.Object3D, r: number, g: number, b: number): void {
  ground.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    if (!mat || !mat.isMeshBasicMaterial) return;
    const u = mat.userData as { baseColor?: THREE.Color; areaTint?: THREE.Color; baseAreaTint?: THREE.Color; lightKey?: number };
    const key = r * 1e6 + g * 1e3 + b;
    if (u.lightKey === key) return; // materials are shared between chunks
    u.lightKey = key;
    u.baseColor ??= mat.color.clone();
    mat.color.setRGB(u.baseColor.r * r, u.baseColor.g * g, u.baseColor.b * b);
    if (u.areaTint) {
      u.baseAreaTint ??= u.areaTint.clone();
      u.areaTint.setRGB(u.baseAreaTint.r * r, u.baseAreaTint.g * g, u.baseAreaTint.b * b);
    }
  });
}

export function buildGround(zone: Zone, terrain?: Terrain, opts: GroundOptions = {}): THREE.Group {
  // only when the ground image is reduced (phone preset): the full-size settings keep the helper images as authored
  auxImageCap = (opts.groundTextureSize ?? Infinity) < 4096 ? opts.groundTextureSize! : Infinity;
  if (terrain && !terrain.flat) return buildTerrainGround(zone, terrain, opts);
  const group = new THREE.Group();
  group.name = 'ground';

  const tex = groundTexture();
  const size = 12000;
  const plane = new THREE.PlaneGeometry(size, size);
  plane.rotateX(-Math.PI / 2);
  const uv = plane.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (size / 14), uv.getY(i) * (size / 14));
  const ground = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ color: new THREE.Color(GROUND_COLOR).multiply(groundTint()), map: tex, depthTest: false, depthWrite: false }));
  ground.position.set((zone.bounds.minX + zone.bounds.maxX) / 2, 0, (zone.bounds.minZ + zone.bounds.maxZ) / 2);
  ground.renderOrder = LAYER.ground; ground.name = 'ground-plane'; ground.frustumCulled = false;
  group.add(ground);

  group.add(areasMesh(zone.areas));
  group.add(ribbons(zone.roads, ROAD_COLORS, '#62656a', LAYER.roads, 'roads', 3));

  // dashed-free simple centre lines on the wider roads
  const lineXZ: number[] = [], lineCol: number[] = [];
  const lc = new THREE.Color('#d9c66a');
  for (const r of zone.roads) {
    if (r.width < 6.5 || r.kind === 'service') continue;
    pushColor(lineCol, lc, appendRibbon(r.points, 0.22, lineXZ));
  }
  if (lineXZ.length) group.add(flatMesh(lineXZ, lineCol, LAYER.lines, 'road-lines'));

  group.add(ribbons(zone.paths, PATH_COLORS, '#d8cdb8', LAYER.paths, 'paths', 1.6));
  return group;
}

// ---------------------------------------------------------------- terrain (hilly zones)

/**
 * Light on a terrain point relative to level ground (per channel): the unlit ground palette is
 * calibrated for level, sunlit ground, so slopes are scaled by their Lambert sun term plus the share
 * of the sky they see. Facing the low sun a slope gets brighter, facing away it is lit by the sky only.
 */
const _n = { x: 0, y: 1, z: 0 };
export function terrainShade(terrain: Terrain, x: number, z: number, out: number[]): void {
  terrain.normalAt(x, z, _n);
  const L = SKY.sunDir;
  const ndl = Math.max(0, _n.x * L.x + _n.y * L.y + _n.z * L.z);
  const sky = (1 + _n.y) / 2;
  const g = groundIrradiance();
  for (let c = 0; c < 3; c++) {
    // physically a slope square to the 13° sun gets ~3x the light of level ground; the unlit palette
    // has no headroom for that (lawns turn neon), so the brightening is compressed above 1
    const k = (LIGHTING.sunIntensity * ndl * LIGHTING.sunColor[c] + LIGHTING.skyIrradiance[c] * sky) / g[c];
    out[c] = k <= 1 ? k : 1 + 0.5 * Math.log2(k);
  }
}

const APRON = 4000; // the terrain's edge heights carried out this far (beyond the fog)
const CHUNK_CELLS = 64;   // cells per terrain chunk side (frustum culling)

/** Land use (lawns, forest, parking, water...) painted into a texture laid over the terrain. */
function areaTexture(zone: Zone, terrain: Terrain): { tex: THREE.CanvasTexture; x0: number; z0: number; w: number; h: number } {
  const x0 = terrain.x0, z0 = terrain.z0, w = terrain.x1 - x0, h = terrain.z1 - z0;
  const ppm = Math.min(1.25, 4096 / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(w * ppm); cv.height = Math.ceil(h * ppm);
  const g = cv.getContext('2d')!;
  // big areas first so that small ones (a pitch inside a park) stay visible
  const sorted = [...zone.areas].sort((a, b) => ringBoxArea(b.ring) - ringBoxArea(a.ring));
  for (const a of sorted) {
    if (a.ring.length < 3) continue;
    g.fillStyle = AREA_COLORS[a.kind] ?? '#999999';
    g.beginPath();
    a.ring.forEach((p, k) => { const px = (p[0] - x0) * ppm, pz = (p[1] - z0) * ppm; if (k) g.lineTo(px, pz); else g.moveTo(px, pz); });
    g.closePath(); g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return { tex, x0, z0, w, h };
}

/** The ground image (aerial-derived colours) as an area texture that covers everything (alpha 1). */
function groundImageTexture(terrain: Terrain, opts: GroundOptions): ReturnType<typeof areaTexture> | null {
  const g = terrain.ground;
  if (!g) return null;
  const tex = new THREE.Texture();
  // quality gate: weak GPUs get the image scaled down before upload (4096 px + mipmaps is ~75 MB of texture memory)
  const max = opts.groundTextureSize ?? Infinity;
  new THREE.ImageLoader().load(g.file, (img) => {
    const k = max / Math.max(img.width, img.height);
    if (k < 1) {
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
      cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
      tex.image = cv;
    } else tex.image = img;
    tex.needsUpdate = true;
  }, undefined, (err) => console.warn(`[ground] ${g.file} failed to load`, err));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = opts.anisotropy ?? 8;
  return { tex: tex as unknown as THREE.CanvasTexture, x0: g.x0, z0: g.z0, w: g.w, h: g.h };
}

/**
 * Longest side (px) of the ground's helper images (class colours, paving index): the ground image's own cap when
 * that is reduced (GroundOptions.groundTextureSize, 2048 on the phone preset), set by buildGround before they load. The paving
 * index alone is 3912 x 4608 = 72 MB on the GPU at full size. The class distance field (3477 x 4096, 76 MB with mips)
 * follows the cap only through its map tiles: its alpha marks stairs with 0, and a canvas (premultiplied) would erase
 * the distances there, while the tiles are drawn down by createImageBitmap without premultiplying (checked 2026-12-03
 * in Chromium and WebKit: the distances under alpha 0 survive within a few levels of 255). The single file stays full size.
 */
let auxImageCap = Infinity;

/** An RGB image as a texture, drawn down to `max` px on its longest side first; `nearest`: no smoothing (index images). */
function cappedImageTexture(url: string, max: number, nearest = false): THREE.Texture {
  const tex = new THREE.Texture();
  new THREE.ImageLoader().load(url, (img) => {
    const k = max / Math.max(img.width, img.height);
    if (k < 1) {
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
      const ctx = cv.getContext('2d')!;
      ctx.imageSmoothingEnabled = !nearest;
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      tex.image = cv;
    } else tex.image = img;
    tex.needsUpdate = true;
  }, undefined, (err) => console.warn(`[ground] ${url} failed to load`, err));
  return tex;
}

/**
 * A ground raster from its map tiles (ground_tiles.py, world/groundTiles.ts: the ground round the player first), or
 * null when the zone has no usable tiles for it (then the single file is loaded).
 */
function tiledRaster(g: GroundImage, pick: (t: NonNullable<GroundImage['tiles']>['rasters']) => TileRaster | undefined, opts: TiledOptions): THREE.Texture | null {
  const t = g.tiles, r = t ? pick(t.rasters) : undefined;
  if (!t || !validRaster(r, t.grid)) return null;
  const dir = g.file.slice(0, g.file.lastIndexOf('/') + 1);
  return TiledTexture.create(r, t.grid, g, terrainZone(g.file) as ZoneId, dir, opts).texture;
}

/** The ground image's rectangle with an empty texture: for a terrain whose surface classes are drawn instead of the image. */
function groundImageRect(terrain: Terrain): ReturnType<typeof areaTexture> | null {
  const g = terrain.ground;
  return g ? { tex: new THREE.Texture() as unknown as THREE.CanvasTexture, x0: g.x0, z0: g.z0, w: g.w, h: g.h } : null;
}

/** Surface-class textures (crisp edges + per-class colour fields), loaded once per terrain. */
export interface GroundClasses { sdf: THREE.Texture; colours: THREE.Texture; clip: number; rect: THREE.Vector4 }
const classCache = new WeakMap<Terrain, GroundClasses | null>();
export function groundClasses(terrain: Terrain): GroundClasses | null {
  if (classCache.has(terrain)) return classCache.get(terrain)!;
  const g = terrain.ground, c = g?.classes;
  let out: GroundClasses | null = null;
  if (g && c) {
    const dir = g.file.slice(0, g.file.lastIndexOf('/') + 1);
    const loader = new THREE.TextureLoader();
    // the distance field is 5 MB for the whole campus: from its tiles when there are any, drawn down to the phone
    // preset's cap like the other helper images (see auxImageCap); the single file keeps its full size
    const sdf = tiledRaster(g, (r) => r.sdf, { colorSpace: THREE.NoColorSpace, filter: 'linear', anisotropy: 8, maxSize: auxImageCap }) ?? loader.load(dir + c.sdf);
    const colours = cappedImageTexture(dir + c.colours, auxImageCap);
    for (const t of [sdf, colours]) { t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 8; }
    sdf.colorSpace = THREE.NoColorSpace; colours.colorSpace = THREE.SRGBColorSpace;
    out = { sdf, colours, clip: c.sdfClip, rect: new THREE.Vector4(g.x0, g.z0, 1 / g.w, 1 / g.h) };
  }
  classCache.set(terrain, out);
  return out;
}

/**
 * GLSL shared by the terrain and the grass: `classDist(uv)` = signed distance (m, + inside) to the
 * edge of asphalt / paving / lawn; `classCol(uv, k)` = class k's smooth colour (0 asphalt, 1 paving,
 * 2 lawn, 3 planting); `classMask(d)` = antialiased inside-ness. Edges are exact at any zoom because
 * the distance field is interpolated, not the colours.
 */
export const CLASS_GLSL = /* glsl */ `
  uniform sampler2D uClsSdf; uniform sampler2D uClsCol; uniform float uClsClip;
  vec3 classDist( vec2 uv ) { return ( texture2D( uClsSdf, uv ).rgb - 0.5 ) * ( 2.0 * uClsClip ); }
  vec3 classCol( vec2 uv, float k ) {
    vec2 q = vec2( mod( k, 2.0 ), floor( k / 2.0 ) ) * 0.5;
    return texture2D( uClsCol, q + clamp( uv, 0.003, 0.997 ) * 0.5 ).rgb;
  }
  vec3 classMask( vec3 d ) { vec3 w = max( fwidth( d ), vec3( 0.02 ) ); return smoothstep( -w, w, d ); }
  // outdoor stair flights (alpha = 1 - flight): the ground is cut away there, the steps are geometry
  bool onStairs( vec2 uv ) { return texture2D( uClsSdf, uv ).a < 0.5; }
`;
export function classUniforms(c: GroundClasses): Record<string, THREE.IUniform> {
  return { uClsSdf: { value: c.sdf }, uClsCol: { value: c.colours }, uClsClip: { value: c.clip } };
}

/**
 * Paving materials (tools/floors: UCLA hardscape research, 22 seamless materials) and where they go
 * (world/<zone>.floors.webp: R = material index into `legend`, G = pattern angle, 0.5 m cells).
 * The albedo (x baked joint AO) of each floor material is packed into one texture array at load.
 */
/** `ready.value[k]`: material k's layer is in (the shader draws the plain paving colour until then). */
export interface Floors { index: THREE.Texture; array: THREE.DataArrayTexture; tiles: number[]; means: THREE.Vector3[]; ready: { value: number[] } }
const FLOOR_PX = 512;
const floorCache = new WeakMap<Terrain, Floors | null>();
export function groundFloors(terrain: Terrain): Floors | null {
  if (floorCache.has(terrain)) return floorCache.get(terrain)!;
  const g = terrain.ground;
  if (!g) { floorCache.set(terrain, null); return null; }
  const dir = g.file.slice(0, g.file.lastIndexOf('/') + 1);
  const n = 16;
  const array = new THREE.DataArrayTexture(new Uint8Array(FLOOR_PX * FLOOR_PX * 4 * n), FLOOR_PX, FLOOR_PX, n);
  array.wrapS = array.wrapT = THREE.RepeatWrapping;
  array.colorSpace = THREE.SRGBColorSpace;
  array.generateMipmaps = true; array.minFilter = THREE.LinearMipmapLinearFilter; array.magFilter = THREE.LinearFilter;
  array.anisotropy = 8;
  // (from its tiles when there are any, drawn down to auxImageCap like the single file; until a tile arrives its ground
  // reads 0: plain concrete / asphalt)
  const index = tiledRaster(g, (r) => r.floors, { colorSpace: THREE.NoColorSpace, filter: 'nearest', maxSize: auxImageCap })
    ?? cappedImageTexture(`${dir}${terrainZone(g.file)}.floors.webp`, auxImageCap, true);
  index.flipY = false; index.colorSpace = THREE.NoColorSpace;
  index.magFilter = index.minFilter = THREE.NearestFilter; index.generateMipmaps = false;
  const out: Floors = { index, array, tiles: new Array(n).fill(2), means: Array.from({ length: n }, () => new THREE.Vector3(0.4, 0.4, 0.4)), ready: { value: new Array(n).fill(0) } };
  const zone = terrainZone(g.file) as ZoneId, ft = g.tiles?.rasters.floors;
  void (async () => {
    try {
      const fj = await (await fetch(`${dir}${terrainZone(g.file)}.floors.json`, { cache: 'no-cache' })).json();
      const man = await requireJson<{ materials: Record<string, any> }>('textures/floors/manifest.json'); // eslint-disable-line @typescript-eslint/no-explicit-any
      const legend: string[] = fj.legend;
      const cv = document.createElement('canvas'); cv.width = cv.height = FLOOR_PX;
      const ctx = cv.getContext('2d', { willReadFrequently: true })!;
      const data = array.image.data as Uint8Array;
      // each material is fetched where it is first needed (the tiles that use it, nearest to the player first) and
      // shown as soon as it is in; one laid nowhere is never fetched. Without tiles: all of them, as before.
      const where = floorMaterialSpots(legend.length, ft && g.tiles && validRaster(ft, g.tiles.grid) ? { raster: ft, grid: g.tiles.grid, rect: g, zone } : null);
      await Promise.all(legend.map(async (id, k) => {
        const mat = man.materials[id], spot = where[k];
        if (!k || !mat || !spot) return;
        out.tiles[k] = mat.tile; out.means[k].set(...(mat.meanAlbedoLinear as [number, number, number]));
        const load = (f: string) => queuedDownload(`textures/floors/${f}`, spot, (r) => r.blob()).then((b) => createImageBitmap(b));
        const [alb, ao] = await Promise.all([load(mat.maps.albedo), mat.maps.ao ? load(mat.maps.ao) : Promise.resolve(null)]);
        // draw sequentially (one shared canvas): albedo, multiplied by the joint AO; then upload that layer alone
        await (layerLock = layerLock.then(() => {
          ctx.globalCompositeOperation = 'source-over';
          ctx.drawImage(alb, 0, 0, FLOOR_PX, FLOOR_PX);
          if (ao) { ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(ao, 0, 0, FLOOR_PX, FLOOR_PX); }
          data.set(ctx.getImageData(0, 0, FLOOR_PX, FLOOR_PX).data, k * FLOOR_PX * FLOOR_PX * 4);
          alb.close(); ao?.close();
          array.addLayerUpdate(k);
          array.needsUpdate = true;
          out.ready.value[k] = 1;
        }));
      }));
    } catch (err) { console.warn('[floors] paving materials failed to load; plain paving colours', err); }
  })();
  floorCache.set(terrain, out);
  return out;
}
let layerLock: Promise<void> = Promise.resolve();
function terrainZone(file: string): string { const b = file.slice(file.lastIndexOf('/') + 1); return b.slice(0, b.indexOf('.')); }

/** GLSL: the paving material colour at world (x, z) for hard class `cls` (0 asphalt, 1 paving). */
const FLOOR_GLSL = /* glsl */ `
  uniform sampler2D uFloorIdx; uniform highp sampler2DArray uFloorTex; uniform float uFloorTile[16]; uniform vec3 uFloorMean[16];
  uniform float uFloorOn[16];
  vec3 floorCol( vec2 uv, vec2 xz, float cls, vec3 field ) {
    vec4 fi = texture2D( uFloorIdx, uv );
    float idx = floor( fi.r * 255.0 + 0.5 );
    // the class decides asphalt vs paving (its edges are the exact ones); the map picks the kind
    if ( cls < 0.5 ) { if ( idx < 13.5 ) idx = 14.0; }
    else if ( idx < 0.5 || idx > 13.5 ) idx = 1.0;
    float th = fi.g * 255.0 / 256.0 * PI;
    float c = cos( th ), s = sin( th );
    int i = int( idx );
    float tile = uFloorTile[ i ];
    // b: the pattern's offset across a walk (its fields centred on the walk; ground_classes.py)
    vec2 p = vec2( xz.x * c - xz.y * s, -xz.x * s - xz.y * c ) / tile + vec2( fi.b, 0.0 );
    vec3 alb = texture( uFloorTex, vec3( p, idx ) ).rgb;
    // the material's own colour (albedo -> the ground's display colours) blended with the aerial's local tone
    vec3 own = alb / 0.45;
    vec3 toned = field * alb / max( uFloorMean[ i ], vec3( 0.02 ) );
    return mix( field, mix( own, toned, 0.5 ), uFloorOn[ i ] );
  }
`;
export function floorUniforms(f: Floors): Record<string, THREE.IUniform> {
  return { uFloorIdx: { value: f.index }, uFloorTex: { value: f.array }, uFloorTile: { value: f.tiles }, uFloorMean: { value: f.means }, uFloorOn: f.ready };
}

/** Unlit terrain: GROUND_COLOR x noise, land-use colours from the area texture, x slope light (vertex colour). */
function terrainMaterial(area: ReturnType<typeof areaTexture>, photo = false, classes: GroundClasses | null = null, floors: Floors | null = null, zone = '', detail: GroundDetail | null = null): THREE.MeshBasicMaterial {
  const tint = groundTint();
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(GROUND_COLOR).multiply(tint), map: groundTexture(), vertexColors: true });
  mat.userData.areaTint = tint; // setGroundLight() scales it with the time of day
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.areaMap = { value: area.tex };
    sh.uniforms.areaTint = { value: tint };
    sh.uniforms.areaRect = { value: new THREE.Vector4(area.x0, area.z0, 1 / area.w, 1 / area.h) };
    if (classes) Object.assign(sh.uniforms, classUniforms(classes));
    if (classes && floors) Object.assign(sh.uniforms, floorUniforms(floors));
    if (classes && detail) Object.assign(sh.uniforms, detailUniforms(detail));
    Object.assign(sh.uniforms, coveredUniforms(zone));
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 areaRect;\nvarying vec2 vAreaUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAreaUv = (position.xz - areaRect.xy) * areaRect.zw;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D areaMap;\nuniform vec3 areaTint;\nuniform vec4 areaRect;\nvarying vec2 vAreaUv;\n' + COVERED_GLSL + (classes ? CLASS_GLSL : '') + (classes && floors ? FLOOR_GLSL : '') + (classes && detail ? DETAIL_GLSL : ''))
      .replace('#include <map_fragment>', (classes
        // crisp surfaces: class by signed distance, each with its own smooth colour, a darker kerb line
        // along the edges of hard surfaces; the noise tile adds fine grain (its mean is ~0.87)
        ? `#include <map_fragment>
          {
            if ( onStairs( vAreaUv ) ) discard;
            vec3 d = classDist( vAreaUv ), m = classMask( d );
            vec2 wxz = vAreaUv / areaRect.zw + areaRect.xy;
            vec3 col = classCol( vAreaUv, 3.0 ), lawn = classCol( vAreaUv, 2.0 );
            float grain = 0.6;
            ${detail ? `// ground cover painted flat, easing out over the grass carpets' ranges (grass.ts: 0.7-0.97 of 40 / 60 m)
            float dist = distance( wxz, cameraPosition.xz );
            float pNear = uDetOn * ( 1.0 - smoothstep( 28.0, 38.8, dist ) ), lNear = uDetOn * ( 1.0 - smoothstep( 42.0, 58.2, dist ) );
            col = plantDetail( vAreaUv, wxz, areaRect.zw, col, pNear );
            lawn = lawnDetail( wxz, d.b, lawn, lNear );
            grain *= 1.0 - mix( pNear, lNear, m.b ) * ( 1.0 - max( m.r, m.g ) );   // the carpets cover the ground's grain` : ''}
            col = mix( col, lawn, m.b );
            ${floors ? `col = mix( col, floorCol( vAreaUv, wxz, 1.0, classCol( vAreaUv, 1.0 ) ), m.g );
            col = mix( col, floorCol( vAreaUv, wxz, 0.0, classCol( vAreaUv, 0.0 ) ), m.r );`
            : `col = mix( col, classCol( vAreaUv, 1.0 ), m.g );
            col = mix( col, classCol( vAreaUv, 0.0 ), m.r );`}
            float hard = max( m.r, m.g );
            float edge = min( abs( d.r ), abs( d.g ) );
            col *= 1.0 - 0.22 * hard * ( 1.0 - smoothstep( 0.04, 0.16, edge ) );
            diffuseColor.rgb = areaTint * col * mix( vec3( 1.0 ), sampledDiffuseColor.rgb / 0.87, grain );
          }`
        : photo
          // ground image everywhere; the noise tile only adds fine grain on top (its mean is ~0.87)
          ? '#include <map_fragment>\n{ vec4 ac = texture2D(areaMap, vAreaUv); diffuseColor.rgb = areaTint * ac.rgb * mix(vec3(1.0), sampledDiffuseColor.rgb / 0.87, 0.5); }'
          : '#include <map_fragment>\n{ vec4 ac = texture2D(areaMap, vAreaUv); diffuseColor.rgb = mix(diffuseColor.rgb, areaTint * ac.rgb, ac.a); }')
        // street-level ground under a structure (world/covered.ts): asphalt, whatever is mapped from above
        + '\n{ if ( coveredGround( vAreaUv / areaRect.zw + areaRect.xy ) ) diffuseColor.rgb = areaTint * COVERED_ASPHALT * mix( vec3( 1.0 ), sampledDiffuseColor.rgb / 0.87, 0.6 ); }');
  };
  mat.customProgramCacheKey = () => (classes ? (floors ? 'terrain-floors' : 'terrain-classes') + (detail ? '-detail' : '') : photo ? 'terrain-photo' : 'terrain-area');
  return mat;
}

/** Node indices 0..n in steps of `stride`, always ending at n. */
function lodSamples(n: number, stride: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k += stride) out.push(k);
  out.push(n);
  return out;
}

const SKIRT = 5; // metres a coarse chunk's edge is carried down (covers the gap to a finer neighbour)

/**
 * Coarser index buffers for a (w + 1) x (h + 1) chunk grid: every `stride`-th node, plus a skirt along the
 * border. Skirt vertices (the border nodes again, SKIRT metres lower) are appended to pos / col / uv once.
 */
function lodIndices(w: number, h: number, stride: number, skirtOf: (i: number, j: number) => number): number[] {
  const W = w + 1, xs = lodSamples(w, stride), zs = lodSamples(h, stride), idx: number[] = [];
  for (let b = 0; b + 1 < zs.length; b++) {
    for (let a = 0; a + 1 < xs.length; a++) {
      const p = zs[b] * W + xs[a], q = zs[b] * W + xs[a + 1], r = zs[b + 1] * W + xs[a], t = zs[b + 1] * W + xs[a + 1];
      idx.push(p, t, q, p, r, t); // same diagonal and winding as the full grid
    }
  }
  const edge = (i0: number, j0: number, i1: number, j1: number): void => {
    const p = j0 * W + i0, q = j1 * W + i1, ps = skirtOf(i0, j0), qs = skirtOf(i1, j1);
    idx.push(p, q, ps, q, qs, ps, p, ps, q, q, ps, qs); // both windings: seen from either side
  };
  for (let a = 0; a + 1 < xs.length; a++) { edge(xs[a], 0, xs[a + 1], 0); edge(xs[a], h, xs[a + 1], h); }
  for (let b = 0; b + 1 < zs.length; b++) { edge(0, zs[b], 0, zs[b + 1]); edge(w, zs[b], w, zs[b + 1]); }
  return idx;
}

interface LodChunk { mesh: THREE.Mesh; lods: THREE.BufferAttribute[]; level: number; minX: number; maxX: number; minZ: number; maxZ: number; }

/** Terrain chunks (indexed grids on the terrain's triangles) plus an apron out to APRON metres. */
function terrainMeshes(terrain: Terrain, mat: THREE.Material, lod: TerrainLod | null = null, lodChunks: LodChunk[] = []): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const c = terrain.cell, shade: number[] = [0, 0, 0];
  const CHUNK = lod ? Math.max(8, Math.round(lod.chunk)) : CHUNK_CELLS;
  for (let cj = 0; cj < terrain.nz - 1; cj += CHUNK) {
    for (let ci = 0; ci < terrain.nx - 1; ci += CHUNK) {
      const w = Math.min(CHUNK, terrain.nx - 1 - ci), h = Math.min(CHUNK, terrain.nz - 1 - cj);
      const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
      for (let j = 0; j <= h; j++) {
        for (let i = 0; i <= w; i++) {
          const x = terrain.x0 + (ci + i) * c, z = terrain.z0 + (cj + j) * c;
          pos.push(x, terrain.node(ci + i, cj + j), z);
          terrainShade(terrain, x, z, shade); col.push(shade[0], shade[1], shade[2]);
          uv.push(x / 14, z / 14);
        }
      }
      const W = w + 1;
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const a = j * W + i, b = a + 1, d = a + W, e = d + 1;
          idx.push(a, e, b, a, d, e); // split (i, j)-(i+1, j+1) like Terrain.heightAt, both facing up
        }
      }
      if (!lod) { out.push(gridMesh(pos, col, uv, idx, mat, `terrain:${ci},${cj}`)); continue; }
      // skirt vertices: one lowered copy of every border node
      const skirt = new Map<number, number>();
      const skirtOf = (i: number, j: number): number => {
        const k = j * W + i;
        let v = skirt.get(k);
        if (v === undefined) {
          v = pos.length / 3; skirt.set(k, v);
          pos.push(pos[k * 3], pos[k * 3 + 1] - SKIRT, pos[k * 3 + 2]);
          col.push(col[k * 3], col[k * 3 + 1], col[k * 3 + 2]);
          uv.push(uv[k * 2], uv[k * 2 + 1]);
        }
        return v;
      };
      const coarse = [2, 4].map((stride) => lodIndices(w, h, stride, skirtOf));
      const mesh = gridMesh(pos, col, uv, idx, mat, `terrain:${ci},${cj}`);
      const big = pos.length / 3 > 65535;
      const attr = (a: number[]): THREE.BufferAttribute => (big ? new THREE.Uint32BufferAttribute(a, 1) : new THREE.Uint16BufferAttribute(a, 1));
      lodChunks.push({
        mesh, lods: [mesh.geometry.index!, attr(coarse[0]), attr(coarse[1])], level: 0,
        minX: terrain.x0 + ci * c, maxX: terrain.x0 + (ci + w) * c, minZ: terrain.z0 + cj * c, maxZ: terrain.z0 + (cj + h) * c,
      });
      out.push(mesh);
    }
  }
  // apron: each edge node joined to a copy pushed APRON metres outwards
  const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
  const ring: [number, number][] = [];
  for (let i = 0; i < terrain.nx - 1; i++) ring.push([i, 0]);
  for (let j = 0; j < terrain.nz - 1; j++) ring.push([terrain.nx - 1, j]);
  for (let i = terrain.nx - 1; i > 0; i--) ring.push([i, terrain.nz - 1]);
  for (let j = terrain.nz - 1; j > 0; j--) ring.push([0, j]);
  for (const [i, j] of ring) {
    const x = terrain.x0 + i * c, z = terrain.z0 + j * c, y = terrain.node(i, j);
    const ox = i === 0 ? -APRON : i === terrain.nx - 1 ? APRON : 0, oz = j === 0 ? -APRON : j === terrain.nz - 1 ? APRON : 0;
    terrainShade(terrain, x, z, shade);
    pos.push(x, y, z, x + ox, y, z + oz);
    col.push(shade[0], shade[1], shade[2], shade[0], shade[1], shade[2]);
    uv.push(x / 14, z / 14, (x + ox) / 14, (z + oz) / 14);
  }
  const n = ring.length;
  for (let k = 0; k < n; k++) {
    const a = k * 2, b = a + 1, d = ((k + 1) % n) * 2, e = d + 1;
    // (a, d, b) faces up when the xz cross product of (d - a, b - a) is negative
    const ux = pos[d * 3] - pos[a * 3], uz = pos[d * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[b * 3] - pos[a * 3], vz = pos[b * 3 + 2] - pos[a * 3 + 2];
    if (ux * vz - uz * vx < 0) idx.push(a, d, b, d, e, b); else idx.push(a, b, d, d, b, e);
  }
  out.push(gridMesh(pos, col, uv, idx, mat, 'terrain:apron'));
  return out;
}

function gridMesh(pos: number[], col: number[], uv: number[], idx: number[], mat: THREE.Material, name: string): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  const m = new THREE.Mesh(g, mat);
  m.name = name; m.renderOrder = LAYER.ground; m.matrixAutoUpdate = false;
  return m;
}

/** A layer drawn on the terrain: in its planes, depth tested against it, never writing depth. */
export function drapedMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: groundTint(), vertexColors: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
}

function drapedMesh(terrain: Terrain, xz: number[], colors: number[], order: number, name: string): THREE.Mesh {
  const pos: number[] = [], col: number[] = [], shade: number[] = [0, 0, 0];
  terrain.drape(xz, (x, y, z, t) => {
    pos.push(x, y, z);
    terrainShade(terrain, x, z, shade);
    const k = t * 9; // colour of the source triangle's first corner (one colour per primitive)
    col.push(colors[k] * shade[0], colors[k + 1] * shade[1], colors[k + 2] * shade[2]);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, drapedMaterial());
  mesh.renderOrder = order; mesh.name = name; mesh.matrixAutoUpdate = false;
  return mesh;
}

function drapedRibbons(terrain: Terrain, lines: Polyline[], palette: Record<string, string>, fallback: string, order: number, name: string, minWidth: number): THREE.Mesh {
  const xz: number[] = [], colors: number[] = [];
  const c = new THREE.Color();
  // widest first so narrow service roads do not paint over main roads' centre lines
  for (const l of [...lines].sort((a, b) => a.width - b.width)) {
    const added = appendRibbon(l.points, Math.max(l.width, minWidth), xz);
    pushColor(colors, c.set(palette[l.kind] ?? fallback), added);
  }
  return drapedMesh(terrain, xz, colors, order, name);
}

function buildTerrainGround(zone: Zone, terrain: Terrain, opts: GroundOptions): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ground';
  // origin/main's crisp surface classes + paving materials ride on the ground image (all quality presets). With
  // classes the shader draws their colours and never samples the image itself: it keeps only its rectangle (the
  // shader's areaRect) and is not downloaded (3 MB, and ~75 MB of texture memory, for nothing).
  const classes = terrain.ground ? groundClasses(terrain) : null;
  const photo = classes ? groundImageRect(terrain) : groundImageTexture(terrain, opts);
  const mat = terrainMaterial(photo ?? areaTexture(zone, terrain), !!photo, classes, photo ? groundFloors(terrain) : null, zone.id, classes && opts.flatGrass ? groundDetail(terrain) : null);
  // distance LOD only under the ground image: the draped road / path layers below need the exact triangles everywhere
  const lod = photo ? opts.terrainLod ?? null : null, chunks: LodChunk[] = [];
  for (const m of terrainMeshes(terrain, mat, lod, chunks)) group.add(m);
  if (lod && chunks.length) {
    let lx = Infinity, lz = Infinity;
    const update: GroundUpdate = (px, pz) => {
      if (Math.hypot(px - lx, pz - lz) < 4) return;
      lx = px; lz = pz;
      for (const ch of chunks) {
        const dx = Math.max(ch.minX - px, 0, px - ch.maxX), dz = Math.max(ch.minZ - pz, 0, pz - ch.maxZ), d = Math.hypot(dx, dz);
        const level = d < lod.near ? 0 : d < lod.mid ? 1 : 2;
        if (level !== ch.level) { ch.level = level; ch.mesh.geometry.setIndex(ch.lods[level]); }
      }
    };
    group.userData.update = update;
  }
  // the ground image already shows the real roads, paths and plazas (OSM's are centre lines with
  // guessed widths), so the OSM layers are drawn only without it
  if (photo) return group;
  group.add(drapedRibbons(terrain, zone.roads, ROAD_COLORS, '#62656a', LAYER.roads, 'roads', 3));
  const lineXZ: number[] = [], lineCol: number[] = [];
  const lc = new THREE.Color('#d9c66a');
  for (const r of zone.roads) {
    if (r.width < 6.5 || r.kind === 'service') continue;
    pushColor(lineCol, lc, appendRibbon(r.points, 0.22, lineXZ));
  }
  if (lineXZ.length) group.add(drapedMesh(terrain, lineXZ, lineCol, LAYER.lines, 'road-lines'));
  group.add(drapedRibbons(terrain, zone.paths, PATH_COLORS, '#d8cdb8', LAYER.paths, 'paths', 1.6));
  return group;
}
