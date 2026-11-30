// TreeSystem: instanced low-poly trees near the camera, impostor cards far away, dithered per-tree hand-off.
//
// Per 128 m chunk:
//   near   one InstancedMesh per species present (created lazily the first time the chunk comes into mesh range);
//          vertex-colour Lambert material with wind sway in the vertex shader
//   far    ONE InstancedMesh for all species: a camera-facing side card + a horizontal crown card per tree
//          ('crossed': two fixed crossed side cards instead of the camera-facing one), textured from an atlas
//          that is rendered once at start-up from the same models (side row + top-down row)
// The hand-off is per TREE, not per chunk: both shaders compute the distance from the camera to the tree's root
// and dither against the same fade value (mesh keeps bayer < f, card keeps bayer >= f), so a tree is always
// exactly one of the two and nothing pops. Chunks entirely on one side of the band only draw one representation.
import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { CHUNK_SIZE, parseChunkKey } from './chunks.ts';
import { TREE_FRAME, treeModels, type TreeModel } from './treeSpecies.ts';
import { TREE_SPECIES_COUNT, treesByChunk, type TreeSet } from './treeScatter.ts';

/**
 * Injected wind: horizontal direction the air moves TOWARDS (x east / z south; normalised internally), strength
 * 0 = calm .. 1 = storm (about 1 m of crown-tip sway on a 10 m tree at strength 1), time in seconds.
 */
export interface WindState { dirX: number; dirZ: number; strength: number; time: number; }

export interface TreeSystemOptions {
  renderer: THREE.WebGLRenderer;
  trees: TreeSet;
  preset?: QualityPreset;
  /** QualitySettings.treeImpostorDistance: beyond it trees are cards. */
  impostorDistance: number;
  /** Trees beyond this are not drawn (QualitySettings.drawDistance). */
  drawDistance: number;
  /** Half width of the mesh <-> card dither band, metres. Default 15 % of impostorDistance, at least 6. */
  band?: number;
  /** 'billboard' = camera-facing side card (default); 'crossed' = two fixed crossed cards (no per-vertex camera maths). */
  impostor?: 'billboard' | 'crossed';
  /** Atlas cell size in pixels (per species, per view). Default 96 phone, 128 laptop, 192 desktop. */
  atlasCell?: number;
  castShadow?: boolean;
}

export interface TreeSystemStats {
  trees: number;
  chunks: number;
  /** Chunks whose instanced meshes / cards are currently submitted. */
  nearChunks: number;
  farChunks: number;
  /** Upper bounds of the triangles submitted for meshes / cards this frame (before frustum culling). */
  meshTriangles: number;
  cardTriangles: number;
  drawCalls: number;
  atlas: [number, number];
}

const DITHER = /* glsl */ `
const mat4 TREE_BAYER = mat4(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
float treeBayer(vec2 p) { ivec2 i = ivec2(mod(p, 4.0)); return (TREE_BAYER[i.x][i.y] + 0.5) / 16.0; }
`;
const VERT_PARS = /* glsl */ `
uniform vec4 uTreeWind;   // dir.x, dir.z, strength, time
uniform vec3 uTreeLod;    // impostor distance, band half width, draw distance
varying float vTreeFade;  // 1 = mesh, 0 = card
float treeFade(vec3 origin) {
  float d = distance(origin, cameraPosition);
  return 1.0 - smoothstep(uTreeLod.x - uTreeLod.y, uTreeLod.x + uTreeLod.y, d);
}
`;

interface TreeChunk {
  key: string;
  indices: number[];
  minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number;
  far: THREE.InstancedMesh;
  near: THREE.InstancedMesh[] | null;
  nearTriangles: number;
}

export class TreeSystem {
  /** Add to the zone scene (zone coordinates, leave at the origin). */
  readonly group = new THREE.Group();
  /** Mutable: write dirX / dirZ / strength from the weather module; `time` advances in update(). */
  readonly wind: WindState = { dirX: 0.8, dirZ: 0.6, strength: 0.25, time: 0 };
  /** The impostor atlas (species columns; row 0 = side view, row 1 = top view). */
  readonly atlas: THREE.WebGLRenderTarget;

