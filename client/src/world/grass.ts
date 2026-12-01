// Ground cover as continuous carpets grown on the terrain itself (no tiles, no grid): lawn on the
// lawn class, and in planting areas mulch / soil / leaf litter / ivy / ice plant.
// Only with ?grass=shells: by default the same surfaces are painted flat into the terrain
// (groundDetail.ts), at about half the frame time.
//
// A patch of the terrain around the player (on the terrain's own nodes and triangles) is drawn as
// thin shells per surface, each lifted a little further along the normal. Each pixel of each shell
// asks: is this surface here, and does a strand / chip / leaf reach this shell? Heights and colours
// come from the greenery library's surface textures (models/greenery/manifest.json "surfaces",
// tools/blender/greenery/surfaces.py). Where each surface is: the lawn class's exact edge (ground.ts
// groundClasses, a distance field) and, inside the planting class, world/<zone>.planting.webp (1 m
// cells, tools/blender/procgen/ground_classes.py), with the boundaries between planting surfaces
// wobbled by noise so they are organic rather than square. Light is the ground's own (the
// golden-hour sun + sky on level ground, slope light, the sun's shadow map), so carpets and ground
// match exactly. Carpets fade out with distance into the ground's class colours.

import * as THREE from 'three';
import { COVERED_GLSL, MODEL_FLOOR_GLSL, coveredUniforms, modelFloorUniforms } from './covered.ts';
import { CLASS_GLSL, classUniforms, groundClasses, terrainShade } from './ground.ts';
import { GROUND_ALBEDO_SCALE, groundTint, shadowRatio } from './sky.ts';
import { PLANTING_INDEX } from './groundDetail.ts';
import type { Terrain } from './terrain.ts';
import { requireJson } from '../data/json.ts';

/** Carpet radius (m) round the player; it fades out over the last quarter. */
const RADIUS = 60;
/** Nature surfaces stop sooner (they are low and dark; the ground's planting colour carries them). */
const NATURE_RADIUS = 40;

interface SurfaceSpec {
  name: string; albedo: string; height: string; repeatM: number; carpetHeightM: number; shells: number;
  meanLinearAlbedo: [number, number, number];
}

/** A terrain patch (the terrain's own nodes and diagonals) that follows the player. */
interface Patch { geom: THREE.BufferGeometry; pos: Float32Array; shade: Float32Array; n: number; ci: number; cj: number; centers: THREE.Vector2[] }
function makePatch(terrain: Terrain, radius: number): Patch {
  const n = Math.ceil((2 * radius) / terrain.cell) + 2, W = n + 1;
  const pos = new Float32Array(W * W * 3), shade = new Float32Array(W * W * 3);
  const idx: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * W + i, b = a + 1, d = a + W, e = d + 1;
      idx.push(a, e, b, a, d, e); // the terrain's own diagonal (terrain.ts), facing up
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(W * W * 3), 3));
  geom.setAttribute('aShade', new THREE.BufferAttribute(shade, 3));
  geom.setIndex(idx);
  return { geom, pos, shade, n, ci: NaN, cj: NaN, centers: [] };
}

interface Surface { mesh: THREE.InstancedMesh; kind: number; patch: Patch; shells: number; base: boolean; layers: THREE.InstancedBufferAttribute }

export class Grass {
  readonly group = new THREE.Group();
  private geoms: THREE.BufferGeometry[] = [];
  private lawnPatch: Patch;
  private naturePatch: Patch;
  private surfaces: Surface[] = [];
  /** Planting surface per 1 m cell (CPU copy), to switch off surfaces with nothing near the player. */
  private plantCells: Uint8Array | null = null;
  private pw = 0; private ph = 0; private px0 = 0; private pz0 = 0;

  private constructor(private terrain: Terrain) {
    this.group.name = 'grass';
    this.lawnPatch = makePatch(terrain, RADIUS);
    this.naturePatch = makePatch(terrain, NATURE_RADIUS);
  }

