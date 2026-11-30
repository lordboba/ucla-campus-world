// Ground layers on real terrain: the LOD terrain mesh (terrain/terrainMesh.ts) plus land-use areas,
// roads (with centre lines) and footpaths DRAPED on the heightfield (terrain/drape.ts). The decals are
// ordinary depth-tested meshes a few centimetres above the ground with polygonOffset, layered by
// their drape offset (areas < paths < roads < lines), bucketed into square chunks for frustum culling.
// EVERY area is painted into a zone-wide land-cover texture that tints the terrain itself (a few lines
// injected into the terrain's Lambert shader): lawns, woods and parking lots exist only there, so they
// cost no triangles, cannot z-fight and survive every terrain LOD. Areas that want a crisp outline
// (pitches, tracks, plazas, sand) are additionally draped as meshes; where rough ground pokes
// through such a mesh the same colour shows from the texture underneath, so they can be coarse.
// A flat zone (fixtures, missing terrain files) goes through the same code with a level heightfield.

import * as THREE from 'three';
import type { Area, Polyline, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Heightfield } from '../../../shared/terrain.ts';
import { drapePolyline, drapeRing, mergeMeshData, type MeshData } from '../terrain/drape.ts';
import { DRAPE_MATERIAL_PARAMS, TerrainMesh, meshDataToGeometry } from '../terrain/terrainMesh.ts';
import { groundTexture } from './textures.ts';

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

/** Height (m) of each decal layer above the terrain; the order is what keeps them from z-fighting. */
export const LAYER_OFFSET = { areas: 0.04, paths: 0.07, roads: 0.10, lines: 0.13 } as const;
/** Area kinds that also get a draped mesh for a crisp outline (all kinds are in the land-cover texture). */
const CRISP_AREAS = new Set<Area['kind']>(['pitch', 'track', 'plaza', 'sand']);
/** Metres per repeat of the ground texture. */
const GROUND_UV = 14;
/** Decal chunk size (m): large, because every chunk is one draw call per layer; culling still drops what is behind the camera. */
const DECAL_CHUNK = 512;

function ringBoxArea(ring: XZ[]): number {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  return (maxX - minX) * (maxZ - minZ);
}

/** Collects draped parts per chunk and colour, then emits one mesh per chunk. */
class DecalLayer {
  private chunks = new Map<string, { parts: MeshData[]; colors: THREE.Color[] }>();
  add(part: MeshData, color: THREE.Color, x: number, z: number): void {
    if (!part.indices.length) return;
    const key = `${Math.floor(x / DECAL_CHUNK)},${Math.floor(z / DECAL_CHUNK)}`;
    let c = this.chunks.get(key);
    if (!c) { c = { parts: [], colors: [] }; this.chunks.set(key, c); }
    c.parts.push(part); c.colors.push(color.clone());
  }
  build(name: string, material: THREE.Material, into: THREE.Group, geoms: THREE.BufferGeometry[]): number {
    let triangles = 0;
    for (const [key, c] of this.chunks) {
      const merged = mergeMeshData(c.parts);
      const geom = meshDataToGeometry(merged);
      const col = new Float32Array(merged.positions.length);
      let v = 0;
      c.parts.forEach((p, i) => {
        const k = c.colors[i];
        for (let n = p.positions.length / 3; n > 0; n--) { col[v++] = k.r; col[v++] = k.g; col[v++] = k.b; }
      });
      geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(geom, material);
      mesh.name = `${name}:${key}`; mesh.matrixAutoUpdate = false; mesh.receiveShadow = true;
      into.add(mesh); geoms.push(geom);
      triangles += merged.indices.length / 3;
    }
    return triangles;
  }
}

/**
 * Land-cover texture of a zone: the base ground colour with all areas painted in
 * (about 1 m per texel at 2048; linear filtering gives lawns a soft edge). Covers the heightfield extent.
 */