  private readonly chunks: TreeChunk[] = [];
  private readonly set: TreeSet;
  private readonly speciesGeometry: THREE.BufferGeometry[] = [];
  private readonly cardGeometry: THREE.BufferGeometry;
  private readonly meshMaterial: THREE.MeshLambertMaterial;
  private readonly cardMaterial: THREE.MeshLambertMaterial;
  private readonly uWind = { value: new THREE.Vector4() };
  private readonly uLod = { value: new THREE.Vector3() };
  private readonly castShadow: boolean;
  private impostorDistance: number;
  private drawDistance: number;
  private band: number;
  private readonly bandOpt: number | undefined;
  private readonly camPos = new THREE.Vector3();
  private readonly counters = { nearChunks: 0, farChunks: 0, meshTriangles: 0, cardTriangles: 0, drawCalls: 0 };
  private readonly cardTrianglesPerTree: number;
  private disposed = false;

  constructor(opts: TreeSystemOptions) {
    const preset = opts.preset ?? 'laptop';
    this.set = opts.trees;
    this.castShadow = !!opts.castShadow;
    this.impostorDistance = opts.impostorDistance;
    this.drawDistance = opts.drawDistance;
    this.bandOpt = opts.band;
    this.band = opts.band ?? Math.max(6, opts.impostorDistance * 0.15);
    this.group.name = 'stream-trees';
    this.group.matrixAutoUpdate = false;

    const models = treeModels();
    for (const m of models) this.speciesGeometry.push(modelGeometry(m));
    const cell = Math.max(32, Math.floor(opts.atlasCell ?? (preset === 'phone' ? 96 : preset === 'laptop' ? 128 : 192)));
    this.atlas = renderImpostorAtlas(opts.renderer, this.speciesGeometry, cell);

    const crossed = opts.impostor === 'crossed';
    this.cardGeometry = cardGeometry(crossed);
    this.cardTrianglesPerTree = (this.cardGeometry.index as THREE.BufferAttribute).count / 3;
    this.meshMaterial = this.makeMeshMaterial();
    this.cardMaterial = this.makeCardMaterial(crossed);
    this.buildChunks();
    this.syncUniforms();
  }