  private addSurface(material: THREE.Material, shells: number, base: boolean, kind: number, name: string): THREE.Vector2 {
    const patch = kind === 0 ? this.lawnPatch : this.naturePatch;
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'aShade']) g.setAttribute(k, patch.geom.getAttribute(k));
    g.setIndex(patch.geom.getIndex());
    const count = shells + (base ? 1 : 0);
    const layers = new Float32Array(count);
    for (let k = 0; k < count; k++) layers[k] = (base ? k : k + 1) / shells;
    const layerAttr = new THREE.InstancedBufferAttribute(layers, 1);
    g.setAttribute('aLayer', layerAttr);
    const mesh = new THREE.InstancedMesh(g, material, count);
    const id = new THREE.Matrix4();
    for (let k = 0; k < count; k++) mesh.setMatrixAt(k, id);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true; mesh.castShadow = false;
    // drawn after the shadow catcher (a transparent pass, sky.ts): the carpet shades itself from the
    // shadow map, and the catcher, drawn on the terrain just below, would darken it a second time
    material.transparent = true;
    mesh.renderOrder = 2;
    mesh.name = `carpet:${name}`;
    this.geoms.push(g);
    const center = new THREE.Vector2();
    patch.centers.push(center);
    this.surfaces.push({ mesh, kind, patch, shells, base, layers: layerAttr });
    this.group.add(mesh);
    return center;
  }

  static async load(terrain: Terrain): Promise<Grass | null> {
    const g = terrain.ground;
    const classes = groundClasses(terrain);
    if (!g || !classes || terrain.flat) return null;
    const zone = terrain.meta?.zone ?? '';
    const manifest = await requireJson<{ surfaces?: unknown }>('models/greenery/manifest.json');
    const surfaces = manifest.surfaces as Record<string, SurfaceSpec> | undefined;
    if (!surfaces?.lawn) return null;
    const loader = new THREE.TextureLoader();
    const tex = async (url: string, srgb: boolean): Promise<THREE.Texture> => {
      const t = await loader.loadAsync(url);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    let planting: THREE.Texture | null = null;
    if (g.planting) {
      planting = await loader.loadAsync(`world/${g.planting.file}`);
      planting.flipY = false; planting.colorSpace = THREE.NoColorSpace;
      planting.magFilter = planting.minFilter = THREE.NearestFilter; planting.generateMipmaps = false;
      planting.needsUpdate = true;
    }
    const grass = new Grass(terrain);
    if (planting && g.planting) {
      const img = planting.image as HTMLImageElement;
      const cv = document.createElement('canvas');
      cv.width = img.width; cv.height = img.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height).data;
      grass.plantCells = new Uint8Array(img.width * img.height);
      for (let k = 0; k < grass.plantCells.length; k++) grass.plantCells[k] = Math.round(px[k * 4] / 40);
      grass.pw = img.width; grass.ph = img.height; grass.px0 = g.x0; grass.pz0 = g.z0;
    }
    const ratio = shadowRatio();
    const shared = {
      uRect: { value: new THREE.Vector4(g.x0, g.z0, 1 / g.w, 1 / g.h) },
      uRectSize: { value: new THREE.Vector2(g.w, g.h) },
      uTint: { value: groundTint() },
      uShadowRatio: { value: new THREE.Vector3(ratio[0], ratio[1], ratio[2]) },
      uPlant: { value: planting },
      ...classUniforms(classes),
    };
    grass.tint = shared.uTint.value; grass.shadow = shared.uShadowRatio.value;
    // lawn: its own carpet
    const lawn = surfaces.lawn;
    const [lalb, lhgt] = await Promise.all([tex(lawn.albedo, true), tex(lawn.height, false)]);
    const lu = {
      ...shared,
      uCenter: { value: new THREE.Vector2() }, uRadius: { value: RADIUS },
      uHeight: { value: Math.max(lawn.carpetHeightM, 0.075) },
      uAlb: { value: lalb }, uHgt: { value: lhgt }, uRepeat: { value: 1 / lawn.repeatM },
      uMean: { value: new THREE.Vector3(...lawn.meanLinearAlbedo) },
    };
    lu.uCenter.value = grass.addSurface(carpetMaterial(lu, 'lawn', LAWN_GLSL, zone), lawn.shells, false, 0, 'lawn');

    // every planting surface in ONE carpet: each pixel samples only the surface it is on, so the
    // shells are drawn once for all of them (a carpet per surface cost a full pass per shell each)
    if (planting) {
      const names = Object.keys(PLANTING_INDEX).filter((n) => surfaces[n]);
      const maxH = Math.max(...names.map((n) => surfaces[n].carpetHeightM));
      const nu: Record<string, THREE.IUniform> = {
        ...shared,
        uCenter: { value: new THREE.Vector2() }, uRadius: { value: NATURE_RADIUS },
        uHeight: { value: maxH }, uDisplay: { value: 1 / GROUND_ALBEDO_SCALE },
      };
      for (const n of names) {
        const s = surfaces[n], k = PLANTING_INDEX[n];
        const [a, h] = await Promise.all([tex(s.albedo, true), tex(s.height, false)]);
        nu[`uAlb${k}`] = { value: a }; nu[`uHgt${k}`] = { value: h };
        nu[`uRep${k}`] = { value: 1 / s.repeatM }; nu[`uMean${k}`] = { value: new THREE.Vector3(...s.meanLinearAlbedo) }; nu[`uFrac${k}`] = { value: s.carpetHeightM / maxH };
      }
      nu.uCenter.value = grass.addSurface(carpetMaterial(nu, 'planting', natureGlsl(names.map((n) => PLANTING_INDEX[n])), zone), NATURE_SHELLS, true, 1, 'planting');
    }
    return grass;
  }

  /**
   * Graphics settings (worldQuality.grassDensity, 0..1): share of the authored shells drawn. Every shell is a
   * full pass over the carpet, so fewer shells is what makes the lawn cheaper; the kept shells are re-spaced
   * over the same carpet height (never fewer than 2). 1 = the authored carpet, untouched. (0 = the scene
   * does not load / hides the carpets at all.)
   */
  setDensity(d: number): void {
    if (d === this.density) return;
    this.density = d;
    for (const s of this.surfaces) {
      const n = d >= 1 ? s.shells : Math.max(2, Math.min(s.shells, Math.round(s.shells * d)));
      const a = s.layers.array as Float32Array, count = n + (s.base ? 1 : 0);
      for (let k = 0; k < count; k++) a[k] = (s.base ? k : k + 1) / n;
      s.layers.needsUpdate = true;
      s.mesh.count = count;
    }
  }
  private density = 1;

  /**
   * Time of day / weather (ExteriorScene.applySky, like ground.ts setGroundLight): the carpets are unlit and
   * carry the ground's own light, so they are scaled with it. (1, 1, 1) + the reference shadow ratio = as authored.
   */
  setLight(scale: readonly [number, number, number], shadow: readonly [number, number, number]): void {
    if (!this.tint || !this.shadow) return;
    this.baseTint ??= this.tint.clone();
    this.tint.setRGB(this.baseTint.r * scale[0], this.baseTint.g * scale[1], this.baseTint.b * scale[2]);
    this.shadow.set(shadow[0], shadow[1], shadow[2]);
  }
  private tint: THREE.Color | null = null; private baseTint: THREE.Color | null = null; private shadow: THREE.Vector3 | null = null;

  /** Move the carpet patches with the player (snapped to the terrain grid). */
  update(px: number, pz: number): void {
    if (this.movePatch(this.naturePatch, px, pz)) this.cullNature(px, pz);
    this.movePatch(this.lawnPatch, px, pz);
  }

  private movePatch(p: Patch, px: number, pz: number): boolean {
    const t = this.terrain, c = t.cell, n = p.n, W = n + 1;
    const i0 = Math.round((px - t.x0) / c) - (n >> 1), j0 = Math.round((pz - t.z0) / c) - (n >> 1);
    if (i0 === p.ci && j0 === p.cj) return false;
    p.ci = i0; p.cj = j0;
    const sh = [1, 1, 1];
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const k = (j * W + i) * 3;
        const x = t.x0 + (i0 + i) * c, z = t.z0 + (j0 + j) * c;
        p.pos[k] = x; p.pos[k + 1] = t.node(i0 + i, j0 + j); p.pos[k + 2] = z;
        terrainShade(t, x, z, sh);
        p.shade[k] = sh[0]; p.shade[k + 1] = sh[1]; p.shade[k + 2] = sh[2];
      }
    }
    p.geom.attributes.position.needsUpdate = true;
    p.geom.attributes.aShade.needsUpdate = true;
    p.geom.computeVertexNormals();
    for (const ctr of p.centers) ctr.set(t.x0 + (i0 + n / 2) * c, t.z0 + (j0 + n / 2) * c);
    return true;
  }

  /** Switch off nature surfaces that have no cells within reach (every shell is a full pass). */
  private cullNature(px: number, pz: number): void {
    const cells = this.plantCells;
    if (!cells) return;
    const seen = new Set<number>();
    const r = NATURE_RADIUS, step = 2;
    const i0 = Math.floor(px - this.px0), j0 = Math.floor(pz - this.pz0);
    for (let dj = -r; dj <= r; dj += step) {
      for (let di = -r; di <= r; di += step) {
        if (di * di + dj * dj > r * r) continue;
        const i = i0 + di, j = j0 + dj;
        if (i < 0 || j < 0 || i >= this.pw || j >= this.ph) continue;
        seen.add(cells[j * this.pw + i]);
      }
    }
    const any = [...seen].some((v) => v > 0);
    for (const s of this.surfaces) if (s.kind > 0) s.mesh.visible = any;
  }

  dispose(): void {
    this.lawnPatch.geom.dispose(); this.naturePatch.geom.dispose();
    for (const g of this.geoms) g.dispose();
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) (m.material as THREE.Material).dispose(); });
  }
}

