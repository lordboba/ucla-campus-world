// 3D lawn clumps round the player, on top of the flat lawn (groundDetail.ts): real blades where the
// low camera looks across the ground, only the texture beyond RADIUS. The clumps are the greenery
// library's lawn scatter (models/greenery/lawn_scatter.glb: two tufts of ~100 blades, ~10 cm tall,
// manifest "surfaces.lawn.scatter"). Placed per world 1 m cell from a hash, so they stay put as the
// player moves; only inside the lawn (its distance field, clear of paths and stairs). Coloured from
// the lawn's own colour field like the flat lawn, lit like the ground (slope light, the sun's shadow
// map), swaying a little. They thin out with distance as fast as they shrink on screen (density
// ~ 1/d² beyond NEAR), so the count grows with log(RADIUS) rather than RADIUS², each tuft shrinking
// away at its own reach; and they are kept in angular sectors round the player, so the sectors
// behind the camera are frustum culled.

import * as THREE from 'three';
import { CLASS_GLSL, classUniforms, groundClasses, terrainShade } from './ground.ts';
import { gltfLoader } from './landmarks.ts';
import { groundTint, shadowRatio } from './sky.ts';
import type { Terrain } from './terrain.ts';

/** Clumps out to this many metres from the player. */
const RADIUS = 24;
/** Full density out to here; beyond, density ~ (NEAR / d)², the same number of tufts per screen area. */
const NEAR = 8;
/** Angular sectors round the player (each its own draw per tuft shape, culled when off screen). */
const SECTORS = 8;
/** The rebuilt set covers RADIUS + SNAP round the player, rebuilt each time it moves SNAP metres. */
const SNAP = 2;
/** Keep this far inside the lawn's edge (m), so no tuft sits on a path. */
const EDGE = 0.15;
/** Tufts per m². The library suggests 6 (scattered tufts); a mowed campus lawn reads as lawn from ~14. */
const DENSITY = 14;
/** Tuft height scale: the library's tufts are ~10 cm, campus lawns are mowed to ~6-9 cm. */
const MOWN: [number, number] = [0.6, 0.9];
/** Instances per sector and shape. */
const MAX = 2048;

interface Scatter { nodes: { node: string; heightM: number; meanLinearAlbedo: [number, number, number] }[] }

/** The lawn class's signed distance (m, + inside) per pixel of the ground's distance field; stairs = -1. */
interface LawnField { d: Int8Array; w: number; h: number; x0: number; z0: number; sx: number; sz: number; clip: number }

