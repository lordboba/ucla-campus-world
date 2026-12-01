// Lawn grass as one continuous carpet grown on the terrain itself (no tiles, no grid).
//
// A patch of the terrain around the player (on the terrain's own nodes and triangles) is drawn N
// times as thin shells, each lifted a little further along the surface normal. Every pixel of every
// shell asks: is there lawn here, and does a grass strand reach this shell? Strand heights come from
// the greenery library's lawn strand texture (the alpha of the shell material in
// models/greenery/lawn_tile.glb, tools/blender/greenery/lawn_tile.py); where there is lawn comes from
// world/<zone>.lawn.webp, a soft (blurred 1 m) coverage map from the aerial photo, so the lawn edge
// is a smooth curve along the real lawn and the blades shorten towards it. The colour is the ground
// image's, pixel by pixel, times the strand texture's detail, and the light is the ground's own (the
// golden-hour sun + sky on level ground, slope light, and the sun's shadow map), so the lawn matches
// the ground around it exactly. The carpet fades out with distance into the ground image.

import * as THREE from 'three';
import { terrainShade } from './ground.ts';
import { gltfLoader } from './landmarks.ts';
import { groundTint, shadowRatio } from './sky.ts';
import type { Terrain } from './terrain.ts';

/** Carpet radius (m) round the player; it fades out over the last quarter. */
const RADIUS = 90;
/** Shell count and height (m): the library's lawn is ~7.5 cm blades in 12 shells. */
const SHELLS = 14;
const HEIGHT = 0.08;

export class Grass {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private pos: Float32Array;
  private shade: Float32Array;
  private n: number;
  private ci = NaN; private cj = NaN;
  private uniforms: { uCenter: { value: THREE.Vector2 } };