function landCoverTexture(zone: Zone, hf: Heightfield, size: number): THREE.CanvasTexture {
  const w = hf.maxX - hf.minX, d = hf.maxZ - hf.minZ;
  const cw = w >= d ? size : Math.max(64, Math.round((size * w) / d)), ch = d >= w ? size : Math.max(64, Math.round((size * d) / w));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const g = canvas.getContext('2d')!;
  g.fillStyle = GROUND_COLOR; g.fillRect(0, 0, cw, ch);
  const sx = cw / w, sz = ch / d;
  for (const a of [...zone.areas].sort((p, q) => ringBoxArea(q.ring) - ringBoxArea(p.ring))) {
    if (a.ring.length < 3) continue;
    g.fillStyle = AREA_COLORS[a.kind] ?? '#999999';
    g.beginPath();
    a.ring.forEach((p, i) => { const x = (p[0] - hf.minX) * sx, y = (p[1] - hf.minZ) * sz; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.closePath(); g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // row 0 = north (minZ), matching vLand below
  tex.anisotropy = 4;
  return tex;
}

/** Terrain material: lit, grain texture x land-cover tint x the tiles' slope-shading vertex colours. */
function terrainMaterial(land: THREE.Texture, hf: Heightfield): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map: groundTexture(), vertexColors: true });
  const rect = new THREE.Vector4(hf.minX, hf.minZ, 1 / (hf.maxX - hf.minX), 1 / (hf.maxZ - hf.minZ));
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLand = { value: land };
    shader.uniforms.uLandRect = { value: rect };
    // tile geometry is in zone space and the tile meshes are never transformed: position.xz is the world position
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uLandRect;\nvarying vec2 vLand;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLand = (position.xz - uLandRect.xy) * uLandRect.zw;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uLand;\nvarying vec2 vLand;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= texture2D( uLand, vLand ).rgb;');
  };
  mat.customProgramCacheKey = () => 'ucw-terrain-land';
  return mat;
}

export interface Ground {
  group: THREE.Group;
  terrain: TerrainMesh;
  /** Triangles of the draped decals (areas + roads + paths + lines). */
  decalTriangles: number;
  /** Per-frame terrain LOD selection. */
  update(camera: THREE.Vector3): void;
  /** Rain-soaked ground: 0 dry .. 1 wet darkens terrain and paving (sky wetness; no-op while unchanged). */
  setWetness(w: number): void;
  /** Rebuild the terrain LOD tiles for another quality preset (decals are kept). */
  setQuality(preset: QualityPreset): void;
  dispose(): void;
}