/** Nature carpet shells (the tallest surface, ivy at ~15 cm, gets all of them; mulch only the lowest). */
const NATURE_SHELLS = 6;

/** Lawn: where the lawn class is; strand height + colour from the lawn surface, tinted by the lawn colour field. */
const LAWN_GLSL = /* glsl */ `
  uniform sampler2D uAlb; uniform sampler2D uHgt; uniform float uRepeat; uniform vec3 uMean;
  void surface( vec2 guv, vec3 d, vec3 m, out float inside, out float h, out vec3 col ) {
    inside = m.b;
    float taper = 0.4 + 0.6 * smoothstep( 0.0, 0.8, d.b );          // blades shorten at the edge
    vec2 p1 = vXZ * uRepeat, p2 = ROT * vXZ * ( uRepeat * 0.71 ) + vec2( 0.37, 0.61 );
    float h1 = texture2D( uHgt, p1 ).r, h2 = texture2D( uHgt, p2 ).r;
    bool f = h1 >= h2;
    h = ( f ? h1 : h2 ) * taper;
    col = classCol( guv, 2.0 ) * clamp( texture2D( uAlb, f ? p1 : p2 ).rgb / uMean, 0.85, 1.1 );
  }`;

/** Planting: which surface from the 1 m planting map (boundaries wobbled ~0.6 m), then only that surface's textures. */
function natureGlsl(kinds: number[]): string {
  const decl = kinds.map((k) => `uniform sampler2D uAlb${k}; uniform sampler2D uHgt${k}; uniform float uRep${k}; uniform float uFrac${k}; uniform vec3 uMean${k};`).join('\n');
  const pick = kinds.map((k, i) => `${i ? 'else ' : ''}if ( abs( k - ${k}.0 ) < 0.5 ) { SURF( uAlb${k}, uHgt${k}, uRep${k}, uMean${k} ); h *= uFrac${k}; }`).join('\n    ');
  return /* glsl */ `
  ${decl}
  uniform float uDisplay;
  #define SURF( A, H, R, M ) { vec2 q1 = vXZ * R, q2 = ROT * vXZ * ( R * 0.71 ) + vec2( 0.37, 0.61 ); float a1 = texture2D( H, q1 ).r, a2 = texture2D( H, q2 ).r; bool f = a1 >= a2; h = f ? a1 : a2; col = mix( M, texture2D( A, f ? q1 : q2 ).rgb, 0.55 ) * uDisplay; }  /* half contrast: texture, not speckle */
  void surface( vec2 guv, vec3 d, vec3 m, out float inside, out float h, out vec3 col ) {
    float planting = 1.0 - max( m.r, max( m.g, m.b ) );
    vec2 wob = ( vec2( texture2D( uHgt${kinds[0]}, vXZ * 0.11 ).r, texture2D( uHgt${kinds[0]}, vXZ.yx * 0.13 + 0.5 ).r ) - 0.5 ) * 1.2;
    float k = floor( texture2D( uPlant, guv + wob / uRectSize ).r * 255.0 / 40.0 + 0.5 );
    inside = planting * step( 0.5, k );
    h = 0.0; col = vec3( 0.0 );
    ${pick}
    else inside = 0.0;
  }`;
}