  private constructor(private terrain: Terrain, material: THREE.Material, uniforms: Grass['uniforms']) {
    this.group.name = 'grass';
    this.uniforms = uniforms;
    const c = terrain.cell;
    this.n = Math.ceil((2 * RADIUS) / c) + 2;
    const W = this.n + 1;
    this.pos = new Float32Array(W * W * 3);
    this.shade = new Float32Array(W * W * 3);
    const idx: number[] = [];
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        const a = j * W + i, b = a + 1, d = a + W, e = d + 1;
        idx.push(a, e, b, a, d, e); // the terrain's own diagonal (terrain.ts), facing up
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(W * W * 3), 3));
    g.setAttribute('aShade', new THREE.BufferAttribute(this.shade, 3));
    const layers = new Float32Array(SHELLS);
    for (let k = 0; k < SHELLS; k++) layers[k] = (k + 1) / SHELLS;
    g.setAttribute('aLayer', new THREE.InstancedBufferAttribute(layers, 1));
    g.setIndex(idx);
    this.mesh = new THREE.InstancedMesh(g, material, SHELLS);
    const id = new THREE.Matrix4();
    for (let k = 0; k < SHELLS; k++) this.mesh.setMatrixAt(k, id);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true; this.mesh.castShadow = false;
    this.mesh.name = 'grass-carpet';
    this.group.add(this.mesh);
  }

  static async load(terrain: Terrain): Promise<Grass | null> {
    const g = terrain.ground;
    if (!g?.lawn || terrain.flat) return null;
    const manifest = await (await fetch('models/greenery/manifest.json', { cache: 'no-cache' })).json();
    const spec = manifest.species?.lawn_tile as { file: string; lods: { lod: string; node: string }[] } | undefined;
    if (!spec) return null;
    const texLoader = new THREE.TextureLoader();
    const [gltf, ground, lawn] = await Promise.all([
      gltfLoader().loadAsync(`models/greenery/${spec.file}`),
      texLoader.loadAsync(g.file),
      texLoader.loadAsync(`world/${g.lawn.file}`),
    ]);
    // the strand texture: the alpha-tested shell material of the library's lawn tile
    let strand: THREE.Texture | null = null, perMetre = 1;
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      const mat = m.isMesh ? (m.material as THREE.MeshStandardMaterial) : null;
      if (strand || !mat?.map || !(mat.alphaTest > 0)) return;
      strand = mat.map;
      // its repeat per metre, from the tile's UVs over its 1 m extent
      const uv = m.geometry.getAttribute('uv'), p = m.geometry.getAttribute('position');
      let u0 = Infinity, u1 = -Infinity, x0 = Infinity, x1 = -Infinity;
      for (let i = 0; i < uv.count; i++) { u0 = Math.min(u0, uv.getX(i)); u1 = Math.max(u1, uv.getX(i)); x0 = Math.min(x0, p.getX(i)); x1 = Math.max(x1, p.getX(i)); }
      if (x1 > x0) perMetre = (u1 - u0) / (x1 - x0);
    });
    if (!strand) return null;
    const st = strand as THREE.Texture;
    st.wrapS = st.wrapT = THREE.RepeatWrapping; st.anisotropy = 8; st.needsUpdate = true;
    for (const t of [ground, lawn]) { t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; }
    ground.colorSpace = THREE.SRGBColorSpace; ground.anisotropy = 8;
    lawn.colorSpace = THREE.NoColorSpace;
    const mean = strandMean(st);

    const ratio = shadowRatio();
    const uniforms = {
      uCenter: { value: new THREE.Vector2() },
      uRadius: { value: RADIUS },
      uHeight: { value: HEIGHT },
      uGround: { value: ground },
      uLawn: { value: lawn },
      uRect: { value: new THREE.Vector4(g.x0, g.z0, 1 / g.w, 1 / g.h) },
      uStrand: { value: st },
      uStrandScale: { value: perMetre },
      uStrandMean: { value: mean },
      uTint: { value: groundTint() },
      uShadowRatio: { value: new THREE.Vector3(ratio[0], ratio[1], ratio[2]) },
    };
    const mat = new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aLayer; attribute vec3 aShade;
          uniform float uHeight;
          varying vec2 vXZ; varying float vLayer; varying vec3 vShade;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed += normalize( normal ) * aLayer * uHeight;
          vXZ = position.xz; vLayer = aLayer; vShade = aShade;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uGround; uniform sampler2D uLawn; uniform sampler2D uStrand;
          uniform vec4 uRect; uniform float uStrandScale; uniform vec3 uStrandMean;
          uniform vec2 uCenter; uniform float uRadius; uniform vec3 uTint; uniform vec3 uShadowRatio;
          varying vec2 vXZ; varying float vLayer; varying vec3 vShade;`)
        .replace('#include <map_fragment>', `
          vec2 guv = ( vXZ - uRect.xy ) * uRect.zw;
          // lawn coverage: soft map -> smooth edge; blades shorten towards the edge and with distance
          float cov = smoothstep( 0.3, 0.7, texture2D( uLawn, guv ).r );
          float fade = 1.0 - smoothstep( uRadius * 0.7, uRadius * 0.97, distance( vXZ, uCenter ) );
          float tall = cov * fade * ( 0.55 + 0.45 * smoothstep( 0.55, 0.95, texture2D( uLawn, guv ).r ) );
          // two rotated, scaled samples of the strand texture break up its repeat
          vec2 p1 = vXZ * uStrandScale;
          vec2 p2 = mat2( 0.8, -0.6, 0.6, 0.8 ) * vXZ * ( uStrandScale * 0.71 ) + vec2( 0.37, 0.61 );
          vec4 s1 = texture2D( uStrand, p1 ), s2 = texture2D( uStrand, p2 );
          float strand = max( s1.a, s2.a );
          if ( strand * tall < vLayer - 0.001 ) discard;
          vec3 detail = ( s1.a >= s2.a ? s1.rgb : s2.rgb ) / uStrandMean;
          diffuseColor.rgb = texture2D( uGround, guv ).rgb * clamp( detail, 0.0, 2.0 ) * mix( 0.72, 1.12, vLayer );`)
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
    mat.customProgramCacheKey = () => 'grass-carpet';
    return new Grass(terrain, mat, uniforms);
  }

  /** Move the carpet patch with the player (snapped to the terrain grid). */
  update(px: number, pz: number): void {
    const t = this.terrain, c = t.cell, n = this.n, W = n + 1;
    const i0 = Math.round((px - t.x0) / c) - (n >> 1), j0 = Math.round((pz - t.z0) / c) - (n >> 1);
    if (i0 === this.ci && j0 === this.cj) return;
    this.ci = i0; this.cj = j0;
    const sh = [1, 1, 1];
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const k = (j * W + i) * 3;
        const x = t.x0 + (i0 + i) * c, z = t.z0 + (j0 + j) * c;
        this.pos[k] = x; this.pos[k + 1] = t.node(i0 + i, j0 + j); this.pos[k + 2] = z;
        terrainShade(t, x, z, sh);
        this.shade[k] = sh[0]; this.shade[k + 1] = sh[1]; this.shade[k + 2] = sh[2];
      }
    }
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aShade.needsUpdate = true;
    g.computeVertexNormals();
    this.uniforms.uCenter.value.set(t.x0 + (i0 + n / 2) * c, t.z0 + (j0 + n / 2) * c);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Mean linear colour of a texture where its alpha (strand) is present. */
function strandMean(tex: THREE.Texture): THREE.Vector3 {
  const img = tex.image as CanvasImageSource & { width: number; height: number };
  const w = Math.min(256, img.width), h = Math.min(256, img.height);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const c = new THREE.Color(), s = new THREE.Vector3();
  let n = 0;
  for (let k = 0; k < d.length; k += 4) {
    if (d[k + 3] < 25) continue;
    c.setRGB(d[k] / 255, d[k + 1] / 255, d[k + 2] / 255, THREE.SRGBColorSpace);
    s.x += c.r; s.y += c.g; s.z += c.b; n++;
  }
  return n ? s.divideScalar(n).max(new THREE.Vector3(0.01, 0.01, 0.01)) : new THREE.Vector3(1, 1, 1);
}
