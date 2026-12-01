// Shared materials of the POI layer. One vertex-colour Lambert material draws every prop and structure; the
// per-vertex `glow` attribute adds emissive light scaled by the night level (lamp heads, screens, floodlights).
import * as THREE from 'three';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export interface WindUniforms {
  /** Unit horizontal direction the wind blows TOWARDS, as (x, z). */
  dir: { value: THREE.Vector2 };
  /** 0 calm .. 1 strong. */
  strength: { value: number };
  /** Seconds. */
  time: { value: number };
}

export interface PoiUniforms { night: { value: number }; time: { value: number }; wind: WindUniforms }

export function createPropMaterial(u: PoiUniforms, flatDecal = false): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true });
  if (flatDecal) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4; }
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = u.night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * (0.12 + 1.9 * uNight);');
  };
  m.customProgramCacheKey = () => 'poi-prop';
  m.name = flatDecal ? 'poi-markings' : 'poi-props';
  return m;
}

/** Water: `glow` is a wave weight (jets bob, sheets shimmer); the surface colour ripples over time. */
export function createWaterMaterial(u: PoiUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, transparent: true, opacity: 0.86 });
  m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = u.time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nuniform float uTime;\nvarying vec3 vWaterPos;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.y += glow * (0.18 * sin(uTime * 5.0 + position.x * 7.0 + position.z * 5.0) - 0.12);
        transformed.xz += glow * 0.04 * vec2(sin(uTime * 7.0 + position.y * 9.0), cos(uTime * 6.0 + position.y * 8.0));
        vWaterPos = vec3(position.x, glow, position.z);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWaterPos;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float rip = sin(vWaterPos.x * 1.7 + uTime * 1.3) * sin(vWaterPos.z * 1.9 - uTime * 1.1) + 0.5 * sin((vWaterPos.x + vWaterPos.z) * 4.3 + uTime * 2.4);
        diffuseColor.rgb += 0.05 * rip + 0.12 * vWaterPos.y;`);
  };
  m.customProgramCacheKey = () => 'poi-water';
  m.name = 'poi-water';
  return m;
}

/**
 * Flag cloth (instanced, instance matrix = translation to the top of the pole). The cloth is laid out along local
 * +x; the shader swings it to the wind direction, ripples it with travelling waves and lets it droop when calm.
 */
export function createFlagMaterial(u: PoiUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWindDir = u.wind.dir;
    shader.uniforms.uWindStrength = u.wind.strength;
    shader.uniforms.uWindTime = u.wind.time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nuniform vec2 uWindDir;\nuniform float uWindStrength;\nuniform float uWindTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float st = clamp(uWindStrength, 0.0, 1.0);
          vec2 wd = length(uWindDir) > 0.001 ? normalize(uWindDir) : vec2(1.0, 0.0);
          vec2 perp = vec2(-wd.y, wd.x);
          float phase = instanceMatrix[3][0] * 0.37 + instanceMatrix[3][2] * 0.21;
          float wave = glow * (0.05 + 0.2 * st) * sin(uWindTime * (3.0 + 5.0 * st) - position.x * 4.5 + phase)
                     + glow * glow * 0.08 * sin(uWindTime * 2.1 + position.y * 3.0 + phase);
          float lift = mix(0.35, 1.0, smoothstep(0.0, 0.5, st));        // calm: cloth hangs closer to the pole
          float droop = glow * glow * position.x * (1.0 - lift) * 1.1;
          transformed = vec3(wd.x * position.x * lift + perp.x * wave, position.y - droop + 0.3 * wave * glow, wd.y * position.x * lift + perp.y * wave);
        }`);
  };
  m.customProgramCacheKey = () => 'poi-flag';
  m.name = 'poi-flag';
  return m;
}

/**
 * Additive night glow for lamps / floodlights (instanced). Geometry: a camera-facing halo quad at the origin plus a
 * ground light pool `headHeight` below it; the instance matrix moves it to the lamp head (uniform scale = bigger light).
 */
export function createGlowMaterial(u: PoiUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'poi-lamp-glow',
    uniforms: { uNight: u.night, uColor: { value: new THREE.Color(1.0, 0.82, 0.5) } },
    vertexShader: `
      attribute vec3 corner;
      varying vec2 vUv;
      varying float vPool;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        float s = length(instanceMatrix[0].xyz);
        mv.xy += corner.xy * corner.z * s;
        vUv = uv;
        vPool = 1.0 - corner.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uNight;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vPool;
      void main() {
        float r = length(vUv * 2.0 - 1.0);
        float a = max(0.0, 1.0 - r);
        float halo = a * a * a * 1.6 + smoothstep(0.75, 1.0, a) * 0.8;
        float pool = a * a * 0.5;
        gl_FragColor = vec4(uColor * mix(halo, pool, vPool) * uNight, 1.0);
      }`,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
}

/** Halo quad (billboard) + ground pool for createGlowMaterial. */
export function buildGlowGeometry(headHeight: number, haloSize = 1.1, poolRadius = 4.5): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const h = haloSize, r = poolRadius, y = -headHeight + 0.08;
  const pos = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -r, y, -r, -r, y, r, r, y, r, r, y, -r];
  const corner = [-h, -h, 1, h, -h, 1, h, h, 1, -h, h, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const uv = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 1, 0];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -headHeight / 2, 0), Math.hypot(r, headHeight / 2) + h);
  return g;
}

/** Named-place signs: cylindrical billboards sampling one text atlas, faded out with distance. */
export function createSignMaterial(map: THREE.Texture, fadeStart: number, fadeEnd: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'poi-signs',
    uniforms: { map: { value: map }, uFade: { value: new THREE.Vector2(fadeStart, fadeEnd) } },
    vertexShader: `
      attribute vec3 iPos;
      attribute vec4 iUv;
      attribute vec2 iSize;
      uniform vec2 uFade;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]) + vec3(1e-5, 0.0, 0.0));
        vec3 wp = (modelMatrix * vec4(iPos, 1.0)).xyz + right * position.x * iSize.x + vec3(0.0, position.y * iSize.y, 0.0);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        vAlpha = 1.0 - smoothstep(uFade.x, uFade.y, -mv.z);
        vUv = iUv.xy + (position.xy + 0.5) * iUv.zw;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vec4 t = texture2D(map, vUv);
        float a = t.a * vAlpha;
        if (a < 0.03) discard;
        gl_FragColor = vec4(t.rgb, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