export class LawnClumps {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  /** Per instance: slope light (rgb) and the distance it has shrunk away by (a). */
  private insts: THREE.InstancedBufferAttribute[] = [];
  private shapes: number;
  private uniforms: Record<string, THREE.IUniform>;
  private cx = NaN; private cz = NaN;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  private constructor(private terrain: Terrain, private field: LawnField,
    geoms: THREE.BufferGeometry[], material: THREE.Material, uniforms: Record<string, THREE.IUniform>) {
    this.group.name = 'lawn-clumps';
    this.uniforms = uniforms;
    this.shapes = geoms.length;
    // mesh (sector * shapes + shape): its own geometry (the shape's vertex data, its own instance data)
    for (let sec = 0; sec < SECTORS; sec++) {
      for (const src of geoms) {
        const g = new THREE.BufferGeometry();
        for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a);
        g.setIndex(src.getIndex());
        const inst = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
        g.setAttribute('aInst', inst);
        const mesh = new THREE.InstancedMesh(g, material, MAX);
        mesh.count = 0;
        mesh.receiveShadow = true; mesh.castShadow = false;
        mesh.name = 'lawn-clumps';
        this.meshes.push(mesh); this.insts.push(inst);
        this.group.add(mesh);
      }
    }
  }

  static async load(terrain: Terrain): Promise<LawnClumps | null> {
    const g = terrain.ground, c = g?.classes, classes = groundClasses(terrain);
    if (!g || !c || !classes) return null;
    const manifest = await (await fetch('models/greenery/manifest.json', { cache: 'no-cache' })).json();
    const lawn = manifest.surfaces?.lawn as { scatter?: Scatter & { file: string } } | undefined;
    if (!lawn?.scatter) return null;
    const dir = g.file.slice(0, g.file.lastIndexOf('/') + 1);
    const [gltf, field] = await Promise.all([gltfLoader().loadAsync(lawn.scatter.file), lawnField(dir + c.sdf, g, c.sdfClip)]);
    const geoms: THREE.BufferGeometry[] = [];
    const means: THREE.Vector3[] = [];
    let height = 0.1;
    for (const n of lawn.scatter.nodes) {
      const mesh = gltf.scene.getObjectByName(n.node) as THREE.Mesh | undefined;
      if (!mesh?.isMesh) continue;
      geoms.push(mesh.geometry);
      means.push(new THREE.Vector3(...n.meanLinearAlbedo));
      height = Math.max(height, n.heightM);
    }
    if (!geoms.length) return null;
    const mean = means.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(means.length);
    const ratio = shadowRatio();
    const uniforms: Record<string, THREE.IUniform> = {
      ...classUniforms(classes),
      uRect: { value: new THREE.Vector4(g.x0, g.z0, 1 / g.w, 1 / g.h) },
      uTint: { value: groundTint() }, uShadowRatio: { value: new THREE.Vector3(ratio[0], ratio[1], ratio[2]) },
      uMean: { value: mean }, uHeight: { value: height },
      uPlayer: { value: new THREE.Vector2() }, uTime: { value: 0 },
    };
    return new LawnClumps(terrain, field, geoms, clumpMaterial(uniforms), uniforms);
  }

  /** Every frame: the fade and the sway follow the player; the set is rebuilt every SNAP metres. */
  update(dt: number, px: number, pz: number): void {
    (this.uniforms.uPlayer.value as THREE.Vector2).set(px, pz);
    this.uniforms.uTime.value += dt;
    const cx = Math.round(px / SNAP), cz = Math.round(pz / SNAP);
    if (cx === this.cx && cz === this.cz) return;
    this.cx = cx; this.cz = cz;
    this.rebuild(cx * SNAP, cz * SNAP);
  }

  private rebuild(ox: number, oz: number): void {
    const r = RADIUS + SNAP, t = this.terrain, sh = [1, 1, 1];
    const counts = this.meshes.map(() => 0);
    for (let j = Math.floor(oz - r); j <= Math.ceil(oz + r); j++) {
      for (let i = Math.floor(ox - r); i <= Math.ceil(ox + r); i++) {
        if ((i + 0.5 - ox) ** 2 + (j + 0.5 - oz) ** 2 > (r + 1) ** 2) continue;
        let seed = hash(i, j);
        for (let k = 0; k < DENSITY; k++) {
          const rx = rnd(seed = hash2(seed)), rz = rnd(seed = hash2(seed));
          const yaw = rnd(seed = hash2(seed)) * Math.PI * 2, sc = 0.8 + 0.4 * rnd(seed = hash2(seed));
          const sy = MOWN[0] + (MOWN[1] - MOWN[0]) * rnd(seed = hash2(seed));
          const shape = (seed = hash2(seed)) % this.shapes;
          // slot k shows while the density there, DENSITY * (NEAR / d)², is above k (jittered: no rings)
          const reach = Math.min(RADIUS, k < 1 ? RADIUS : NEAR * Math.sqrt(DENSITY / k)) * (0.85 + 0.3 * rnd(seed = hash2(seed)));
          const x = i + rx, z = j + rz, dx = x - ox, dz = z - oz;
          if (dx * dx + dz * dz > (reach + SNAP) ** 2) continue;
          if (lawnDistance(this.field, x, z) < EDGE) continue;
          const sec = Math.min(SECTORS - 1, Math.floor(((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * SECTORS));
          const mi = sec * this.shapes + shape, n = counts[mi];
          if (n >= MAX) continue;
          this.m.compose(this.v.set(x, t.heightAt(x, z), z), this.q.setFromAxisAngle(this.up, yaw), this.s.set(sc, sy, sc));
          this.meshes[mi].setMatrixAt(n, this.m);
          terrainShade(t, x, z, sh);
          this.insts[mi].setXYZW(n, sh[0], sh[1], sh[2], reach);
          counts[mi] = n + 1;
        }
      }
    }
    this.meshes.forEach((mesh, k) => {
      mesh.count = counts[k];
      mesh.visible = counts[k] > 0;
      mesh.instanceMatrix.needsUpdate = true;
      this.insts[k].needsUpdate = true;
      if (counts[k]) mesh.computeBoundingSphere();   // for the frustum culling
    });
  }

  /**
   * Time of day / weather (ExteriorScene.applySky, like grass.ts setLight): the tufts carry the ground's own
   * light, so they are scaled with it. (1, 1, 1) + the reference shadow ratio = as authored.
   */
  setLight(scale: readonly [number, number, number], shadow: readonly [number, number, number]): void {
    const tint = this.uniforms.uTint.value as THREE.Color;
    this.baseTint ??= tint.clone();
    tint.setRGB(this.baseTint.r * scale[0], this.baseTint.g * scale[1], this.baseTint.b * scale[2]);
    (this.uniforms.uShadowRatio.value as THREE.Vector3).set(shadow[0], shadow[1], shadow[2]);
  }
  private baseTint: THREE.Color | null = null;

  /** Clumps drawn now (for stats and tests). */
  get count(): number { return this.meshes.reduce((s, m) => s + m.count, 0); }

  dispose(): void {
    for (const m of this.meshes) { m.geometry.dispose(); m.dispose(); }   // the shapes' vertex data is shared; disposing twice is harmless
    (this.meshes[0]?.material as THREE.Material | undefined)?.dispose();
  }
}

/** The lawn channel of the ground's distance field (and its stair cut-outs), read in strips. */
async function lawnField(url: string, g: { x0: number; z0: number; w: number; h: number }, clip: number): Promise<LawnField> {
  const img = await createImageBitmap(await (await fetch(url)).blob());
  const W = img.width, H = img.height, STRIP = 256;
  const d = new Int8Array(W * H);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = STRIP;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  for (let y0 = 0; y0 < H; y0 += STRIP) {
    const rows = Math.min(STRIP, H - y0);
    ctx.clearRect(0, 0, W, STRIP);
    ctx.drawImage(img, 0, y0, W, rows, 0, 0, W, rows);
    const px = ctx.getImageData(0, 0, W, rows).data;
    for (let k = 0, o = y0 * W; k < W * rows; k++, o++) {
      // b: lawn distance (0.5 = edge, +-clip m); a < 0.5: an outdoor stair flight (the ground is cut away)
      d[o] = px[k * 4 + 3] < 128 ? -127 : Math.round(((px[k * 4 + 2] / 255 - 0.5) * 2 * clip) / clip * 127);
    }
  }
  img.close();
  return { d, w: W, h: H, x0: g.x0, z0: g.z0, sx: W / g.w, sz: H / g.h, clip };
}

/** Signed distance (m) to the lawn's edge at world (x, z): bilinear, like the GPU's sample. */
function lawnDistance(f: LawnField, x: number, z: number): number {
  const u = (x - f.x0) * f.sx - 0.5, v = (z - f.z0) * f.sz - 0.5;
  const i = Math.floor(u), j = Math.floor(v);
  if (i < 0 || j < 0 || i + 1 >= f.w || j + 1 >= f.h) return -1;
  const a = u - i, b = v - j, o = j * f.w + i, d = f.d;
  if (d[o] === -127 || d[o + 1] === -127 || d[o + f.w] === -127 || d[o + f.w + 1] === -127) return -1;
  const top = d[o] * (1 - a) + d[o + 1] * a, bot = d[o + f.w] * (1 - a) + d[o + f.w + 1] * a;
  return ((top * (1 - b) + bot * b) / 127) * f.clip;
}

const hash = (i: number, j: number): number => hash2((Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 0);
function hash2(x: number): number {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
const rnd = (h: number): number => h / 4294967296;

/**
 * The clumps' material: the lawn's colour field (ground.ts CLASS_GLSL) at each blade x the blade's own
 * colour against the clumps' mean, darker at the base; the ground's light (tint x slope light, the
 * sun's shadow map like the carpets); a slow sway that grows up the blade; shrinks to nothing over
 * the last 30% of the radius, where only the flat lawn is left.
 */
function clumpMaterial(uniforms: Record<string, THREE.IUniform>): THREE.Material {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aInst;
        uniform vec2 uPlayer; uniform float uTime; uniform float uHeight;
        varying vec2 vXZ; varying float vUp; varying vec3 vShade;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec2 origin = instanceMatrix[ 3 ].xz;
        float up = clamp( position.y / uHeight, 0.0, 1.0 );   // 0 at the root, 1 at the tallest tip
        transformed *= smoothstep( aInst.w, aInst.w * 0.8, distance( origin, uPlayer ) );   // shrinks away at its reach
        float phase = dot( origin, vec2( 0.37, 0.23 ) );
        transformed.xz += vec2( sin( uTime * 1.6 + phase ), cos( uTime * 1.3 + phase * 1.7 ) ) * 0.012 * up * up;
        vUp = up; vShade = aInst.rgb;
        vXZ = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        ${CLASS_GLSL}
        uniform vec4 uRect; uniform vec3 uTint; uniform vec3 uShadowRatio; uniform vec3 uMean;
        varying vec2 vXZ; varying float vUp; varying vec3 vShade;`)
      .replace('#include <color_fragment>', '')
      .replace('#include <map_fragment>', `
        vec2 guv = ( vXZ - uRect.xy ) * uRect.zw;
        // brightness only against the clumps' mean (a per-channel ratio blows up the small blue channel)
        const vec3 LUM = vec3( 0.2126, 0.7152, 0.0722 );
        // about the flat lawn's own brightness (its strands average ~0.88 of the field), tips a little lighter
        diffuseColor.rgb = classCol( guv, 2.0 ) * clamp( dot( vColor.rgb, LUM ) / dot( uMean, LUM ), 0.85, 1.15 ) * mix( 0.90, 1.08, vUp );`)
      .replace('#include <opaque_fragment>', `{
        float sunVis = 1.0;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          DirectionalLightShadow dls = directionalLightShadows[ 0 ];
          sunVis = getShadow( directionalShadowMap[ 0 ], dls.shadowMapSize, dls.shadowIntensity, dls.shadowBias, dls.shadowRadius, vDirectionalShadowCoord[ 0 ] );
        #endif
        outgoingLight = diffuseColor.rgb * uTint * vShade * mix( uShadowRatio, vec3( 1.0 ), sunVis );
      }
      #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'lawn-clumps';
  return mat;
}
