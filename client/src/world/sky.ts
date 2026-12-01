// Exterior lighting, matched to the Blender golden-hour rig (tools/blender/golden_hour.py):
//   * sun: same direction, colour and intensity (a Blender sun strength and a three.js
//     DirectionalLight intensity are both irradiance, with the same 1/pi Lambert BRDF)
//   * sky: Blender's Nishita sky rendered to env/sky.hdr, used as the background and as the
//     image-based light for every (standard) material; a hemisphere light stands in until it loads
//   * colour: AgX "Punchy" tone mapping (grading.ts), applied by the game for exterior scenes
// Sun shadows come from a shadow map that follows the player; the flat ground layers are unlit,
// so a multiplicative shadow catcher darkens them by the physically shadowed fraction.

import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import type { Terrain } from './terrain.ts';

/** Mirrors tools/blender/golden_hour.py (sky values: that script's export log). */
export const LIGHTING = {
  sunAzimuth: 303,                                 // degrees clockwise from north
  sunElevation: 13,
  sunIntensity: 11,
  sunColor: [1.0, 0.70, 0.45] as const,            // linear
  skyIrradiance: [0.6929, 1.0733, 1.6273] as const, // sky irradiance on level ground (linear)
  skyUrl: 'env/sky.hdr',
  /** Display colour of the sky at the horizon (fog, background before the HDR loads). */
  horizon: [0.83, 0.80, 0.76] as const,
};

/** Sun direction for azimuth (degrees clockwise from north) and elevation; x = east, z = south. */
export function sunDirection(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg), el = THREE.MathUtils.degToRad(elevationDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

export const SKY = { sunDir: sunDirection(LIGHTING.sunAzimuth, LIGHTING.sunElevation) };

/** Irradiance on level ground in sun (linear RGB): direct sun + sky. */
export function groundIrradiance(): [number, number, number] {
  const s = LIGHTING.sunIntensity * SKY.sunDir.y;
  return [0, 1, 2].map((i) => s * LIGHTING.sunColor[i] + LIGHTING.skyIrradiance[i]) as [number, number, number];
}

/** Fraction of the ground's light left in sun shadow (sky only), per channel. */
export function shadowRatio(): [number, number, number] {
  const g = groundIrradiance();
  return [0, 1, 2].map((i) => LIGHTING.skyIrradiance[i] / g[i]) as [number, number, number];
}

/**
 * The ground palette (ground.ts) was picked as display colours for unlit rendering; as albedos they are
 * about twice real grass / concrete, so they are scaled down before lighting.
 */
export const GROUND_ALBEDO_SCALE = 0.45;

/** Multiplier for the unlit (MeshBasic) ground layers: radiance = albedo * E / pi in sunlit areas. */
export function groundTint(): THREE.Color {
  const g = groundIrradiance().map((v) => (v / Math.PI) * GROUND_ALBEDO_SCALE);
  return new THREE.Color().setRGB(g[0], g[1], g[2], THREE.LinearSRGBColorSpace);
}

/** Draw distance: fog end / camera far plane. */
export const FOG_NEAR = 350;
export const FOG_FAR = 1700;
/** Half-size (m) of the square around the player that receives sun shadows. */
export const SHADOW_RANGE = 80;

export interface SkyEnvironment { background: THREE.Texture; environment: THREE.Texture; }

let envPromise: Promise<SkyEnvironment> | null = null;
/** Load the sky HDR once: equirect background + prefiltered environment for image-based light. */
export function loadSkyEnvironment(renderer: THREE.WebGLRenderer): Promise<SkyEnvironment> {
  envPromise ??= new RGBELoader().loadAsync(LIGHTING.skyUrl).then((tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environment = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose();
    return { background: tex, environment };
  });
  return envPromise;
}

/**
 * The rig as driven by the real clock and weather (sky/look.ts computes it from the SkyState; at the
 * golden-hour reference moment under a clear sky it equals LIGHTING exactly).
 */
export interface SkyLook {
  /** Unit vector toward the light (sun by day, moon at night). */
  sunDir: { x: number; y: number; z: number };
  /** Linear colour and intensity of the directional light. */
  sunColor: readonly [number, number, number];
  sunIntensity: number;
  /** Multiplier of the sky light (HDR environment, or the stand-in hemisphere light). */
  skyIntensity: number;
  /** Fraction of the ground's light left in shadow, per channel (shadow catcher colour). */
  shadowRatio: readonly [number, number, number];
  /** Fog colour in display values, and its range (m). */
  fogColor: readonly [number, number, number];
  fogNear: number;
  fogFar: number;
  /** Show the sky HDR as the background (clear day); otherwise the plain `backgroundColor` (display values). */
  hdrBackground: boolean;
  backgroundIntensity: number;
  backgroundColor: readonly [number, number, number];
}

export interface SkyOptions {
  /** Sun shadows (default on) and the shadow map size (default 2048). */
  shadows?: boolean;
  shadowMapSize?: number;
}

export interface Sky {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  /** Switch from the stand-in hemisphere light to the sky HDR (null: back to the stand-in). */
  setEnvironment(env: SkyEnvironment | null): void;
  /** Drive the rig (sun, sky light, fog, background, shadow strength) from the real time / weather. */
  apply(look: SkyLook): void;
  /** Graphics settings: sun shadows on / off and the shadow map size. */
  setShadows(on: boolean, mapSize: number): void;
  update(camera: THREE.Camera, focusX?: number, focusZ?: number): void;
}

/**
 * Shadow catcher that lies on the terrain: a grid on the terrain's own nodes and diagonals around
 * the player, re-lifted whenever its snapped origin moves.
 */
function terrainCatcher(terrain: Terrain, mat: THREE.Material): { mesh: THREE.Mesh; place(x: number, z: number): void } {
  const c = terrain.cell, n = Math.ceil((SHADOW_RANGE * 2) / c) + 2, W = n + 1;
  const pos = new Float32Array(W * W * 3);
  const idx: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * W + i, b = a + 1, d = a + W, e = d + 1;
      idx.push(a, e, b, a, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  let ci = NaN, cj = NaN;
  return {
    mesh,
    place(x, z) {
      const i0 = Math.round((x - terrain.x0) / c) - (n >> 1), j0 = Math.round((z - terrain.z0) / c) - (n >> 1);
      if (i0 === ci && j0 === cj) return;
      ci = i0; cj = j0;
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          const k = (j * W + i) * 3;
          pos[k] = terrain.x0 + (i0 + i) * c; pos[k + 1] = terrain.node(i0 + i, j0 + j); pos[k + 2] = terrain.z0 + (j0 + j) * c;
        }
      }
      g.attributes.position.needsUpdate = true;
      g.computeVertexNormals();
    },
  };
}

