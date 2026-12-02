// Ground cover (the default): the carpets (grass.ts) painted flat into the terrain's own pass, instead
// of drawn as ~19 stacked shells round the player (those are now ?grass=shells: ~1.8x the frame time). Same textures and colours as the carpets seen
// from straight above: the lawn's own colour x its strands' albedo, darker where the strands are
// short; in planting areas each 1 m cell's surface (mulch, soil, leaf litter, ivy, ice plant) with
// the carpets' wobbled boundaries. Both ease into the ground's smooth class colours with distance,
// over the same ranges as the carpets. No extra draw: a few texture reads in the ground's pixels.
//
// The six surface textures (1024 px each) go into one texture array: RGB = albedo, A = height.

import * as THREE from 'three';
import { queuedDownload } from './downloads.ts';
import { GROUND_ALBEDO_SCALE } from './sky.ts';
import type { Terrain } from './terrain.ts';

/**
 * Ground cover: 'flat' (default) painted into the terrain (this file); 'clumps' the same plus 3D lawn
 * clumps round the player (lawnClumps.ts); 'shells' grass.ts's stacked shells (~1.8x the frame time).
 * Only words are read: a number in ?grass= is the "Lawn grass" density (perf/settings.ts), and a
 * density of 0 turns every kind of ground cover off (ExteriorScene).
 */
export type GrassMode = 'flat' | 'clumps' | 'shells';
export function grassMode(search: string = typeof location === 'undefined' ? '' : location.search): GrassMode {
  const g = new URLSearchParams(search).get('grass');
  return g === 'shells' || g === 'clumps' ? g : 'flat';
}

/** Planting surface index in <zone>.planting.webp (value / 40); also its layer in the detail array (0 = lawn). */
export const PLANTING_INDEX: Record<string, number> = { mulch: 1, soil: 2, litter: 3, ivy: 4, iceplant: 5 };
const LAYERS = 6, PX = 1024;

export interface GroundDetail {
  tex: THREE.DataArrayTexture; plant: THREE.Texture;
  rep: number[]; mean: THREE.Vector3[]; frac: number[]; ready: { value: number };
}

const cache = new WeakMap<Terrain, GroundDetail | null>();
export function groundDetail(terrain: Terrain): GroundDetail | null {
  if (cache.has(terrain)) return cache.get(terrain)!;
  const g = terrain.ground;
  if (!g) { cache.set(terrain, null); return null; }
  const tex = new THREE.DataArrayTexture(new Uint8Array(PX * PX * 4 * LAYERS), PX, PX, LAYERS);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;   // alpha (height) stays linear
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  let plant: THREE.Texture;
  if (g.planting) {
    plant = new THREE.TextureLoader().load(`world/${g.planting.file}`);
    plant.flipY = false; plant.colorSpace = THREE.NoColorSpace;
    plant.magFilter = plant.minFilter = THREE.NearestFilter; plant.generateMipmaps = false;
  } else {
    plant = new THREE.DataTexture(new Uint8Array(4), 1, 1);   // no planting map: no planting surfaces
    plant.needsUpdate = true;
  }
  const out: GroundDetail = {
    tex, plant, rep: new Array(LAYERS).fill(1), frac: new Array(LAYERS).fill(1),
    mean: Array.from({ length: LAYERS }, () => new THREE.Vector3(0.2, 0.2, 0.2)), ready: { value: 0 },
  };
  void (async () => {
    try {
      const man = await (await fetch('models/greenery/manifest.json', { cache: 'no-cache' })).json();
      const surfaces = (man.surfaces ?? {}) as Record<string, { albedo: string; height: string; repeatM: number; carpetHeightM: number; meanLinearAlbedo: [number, number, number] }>;
      if (!surfaces.lawn) return;
      const layer: [string, number][] = [['lawn', 0], ...Object.entries(PLANTING_INDEX)];
      const maxH = Math.max(...Object.keys(PLANTING_INDEX).map((n) => surfaces[n]?.carpetHeightM ?? 0));
      // drawn only round the camera: needed wherever the player is, in the download queue with the nearest ground
      const bitmap = (url: string) => queuedDownload(url, 'here', (r) => r.blob()).then((b) => createImageBitmap(b));
      const images = await Promise.all(layer.map(([n]) => surfaces[n] ? Promise.all([bitmap(surfaces[n].albedo), bitmap(surfaces[n].height)]) : null));
      const cv = document.createElement('canvas'); cv.width = cv.height = PX;
      const ctx = cv.getContext('2d', { willReadFrequently: true })!;
      const data = tex.image.data as Uint8Array;
      const pixels = (img: ImageBitmap): Uint8ClampedArray => { ctx.clearRect(0, 0, PX, PX); ctx.drawImage(img, 0, 0, PX, PX); return ctx.getImageData(0, 0, PX, PX).data; };
      layer.forEach(([n, k], i) => {
        const s = surfaces[n], im = images[i];
        if (!s || !im) return;
        const a = pixels(im[0]), h = pixels(im[1]), off = k * PX * PX * 4;
        for (let p = 0; p < PX * PX * 4; p += 4) {
          data[off + p] = a[p]; data[off + p + 1] = a[p + 1]; data[off + p + 2] = a[p + 2]; data[off + p + 3] = h[p];
        }
        out.rep[k] = 1 / s.repeatM;
        out.mean[k].set(...s.meanLinearAlbedo);
        // the lawn's strands span its whole shell stack; planting surfaces share one stack, the ivy tallest
        out.frac[k] = k === 0 ? 1 : s.carpetHeightM / maxH;
      });
      tex.needsUpdate = true;
      out.ready.value = 1;
    } catch (err) { console.warn('[greenery] flat ground cover failed to load; plain ground colours', err); }
  })();
  cache.set(terrain, out);
  return out;
}