export function buildGround(zone: Zone, hf: Heightfield, quality: QualityPreset = 'laptop'): Ground {
  const group = new THREE.Group();
  group.name = 'ground';
  const geoms: THREE.BufferGeometry[] = [];

  // ---- terrain: lit, textured, vertex colours darken steep / concave ground
  const land = landCoverTexture(zone, hf, quality === 'phone' ? 1024 : 2048);
  const groundMat = terrainMaterial(land, hf);
  const makeTerrain = (q: QualityPreset): TerrainMesh => new TerrainMesh(hf, { quality: q, material: groundMat, uvScale: GROUND_UV });
  let terrain = makeTerrain(quality);
  group.add(terrain.group);

  // ---- a huge apron below the lowest ground so the world does not end in a void at the edge of the grid
  const apronGeo = new THREE.PlaneGeometry(16000, 16000);
  apronGeo.rotateX(-Math.PI / 2);
  const apron = new THREE.Mesh(apronGeo, new THREE.MeshLambertMaterial({ color: GROUND_COLOR }));
  apron.position.set((hf.minX + hf.maxX) / 2, hf.meta.minY - 1.5, (hf.minZ + hf.maxZ) / 2);
  apron.name = 'ground-apron'; apron.updateMatrix(); apron.matrixAutoUpdate = false;
  group.add(apron); geoms.push(apronGeo);

  // ---- decals
  const seg = Math.max(hf.cellSize, quality === 'phone' ? 6 : 4);
  const decalMat = (extra: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({
    vertexColors: true, ...DRAPE_MATERIAL_PARAMS,
    polygonOffsetFactor: DRAPE_MATERIAL_PARAMS.polygonOffsetFactor - extra, polygonOffsetUnits: DRAPE_MATERIAL_PARAMS.polygonOffsetUnits - extra * 2,
  });
  const mats = { areas: decalMat(0), paths: decalMat(1), roads: decalMat(2) };
  const c = new THREE.Color();
  let decalTriangles = 0;
  let wet = 0;
  const WHITE = new THREE.Color(1, 1, 1), apronBase = new THREE.Color(GROUND_COLOR);

  const areas = new DecalLayer();
  // big areas first so that small ones (a pitch inside a park) are added later and win the depth tie
  for (const a of [...zone.areas].sort((p, q) => ringBoxArea(q.ring) - ringBoxArea(p.ring))) {
    if (a.ring.length < 3 || !CRISP_AREAS.has(a.kind)) continue; // lawns / woods / parking: land-cover texture only
    const part = drapeRing(a.ring, hf, { maxEdge: 12, minEdge: Math.max(hf.cellSize, 4), tolerance: 0.2, offset: LAYER_OFFSET.areas });
    areas.add(part, c.set(AREA_COLORS[a.kind] ?? '#999999'), a.ring[0][0], a.ring[0][1]);
  }
  decalTriangles += areas.build('areas', mats.areas, group, geoms);

  const ribbons = (layer: DecalLayer, lines: Polyline[], palette: Record<string, string>, fallback: string, minWidth: number, offset: number): void => {
    for (const l of lines) {
      if (l.points.length < 2) continue;
      const mid = l.points[l.points.length >> 1];
      layer.add(drapePolyline(l.points, Math.max(l.width, minWidth), hf, seg, { offset }), c.set(palette[l.kind] ?? fallback), mid[0], mid[1]);
    }
  };
  const paths = new DecalLayer();
  ribbons(paths, zone.paths, PATH_COLORS, '#d8cdb8', 1.6, LAYER_OFFSET.paths);
  decalTriangles += paths.build('paths', mats.paths, group, geoms);

  // roads + simple centre lines on the wider ones; the lines share the roads' meshes (3 cm above them)
  const roads = new DecalLayer();
  ribbons(roads, zone.roads, ROAD_COLORS, '#62656a', 3, LAYER_OFFSET.roads);
  const lc = new THREE.Color('#d9c66a');
  for (const r of zone.roads) {
    if (r.width < 6.5 || r.kind === 'service' || r.points.length < 2) continue;
    const mid = r.points[r.points.length >> 1];
    roads.add(drapePolyline(r.points, 0.22, hf, Math.max(seg, 6), { offset: LAYER_OFFSET.lines }), lc, mid[0], mid[1]);
  }
  decalTriangles += roads.build('roads', mats.roads, group, geoms);

  return {
    group, decalTriangles,
    get terrain() { return terrain; },
    update(camera) { terrain.update(camera); },
    setWetness(w) {
      const k = Math.round(Math.min(1, Math.max(0, w)) * 50) / 50;
      if (k === wet) return;
      wet = k;
      // wet soil / asphalt / concrete are darker and a touch cooler
      const v = 1 - 0.3 * k;
      for (const m of [groundMat, mats.areas, mats.paths, mats.roads, apron.material]) (m as THREE.MeshLambertMaterial).color.copy(m === apron.material ? apronBase : WHITE).multiplyScalar(v);
    },
    setQuality(preset) {
      const next = makeTerrain(preset);
      terrain.dispose();
      terrain = next;
      group.add(terrain.group);
    },
    dispose() {
      terrain.dispose(); groundMat.dispose(); land.dispose(); apron.material.dispose();
      for (const g of geoms) g.dispose();
      for (const m of Object.values(mats)) m.dispose();
    },
  };
}