export function buildSky(scene: THREE.Scene, terrain?: Terrain, opts: SkyOptions = {}): Sky {
  const group = new THREE.Group();
  group.name = 'sky';
  const lin = (c: readonly number[]) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);

  // stand-in for the sky light until env/sky.hdr has loaded (sky above, sunlit ground below)
  const ground = groundIrradiance().map((v, i) => v * [0.22, 0.30, 0.16][i]);
  const hemi = new THREE.HemisphereLight(lin(LIGHTING.skyIrradiance), lin(ground), 1);

  const sun = new THREE.DirectionalLight(lin(LIGHTING.sunColor), LIGHTING.sunIntensity);
  sun.position.copy(SKY.sunDir).multiplyScalar(150);
  sun.castShadow = opts.shadows !== false;
  sun.shadow.mapSize.set(opts.shadowMapSize ?? 2048, opts.shadowMapSize ?? 2048);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -SHADOW_RANGE; sc.right = sc.top = SHADOW_RANGE;
  sc.near = 1; sc.far = 450;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  group.add(hemi, sun, sun.target);

  // The ground layers are unlit, so sun shadows on lawns, roads and paths are drawn by a catcher
  // that multiplies what is below it by the shadowed fraction (sky light only, so it goes blue).
  const ratio = shadowRatio();
  const catcherMat = new THREE.ShadowMaterial({
    color: lin(ratio), transparent: true, premultipliedAlpha: true, depthWrite: false, fog: false, toneMapped: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const draped = terrain && !terrain.flat ? terrainCatcher(terrain, catcherMat) : null;
  if (draped) {
    // on the terrain's own triangles: pulled towards the camera instead of lifted
    catcherMat.polygonOffset = true; catcherMat.polygonOffsetFactor = -2; catcherMat.polygonOffsetUnits = -8;
  }
  const catcher = draped?.mesh ?? new THREE.Mesh(new THREE.PlaneGeometry(SHADOW_RANGE * 2, SHADOW_RANGE * 2).rotateX(-Math.PI / 2), catcherMat);
  catcher.name = 'shadow-catcher';
  catcher.receiveShadow = true;
  if (!draped) catcher.position.y = 0.015;
  group.add(catcher);

  // fog is mixed in after tone mapping / sRGB encoding, so its colour is given in display values
  const horizon = new THREE.Color().setRGB(LIGHTING.horizon[0], LIGHTING.horizon[1], LIGHTING.horizon[2], THREE.LinearSRGBColorSpace);
  scene.fog = new THREE.Fog(horizon, FOG_NEAR, FOG_FAR);
  scene.background = new THREE.Color().setRGB(0.55, 0.68, 0.86);
  scene.add(group);

  catcher.visible = sun.castShadow;
  // snap the shadow frustum to whole texels so shadow edges do not crawl while walking
  let texel = (SHADOW_RANGE * 2) / sun.shadow.mapSize.x;
  // live light direction (SKY.sunDir stays the reference rig: the terrain's slope shading is baked with it)
  const dir = SKY.sunDir.clone();
  const plainBackground = scene.background as THREE.Color;
  let env: SkyEnvironment | null = null, skyIntensity = 1, hdrBackground = true;
  const syncSky = (): void => {
    scene.environment = env ? env.environment : null;
    scene.environmentIntensity = skyIntensity;
    hemi.intensity = env ? 0 : skyIntensity;
    scene.background = env && hdrBackground ? env.background : plainBackground;
  };
  return {
    group, sun,
    setEnvironment(e) { env = e; syncSky(); },
    apply(look) {
      dir.set(look.sunDir.x, look.sunDir.y, look.sunDir.z).normalize();
      sun.color.setRGB(look.sunColor[0], look.sunColor[1], look.sunColor[2], THREE.LinearSRGBColorSpace);
      sun.intensity = look.sunIntensity;
      skyIntensity = look.skyIntensity; hdrBackground = look.hdrBackground;
      plainBackground.setRGB(look.backgroundColor[0], look.backgroundColor[1], look.backgroundColor[2], THREE.SRGBColorSpace);
      scene.backgroundIntensity = look.backgroundIntensity;
      syncSky();
      catcherMat.color.setRGB(look.shadowRatio[0], look.shadowRatio[1], look.shadowRatio[2], THREE.LinearSRGBColorSpace);
      const fog = scene.fog as THREE.Fog;
      fog.color.setRGB(look.fogColor[0], look.fogColor[1], look.fogColor[2], THREE.LinearSRGBColorSpace);
      fog.near = look.fogNear; fog.far = look.fogFar;
    },
    setShadows(on, mapSize) {
      if (sun.shadow.mapSize.x !== mapSize) {
        sun.shadow.mapSize.set(mapSize, mapSize);
        sun.shadow.map?.dispose(); sun.shadow.map = null;
        texel = (SHADOW_RANGE * 2) / mapSize;
      }
      sun.castShadow = on;
      catcher.visible = on;
    },
    update(camera, focusX = camera.position.x, focusZ = camera.position.z) {
      const cx = Math.round(focusX / texel) * texel, cz = Math.round(focusZ / texel) * texel;
      // the shadow camera is centred on the ground under the player (hills are up to ~110 m apart)
      // (in 10 m steps: each step shifts the shadow texels once, so keep them rare)
      const cy = terrain ? Math.round(terrain.heightAt(focusX, focusZ) / 10) * 10 : 0;
      sun.target.position.set(cx, cy, cz);
      sun.position.set(cx + dir.x * 200, cy + dir.y * 200, cz + dir.z * 200);
      if (draped) draped.place(focusX, focusZ);
      else { catcher.position.x = cx; catcher.position.z = cz; }
    },
  };
}