  // ---------------------------------------------------------------------------------------------- materials
  private makeMeshMaterial(): THREE.MeshLambertMaterial {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    mat.name = 'stream-tree';
    const uWind = this.uWind, uLod = this.uLod;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTreeWind = uWind; shader.uniforms.uTreeLod = uLod;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute float aSway;\n${VERT_PARS}`)
        .replace('#include <project_vertex>', /* glsl */ `
          vec4 mvPosition = vec4(transformed, 1.0);
          vec3 treeOrigin = modelMatrix[3].xyz;
          float treeScale = 1.0;
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
            treeOrigin = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
            treeScale = length(instanceMatrix[1].xyz);
          #endif
          vec4 treeWorld = modelMatrix * mvPosition;
          float treePhase = treeOrigin.x * 0.37 + treeOrigin.z * 0.23;
          float treeGust = sin(uTreeWind.w * 1.1 + treePhase) * 0.6 + sin(uTreeWind.w * 2.7 + treePhase * 1.9 + treeWorld.y * 0.35) * 0.3 + 0.35;
          treeWorld.xz += uTreeWind.xy * (treeGust * aSway * uTreeWind.z * treeScale * 0.1);
          vTreeFade = treeFade(treeOrigin);
          mvPosition = viewMatrix * treeWorld;
          gl_Position = projectionMatrix * mvPosition;
          if (vTreeFade <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vTreeFade;\n${DITHER}`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif (vTreeFade < 1.0 && treeBayer(gl_FragCoord.xy) >= vTreeFade) discard;`);
    };
    mat.customProgramCacheKey = () => 'stream-tree-mesh';
    return mat;
  }

  private makeCardMaterial(crossed: boolean): THREE.MeshLambertMaterial {
    const mat = new THREE.MeshLambertMaterial({ map: this.atlas.texture, alphaTest: 0.42, color: new THREE.Color(0.92, 0.92, 0.92) });
    mat.name = 'stream-tree-card';
    const uWind = this.uWind, uLod = this.uLod;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTreeWind = uWind; shader.uniforms.uTreeLod = uLod;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute float aSpecies;\nattribute float aCard;\n${VERT_PARS}`)
        .replace('#include <uv_vertex>', /* glsl */ `#include <uv_vertex>
          #ifdef USE_MAP
            vMapUv = vec2((aSpecies + uv.x) / ${TREE_SPECIES_COUNT.toFixed(1)}, uv.y);
          #endif`)
        .replace('#include <defaultnormal_vertex>', /* glsl */ `#include <defaultnormal_vertex>
          vec3 treeOrigin = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
          vec3 treeToCam = cameraPosition - treeOrigin;
          vec2 treeFlat = treeToCam.xz / max(length(treeToCam.xz), 1e-4);
          // lighting normal: mostly up, leaning to the viewer, like the visible half of a crown
          transformedNormal = normalize(mat3(viewMatrix) * normalize(vec3(treeFlat.x * 0.55, 0.85, treeFlat.y * 0.55)));`)
        .replace('#include <project_vertex>', /* glsl */ `
          vec4 mvPosition = vec4(transformed, 1.0);
          vec4 treeWorld;
          ${crossed ? 'treeWorld = modelMatrix * (instanceMatrix * mvPosition);' : /* glsl */ `
          if (aCard < 0.5) {
            // side card: rotate about the trunk to face the camera
            float sx = length(instanceMatrix[0].xyz), sy = length(instanceMatrix[1].xyz);
            vec3 right = vec3(treeFlat.y, 0.0, -treeFlat.x);
            treeWorld = vec4(treeOrigin + right * (position.x * sx) + vec3(0.0, position.y * sy, 0.0), 1.0);
          } else {
            treeWorld = modelMatrix * (instanceMatrix * mvPosition);
          }`}
          float treeScale = length(instanceMatrix[1].xyz);
          float treePhase = treeOrigin.x * 0.37 + treeOrigin.z * 0.23;
          float treeGust = sin(uTreeWind.w * 1.1 + treePhase) * 0.6 + 0.35;
          float treeSway = max(0.0, position.y - 0.3);
          treeWorld.xz += uTreeWind.xy * (treeGust * treeSway * treeSway * uTreeWind.z * treeScale * 0.1);
          vTreeFade = treeFade(treeOrigin);
          mvPosition = viewMatrix * treeWorld;
          gl_Position = projectionMatrix * mvPosition;
          if (vTreeFade >= 1.0 || distance(treeOrigin, cameraPosition) > uTreeLod.z) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vTreeFade;\n${DITHER}`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif (vTreeFade > 0.0 && treeBayer(gl_FragCoord.xy) < vTreeFade) discard;`);
    };
    mat.customProgramCacheKey = () => `stream-tree-card:${crossed ? 'x' : 'b'}`;
    return mat;
  }

  // ---------------------------------------------------------------------------------------------- chunks
  private instanceMatrix(i: number, out: THREE.Matrix4): THREE.Matrix4 {
    const s = this.set;
    const h = s.height[i], w = h * s.spread[i];
    const c = Math.cos(s.yaw[i]), sn = Math.sin(s.yaw[i]);
    // rotation about y, then scale (w, h, w), then translation
    out.set(
      c * w, 0, sn * w, s.position[i * 3],
      0, h, 0, s.position[i * 3 + 1],
      -sn * w, 0, c * w, s.position[i * 3 + 2],
      0, 0, 0, 1,
    );
    return out;
  }

  private tint(i: number, out: THREE.Color): THREE.Color {
    const r = this.set.rand[i];
    const k = 0.82 + r * 0.36, warm = ((r * 7.31) % 1) * 0.16 - 0.08;
    return out.setRGB(k * (1 + warm), k, k * (1 - warm), THREE.LinearSRGBColorSpace);
  }

  private buildChunks(): void {
    const s = this.set;
    const m = new THREE.Matrix4(), col = new THREE.Color();
    for (const [key, indices] of treesByChunk(s)) {
      const { cx, cz } = parseChunkKey(key);
      let minY = Infinity, maxY = -Infinity;
      const far = new THREE.InstancedMesh(this.cardGeometry.clone(), this.cardMaterial, indices.length);
      const species = new Float32Array(indices.length);
      indices.forEach((ti, k) => {
        far.setMatrixAt(k, this.instanceMatrix(ti, m));
        far.setColorAt(k, this.tint(ti, col));
        species[k] = s.species[ti];
        const y = s.position[ti * 3 + 1];
        if (y < minY) minY = y;
        if (y + s.height[ti] * 1.1 > maxY) maxY = y + s.height[ti] * 1.1;
      });
      far.geometry.setAttribute('aSpecies', new THREE.InstancedBufferAttribute(species, 1));
      const chunk: TreeChunk = {
        key, indices, minX: cx * CHUNK_SIZE, maxX: (cx + 1) * CHUNK_SIZE, minZ: cz * CHUNK_SIZE, maxZ: (cz + 1) * CHUNK_SIZE, minY, maxY,
        far, near: null, nearTriangles: 0,
      };
      this.finishMesh(far, chunk, `trees-far:${key}`);
      far.visible = false;
      this.group.add(far);
      this.chunks.push(chunk);
    }
  }

  /** Fixed bounds (cards turn and sway, so the computed instance bounds would be too tight) and static flags. */
  private finishMesh(mesh: THREE.InstancedMesh, chunk: TreeChunk, name: string): void {
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    const pad = 14;
    const box = new THREE.Box3(new THREE.Vector3(chunk.minX - pad, chunk.minY - 1, chunk.minZ - pad), new THREE.Vector3(chunk.maxX + pad, chunk.maxY + 2, chunk.maxZ + pad));
    mesh.boundingBox = box;
    mesh.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  }

  private buildNear(chunk: TreeChunk): void {
    const s = this.set;
    const per: number[][] = [];
    for (let k = 0; k < TREE_SPECIES_COUNT; k++) per.push([]);
    for (const ti of chunk.indices) per[s.species[ti]].push(ti);
    const m = new THREE.Matrix4(), col = new THREE.Color();
    const models = treeModels();
    chunk.near = []; chunk.nearTriangles = 0;
    per.forEach((list, sp) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(this.speciesGeometry[sp], this.meshMaterial, list.length);
      list.forEach((ti, k) => { mesh.setMatrixAt(k, this.instanceMatrix(ti, m)); mesh.setColorAt(k, this.tint(ti, col)); });
      this.finishMesh(mesh, chunk, `trees-near:${chunk.key}:${sp}`);
      mesh.castShadow = this.castShadow;
      this.group.add(mesh);
      (chunk.near as THREE.InstancedMesh[]).push(mesh);
      chunk.nearTriangles += models[sp].triangleCount * list.length;
    });
  }

  private syncUniforms(): void {
    const w = this.wind;
    const l = Math.hypot(w.dirX, w.dirZ) || 1;
    this.uWind.value.set(w.dirX / l, w.dirZ / l, w.strength, w.time);
    this.uLod.value.set(this.impostorDistance, this.band, this.drawDistance);
  }

  /** Quality change: new impostor / draw distances. */
  setDistances(impostorDistance: number, drawDistance: number): void {
    this.impostorDistance = impostorDistance; this.drawDistance = drawDistance;
    this.band = this.bandOpt ?? Math.max(6, impostorDistance * 0.15);
  }

  /** Call once per frame. `dt` in seconds (advances the wind clock). Allocation-free except the first time a chunk comes near. */
  update(camera: THREE.Camera, dt: number): void {
    if (this.disposed) return;
    if (dt > 0 && Number.isFinite(dt)) this.wind.time += dt; // NaN / negative dt must not poison the wind clock
    this.syncUniforms();
    const p = camera.getWorldPosition(this.camPos);
    if (!Number.isFinite(p.x + p.y + p.z)) return; // broken camera: would read as "inside every chunk" and build all near meshes
    const nearLimit = this.impostorDistance + this.band, farLimit = this.impostorDistance - this.band;
    const c = this.counters;
    c.nearChunks = 0; c.farChunks = 0; c.meshTriangles = 0; c.cardTriangles = 0; c.drawCalls = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const dx = p.x < ch.minX ? ch.minX - p.x : p.x > ch.maxX ? p.x - ch.maxX : 0;
      const dz = p.z < ch.minZ ? ch.minZ - p.z : p.z > ch.maxZ ? p.z - ch.maxZ : 0;
      const dy = p.y < ch.minY ? ch.minY - p.y : p.y > ch.maxY ? p.y - ch.maxY : 0;
      const dMin = Math.hypot(dx, dy, dz);
      // farthest corner of the chunk box
      const fx = Math.max(Math.abs(p.x - ch.minX), Math.abs(p.x - ch.maxX)), fz = Math.max(Math.abs(p.z - ch.minZ), Math.abs(p.z - ch.maxZ));
      const fy = Math.max(Math.abs(p.y - ch.minY), Math.abs(p.y - ch.maxY));
      const dMax = Math.hypot(fx, fy, fz);
      const near = dMin < nearLimit, far = dMax > farLimit && dMin < this.drawDistance;
      if (near && !ch.near) this.buildNear(ch);
      if (ch.near) for (let k = 0; k < ch.near.length; k++) ch.near[k].visible = near;
      ch.far.visible = far;
      if (near && ch.near) { c.nearChunks++; c.meshTriangles += ch.nearTriangles; c.drawCalls += ch.near.length; }
      if (far) { c.farChunks++; c.cardTriangles += ch.indices.length * this.cardTrianglesPerTree; c.drawCalls++; }
    }
  }

  stats(): TreeSystemStats {
    return { trees: this.set.count, chunks: this.chunks.length, ...this.counters, atlas: [this.atlas.width, this.atlas.height] };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const ch of this.chunks) {
      ch.far.geometry.dispose(); ch.far.dispose();
      if (ch.near) for (const m of ch.near) m.dispose();
    }
    this.chunks.length = 0;
    for (const g of this.speciesGeometry) g.dispose();
    this.cardGeometry.dispose();
    this.meshMaterial.dispose(); this.cardMaterial.dispose();
    this.atlas.dispose();
    this.group.clear();
    this.group.removeFromParent();
  }
}

function modelGeometry(m: TreeModel): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(m.color, 3));
  g.setAttribute('aSway', new THREE.BufferAttribute(m.sway, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

/**
 * Card geometry in tree unit space. uv.y in [0, 0.5] = side row of the atlas, [0.5, 1] = top row.
 * aCard: 0 = side card (camera-facing in 'billboard' mode), 1 = fixed card.
 */
function cardGeometry(crossed: boolean): THREE.BufferGeometry {
  const { halfWidth: hw, y0, y1 } = TREE_FRAME;
  const pos: number[] = [], uv: number[] = [], card: number[] = [], nor: number[] = [], idx: number[] = [];
  const quad = (p: number[][], uvs: number[][], c: number, twoSided: boolean): void => {
    const b = pos.length / 3;
    for (let i = 0; i < 4; i++) { pos.push(p[i][0], p[i][1], p[i][2]); uv.push(uvs[i][0], uvs[i][1]); card.push(c); nor.push(0, 1, 0); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    if (twoSided) idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  const side = [[0, 0], [1, 0], [1, 0.5], [0, 0.5]];
  if (crossed) {
    quad([[-hw, y0, 0], [hw, y0, 0], [hw, y1, 0], [-hw, y1, 0]], side, 1, true);
    quad([[0, y0, hw], [0, y0, -hw], [0, y1, -hw], [0, y1, hw]], side, 1, true);
  } else {
    quad([[-hw, y0, 0], [hw, y0, 0], [hw, y1, 0], [-hw, y1, 0]], side, 0, false);
  }
  // crown seen from above (and from below): atlas top row. Matches the top-down render: u = x, v = -z.
  const yc = 0.66;
  quad([[-hw, yc, hw], [hw, yc, hw], [hw, yc, -hw], [-hw, yc, -hw]], [[0, 0.5], [1, 0.5], [1, 1], [0, 1]], 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aCard', new THREE.Float32BufferAttribute(card, 1));
  g.setIndex(idx);
  return g;
}

/** Render every species once from the side and from above into a (species x 2) atlas. Restores the renderer state. */
function renderImpostorAtlas(renderer: THREE.WebGLRenderer, geometries: THREE.BufferGeometry[], cell: number): THREE.WebGLRenderTarget {
  const n = geometries.length;
  const target = new THREE.WebGLRenderTarget(cell * n, cell * 2, {
    depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace,
  });
  target.texture.name = 'stream-tree-atlas';
  const { halfWidth: hw, y0, y1 } = TREE_FRAME;
  const scene = new THREE.Scene();
  // Baked form shading: a key light from the upper left of the view + flat fill, scaled so that a fully lit face
  // keeps its albedo (Lambert BRDF = albedo / pi). At run time the card is lit once more with a single normal, so
  // the bake carries the light / shade pattern a real crown shows and the run-time light only its overall level.
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geometries[0], material);
  mesh.frustumCulled = false;
  const key = new THREE.DirectionalLight(0xffffff, Math.PI * 0.62);
  key.position.set(-0.55, 0.7, 0.45);
  scene.add(mesh, key, new THREE.AmbientLight(0xffffff, Math.PI * 0.4));
  const sideCam = new THREE.OrthographicCamera(-hw, hw, y1, y0, 0.1, 10);
  sideCam.position.set(0, 0, 5); sideCam.lookAt(0, 0, 0); // looks along -z: +x is to the right, as on the card
  sideCam.position.y = 0; sideCam.updateMatrixWorld();
  const topCam = new THREE.OrthographicCamera(-hw, hw, hw, -hw, 0.1, 10);
  topCam.position.set(0, 5, 0); topCam.up.set(0, 0, -1); topCam.lookAt(0, 0, 0); topCam.updateMatrixWorld();

  const prevTarget = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
  const prevAuto = renderer.autoClear, prevScissorTest = renderer.getScissorTest();
  const prevViewport = renderer.getViewport(new THREE.Vector4()), prevScissor = renderer.getScissor(new THREE.Vector4());
  renderer.setRenderTarget(target);
  renderer.autoClear = false;
  renderer.setScissorTest(true);
  const avg = new THREE.Color();
  for (let i = 0; i < n; i++) {
    mesh.geometry = geometries[i];
    // clear each cell to the species' mean foliage colour (alpha 0) so mip-mapped edges do not fringe dark
    const c = geometries[i].getAttribute('color');
    let r = 0, g = 0, b = 0;
    for (let k = 0; k < c.count; k++) { r += c.getX(k); g += c.getY(k); b += c.getZ(k); }
    avg.setRGB(r / c.count, g / c.count, b / c.count, THREE.LinearSRGBColorSpace);
    renderer.setClearColor(avg, 0);
    for (let row = 0; row < 2; row++) {
      target.viewport.set(i * cell, row * cell, cell, cell);
      target.scissor.set(i * cell, row * cell, cell, cell);
      target.scissorTest = true;
      renderer.setRenderTarget(target);
      renderer.clear(true, true, false);
      renderer.render(scene, row === 0 ? sideCam : topCam);
    }
  }
  target.viewport.set(0, 0, cell * n, cell * 2);
  target.scissor.set(0, 0, cell * n, cell * 2);
  target.scissorTest = false;
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevColor, prevAlpha);
  renderer.autoClear = prevAuto;
  renderer.setScissorTest(prevScissorTest);
  renderer.setViewport(prevViewport); renderer.setScissor(prevScissor);
  material.dispose();
  return target;
}