function carpetMaterial(uniforms: Record<string, THREE.IUniform>, name: string, body: string, zone: string): THREE.Material {
  const mat = new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, coveredUniforms(zone), modelFloorUniforms(zone));
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aLayer; attribute vec3 aShade;
        uniform float uHeight;
        varying vec2 vXZ; varying float vLayer; varying vec3 vShade;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed += normalize( normal ) * max( aLayer * uHeight, 0.004 );
        vXZ = position.xz; vLayer = aLayer; vShade = aShade;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        ${CLASS_GLSL}
        ${COVERED_GLSL}
        ${MODEL_FLOOR_GLSL}
        uniform sampler2D uPlant; uniform vec4 uRect; uniform vec2 uRectSize;
        uniform vec2 uCenter; uniform float uRadius; uniform vec3 uTint; uniform vec3 uShadowRatio;
        varying vec2 vXZ; varying float vLayer; varying vec3 vShade;
        const mat2 ROT = mat2( 0.8, -0.6, 0.6, 0.8 );   // second, rotated sample breaks up the repeat
        float hash12( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * 0.1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
        ${body}`)
      .replace('#include <map_fragment>', `
        vec2 guv = ( vXZ - uRect.xy ) * uRect.zw;
        if ( onStairs( guv ) || coveredGround( vXZ ) || modelFloor( vXZ ) ) discard;   // (nothing grows on a street under a lid, nor under a model's own floor: world/covered.ts)
        vec3 d = classDist( guv ), m = classMask( d );
        float inside, h; vec3 col;
        surface( guv, d, m, inside, h, col );
        float fade = 1.0 - smoothstep( uRadius * 0.7, uRadius * 0.97, distance( vXZ, uCenter ) );
        if ( vLayer <= 0.0 ) {
          // base layer (planting): opaque wherever the surface is, dithered out with distance
          if ( inside < 0.5 ) discard;
        } else if ( h * inside * fade < vLayer - 0.001 ) discard;
        // low contrast between shells, and the carpet's colour eases into the ground's smooth class
        // colour with distance: no dither, no speckle at the edge
        col = mix( classCol( guv, ${name === 'lawn' ? '2.0' : '3.0'} ), col, fade );
        diffuseColor.rgb = col * mix( 0.80, 0.96, vLayer );   // tips and top shells average to the ground's own lawn colour: no brighter square round the player`)
      .replace('#include <opaque_fragment>', `{
        float sunVis = 1.0;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          DirectionalLightShadow dls = directionalLightShadows[ 0 ];
          sunVis = getShadow( directionalShadowMap[ 0 ], dls.shadowMapSize, dls.shadowIntensity, dls.shadowBias, dls.shadowRadius, vDirectionalShadowCoord[ 0 ] );
        #endif
        // the unlit ground's light (ground.ts): display colour x tint x slope light, shadows like the catcher
        outgoingLight = diffuseColor.rgb * uTint * vShade * mix( uShadowRatio, vec3( 1.0 ), sunVis );
      }
      #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `carpet-${name}`;
  return mat;
}