export function detailUniforms(d: GroundDetail): Record<string, THREE.IUniform> {
  return {
    uDetTex: { value: d.tex }, uDetPlant: { value: d.plant }, uDetRep: { value: d.rep }, uDetMean: { value: d.mean },
    uDetFrac: { value: d.frac }, uDetOn: d.ready, uDetDisplay: { value: 1 / GROUND_ALBEDO_SCALE },
  };
}

/**
 * GLSL (after CLASS_GLSL, in the terrain shader): `lawnDetail` / `plantDetail` turn a class's smooth
 * colour into the carpet's colour seen from above, by `near` (0 = the smooth colour).
 */
export const DETAIL_GLSL = /* glsl */ `
  uniform highp sampler2DArray uDetTex; uniform sampler2D uDetPlant;
  uniform float uDetRep[ ${LAYERS} ]; uniform vec3 uDetMean[ ${LAYERS} ]; uniform float uDetFrac[ ${LAYERS} ];
  uniform float uDetOn; uniform float uDetDisplay;
  const mat2 DET_ROT = mat2( 0.8, -0.6, 0.6, 0.8 );
  // surface k at world xz: two samples (the second rotated, to break up the repeat), the taller wins
  vec4 detSurf( vec2 xz, int k ) {
    float r = uDetRep[ k ];
    vec4 a = texture( uDetTex, vec3( xz * r, float( k ) ) );
    vec4 b = texture( uDetTex, vec3( DET_ROT * xz * ( r * 0.71 ) + vec2( 0.37, 0.61 ), float( k ) ) );
    return a.a >= b.a ? a : b;
  }
  // lawn: its own colour x the strands' albedo, strands shorter at the lawn's edge, darker where short
  vec3 lawnDetail( vec2 xz, float edge, vec3 field, float near ) {
    vec4 s = detSurf( xz, 0 );
    float h = s.a * ( 0.4 + 0.6 * smoothstep( 0.0, 0.8, edge ) );
    return mix( field, field * clamp( s.rgb / uDetMean[ 0 ], 0.85, 1.1 ) * mix( 0.80, 0.96, h ), near );
  }
  // planting: the 1 m cell's surface (boundaries wobbled ~0.6 m), in its own colour
  vec3 plantDetail( vec2 uv, vec2 xz, vec2 texel, vec3 field, float near ) {
    vec2 wob = ( vec2( texture( uDetTex, vec3( xz * 0.11, 1.0 ) ).a, texture( uDetTex, vec3( xz.yx * 0.13 + 0.5, 1.0 ) ).a ) - 0.5 ) * 1.2;
    int k = int( floor( texture2D( uDetPlant, uv + wob * texel ).r * 255.0 / 40.0 + 0.5 ) );
    vec4 s = detSurf( xz, clamp( k, 1, ${LAYERS - 1} ) );   // sampled for every pixel: no texture reads in a branch
    int kk = clamp( k, 1, ${LAYERS - 1} );
    vec3 c = mix( uDetMean[ kk ], s.rgb, 0.55 ) * uDetDisplay * mix( 0.80, 0.96, s.a * uDetFrac[ kk ] );
    return ( k < 1 || k > ${LAYERS - 1} ) ? field : mix( field, c, near );
  }
`;
